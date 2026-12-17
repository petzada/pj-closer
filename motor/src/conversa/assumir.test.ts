// Assumir a conversa com um toque (RF70, E5.4) com provedor, IA e fila simulados (nenhuma API real).
import type { Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { codigoDaAprovacao } from '../../../shared/agente/aprovacao'
import { codigoCurtoDaConversa } from '../../../shared/aviso-de-interessado/aviso-de-interessado'
import {
  modeloSimulado,
  type RespostaSimulada,
} from '../../../shared/agente/testes/modelo-simulado'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import type { IdUsuarioDaConta } from '../../../shared/contratos/usuarios-da-conta'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { daConta, global } from '../../../shared/db/dono'
import { configuracoes, conversas, usuariosDaConta } from '../../../shared/db/esquema'
import {
  CHAVE_DA_APROVACAO_INICIAL,
  repositorioDeAprovacao,
} from '../../../shared/db/repos/aprovacao/aprovacao'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeConversas } from '../../../shared/db/repos/conversas/conversas'
import { repositorioDePassagens } from '../../../shared/db/repos/passagens/passagens'
import {
  abordar,
  avisoDeMensagem,
  celularNovo,
  jidDe,
  prepararCenario as prepararCenarioSemAssinatura,
  provedorSimulado,
  T0,
  type Cenario,
} from '../../../shared/db/repos/conversas/testes/apoio'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import type { Ambiente } from '../ambiente'
import { criarModuloDeAvisos } from '../avisos'
import type { DependenciasDosAvisos } from '../avisos/dependencias'
import type { ContextoDoMotor } from '../modulo'
import { criarModuloDeConversa } from './index'

const RESPOSTA = 'Oi! Faço sites para padarias. Posso te contar como funciona?'
const responder = (texto: string) => ({ json: { acao: 'responder', texto, resumo: '' } })
const SITE = 'https://app.exemplo.test'

async function prepararCenario(aprovacaoLigada = false): Promise<Cenario> {
  const cenario = await prepararCenarioSemAssinatura()
  const repo = repositorioDeAssinaturas(cenario.d1, cenario.contaId)
  await repo.reservarVaga({ meio: 'cartao', agora: T0 })
  const idNoProvedor = `cobranca-${cenario.contaId}`
  await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora: T0 })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: 14_700,
    pagoEm: T0,
    agora: T0,
  })
  // A chave é global (o banco do arquivo de teste é um só): cada cenário grava a dele.
  const valor = aprovacaoLigada ? 'ligado' : 'desligado'
  await global(cenario.d1)
    .inserir(configuracoes, { chave: CHAVE_DA_APROVACAO_INICIAL, valor, atualizadoEm: T0 })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor } })
  return cenario
}

const EVENTOS_DO_MODULO_CONVERSA: readonly EventoDoMotor['tipo'][] = [
  'aprovacao.pendente',
  'aprovacao.respondida',
  'conversa.assumida',
  'conversa.devolvida',
]

function montar(cenario: Cenario, respostas: RespostaSimulada[] = []) {
  const fila: EventoDoMotor[] = []
  const ambiente = {
    ...env,
    DB: cenario.d1,
    SITE_URL: SITE,
    FILA_AVISOS: {
      async send(evento: EventoDoMotor) {
        fila.push(evento)
      },
    } as unknown as Queue<EventoDoMotor>,
  } as Ambiente
  const provedor = provedorSimulado()
  const modelo = modeloSimulado(respostas)
  const deps: DependenciasDosAvisos = {
    provedor: () => provedor,
    modelo: () => modelo,
    transcrever: async () => '',
    aleatorio: () => 0.5,
  }
  const avisos = criarModuloDeAvisos(deps)
  const conversa = criarModuloDeConversa(deps)
  const contexto = (agora: number): ContextoDoMotor => ({
    ambiente,
    execucao: createExecutionContext(),
    agora,
  })
  const para = (telefone: string) =>
    provedor.textos.filter((t) => 'telefone' in t.para && t.para.telefone === paraEnvio(telefone))
  const eventos: EventoDoMotor[] = []

  /** Entrega tudo o que está na fila, cada evento duas vezes ("pelo menos uma vez"). */
  async function drenar(agora: number) {
    while (fila.length) {
      const evento = fila.shift()!
      eventos.push(evento)
      if (evento.tipo.startsWith('passagem.')) continue
      const modulo = EVENTOS_DO_MODULO_CONVERSA.includes(evento.tipo) ? conversa : avisos
      await modulo.evento!(evento, contexto(agora))
      await modulo.evento!(evento, contexto(agora))
    }
  }

  async function escreve(remetente: string, id: string, texto: string, agora: number) {
    const resposta = await avisos.aviso!(
      'whatsmiau',
      new Request('https://motor.teste/avisos/whatsmiau/segredo', {
        method: 'POST',
        body: JSON.stringify(
          avisoDeMensagem({
            instancia: cenario.instancia,
            id,
            remoteJid: jidDe(remetente),
            conteudo: { conversation: texto },
            horario: agora,
          }),
        ),
      }),
      contexto(agora),
    )
    expect(resposta.status).toBe(200)
    await drenar(agora + 30_000)
  }

  return {
    fila,
    eventos,
    provedor,
    modelo,
    conversa,
    contexto,
    drenar,
    escreve,
    paraOLead: () => para(cenario.lead.telefone),
    paraOGestor: () => para(cenario.pessoal),
    para,
  }
}

const obterConversa = (cenario: Cenario, id: string) =>
  repositorioDeConversas(cenario.d1, cenario.contaId).obter(id)

/** O agente passou a conversa (RF30): a passagem aberta espera alguém da equipe. */
async function passar(cenario: Cenario, conversaId: string) {
  await repositorioDeConversas(cenario.d1, cenario.contaId).passarAoUsuario(
    conversaId,
    'interesse',
    T0 + 1_000,
  )
  await repositorioDePassagens(cenario.d1, cenario.contaId).registrar(
    { conversaId, motivo: 'interesse', resumo: 'Quer saber o preço do site.' },
    T0 + 1_000,
  )
}

async function responsavel(cenario: Cenario): Promise<{ id: IdUsuarioDaConta; whatsapp: string }> {
  const id = `resp-${cenario.contaId}` as IdUsuarioDaConta
  const whatsapp = celularNovo()
  await daConta(cenario.d1, cenario.contaId).inserir(usuariosDaConta, {
    id,
    papel: 'responsavel',
    nome: 'Fulano de Teste',
    email: `fulano-${cenario.contaId}@exemplo.invalid`,
    whatsapp,
    estado: 'ativo',
    aceitoEm: T0,
    criadoEm: T0,
    atualizadoEm: T0,
  })
  return { id, whatsapp }
}

describe('assumir a conversa com um toque (RF70)', () => {
  it('"assumo" respondido ao aviso de passagem: a conversa é da pessoa e para de esperar', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    await passar(cenario, conversa.id)
    const m = montar(cenario)

    await m.escreve(cenario.pessoal, 'GESTOR-1', 'Assumo!', T0 + 5 * 60_000)

    expect(await obterConversa(cenario, conversa.id)).toMatchObject({
      falando: 'usuario',
      precisaDoUsuario: false,
      pausadoAte: null,
    })
    const passagem = await repositorioDePassagens(cenario.d1, cenario.contaId).daConversa(
      conversa.id,
    )
    expect(passagem?.estado).toBe('assumida')
    const [confirmacao] = m.paraOGestor()
    expect(confirmacao.texto).toContain('é sua')
    expect(confirmacao.texto).toContain(`${SITE}/c/${codigoCurtoDaConversa(conversa.id)}`)
    // Não virou mensagem de lead nem conversa nova.
    expect(m.eventos.filter((e) => e.tipo === 'conversa.responder')).toEqual([])

    // Sem nada esperando, o "assumo" sem código explica como pedir.
    await m.escreve(cenario.pessoal, 'GESTOR-2', 'assumo', T0 + 6 * 60_000)
    expect(m.paraOGestor().at(-1)?.texto).toContain('Não há conversa esperando você')
  })

  it('com a conversa assumida pelo código da ficha, o agente não responde mais ao lead', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [responder(RESPOSTA), responder('Não devia sair.')])

    // Antes: o agente responde.
    await m.escreve(cenario.lead.telefone, 'LEAD-1', 'oi, quem é?', T0 + 60_000)
    expect(m.paraOLead().map((t) => t.texto)).toEqual([RESPOSTA])

    const codigo = codigoCurtoDaConversa(conversa.id)
    await m.escreve(cenario.pessoal, 'GESTOR-1', `assumo ${codigo}`, T0 + 2 * 60_000)
    expect(m.paraOGestor().at(-1)?.texto).toContain('é sua')

    // Depois: o lead escreve e nada sai; o modelo nem é chamado.
    await m.escreve(cenario.lead.telefone, 'LEAD-2', 'quanto custa?', T0 + 3 * 60_000)
    expect(m.paraOLead()).toHaveLength(1)
    expect(m.modelo.pedidos).toHaveLength(1)
    expect(await obterConversa(cenario, conversa.id)).toMatchObject({ falando: 'usuario' })

    // O mesmo pedido de novo não muda nada e diz que já está com vocês.
    await m.escreve(cenario.pessoal, 'GESTOR-2', `assumo ${SITE}/c/${codigo}`, T0 + 4 * 60_000)
    expect(m.paraOGestor().at(-1)?.texto).toContain('já está com vocês')
  })

  it('o toque na plataforma (evento) cala o agente e a resposta esperando aprovação não sai', async () => {
    const cenario = await prepararCenario(true)
    const conversa = await abordar(cenario)
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.escreve(cenario.lead.telefone, 'LEAD-1', 'oi, quem é?', T0 + 60_000)
    const aprovacoes = repositorioDeAprovacao(cenario.d1, cenario.contaId)
    const [pendente] = await aprovacoes.pendentes(vendedorPrincipalDa(cenario.contaId))
    expect(pendente).toBeDefined()

    // A rota do painel já pôs a conversa com o usuário; o motor acerta o resto (duas entregas).
    await repositorioDeConversas(cenario.d1, cenario.contaId).assumir(conversa.id, T0 + 90_000)
    m.fila.push({
      tipo: 'conversa.assumida',
      contaId: cenario.contaId,
      conversaId: conversa.id,
      usuarioId: `gestor-${cenario.contaId}` as IdUsuarioDaConta,
      origem: 'painel',
    })
    await m.drenar(T0 + 100_000)
    expect((await aprovacoes.obter(pendente.id))?.estado).toBe('expirada')

    // O "ok" do gestor depois disso não manda nada ao lead.
    await m.escreve(
      cenario.pessoal,
      'GESTOR-1',
      `ok ${codigoDaAprovacao(pendente.id)}`,
      T0 + 2 * 60_000,
    )
    expect(m.paraOLead()).toEqual([])

    // Devolvida, a conversa volta ao agente (a repetição não muda nada).
    m.fila.push({
      tipo: 'conversa.devolvida',
      contaId: cenario.contaId,
      conversaId: conversa.id,
      usuarioId: `gestor-${cenario.contaId}` as IdUsuarioDaConta,
    })
    await m.drenar(T0 + 3 * 60_000)
    expect(await obterConversa(cenario, conversa.id)).toMatchObject({ falando: 'bot' })
  })

  it('o responsável só assume as conversas dele; o lead que escreve "assumo" segue como lead', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const resp = await responsavel(cenario)
    const m = montar(cenario)
    const codigo = codigoCurtoDaConversa(conversa.id)

    await m.escreve(resp.whatsapp, 'RESP-1', `assumo ${codigo}`, T0 + 60_000)
    expect(m.para(resp.whatsapp).at(-1)?.texto).toContain('Não achei essa conversa')
    expect(await obterConversa(cenario, conversa.id)).toMatchObject({ falando: 'bot' })

    await daConta(cenario.d1, cenario.contaId).atualizar(
      conversas,
      { responsavelId: resp.id },
      eq(conversas.id, conversa.id),
    )
    await m.escreve(resp.whatsapp, 'RESP-2', `assumo ${codigo}`, T0 + 2 * 60_000)
    expect(m.para(resp.whatsapp).at(-1)?.texto).toContain('é sua')
    expect(await obterConversa(cenario, conversa.id)).toMatchObject({ falando: 'usuario' })
    // Quem assumiu é usuário da conta: os outros módulos ficam sabendo.
    expect(m.eventos.find((e) => e.tipo === 'conversa.assumida')).toMatchObject({
      usuarioId: resp.id,
      origem: 'ficha',
    })

    // O lead escrevendo "assumo" não é pedido de ninguém: vira mensagem da conversa e o agente responde.
    const outro = await prepararCenario()
    const conversaDoOutro = await abordar(outro)
    const n = montar(outro, [responder(RESPOSTA)])
    await n.escreve(outro.lead.telefone, 'LEAD-1', 'assumo', T0 + 60_000)
    const historico = await repositorioDeConversas(outro.d1, outro.contaId).historico(
      conversaDoOutro.id,
    )
    expect(historico.filter((h) => h.autor === 'lead').map((h) => h.texto)).toEqual(['assumo'])
    expect(n.paraOLead().map((t) => t.texto)).toEqual([RESPOSTA])
  })
})
