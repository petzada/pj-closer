// Aprovação das 20 primeiras conversas (RF29) com provedor, IA e fila simulados (nenhuma API real).
import type { Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { codigoDaAprovacao } from '../../../shared/agente/aprovacao'
import {
  modeloSimulado,
  type RespostaSimulada,
} from '../../../shared/agente/testes/modelo-simulado'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { global } from '../../../shared/db/dono'
import { configuracoes } from '../../../shared/db/esquema'
import {
  CHAVE_DA_APROVACAO_INICIAL,
  INTERVALO_DOS_AVISOS_MS,
  repositorioDeAprovacao,
} from '../../../shared/db/repos/aprovacao/aprovacao'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeConversas } from '../../../shared/db/repos/conversas/conversas'
import {
  abordar,
  avisoDeMensagem,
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
import { COMANDO_DO_GESTOR } from '../avisos/processar'
import type { ContextoDoMotor } from '../modulo'
import { criarModuloDeConversa } from './index'

const RESPOSTA = 'Oi! Faço sites para padarias. Posso te contar como funciona?'
const responder = (texto: string) => ({ json: { acao: 'responder', texto, resumo: '' } })

async function prepararCenario(ligada = true): Promise<Cenario> {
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
  await global(cenario.d1)
    .inserir(configuracoes, {
      chave: CHAVE_DA_APROVACAO_INICIAL,
      valor: ligada ? 'ligado' : 'desligado',
      atualizadoEm: T0,
    })
    .onConflictDoUpdate({
      target: configuracoes.chave,
      set: { valor: ligada ? 'ligado' : 'desligado' },
    })
  await abordar(cenario)
  return cenario
}

function montar(cenario: Cenario, respostas: RespostaSimulada[] = []) {
  const fila: EventoDoMotor[] = []
  const ambiente = {
    ...env,
    DB: cenario.d1,
    SITE_URL: 'https://app.exemplo.test',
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
  const paraOLead = () =>
    provedor.textos.filter((t) => 'telefone' in t.para && t.para.telefone === cenario.lead.telefone)
  const paraOGestor = () =>
    provedor.textos.filter(
      (t) => 'telefone' in t.para && t.para.telefone === paraEnvio(cenario.pessoal),
    )

  async function receber(remetente: string, id: string, texto: string, agora: number) {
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
  }

  /** Entrega tudo o que está na fila, cada evento duas vezes ("pelo menos uma vez"). */
  async function drenar(agora: number) {
    while (fila.length) {
      const evento = fila.shift()!
      const modulo = evento.tipo.startsWith('aprovacao.') ? conversa : avisos
      if (evento.tipo.startsWith('passagem.')) continue
      await modulo.evento!(evento, contexto(agora))
      await modulo.evento!(evento, contexto(agora))
    }
  }

  return {
    fila,
    provedor,
    modelo,
    conversa,
    contexto,
    paraOLead,
    paraOGestor,
    drenar,
    async leadEscreve(id: string, texto: string, agora = T0 + 60_000) {
      await receber(cenario.lead.telefone, id, texto, agora)
      await drenar(agora + 30_000)
    },
    async gestorEscreve(id: string, texto: string, agora = T0 + 5 * 60_000) {
      await receber(cenario.pessoal, id, texto, agora)
      await drenar(agora + 1_000)
    },
  }
}

const pendentes = (cenario: Cenario) =>
  repositorioDeAprovacao(cenario.d1, cenario.contaId).pendentes(
    vendedorPrincipalDa(cenario.contaId),
  )

describe('aprovação das 20 primeiras conversas (RF29)', () => {
  it('com a aprovação ligada, nada sai ao lead até o gestor aprovar pelo WhatsApp', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')

    // Nada ao lead (a abordagem foi gravada direto no banco, sem o provedor).
    expect(m.paraOLead()).toEqual([])
    // Um aviso só ao gestor, mesmo com cada evento entregue duas vezes.
    const [proposta] = await pendentes(cenario)
    expect(proposta).toMatchObject({ textoProposto: RESPOSTA, avisos: 1 })
    const codigo = codigoDaAprovacao(proposta.id)
    expect(m.paraOGestor()).toHaveLength(1)
    expect(m.paraOGestor()[0].texto).toContain(RESPOSTA)
    expect(m.paraOGestor()[0].texto).toContain(`ok ${codigo}`)
    expect(m.paraOGestor()[0].texto).toContain('https://app.exemplo.test/agente/aprovacao')
    // A repetição de `conversa.responder` não chamou o modelo de novo.
    expect(m.modelo.pedidos).toHaveLength(1)

    await m.gestorEscreve('GESTOR-1', `ok ${codigo}`)
    expect(m.paraOLead().map((t) => t.texto)).toEqual([RESPOSTA])
    expect(m.paraOGestor().at(-1)?.texto).toContain('Aprovada')
    expect(await pendentes(cenario)).toEqual([])
    expect(
      await repositorioDeAprovacao(cenario.d1, cenario.contaId).conversasAprovadas(
        vendedorPrincipalDa(cenario.contaId),
      ),
    ).toBe(1)

    // A resposta do gestor repetida (o mesmo aviso de novo, ou outro "ok") não reenvia.
    await m.gestorEscreve('GESTOR-2', 'ok')
    expect(m.paraOLead()).toHaveLength(1)
    expect(m.paraOGestor().at(-1)?.texto).toContain('Não há resposta esperando')
  })

  it('editar manda o texto do gestor; não descarta e nada sai', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')
    const [proposta] = await pendentes(cenario)
    await m.gestorEscreve(
      'GESTOR-1',
      `editar ${codigoDaAprovacao(proposta.id)}: Oi! Aqui é o Marcio, faço sites. Posso explicar?`,
    )
    expect(m.paraOLead().map((t) => t.texto)).toEqual([
      'Oi! Aqui é o Marcio, faço sites. Posso explicar?',
    ])

    const outro = await prepararCenario()
    const n = montar(outro, [responder(RESPOSTA)])
    await n.leadEscreve('LEAD-1', 'oi, quem é?')
    await n.gestorEscreve('GESTOR-1', 'não')
    expect(n.paraOLead()).toEqual([])
    expect(n.paraOGestor().at(-1)?.texto).toContain('Descartada')
  })

  it('a mensagem nova do lead troca a proposta velha, que não sai mais', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA), responder('Funciona assim: faço o site.')])
    await m.leadEscreve('LEAD-1', 'oi, quem é?', T0 + 60_000)
    const [velha] = await pendentes(cenario)
    await m.leadEscreve('LEAD-2', 'como funciona?', T0 + 120_000)
    const [nova] = await pendentes(cenario)
    expect(nova.id).not.toBe(velha.id)
    expect(
      (await repositorioDeAprovacao(cenario.d1, cenario.contaId).obter(velha.id))?.estado,
    ).toBe('expirada')
    await m.gestorEscreve('GESTOR-1', 'ok')
    expect(m.paraOLead().map((t) => t.texto)).toEqual(['Funciona assim: faço o site.'])
  })

  it('um aviso novo a cada 15 minutos de pendência, só entre 8h e 20h', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')
    const [proposta] = await pendentes(cenario)
    const avisadaEm = proposta.ultimoAvisoEm!

    await m.conversa.rotina!(m.contexto(avisadaEm + INTERVALO_DOS_AVISOS_MS - 60_000))
    expect(m.paraOGestor()).toHaveLength(1)
    await m.conversa.rotina!(m.contexto(avisadaEm + INTERVALO_DOS_AVISOS_MS))
    // Duas rodadas juntas: o lembrete sai uma vez.
    await m.conversa.rotina!(m.contexto(avisadaEm + INTERVALO_DOS_AVISOS_MS))
    expect(m.paraOGestor()).toHaveLength(2)
    expect(m.paraOGestor()[1].texto).toMatch(/^Lembrete:/)

    // Às 23h de Brasília (2h UTC do dia seguinte), nada.
    const noite = Date.UTC(2026, 10, 12, 2, 0, 0)
    await m.conversa.rotina!(m.contexto(noite))
    expect(m.paraOGestor()).toHaveLength(2)
    expect(m.paraOLead()).toEqual([])
  })

  it('pendente não passa ao usuário como resposta perdida', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')
    const { passarConversasSemResposta } = await import('../avisos/sem-resposta')
    await passarConversasSemResposta(m.contexto(T0 + 40 * 60_000))
    // A varredura olha todas as contas do banco do arquivo: conta só a deste cenário.
    expect(
      m.fila.filter((e) => e.tipo === 'passagem.pedida' && e.contaId === cenario.contaId),
    ).toEqual([])
    const conversa = await repositorioDeConversas(cenario.d1, cenario.contaId).obterPorContato({
      telefone: cenario.lead.telefone,
      jid: null,
    })
    expect(conversa?.precisaDoUsuario).toBeFalsy()
  })

  it('"liberar" solta o agente: a próxima resposta sai sem aprovação', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder('Funciona assim: faço o site.')])
    await m.gestorEscreve('GESTOR-1', 'liberar', T0 + 30_000)
    expect(m.paraOGestor().at(-1)?.texto).toContain('Agente liberado')
    await m.leadEscreve('LEAD-1', 'como funciona?')
    expect(m.paraOLead().map((t) => t.texto)).toEqual(['Funciona assim: faço o site.'])
  })

  it('mensagem do gestor que não é comando segue o caminho de sempre', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    await m.gestorEscreve('GESTOR-1', 'ok, te ligo depois')
    expect(m.provedor.textos).toEqual([])
    expect(COMANDO_DO_GESTOR).toBeTruthy()
  })

  it('com a aprovação desligada na plataforma, a resposta sai direto', async () => {
    const cenario = await prepararCenario(false)
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')
    expect(m.paraOLead().map((t) => t.texto)).toEqual([RESPOSTA])
    expect(await pendentes(cenario)).toEqual([])
  })
})
