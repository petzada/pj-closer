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
import { repositorioDaConfiguracaoDoAgente } from '../../../shared/db/repos/perfil/configuracao-do-agente'
import { repositorioDeBloqueios } from '../../../shared/db/repos/protecao/protecao'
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
import { FALA_FIXA_DE_PASSAGEM } from '../avisos/responder'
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

  const passagens: EventoDoMotor[] = []

  /**
   * Entrega tudo o que está na fila, cada evento duas vezes ("pelo menos uma vez"). Os pedidos de
   * passagem ficam guardados (o módulo de passagem não entra aqui). `pular`: eventos que ainda não
   * rodaram (o primeiro aviso da aprovação, a decisão sobre a mensagem nova).
   */
  async function drenar(agora: number, pular: readonly EventoDoMotor['tipo'][] = []) {
    while (fila.length) {
      const evento = fila.shift()!
      const modulo = evento.tipo.startsWith('aprovacao.') ? conversa : avisos
      if (evento.tipo.startsWith('passagem.')) {
        passagens.push(evento)
        continue
      }
      if (pular.includes(evento.tipo)) continue
      await modulo.evento!(evento, contexto(agora))
      await modulo.evento!(evento, contexto(agora))
    }
  }

  return {
    fila,
    passagens,
    provedor,
    modelo,
    conversa,
    contexto,
    paraOLead,
    paraOGestor,
    drenar,
    async leadEscreve(
      id: string,
      texto: string,
      agora = T0 + 60_000,
      pular: readonly EventoDoMotor['tipo'][] = [],
    ) {
      await receber(cenario.lead.telefone, id, texto, agora)
      await drenar(agora + 30_000, pular)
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
    // `aprovacao.respondida` foi entregue duas vezes: a reentrega, com a resposta já enviada, não
    // vira "não foi enviada" nem tira a conversa da conta das 20.
    expect(m.paraOGestor().filter((t) => t.texto.includes('não foi enviada'))).toEqual([])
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
      `editar ${codigoDaAprovacao(proposta.id)}: Oi! Aqui é o Fulano de Teste, faço sites. Posso explicar?`,
    )
    expect(m.paraOLead().map((t) => t.texto)).toEqual([
      'Oi! Aqui é o Fulano de Teste, faço sites. Posso explicar?',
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
    // O código da velha não acha nada; o da nova envia.
    await m.gestorEscreve('GESTOR-1', `ok ${codigoDaAprovacao(velha.id)}`)
    expect(m.paraOLead()).toEqual([])
    await m.gestorEscreve('GESTOR-2', `ok ${codigoDaAprovacao(nova.id)}`)
    expect(m.paraOLead().map((t) => t.texto)).toEqual(['Funciona assim: faço o site.'])
  })

  it('"ok" sem código não aprova a resposta que o gestor ainda não viu', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?', T0 + 60_000, ['aprovacao.pendente'])
    const [proposta] = await pendentes(cenario)
    expect(proposta.avisos).toBe(0)
    await m.gestorEscreve('GESTOR-1', 'ok')
    expect(m.paraOLead()).toEqual([])
    const codigo = codigoDaAprovacao(proposta.id)
    expect(m.paraOGestor().at(-1)?.texto).toContain(`ok ${codigo}`)
    await m.gestorEscreve('GESTOR-2', `ok ${codigo}`)
    expect(m.paraOLead().map((t) => t.texto)).toEqual([RESPOSTA])
  })

  it('com a aprovação desligada, "ok" e "liberar" do gestor não são comando', async () => {
    const cenario = await prepararCenario(false)
    const m = montar(cenario)
    await m.gestorEscreve('GESTOR-1', 'liberar')
    await m.gestorEscreve('GESTOR-2', 'ok')
    expect(m.provedor.textos).toEqual([])
    const situacao = await repositorioDeAprovacao(cenario.d1, cenario.contaId).situacao(
      vendedorPrincipalDa(cenario.contaId),
    )
    expect(situacao.liberadaEm).toBeNull()
  })

  it('passagem com a aprovação ligada: passa na hora, com a fala fixa no lugar da fala da IA', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [
      {
        json: {
          acao: 'passar_interesse',
          texto: 'Perfeito, vou preparar o orçamento com calma e te respondo por aqui.',
          resumo: 'Quer um orçamento.',
        },
      },
    ])
    await m.leadEscreve('LEAD-1', 'quero um orçamento')
    expect(m.passagens).toHaveLength(1)
    expect(m.passagens[0]).toMatchObject({ motivo: 'interesse', resumo: 'Quer um orçamento.' })
    expect(await pendentes(cenario)).toEqual([])
    const conversa = await repositorioDeConversas(cenario.d1, cenario.contaId).obterPorContato({
      telefone: cenario.lead.telefone,
      jid: null,
    })
    const mensagens = await repositorioDeConversas(cenario.d1, cenario.contaId).mensagensDaConversa(
      conversa!.id,
    )
    expect(mensagens.filter((x) => x.estado === 'pendente').map((x) => x.texto)).toEqual([
      FALA_FIXA_DE_PASSAGEM,
    ])
  })

  it('passagem sem fala com a aprovação ligada: a fala fixa fica gravada antes de passar', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [
      { json: { acao: 'passar_interesse', texto: '', resumo: 'Quer um orçamento.' } },
    ])
    await m.leadEscreve('LEAD-1', 'quero um orçamento')
    expect(m.passagens).toHaveLength(1)
    const conversa = await repositorioDeConversas(cenario.d1, cenario.contaId).obterPorContato({
      telefone: cenario.lead.telefone,
      jid: null,
    })
    const mensagens = await repositorioDeConversas(cenario.d1, cenario.contaId).mensagensDaConversa(
      conversa!.id,
    )
    expect(mensagens.filter((x) => x.estado === 'pendente').map((x) => x.texto)).toEqual([
      FALA_FIXA_DE_PASSAGEM,
    ])
  })

  it('"ok" sem código não aprova quando o lead escreveu depois do aviso', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')
    const [proposta] = await pendentes(cenario)
    expect(proposta.avisos).toBe(1)
    // A mensagem nova chegou; a decisão sobre ela ainda não rodou.
    await m.leadEscreve('LEAD-2', 'e quanto custa?', T0 + 3 * 60_000, ['conversa.responder'])
    await m.gestorEscreve('GESTOR-1', 'ok')
    expect(m.paraOLead()).toEqual([])
    expect(m.paraOGestor().at(-1)?.texto).toContain(`ok ${codigoDaAprovacao(proposta.id)}`)
    expect((await pendentes(cenario)).map((p) => p.id)).toEqual([proposta.id])
  })

  it('aprovada, mas a conversa mudou: nada sai ao lead e o gestor fica sabendo', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [responder(RESPOSTA)])
    await m.leadEscreve('LEAD-1', 'oi, quem é?')
    const [proposta] = await pendentes(cenario)
    await repositorioDeConversas(cenario.d1, cenario.contaId).passarAoUsuario(
      proposta.conversaId,
      'interesse',
      T0 + 2 * 60_000,
    )
    await m.gestorEscreve('GESTOR-1', `ok ${codigoDaAprovacao(proposta.id)}`)
    expect(m.paraOLead()).toEqual([])
    // Cada evento entregue duas vezes: o aviso sai uma vez só.
    expect(m.paraOGestor().filter((t) => t.texto.includes('não foi enviada'))).toHaveLength(1)
    expect(
      await repositorioDeAprovacao(cenario.d1, cenario.contaId).conversasAprovadas(
        vendedorPrincipalDa(cenario.contaId),
      ),
    ).toBe(0)
  })

  it('despedida aprovada não sai para número na lista global de bloqueios', async () => {
    const cenario = await prepararCenario()
    const despedida = 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.'
    const m = montar(cenario, [{ json: { acao: 'encerrar', texto: despedida, resumo: '' } }])
    // Recusa sem a frase de recusa explícita: sem bloqueio na hora, a despedida vai ao gestor.
    await m.leadEscreve('LEAD-1', 'agora não dá, obrigado')
    const [proposta] = await pendentes(cenario)
    expect(proposta?.textoProposto).toBe(despedida)
    // Antes da decisão, o contato pede para não receber mensagens (página de remoção).
    await repositorioDeBloqueios(cenario.d1).bloquear(
      cenario.lead.telefone,
      'pedido',
      null,
      T0 + 2 * 60_000,
    )
    await m.gestorEscreve('GESTOR-1', `ok ${codigoDaAprovacao(proposta.id)}`)
    expect(m.paraOLead()).toEqual([])
    expect(m.paraOGestor().at(-1)?.texto).toContain('não foi enviada')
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

describe('qualificação gravada na conversa (E5.1 com o repositório da S1)', () => {
  it('as respostas ficam na conversa e o lead qualificado ganha a data uma vez só', async () => {
    const cenario = await prepararCenario(false)
    const agente = vendedorPrincipalDa(cenario.contaId)
    await repositorioDaConfiguracaoDoAgente(cenario.d1, cenario.contaId, agente).salvarPerguntas(
      [
        { pergunta: 'Quantos funcionários vocês têm?', corte: null },
        { pergunta: 'Quem cuida do site hoje?', corte: null },
        { pergunta: 'Vocês vendem pela internet?', corte: null },
      ],
      T0,
    )
    const respostas = [
      { resposta: '12 funcionários', veredito: 'passou' },
      { resposta: 'ninguém', veredito: 'passou' },
      { resposta: 'não vendemos', veredito: 'passou' },
    ]
    const comQualificacao = (texto: string) => ({
      json: { acao: 'responder', texto, resumo: '', qualificacao: respostas },
    })
    const m = montar(cenario, [
      comQualificacao('Obrigado! Posso te mostrar como funciona?'),
      comQualificacao('Combinado, te explico.'),
    ])
    await m.leadEscreve('LEAD-1', 'somos 12 funcionários, ninguém cuida, não vendemos', T0 + 60_000)
    const ler = async () =>
      repositorioDeConversas(cenario.d1, cenario.contaId).obterPorContato({
        telefone: cenario.lead.telefone,
        jid: null,
      })
    const depois = await ler()
    expect(depois?.qualificacao?.map((r) => r.veredito)).toEqual(['passou', 'passou', 'passou'])
    // A decisão roda na entrega do evento (30 s depois da mensagem).
    expect(depois?.qualificadoEm).toBe(T0 + 90_000)

    await m.leadEscreve('LEAD-2', 'pode explicar', T0 + 5 * 60_000)
    expect((await ler())?.qualificadoEm).toBe(T0 + 90_000)
  })
})
