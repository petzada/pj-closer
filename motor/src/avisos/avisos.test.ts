// Fluxo do módulo de avisos com provedor, IA, transcrição e fila simulados (nenhuma API real).
import type { Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  modeloSimulado,
  type RespostaSimulada,
} from '../../../shared/agente/testes/modelo-simulado'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { ErroDoProvedor } from '../../../shared/contratos/whatsapp'
import { repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { daConta, global } from '../../../shared/db/dono'
import {
  assinaturas,
  avisosRecebidos,
  conexoes,
  contas,
  conversas as tabelaDeConversas,
  eventosDeSaude,
  filaDeEnvio,
  reservas,
} from '../../../shared/db/esquema'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeConversas, type Conversa } from '../../../shared/db/repos/conversas/conversas'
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
import {
  repositorioDeBloqueios,
  telefoneDeComparacao,
} from '../../../shared/db/repos/protecao/protecao'
import { ATRASO_MAXIMO_DA_RESPOSTA_S, ATRASO_MINIMO_DA_RESPOSTA_S } from '../../../shared/regras'
import { normalizarAviso } from '../../../shared/whatsapp'
import type { Ambiente } from '../ambiente'
import type { ContextoDoMotor } from '../modulo'
import { REPUBLICAR_APOS_MS } from './conferencia'
import { ATRASO_DO_ECO_S, TAMANHO_MAXIMO_DO_AVISO } from './entrada'
import { criarModuloDePassagem } from '../passagem'
import { tratarPassagemPedida } from '../passagem/passagem'
import { gerarAvisoDePassagem } from '../../../shared/agente/aviso-de-passagem'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { repositorioDePassagens } from '../../../shared/db/repos/passagens/passagens'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import type { EventoDoTipo } from '../../../shared/contratos/eventos'
import {
  ESPERA_DAS_NOVAS_ENTREGAS_S,
  JANELA_SEM_RESPOSTA_MS,
  LIMITE_DE_PASSAGENS_POR_CONTA_POR_DIA,
  passarConversasSemResposta,
  PRAZO_SEM_RESPOSTA_MS,
} from './sem-resposta'
import type { DependenciasDosAvisos } from './dependencias'
import { criarModuloDeAvisos, responderAposDevolucao } from './index'
import { IGNORADO_NUMERO_DE_VENDEDOR, IGNORADO_QUEDA_FORA_DE_ORDEM } from './processar'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { conectarVendedor, criarAdicional } from '../../../shared/vendedores/testes/apoio'

interface Publicado {
  evento: EventoDoMotor
  delaySeconds?: number
}

const DIA_EM_MS = 24 * 60 * 60 * 1000

/** A conta assina e paga em `T0` (assinatura ativa por um mês). */
async function assinar(cenario: Cenario): Promise<void> {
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
}

/** O cenário padrão dos testes: conta pronta e com a assinatura paga. */
async function prepararCenario(): Promise<Cenario> {
  const cenario = await prepararCenarioSemAssinatura()
  await assinar(cenario)
  return cenario
}

const responder = (texto: string) => ({ json: { acao: 'responder', texto, resumo: '' } })

/** Monta o módulo com tudo simulado e um "motor" que drena a fila na mão. */
function montar(cenario: Cenario, respostas: RespostaSimulada[] = []) {
  const fila: Publicado[] = []
  const outros: Publicado[] = []
  const filaSimulada = {
    async send(evento: EventoDoMotor, opcoes?: { delaySeconds?: number }) {
      fila.push({ evento, delaySeconds: opcoes?.delaySeconds })
    },
    async sendBatch() {
      throw new Error('não usado')
    },
  }
  const ambiente = {
    ...env,
    FILA_AVISOS: filaSimulada as unknown as Queue<EventoDoMotor>,
  } as Ambiente
  const provedor = provedorSimulado()
  const modelo = modeloSimulado(respostas)
  const transcricoes: number[] = []
  let textoTranscrito = 'quanto custa um site?'
  const deps: DependenciasDosAvisos = {
    provedor: () => provedor,
    modelo: () => modelo,
    async transcrever(_ambiente, audio) {
      transcricoes.push(audio.bytes.byteLength)
      return textoTranscrito
    },
    aleatorio: () => 0.5,
  }
  const modulo = criarModuloDeAvisos(deps)
  const contexto = (agora: number): ContextoDoMotor => ({
    ambiente,
    execucao: createExecutionContext(),
    agora,
  })
  const repo = repositorioDeConversas(cenario.d1, cenario.contaId)

  return {
    fila,
    outros,
    provedor,
    modelo,
    transcricoes,
    repo,
    modulo,
    deps,
    contexto,
    transcreverComo(texto: string) {
      textoTranscrito = texto
    },
    async receber(corpo: unknown, agora = T0 + 60_000) {
      const resposta = await modulo.aviso!(
        'whatsmiau',
        new Request('https://motor.teste/avisos/whatsmiau/segredo', {
          method: 'POST',
          body: JSON.stringify(corpo),
        }),
        contexto(agora),
      )
      expect(resposta.status).toBe(200)
      return resposta.json() as Promise<{ avisos: number; novos: number }>
    },
    async tratar(evento: EventoDoMotor, agora = T0 + 120_000) {
      await modulo.evento!(evento, contexto(agora))
    },
    /** Entrega tudo o que está na fila ao módulo, na ordem; o que é de outro módulo fica guardado. */
    async drenar(agora = T0 + 120_000) {
      while (fila.length) {
        const item = fila.shift()!
        if (item.evento.tipo === 'aviso.recebido' || item.evento.tipo === 'conversa.responder')
          await modulo.evento!(item.evento, contexto(agora))
        else outros.push(item)
      }
    },
  }
}

const doLead = (
  cenario: Cenario,
  id: string,
  conteudo: Record<string, unknown>,
  horario = T0 + 60_000,
) =>
  avisoDeMensagem({
    instancia: cenario.instancia,
    id,
    remoteJid: jidDe(cenario.lead.telefone),
    conteudo,
    horario,
  })

/** A conexão ativa do vendedor principal da conta. */
const conexaoAtiva = (cenario: Cenario) =>
  repositorioDeConexoes(
    cenario.d1,
    cenario.contaId,
    vendedorPrincipalDa(cenario.contaId),
  ).obterAtiva()

const ultimaConversa = async (cenario: Cenario): Promise<Conversa> =>
  (await repositorioDeConversas(cenario.d1, cenario.contaId).obterPorContato({
    telefone: cenario.lead.telefone,
    jid: null,
  }))!

describe('entrada: nenhum aviso perdido nem duplicado', () => {
  it('aviso repetido grava uma vez e não é processado de novo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
    const corpo = doLead(cenario, 'LEAD-1', { conversation: 'oi, quem é?' })

    expect(await m.receber(corpo)).toEqual({ ok: true, avisos: 1, novos: 1 })
    expect(await m.receber(corpo)).toMatchObject({ novos: 0 })
    expect(m.fila).toHaveLength(1)
    // a fila entrega o mesmo evento duas vezes
    m.fila.push({ ...m.fila[0] })
    await m.drenar()

    const mensagens = await m.repo.mensagensDaConversa((await ultimaConversa(cenario)).id)
    expect(mensagens.filter((x) => x.autor === 'lead')).toHaveLength(1)
    expect(m.provedor.textos).toHaveLength(1)
  })

  it('corpo acima do teto é recusado (413) sem gravar nada; no limite, entra', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario)
    // Em pedaços e sem `content-length`: o teto vale na leitura, não só no cabeçalho declarado.
    const enviar = (corpo: string) => {
      const bytes = new TextEncoder().encode(corpo)
      let posicao = 0
      const fluxo = new ReadableStream<Uint8Array>({
        pull(controle) {
          if (posicao >= bytes.byteLength) return controle.close()
          controle.enqueue(bytes.slice(posicao, (posicao += 64 * 1024)))
        },
      })
      return m.modulo.aviso!(
        'whatsmiau',
        new Request('https://motor.teste/avisos/whatsmiau/segredo', {
          method: 'POST',
          body: fluxo,
        }),
        m.contexto(T0 + 60_000),
      )
    }
    const base = JSON.stringify(doLead(cenario, 'LEAD-1', { conversation: '' }))
    const comTamanho = (bytes: number) =>
      base.replace(
        '"conversation":""',
        `"conversation":"${'a'.repeat(bytes - new TextEncoder().encode(base).byteLength)}"`,
      )

    const acima = await enviar(comTamanho(TAMANHO_MAXIMO_DO_AVISO + 1))
    expect(acima.status).toBe(413)
    expect(
      await global(cenario.d1).selecionar(
        avisosRecebidos,
        eq(avisosRecebidos.instancia, cenario.instancia),
      ),
    ).toHaveLength(0)
    expect(m.fila).toHaveLength(0)

    const noLimite = await enviar(comTamanho(TAMANHO_MAXIMO_DO_AVISO))
    expect(noLimite.status).toBe(200)
    expect(m.fila).toHaveLength(1)
  })

  it('agenda a resposta com atraso curto e aleatório e mostra "digitando" antes', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
    await m.receber(doLead(cenario, 'LEAD-1', { conversation: 'oi' }))
    await m.tratar(m.fila.shift()!.evento)

    const [agendado] = m.fila
    expect(agendado.evento).toMatchObject({ tipo: 'conversa.responder' })
    expect(agendado.delaySeconds).toBeGreaterThanOrEqual(ATRASO_MINIMO_DA_RESPOSTA_S)
    expect(agendado.delaySeconds).toBeLessThanOrEqual(ATRASO_MAXIMO_DA_RESPOSTA_S)

    await m.drenar()
    expect(m.provedor.presencas).toHaveLength(1)
    expect(m.provedor.presencas[0].presenca).toBe('digitando')
    expect(m.provedor.presencas[0].duracaoMs).toBeLessThanOrEqual(3_500)
    expect(m.provedor.textos).toEqual([
      {
        instancia: cenario.instancia,
        para: { telefone: cenario.lead.telefone },
        texto: 'Oi! Posso te contar como funciona?',
      },
    ])
    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({ mensagensDoBot: 2, estagio: 'respondeu' })
    const resposta = await m.repo.mensagemPeloIdProvedor('ENVIADA-1')
    expect(resposta).toMatchObject({ autor: 'bot', estado: 'enviada', iniciadaPeloBot: false })
  })

  it('lead que responde no mesmo segundo do envio do bot fica por último e recebe resposta', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [responder('Claro, te explico!')])
    // o bot envia em X.700; o WhatsApp informa a resposta do lead em segundos inteiros (X.000)
    const X = T0 + 60_000
    await m.repo.registrarEnvioDoBot(
      conversa.id,
      { texto: 'Posso te mostrar um exemplo?', idProvedor: 'BOT-X', iniciadaPeloBot: false },
      X + 700,
    )
    await m.receber(doLead(cenario, 'LEAD-X', { conversation: 'pode sim' }, X), X + 900)
    await m.drenar(X + 120_000)

    const depois = await ultimaConversa(cenario)
    const textos = (await m.repo.mensagensDaConversa(depois.id)).map((x) => x.texto)
    expect(textos.slice(-3)).toEqual([
      'Posso te mostrar um exemplo?',
      'pode sim',
      'Claro, te explico!',
    ])
    expect(m.provedor.textos.map((t) => t.texto)).toEqual(['Claro, te explico!'])
    expect(await m.repo.mensagemPeloIdProvedor('BOT-X')).toMatchObject({ horarioProvedor: X })
  })

  it('avisos fora de ordem: a última mensagem é a mais nova, e só ela gera resposta', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Claro, te explico!')])
    await m.receber(doLead(cenario, 'NOVA', { conversation: 'pode explicar?' }, T0 + 120_000))
    await m.receber(doLead(cenario, 'VELHA', { conversation: 'oi' }, T0 + 60_000))
    await m.drenar(T0 + 200_000)

    const conversa = await ultimaConversa(cenario)
    const mensagens = await m.repo.mensagensDaConversa(conversa.id)
    expect(mensagens.map((x) => x.texto)).toEqual([
      expect.stringContaining('assistente'),
      'oi',
      'pode explicar?',
      'Claro, te explico!',
    ])
    expect(m.provedor.textos).toHaveLength(1)
    expect(m.modelo.pedidos).toHaveLength(1)
    expect(conversa.respondeuEm).toBe(T0 + 60_000)
  })

  it.each(['conectada', 'conectando', 'desconectada'] as const)(
    'confere queda sem motivo quando o provedor responde %s',
    async (estado) => {
      const cenario = await prepararCenario()
      const m = montar(cenario)
      m.provedor.estadoDaConexao = async () => ({ estado, numero: null })
      await m.receber({
        event: 'connection.update',
        instance: cenario.instancia,
        date_time: '2026-11-11T15:00:00.000Z',
        data: { state: 'close' },
      })
      await m.drenar()
      const conexao = await conexaoAtiva(cenario)
      expect(conexao?.estado).toBe(estado === 'desconectada' ? 'desconectada' : 'conectada')
      expect(m.outros).toHaveLength(estado === 'desconectada' ? 1 : 0)
    },
  )

  it('aviso de conexão atualiza a conexão e publica a mudança para o monitor de saúde', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    await m.receber({
      event: 'connection.update',
      instance: cenario.instancia,
      date_time: '2026-11-11T15:00:00.000Z',
      data: { state: 'close', statusReason: 401 },
    })
    await m.drenar()
    const conexao = await conexaoAtiva(cenario)
    expect(conexao?.estado).toBe('desconectada')
    expect(m.outros.map((x) => x.evento)).toEqual([
      {
        tipo: 'conexao.mudou',
        contaId: cenario.contaId,
        conexaoId: conexao!.id,
        estado: 'desconectada',
        motivo: expect.stringContaining('401'),
      },
    ])
  })
})

describe('aviso de queda fora de ordem (#146)', () => {
  const aviso = (cenario: Cenario, state: 'open' | 'close', quando: string) => ({
    event: 'connection.update',
    instance: cenario.instancia,
    date_time: quando,
    data: { state, statusReason: state === 'open' ? 200 : 428 },
  })
  const estadosPublicados = (m: ReturnType<typeof montar>) =>
    m.outros.map((x) => x.evento).flatMap((e) => (e.tipo === 'conexao.mudou' ? [e.estado] : []))

  it('queda mais antiga que a última reconexão é ignorada: a conexão segue conectada', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    await m.receber(aviso(cenario, 'open', '2026-11-11T12:00:00.000Z'))
    await m.drenar()
    // A queda das 11:59 chega depois da reconexão das 12:00.
    const atrasada = aviso(cenario, 'close', '2026-11-11T11:59:00.000Z')
    await m.receber(atrasada)
    await m.drenar()

    const conexao = await conexaoAtiva(cenario)
    expect(conexao).toMatchObject({ estado: 'conectada', desconectadaEm: null })
    expect(conexao!.reconectadaEm).toBe(Date.parse('2026-11-11T12:00:00.000Z'))
    expect(estadosPublicados(m)).toEqual(['conectada'])
    const [normalizado] = normalizarAviso(atrasada)
    const [linha] = await global(cenario.d1).selecionar(
      avisosRecebidos,
      eq(avisosRecebidos.idNoProvedor, normalizado!.idUnico),
    )
    expect(linha).toMatchObject({
      estado: 'ignorado',
      erro: IGNORADO_QUEDA_FORA_DE_ORDEM,
    })
  })

  it('queda mais nova que a última reconexão continua valendo', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    await m.receber(aviso(cenario, 'open', '2026-11-11T12:00:00.000Z'))
    await m.drenar()
    await m.receber(aviso(cenario, 'close', '2026-11-11T12:05:00.000Z'))
    await m.drenar()

    const conexao = await conexaoAtiva(cenario)
    expect(conexao?.estado).toBe('desconectada')
    expect(estadosPublicados(m)).toEqual(['conectada', 'desconectada'])
  })

  it('conexão sem reconexão registrada: a queda vale como antes', async () => {
    const cenario = await prepararCenario()
    // Conexão gravada antes da coluna existir.
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { reconectadaEm: null })
    const m = montar(cenario)
    await m.receber(aviso(cenario, 'close', '2026-11-01T10:00:00.000Z'))
    await m.drenar()

    const conexao = await conexaoAtiva(cenario)
    expect(conexao?.estado).toBe('desconectada')
    expect(estadosPublicados(m)).toEqual(['desconectada'])
  })
})

describe('conferência dos avisos parados', () => {
  it('publica de novo o aviso gravado que nunca chegou à fila, e só ele', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    // O aviso parado chega depois da resposta ao outro: ele também é respondido.
    const m = montar(cenario, [
      responder('Tudo bem! E com você?'),
      responder('Aqui é a Ana, tudo bem?'),
    ])
    // pedido cancelado pelo provedor: a linha foi gravada, a publicação não aconteceu
    const repo = repositorioDeAvisos(cenario.d1)
    const corpo = normalizarAviso(doLead(cenario, 'PARADO-1', { conversation: 'oi, quem é?' }))[0]
    const parado = await repo.registrar(
      {
        provedor: 'whatsmiau',
        idNoProvedor: corpo.idUnico,
        instancia: corpo.instancia,
        tipo: corpo.tipo,
        corpo,
      },
      T0 + 60_000,
    )
    // e um aviso que seguiu o caminho normal
    await m.receber(doLead(cenario, 'NORMAL-1', { conversation: 'tudo bem?' }), T0 + 60_000)
    await m.drenar()
    expect(m.fila).toHaveLength(0)

    // O banco de teste é compartilhado: olha só para os avisos deste teste.
    const republicados = () =>
      m.fila.flatMap((x) => (x.evento.tipo === 'aviso.recebido' ? [x.evento.avisoId] : []))
    // registrar de novo o que já foi processado só devolve a linha que existe
    const avisoNormal = normalizarAviso(
      doLead(cenario, 'NORMAL-1', { conversation: 'tudo bem?' }),
    )[0]
    const normal = await repo.registrar(
      {
        provedor: 'whatsmiau',
        idNoProvedor: avisoNormal.idUnico,
        instancia: avisoNormal.instancia,
        tipo: avisoNormal.tipo,
        corpo: avisoNormal,
      },
      T0 + 60_000,
    )
    expect(normal).toMatchObject({ novo: false, publicar: false })
    // aviso de pagamento parado não é da conferência do WhatsApp
    const pagamento = await repo.registrar(
      {
        provedor: 'woovi',
        idNoProvedor: `parado-${cenario.contaId}`,
        instancia: null,
        tipo: 'pagamento',
        corpo: {},
      },
      T0 + 60_000,
    )

    // antes do prazo ninguém é republicado
    await m.modulo.rotina!(m.contexto(T0 + 60_000 + REPUBLICAR_APOS_MS - 1))
    expect(republicados()).not.toContain(parado.id)
    m.fila.length = 0

    await m.modulo.rotina!(m.contexto(T0 + 60_000 + REPUBLICAR_APOS_MS))
    expect(republicados()).toContain(parado.id)
    expect(republicados()).not.toContain(normal.id)
    expect(republicados()).not.toContain(pagamento.id)
    m.fila.splice(0, m.fila.length, { evento: { tipo: 'aviso.recebido', avisoId: parado.id } })
    await m.drenar(T0 + 60_000 + REPUBLICAR_APOS_MS)
    expect((await repo.obter(parado.id))?.estado).toBe('processado')

    // processado, não volta mais
    m.fila.length = 0
    await m.modulo.rotina!(m.contexto(T0 + 60_000 + 2 * REPUBLICAR_APOS_MS))
    expect(republicados()).not.toContain(parado.id)
  })
})

describe('número conectado e WhatsApp pessoal (TS6)', () => {
  /** Aviso `connection.update` no formato real do WhatsMiau (`state: open`, `wuid` com o JID). */
  const aberta = (cenario: Cenario, wuid: string, quando = '2026-11-11T15:00:00.000Z') => ({
    event: 'connection.update',
    instance: cenario.instancia,
    date_time: quando,
    data: { instance: cenario.instancia, state: 'open', statusReason: 200, wuid },
  })

  function removidas(m: ReturnType<typeof montar>): string[] {
    const lista: string[] = []
    m.provedor.removerConexao = async (instancia) => {
      lista.push(instancia)
    }
    return lista
  }

  /** Conexão "conectada" sem número gravado (o caso de quem conectou antes do número vir no aviso). */
  async function semNumero(cenario: Cenario) {
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { numero: null })
  }

  it('o aviso "open" grava o número do wuid e publica a conexão para o monitor de saúde', async () => {
    const cenario = await prepararCenario()
    await semNumero(cenario)
    const m = montar(cenario)
    const removidasNoProvedor = removidas(m)
    const chip = celularNovo()
    await m.receber(aberta(cenario, `${chip}:7@s.whatsapp.net`))
    await m.drenar()

    const conexao = await conexaoAtiva(cenario)
    expect(conexao).toMatchObject({ estado: 'conectada', numero: chip })
    expect(m.outros.map((x) => x.evento)).toEqual([
      expect.objectContaining({ tipo: 'conexao.mudou', estado: 'conectada' }),
    ])
    expect(removidasNoProvedor).toEqual([])
  })

  it('o aviso "open" com o WhatsApp pessoal conecta normalmente (número único)', async () => {
    const cenario = await prepararCenario()
    await semNumero(cenario)
    const m = montar(cenario)
    const removidasNoProvedor = removidas(m)
    await m.receber(aberta(cenario, `${cenario.pessoal}@s.whatsapp.net`))
    await m.drenar()

    expect(await conexaoAtiva(cenario)).toMatchObject({
      estado: 'conectada',
      numero: cenario.pessoal,
    })
    expect(removidasNoProvedor).toEqual([])
    expect(m.outros.map((x) => x.evento)).toEqual([
      expect.objectContaining({ tipo: 'conexao.mudou', estado: 'conectada' }),
    ])
  })

  it('número ainda desconhecido não bloqueia nada: o bot responde normalmente', async () => {
    const cenario = await prepararCenario()
    await semNumero(cenario)
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
    const removidasNoProvedor = removidas(m)
    await m.receber(doLead(cenario, 'LEAD-1', { conversation: 'oi' }))
    await m.drenar()
    expect(m.provedor.textos).toHaveLength(1)
    expect(removidasNoProvedor).toEqual([])
    expect(await conexaoAtiva(cenario)).toMatchObject({
      estado: 'conectada',
      numero: null,
    })
  })

  it('número pessoal conectado: o bot responde normalmente, sem desfazer a conexão', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { numero: cenario.pessoal })
    const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
    const removidasNoProvedor = removidas(m)
    await m.receber(doLead(cenario, 'LEAD-1', { conversation: 'oi' }))
    await m.drenar()

    expect(m.provedor.textos).toHaveLength(1)
    expect(removidasNoProvedor).toEqual([])
    expect(await conexaoAtiva(cenario)).toMatchObject({
      estado: 'conectada',
      numero: cenario.pessoal,
    })
  })
})

describe('roteamento', () => {
  it('quem nenhuma campanha abordou é ignorado: nada é gravado nem respondido', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    const estranho = celularNovo()
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'EST-1',
        remoteJid: jidDe(estranho),
        conteudo: { conversation: 'vocês fazem bolo?' },
      }),
    )
    await m.drenar()
    expect(await m.repo.naoAbordados()).toEqual([])
    expect(m.fila).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
  })

  it('conversa do usuário pelo celular com quem nenhuma campanha abordou também fica de fora', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'PESSOAL-1',
        remoteJid: jidDe(celularNovo()),
        fromMe: true,
        conteudo: { conversation: 'mãe, chego às 8' },
      }),
    )
    await m.drenar()
    expect(await m.repo.naoAbordados()).toEqual([])
    expect(await m.repo.mensagemPeloIdProvedor('PESSOAL-1')).toBeNull()
  })

  describe('conversa pessoal não fica guardada no aviso', () => {
    /** A linha gravada na entrada para este aviso (o banco de teste é compartilhado). */
    async function linhaDoAviso(cenario: Cenario, corpo: unknown) {
      const repo = repositorioDeAvisos(cenario.d1)
      const [aviso] = normalizarAviso(corpo)
      const { id, novo } = await repo.registrar(
        {
          provedor: 'whatsmiau',
          idNoProvedor: aviso.idUnico,
          instancia: aviso.instancia,
          tipo: aviso.tipo,
          corpo: aviso,
        },
        T0 + 61_000,
      )
      expect(novo).toBe(false)
      return (await repo.obter(id))!
    }

    it('mensagem de quem nenhuma campanha abordou: o corpo sai ao ignorar e a linha fica', async () => {
      const cenario = await prepararCenario()
      const m = montar(cenario)
      const estranho = celularNovo()
      const corpo = avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'PRIVADA-1',
        remoteJid: jidDe(estranho),
        conteudo: { conversation: 'resultado do exame saiu' },
      })
      await m.receber(corpo)
      // parado na fila, o aviso ainda tem o corpo: é dele que o processamento precisa
      expect(JSON.stringify((await linhaDoAviso(cenario, corpo)).corpo)).toContain('exame')
      await m.drenar()

      const linha = await linhaDoAviso(cenario, corpo)
      expect(linha).toMatchObject({
        estado: 'ignorado',
        erro: 'contato que nenhuma campanha abordou',
        tipo: 'mensagem_recebida',
        corpo: { tipo: 'mensagem_recebida' },
      })
      const guardado = JSON.stringify(linha)
      expect(guardado).not.toContain('exame')
      expect(guardado).not.toContain(estranho)
      expect(guardado).not.toContain('Zé')
      // o reenvio do provedor continua sendo só duplicado
      expect(await m.receber(corpo)).toMatchObject({ novos: 0 })
      expect(m.fila).toHaveLength(0)
    })

    it('mensagem do usuário pelo celular para um contato pessoal: o corpo também sai', async () => {
      const cenario = await prepararCenario()
      const m = montar(cenario)
      const contato = celularNovo()
      const corpo = avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'PRIVADA-2',
        remoteJid: jidDe(contato),
        fromMe: true,
        conteudo: { conversation: 'mãe, chego às 8' },
      })
      await m.receber(corpo)
      await m.drenar()
      const linha = await linhaDoAviso(cenario, corpo)
      expect(linha).toMatchObject({
        estado: 'ignorado',
        erro: 'conversa fora das campanhas',
        corpo: { tipo: 'mensagem_enviada' },
      })
      expect(JSON.stringify(linha)).not.toContain(contato)
    })

    it('contato só com o código opaco: fica o sinal "(lid)", sem o código', async () => {
      const cenario = await prepararCenario()
      const m = montar(cenario)
      const corpo = avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'PRIVADA-LID',
        remoteJid: '998877665544332@lid',
        conteudo: { conversation: 'oi, sumido' },
      })
      await m.receber(corpo)
      await m.drenar()
      const linha = await linhaDoAviso(cenario, corpo)
      expect(linha).toMatchObject({
        estado: 'ignorado',
        erro: 'contato que nenhuma campanha abordou (lid)',
        corpo: { tipo: 'mensagem_recebida' },
      })
      expect(JSON.stringify(linha)).not.toContain('998877665544332')
    })

    it('conversa com o WhatsApp pessoal cadastrado: o corpo sai', async () => {
      const cenario = await prepararCenario()
      const m = montar(cenario)
      const corpo = avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'PRIVADA-3',
        remoteJid: jidDe(cenario.pessoal),
        conteudo: { conversation: 'lembrete para mim' },
      })
      await m.receber(corpo)
      await m.drenar()
      expect(await linhaDoAviso(cenario, corpo)).toMatchObject({
        estado: 'ignorado',
        erro: 'WhatsApp pessoal do usuário',
        corpo: { tipo: 'mensagem_recebida' },
      })
    })

    it('mensagem do lead da campanha continua com o corpo (aviso processado)', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [responder('Oi!')])
      const corpo = doLead(cenario, 'DO-FUNIL-1', { conversation: 'quero saber mais' })
      await m.receber(corpo)
      await m.drenar()
      const linha = await linhaDoAviso(cenario, corpo)
      expect(linha.estado).toBe('processado')
      expect(JSON.stringify(linha.corpo)).toContain('quero saber mais')
    })
  })

  it('mensagens de e para o WhatsApp pessoal do usuário são ignoradas', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    for (const fromMe of [false, true])
      await m.receber(
        avisoDeMensagem({
          instancia: cenario.instancia,
          id: `PESSOAL-${fromMe}`,
          remoteJid: jidDe(cenario.pessoal),
          fromMe,
          conteudo: { conversation: 'teste' },
        }),
      )
    await m.drenar(T0 + 300_000)
    expect(await m.repo.listar()).toEqual([])
    expect(m.provedor.textos).toHaveLength(0)
  })

  describe('conversa consigo mesmo (sincronização do aparelho ao conectar)', () => {
    const numeroConectado = async (cenario: Cenario) => (await conexaoAtiva(cenario))!.numero!

    /** Formato visto em produção: fromMe, remoteJid = o próprio número, sem conteúdo. */
    const sincronizacao = (cenario: Cenario, id: string, remoteJid: string, extra = {}) => ({
      ...avisoDeMensagem({
        instancia: cenario.instancia,
        id,
        remoteJid,
        fromMe: true,
        conteudo: { messageContextInfo: { deviceListMetadata: {} } },
        extra: { messageType: 'unknown', status: 'SERVER_ACK' },
      }),
      ...extra,
    })

    it('as 6 mensagens "[unknown]" para o próprio número não gravam nada', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario)
      const proprio = await numeroConectado(cenario)
      for (let i = 1; i <= 6; i += 1) {
        const resultado = await m.receber(
          sincronizacao(cenario, `SYNC-${i}`, jidDe(proprio), { sender: jidDe(proprio) }),
          T0 + i * 1_000,
        )
        expect(resultado).toMatchObject({ avisos: 0, novos: 0 })
      }
      await m.drenar()
      expect((await m.repo.listar()).map((c) => c.telefone)).toEqual([
        telefoneDeComparacao(cenario.lead.telefone),
      ])
      expect((await ultimaConversa(cenario)).falando).toBe('bot')
    })

    it('com conteúdo e sem sender no aviso, o motor ignora pelo número conectado (com e sem o 9)', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario)
      const proprio = await numeroConectado(cenario)
      const semNono = `${proprio.slice(0, 4)}${proprio.slice(5)}`
      for (const [id, jid, fromMe] of [
        ['PROPRIO-1', jidDe(proprio), true],
        ['PROPRIO-2', `${semNono}:3@s.whatsapp.net`, true],
        ['PROPRIO-3', '555@lid', false],
      ] as const)
        await m.receber(
          avisoDeMensagem({
            instancia: cenario.instancia,
            id,
            remoteJid: jid,
            fromMe,
            chave: jid.endsWith('@lid') ? { remoteJidAlt: jidDe(proprio) } : {},
            conteudo: { conversation: 'nota para mim' },
          }),
        )
      await m.drenar(T0 + 300_000)
      expect((await m.repo.listar()).map((c) => c.telefone)).toEqual([
        telefoneDeComparacao(cenario.lead.telefone),
      ])
      expect((await ultimaConversa(cenario)).falando).toBe('bot')
      expect(m.fila).toHaveLength(0)
    })

    it('mensagem do usuário pelo aparelho para um lead e mensagem do lead continuam valendo', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
      const proprio = await numeroConectado(cenario)
      await m.receber({
        ...avisoDeMensagem({
          instancia: cenario.instancia,
          id: 'HUMANA-1',
          remoteJid: jidDe(cenario.lead.telefone),
          fromMe: true,
          conteudo: { conversation: 'Oi Zé, aqui é o Marcio' },
        }),
        sender: jidDe(proprio),
      })
      await m.receber({
        ...doLead(cenario, 'LEAD-1', { conversation: 'oi Marcio' }, T0 + 200_000),
        sender: jidDe(proprio),
      })
      await m.drenar(T0 + 300_000)
      const conversa = await ultimaConversa(cenario)
      expect(conversa.falando).toBe('usuario')
      const autores = (await m.repo.mensagensDaConversa(conversa.id)).map((x) => x.autor)
      expect(autores).toEqual(['bot', 'usuario_aparelho', 'lead'])
    })
  })

  it('instância desconhecida é ignorada sem erro', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario)
    await m.receber(
      avisoDeMensagem({ instancia: 'nao-existe', id: 'X', remoteJid: jidDe(celularNovo()) }),
    )
    await expect(m.drenar()).resolves.toBeUndefined()
  })

  it('@lid: acha a conversa pelo jid guardado; sem correlação, é ignorado', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Que bom!'), responder('Combinado!')])
    const lid = '123456789012345@lid'
    // primeira resposta: código opaco com o telefone no campo alternativo
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'LID-1',
        remoteJid: lid,
        chave: { senderPn: jidDe(cenario.lead.telefone) },
        conteudo: { conversation: 'oi' },
      }),
    )
    await m.drenar()
    // depois, só o código opaco
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'LID-2',
        remoteJid: lid,
        conteudo: { conversation: 'pode mandar' },
        horario: T0 + 180_000,
      }),
      T0 + 180_000,
    )
    await m.drenar(T0 + 240_000)
    const conversa = await ultimaConversa(cenario)
    expect(conversa.jid).toBe(lid)
    expect(
      (await m.repo.mensagensDaConversa(conversa.id)).filter((x) => x.autor === 'lead'),
    ).toHaveLength(2)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual(['Que bom!', 'Combinado!'])

    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'LID-3',
        remoteJid: '999999999999999@lid',
        conteudo: { conversation: 'oi?' },
      }),
    )
    await m.drenar()
    expect(await m.repo.naoAbordados()).toEqual([])
    expect(m.provedor.textos).toHaveLength(2)
  })
})

describe('mensagem enviada pelo aparelho', () => {
  it('eco do que o bot enviou não cala o bot; mensagem humana cala', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario, 'ABORDAGEM-ECO')
    const m = montar(cenario)
    const eco = await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'ABORDAGEM-ECO',
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: 'qualquer' },
      }),
    )
    expect(eco.novos).toBe(1)
    expect(m.fila[0].delaySeconds).toBe(ATRASO_DO_ECO_S)
    await m.drenar()
    expect((await ultimaConversa(cenario)).falando).toBe('bot')

    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'HUMANA-1',
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: 'Oi Zé, aqui é o Marcio mesmo' },
      }),
    )
    await m.drenar()
    const calada = await ultimaConversa(cenario)
    expect(calada.falando).toBe('usuario')
    expect(await m.repo.mensagemPeloIdProvedor('HUMANA-1')).toMatchObject({
      autor: 'usuario_aparelho',
    })

    // o lead responde: grava, avança o funil, mas o bot não responde
    await m.receber(doLead(cenario, 'LEAD-1', { conversation: 'ah, oi Marcio' }, T0 + 200_000))
    await m.drenar()
    expect(m.fila).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
    expect((await ultimaConversa(cenario)).estagio).toBe('respondeu')
  })

  it('mensagem humana pausa o bot por 24 horas; depois, a mensagem do lead traz o bot de volta', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario, 'ABORDAGEM-PAUSA')
    const m = montar(cenario, [responder('Que bom! Posso te mandar dois exemplos?')])
    const quando = T0 + 120_000
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'HUMANA-PAUSA',
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: 'Oi, aqui é o Marcio! Fecho por R$ 1.200.' },
      }),
    )
    await m.drenar(quando)
    expect(await ultimaConversa(cenario)).toMatchObject({
      falando: 'usuario',
      pausadoAte: quando + DIA_EM_MS,
    })

    // Dentro das 24 horas: o lead escreve e o bot continua quieto.
    const antes = quando + DIA_EM_MS - 60_000
    await m.receber(doLead(cenario, 'LEAD-PAUSA-1', { conversation: 'deixa eu ver' }, antes), antes)
    await m.drenar(antes)
    expect(m.provedor.textos).toHaveLength(0)
    expect((await ultimaConversa(cenario)).falando).toBe('usuario')

    // Passou o prazo: a próxima mensagem do lead devolve a conversa ao bot, que responde.
    const depois = quando + DIA_EM_MS + 60_000
    await m.receber(
      doLead(cenario, 'LEAD-PAUSA-2', { conversation: 'e como fica?' }, depois),
      depois,
    )
    await m.drenar(depois)
    expect(m.provedor.textos).toHaveLength(1)
    expect(await ultimaConversa(cenario)).toMatchObject({ falando: 'bot', pausadoAte: null })
  })

  it('nova mensagem humana reinicia a pausa; o aviso repetido não estica o prazo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario, 'ABORDAGEM-REINICIO')
    const m = montar(cenario, [responder('Oi!')])
    const humana = (id: string) =>
      avisoDeMensagem({
        instancia: cenario.instancia,
        id,
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: `mensagem ${id}` },
      })
    const primeira = T0 + 120_000
    await m.receber(humana('HUMANA-A'))
    await m.drenar(primeira)
    const segunda = primeira + 10 * 60 * 60 * 1000
    await m.receber(humana('HUMANA-B'), segunda)
    await m.drenar(segunda)
    expect((await ultimaConversa(cenario)).pausadoAte).toBe(segunda + DIA_EM_MS)

    // O mesmo aviso de novo, mais tarde, não mexe na pausa.
    await m.receber(humana('HUMANA-B'), segunda + 60_000)
    await m.drenar(segunda + 60_000)
    expect((await ultimaConversa(cenario)).pausadoAte).toBe(segunda + DIA_EM_MS)

    // 24 horas depois da primeira (mas não da segunda): o bot ainda não volta.
    const meio = primeira + DIA_EM_MS + 60_000
    await m.receber(doLead(cenario, 'LEAD-R', { conversation: 'oi?' }, meio), meio)
    await m.drenar(meio)
    expect(m.provedor.textos).toHaveLength(0)
  })

  it('devolver ao bot durante a pausa tira o prazo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario, 'ABORDAGEM-DEVOLVE')
    const m = montar(cenario)
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'HUMANA-DEVOLVE',
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: 'oi' },
      }),
    )
    await m.drenar()
    const conversa = await ultimaConversa(cenario)
    expect(await m.repo.devolverAoBot(conversa.id, T0 + 200_000)).toMatchObject({
      falando: 'bot',
      pausadoAte: null,
    })
  })

  describe('conversa que já estava com o usuário: responder pelo celular não a devolve ao bot', () => {
    const peloCelular = (cenario: Cenario, id: string, telefone = cenario.lead.telefone) =>
      avisoDeMensagem({
        instancia: cenario.instancia,
        id,
        remoteJid: jidDe(telefone),
        fromMe: true,
        conteudo: { conversation: 'Oi, aqui é o Marcio. Te mando a proposta hoje.' },
      })

    /**
     * O usuário responde pelo celular em `quando`; mais de 24 horas depois o lead escreve. A
     * conversa tem de continuar com o usuário, sem prazo, e nada pode ser agendado nem enviado.
     */
    async function responderPeloCelularEEsperar(
      cenario: Cenario,
      m: ReturnType<typeof montar>,
      sufixo: string,
      quando: number,
      telefone = cenario.lead.telefone,
    ) {
      const conversa = async () => (await m.repo.obterPorContato({ telefone, jid: null }))!
      await m.receber(peloCelular(cenario, `CELULAR-${sufixo}`, telefone), quando)
      await m.drenar(quando)
      expect(await conversa()).toMatchObject({
        falando: 'usuario',
        precisaDoUsuario: false,
        pausadoAte: null,
      })
      expect(await m.repo.mensagemPeloIdProvedor(`CELULAR-${sufixo}`)).toMatchObject({
        autor: 'usuario_aparelho',
      })

      const enviadas = m.provedor.textos.length
      const pedidos = m.modelo.pedidos.length
      const depois = quando + DIA_EM_MS + 60_000
      await m.receber(
        avisoDeMensagem({
          instancia: cenario.instancia,
          id: `LEAD-DEPOIS-${sufixo}`,
          remoteJid: jidDe(telefone),
          conteudo: { conversation: 'recebi, vou olhar' },
          horario: depois,
        }),
        depois,
      )
      await m.drenar(depois)
      expect(m.fila).toHaveLength(0)
      expect(m.outros.filter((x) => x.evento.tipo === 'conversa.responder')).toHaveLength(0)
      expect(m.provedor.textos).toHaveLength(enviadas)
      expect(m.modelo.pedidos).toHaveLength(pedidos)
      expect(await conversa()).toMatchObject({ falando: 'usuario', pausadoAte: null })
      expect(await m.repo.mensagemPeloIdProvedor(`LEAD-DEPOIS-${sufixo}`)).toMatchObject({
        autor: 'lead',
      })
    }

    it('passagem aberta (precisa de você agora)', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario, 'ABORDAGEM-PASSAGEM')
      const m = montar(cenario, [
        { json: { acao: 'passar_interesse', texto: '', resumo: 'Quer um orçamento.' } },
        responder('O bot não pode responder aqui.'),
      ])
      await m.receber(doLead(cenario, 'PASSAGEM-1', { conversation: 'quero um orçamento' }))
      await m.drenar()
      expect(await ultimaConversa(cenario)).toMatchObject({
        precisaDoUsuario: true,
        falando: 'usuario',
        pausadoAte: null,
      })
      await responderPeloCelularEEsperar(cenario, m, 'PASSAGEM', T0 + 300_000)
    })

    it('conversa assumida na plataforma', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario, 'ABORDAGEM-ASSUMIDA')
      const m = montar(cenario, [responder('O bot não pode responder aqui.')])
      await m.repo.assumir(conversa.id, T0 + 70_000)
      await responderPeloCelularEEsperar(cenario, m, 'ASSUMIDA', T0 + 300_000)
    })

    it('pausa de 24 horas em curso e depois assumida na plataforma: o prazo antigo não volta', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario, 'ABORDAGEM-PAUSA-ASSUMIDA')
      const m = montar(cenario, [responder('O bot não pode responder aqui.')])
      await m.receber(peloCelular(cenario, 'CELULAR-ANTES'), T0 + 120_000)
      await m.drenar(T0 + 120_000)
      expect((await ultimaConversa(cenario)).pausadoAte).toBe(T0 + 120_000 + DIA_EM_MS)
      await m.repo.assumir(conversa.id, T0 + 200_000)
      await responderPeloCelularEEsperar(cenario, m, 'PAUSA-ASSUMIDA', T0 + 300_000)
    })

    it('pausa de 24 horas em curso e o agente passa a conversa: o prazo sai', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario, 'ABORDAGEM-PAUSA-PASSAGEM')
      const m = montar(cenario, [responder('O bot não pode responder aqui.')])
      await m.receber(peloCelular(cenario, 'CELULAR-ANTES-2'), T0 + 120_000)
      await m.drenar(T0 + 120_000)
      expect(await m.repo.passarAoUsuario(conversa.id, 'interesse', T0 + 200_000)).toBe(true)
      expect(await ultimaConversa(cenario)).toMatchObject({
        precisaDoUsuario: true,
        pausadoAte: null,
      })
      await responderPeloCelularEEsperar(cenario, m, 'PAUSA-PASSAGEM', T0 + 300_000)
    })

    it('conversa de quem o bot não abordou, posta no fluxo', async () => {
      const cenario = await prepararCenario()
      const m = montar(cenario, [responder('O bot não pode responder aqui.')])
      const estranho = celularNovo()
      const externa = await m.repo.abrirConversaExterna(
        { telefone: estranho, jid: jidDe(estranho), nome: null },
        T0 + 60_000,
      )
      expect(await m.repo.colocarNoFluxo(externa.id, T0 + 70_000)).toMatchObject({
        falando: 'usuario',
        pausadoAte: null,
      })
      await responderPeloCelularEEsperar(cenario, m, 'FLUXO', T0 + 300_000, estranho)
    })

    it('pausa vencida e ainda não retomada: nova mensagem pelo celular renova o prazo', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario, 'ABORDAGEM-VENCIDA')
      const m = montar(cenario, [responder('Oi!')])
      await m.receber(peloCelular(cenario, 'CELULAR-V1'), T0 + 120_000)
      await m.drenar(T0 + 120_000)
      const depois = T0 + 120_000 + DIA_EM_MS + 60_000
      await m.receber(peloCelular(cenario, 'CELULAR-V2'), depois)
      await m.drenar(depois)
      expect(await ultimaConversa(cenario)).toMatchObject({
        falando: 'usuario',
        pausadoAte: depois + DIA_EM_MS,
      })
    })
  })

  it('eco que chega antes da confirmação do envio casa com a mensagem pendente', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario)
    const { mensagem } = await m.repo.prepararEnvio(
      conversa.id,
      { autor: 'sistema', texto: 'A pessoa responsável já foi chamada.' },
      T0 + 60_000,
    )
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'ECO-ADIANTADO',
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: 'A pessoa responsável já foi chamada.' },
      }),
    )
    await m.drenar()
    expect(await m.repo.obterMensagem(mensagem.id)).toMatchObject({
      estado: 'enviada',
      idProvedor: 'ECO-ADIANTADO',
    })
    expect((await ultimaConversa(cenario)).falando).toBe('bot')
    // a confirmação que chega depois não muda nada
    expect(await m.repo.confirmarEnvio(mensagem.id, 'ECO-ADIANTADO', T0 + 70_000)).toMatchObject({
      estado: 'enviada',
    })
  })

  it('eco tomado por mensagem humana é desfeito quando o envio confirma', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario)
    const { mensagem } = await m.repo.prepararEnvio(
      conversa.id,
      { autor: 'bot', texto: 'texto A' },
      T0 + 60_000,
    )
    // o aviso chega com outro texto (o provedor reformatou) e antes da confirmação
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'ECO-X',
        remoteJid: jidDe(cenario.lead.telefone),
        fromMe: true,
        conteudo: { conversation: 'texto A reformatado' },
      }),
    )
    await m.drenar()
    expect((await ultimaConversa(cenario)).falando).toBe('usuario')

    await m.repo.confirmarEnvio(mensagem.id, 'ECO-X', T0 + 61_000)
    expect((await ultimaConversa(cenario)).falando).toBe('bot')
    expect(await m.repo.mensagemPeloIdProvedor('ECO-X')).toMatchObject({ id: mensagem.id })
  })
})

describe('funil e reserva', () => {
  it('a resposta do lead move para "respondeu", segura a reserva e registra a resposta uma vez', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi!'), responder('Legal!')])
    await m.receber(doLead(cenario, 'R1', { conversation: 'oi' }))
    await m.drenar()
    await m.receber(doLead(cenario, 'R2', { conversation: 'conta mais' }, T0 + 180_000))
    await m.drenar(T0 + 240_000)

    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({ estagio: 'respondeu', respondeuEm: T0 + 60_000 })
    const reserva = await global(cenario.d1).primeiro(
      reservas,
      eq(reservas.telefone, cenario.lead.telefone),
    )
    expect(reserva).toMatchObject({ estado: 'em_conversa', expiraEm: null })
    const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
    expect(saude.map((e) => e.tipo)).toEqual(['resposta'])
  })
})

describe('ações do agente', () => {
  it('passar por interesse: estágio "interessado", evento para a passagem e o bot para', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      { json: { acao: 'passar_interesse', texto: '', resumo: 'Quer um orçamento.' } },
    ])
    await m.receber(doLead(cenario, 'P1', { conversation: 'quero um orçamento' }))
    await m.drenar()

    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({
      estagio: 'interessado',
      precisaDoUsuario: true,
      falando: 'usuario',
    })
    expect(m.outros.map((x) => x.evento)).toEqual([
      {
        tipo: 'passagem.pedida',
        contaId: cenario.contaId,
        conversaId: conversa.id,
        motivo: 'interesse',
        resumo: 'Quer um orçamento.',
      },
    ])
    expect(m.provedor.textos).toHaveLength(0)
    expect(await m.repo.contarPrecisaDeVoce()).toBe(1)

    // nova mensagem do lead: grava, sem resposta do bot
    await m.receber(doLead(cenario, 'P2', { conversation: 'alô?' }, T0 + 300_000))
    await m.drenar()
    expect(m.fila).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(1)
  })

  it('recusa que chega enquanto o bot decide o cumprimento: é tratada (caso real de 18/11)', async () => {
    // "Boa noite!" e, 36 s depois, "Não estamos precisando". A resposta ao cumprimento saiu depois
    // da recusa (pelo horário do WhatsApp) e, antes da correção, a recusa nunca era tratada.
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      responder('Boa noite! Tudo bem? Como vocês recebem pacientes hoje?'),
      { json: { acao: 'encerrar', texto: '', resumo: '' } },
    ])
    await m.receber(doLead(cenario, 'OI', { conversation: 'Boa noite!' }, T0 + 60_000))
    await m.drenar(T0 + 120_000)
    expect(m.provedor.textos).toHaveLength(1)

    await m.receber(
      doLead(
        cenario,
        'NAO',
        {
          conversation:
            'Não estamos precisando no momento, mas qualquer coisa a gente entra contato',
        },
        T0 + 96_000,
      ),
      T0 + 125_000,
    )
    await m.drenar(T0 + 130_000)

    expect(m.modelo.pedidos).toHaveLength(2)
    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({ motivoDoEncerramento: 'recusa' })
    expect(m.provedor.textos).toHaveLength(1)
  })

  it('só reação ou figurinha: o bot fica quieto, sem chamar o modelo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [])
    await m.receber(
      doLead(cenario, 'REACAO', { reactionMessage: { text: '👍', key: { id: 'X' } } }),
    )
    await m.receber(doLead(cenario, 'FIGURINHA', { stickerMessage: {} }))
    await m.drenar()
    expect(m.modelo.pedidos).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
    expect(m.outros.filter((x) => x.evento.tipo === 'passagem.pedida')).toHaveLength(0)
  })

  it('mensagem do lead que chega durante o "digitando": a resposta velha não sai e a nova é decidida', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      responder('Boa noite! Tudo bem? Como vocês recebem clientes hoje?'),
      { json: { acao: 'encerrar', texto: '', resumo: '' } },
    ])
    await m.receber(doLead(cenario, 'OI-2', { conversation: 'Boa noite!' }, T0 + 60_000))
    // Enquanto o bot "digita" a resposta ao cumprimento, a recusa chega e é gravada.
    const presenca = m.provedor.enviarPresenca.bind(m.provedor)
    let uma = true
    m.provedor.enviarPresenca = async (...args: Parameters<typeof presenca>) => {
      if (uma) {
        uma = false
        await m.receber(
          doLead(
            cenario,
            'NAO-2',
            { conversation: 'Não estamos precisando, obrigado' },
            T0 + 100_000,
          ),
          T0 + 100_000,
        )
        const aviso = m.fila.findIndex((x) => x.evento.tipo === 'aviso.recebido')
        const [item] = m.fila.splice(aviso, 1)
        await m.tratar(item.evento, T0 + 100_000)
      }
      return presenca(...args)
    }
    await m.drenar(T0 + 120_000)

    expect(m.modelo.pedidos).toHaveLength(2)
    expect(m.provedor.textos).toHaveLength(0)
    expect(await ultimaConversa(cenario)).toMatchObject({ motivoDoEncerramento: 'recusa' })
  })

  it('encerrar por recusa educada: agradecimento, conversa encerrada, bloqueio global e recusa na saúde', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      {
        json: {
          acao: 'encerrar',
          texto: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
          resumo: '',
        },
      },
    ])
    await m.receber(doLead(cenario, 'NAO', { conversation: 'não tenho interesse, obrigado' }))
    await m.drenar()

    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
    ])
    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({ motivoDoEncerramento: 'recusa' })
    expect(conversa.encerradaEm).not.toBeNull()
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)
    const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
    expect(saude.map((e) => e.tipo).sort()).toEqual(['recusa', 'resposta'])
    expect(saude.find((e) => e.tipo === 'recusa')?.conversaId).toBe(conversa.id)

    // o lead escreve de novo: só grava
    await m.receber(doLead(cenario, 'NAO-2', { conversation: '???' }, T0 + 300_000))
    await m.drenar()
    expect(m.fila).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(1)
  })

  it('pedido claro de parar encerra por regra fixa nesta conta, sem modelo e SEM bloqueio global', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    // Se fosse consultado, o modelo responderia (e o bot continuaria a conversa).
    const m = montar(cenario, [responder('Entendo! Mas deixa eu te mostrar só um exemplo?')])
    await m.receber(doLead(cenario, 'PARE', { conversation: 'Pare' }))
    await m.drenar()

    expect(m.modelo.pedidos).toHaveLength(0)
    // sem modelo não há despedida: quem pediu para parar não recebe mais nada
    expect(m.provedor.textos).toHaveLength(0)
    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({ motivoDoEncerramento: 'recusa', precisaDoUsuario: false })
    expect(conversa.encerradaEm).not.toBeNull()
    // efeito local: recusa na saúde do número (a reserva segue a regra de sempre da recusa)
    const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
    expect(saude.map((e) => e.tipo).sort()).toEqual(['recusa', 'resposta'])
    // a regra fixa sozinha NUNCA põe o número na lista global (permanente, de todas as contas)
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )

    // evento repetido da fila: nada muda e o modelo continua sem ser chamado
    await m.tratar({
      tipo: 'conversa.responder',
      contaId: cenario.contaId,
      conversaId: conversa.id,
      mensagemId: (await m.repo.mensagemPeloIdProvedor('PARE'))!.id,
    })
    expect(m.modelo.pedidos).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
  })

  it('só a bolha mais recente conta: "não quero mais" + "esperar, manda a proposta" vai para o modelo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Mando agora!')])
    await m.receber(doLead(cenario, 'B-1', { conversation: 'me tira da lista' }, T0 + 60_000))
    await m.receber(
      doLead(cenario, 'B-2', { conversation: 'de espera, manda a proposta' }, T0 + 61_000),
    )
    await m.drenar()

    expect(m.modelo.pedidos).toHaveLength(1)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual(['Mando agora!'])
    expect((await ultimaConversa(cenario)).encerradaEm).toBeNull()
  })

  it('depois do "pare", o lead muda de ideia: o agente reabre e o "pare" antigo não reencerra', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      { json: { reabrir: true, motivo: 'Perguntou o preço.' } },
      responder('Que bom! Um site simples sai a partir de R$ 900.'),
    ])
    await m.receber(doLead(cenario, 'PARE-A', { conversation: 'pare' }))
    await m.drenar()
    expect(m.modelo.pedidos).toHaveLength(0)
    expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')

    const depois = T0 + 2 * DIA_EM_MS
    await m.receber(
      doLead(cenario, 'VOLTOU', { conversation: 'mudei de ideia, quanto custa?' }, depois),
      depois,
    )
    await m.drenar(depois + 60_000)

    // quem decide a volta é `avaliarRetorno`; a regra fixa não olha o "pare" de antes
    expect(m.modelo.pedidos).toHaveLength(2)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Que bom! Um site simples sai a partir de R$ 900.',
    ])
    expect(await ultimaConversa(cenario)).toMatchObject({
      encerradaEm: null,
      motivoDoEncerramento: null,
    })
  })

  it('áudio já transcrito com pedido claro de parar também encerra pela regra fixa', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [])
    await m.receber(
      doLead(cenario, 'AUD-PARE', { audioMessage: { mimetype: 'audio/ogg', seconds: 2 } }),
    )
    await m.tratar(m.fila.shift()!.evento)
    const audio = (await m.repo.mensagemPeloIdProvedor('AUD-PARE'))!
    await m.repo.salvarTranscricao(audio.id, 'Para de mandar mensagem.')
    await m.drenar()

    expect(m.modelo.pedidos).toHaveLength(0)
    expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
  })

  it('mensagem que só parece pedido de parar segue para o modelo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Combinado, mando só por texto.')])
    await m.receber(doLead(cenario, 'AUDIO', { conversation: 'pare de mandar áudio, manda texto' }))
    await m.drenar()

    expect(m.modelo.pedidos).toHaveLength(1)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual(['Combinado, mando só por texto.'])
    expect((await ultimaConversa(cenario)).encerradaEm).toBeNull()
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )
  })

  it('modelo encerra sem recusa escrita do lead: encerra só nesta conta, sem bloqueio global', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    // O modelo decide encerrar (por exemplo, levado por uma anotação da conta), mas o lead só
    // respondeu "oi": a lista global, que vale para todas as contas, não pode nascer disso.
    const m = montar(cenario, [
      {
        json: {
          acao: 'encerrar',
          texto: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
          resumo: '',
        },
      },
    ])
    await m.receber(doLead(cenario, 'NEUTRA', { conversation: 'oi' }))
    await m.drenar()

    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({ motivoDoEncerramento: 'recusa' })
    expect(conversa.encerradaEm).not.toBeNull()
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )
  })

  describe('resposta automática de atendimento não é recusa', () => {
    // Caso real (18/11/2026): a saudação automática do WhatsApp Business do salão virou "recusa" e
    // o bot se despediu um minuto depois.
    const SALAO =
      'Olá! Seja bem vindo (a) ao Salão Exemplo ✨️\nCom a alta demanda, pedimos a compreensão para o início do atendimento. Você está na lista de espera, aguarde um momento e logo será atendido (a) 😊\nCaso queira atendimento mais rápido, ligar no (11)90000-0001\n\nNosso horário de funcionamento 🕒:\nDe Terça-feira à sábado\nDas 08:00 às 20h00'
    // Se fosse consultado, o modelo encerraria (foi o que aconteceu em produção).
    const encerraria = {
      json: {
        acao: 'encerrar',
        texto: 'Entendi, obrigado pela atenção. Não vou mais mandar mensagens.',
        resumo: '',
      },
    }

    it('saudação automática do salão: sem modelo, sem mensagem, sem encerrar', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerraria])
      await m.receber(doLead(cenario, 'AUTO-1', { conversation: SALAO }))
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(0)
      expect(m.provedor.textos).toHaveLength(0)
      const conversa = await ultimaConversa(cenario)
      // não conta como resposta do lead: sem `respondeuEm`, segue `abordado`, sem `resposta` na
      // saúde; a mensagem fica na caixa de entrada
      expect(conversa).toMatchObject({
        encerradaEm: null,
        motivoDoEncerramento: null,
        falando: 'bot',
        precisaDoUsuario: false,
        respondeuEm: null,
        estagio: 'abordado',
        naoLidas: 1,
      })
      expect(await m.repo.mensagemPeloIdProvedor('AUTO-1')).toMatchObject({ autor: 'lead' })
      expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
        false,
      )
      const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
      expect(saude.map((e) => e.tipo)).not.toContain('recusa')
      // para a saúde do número a automática vale como entrega
      expect(saude.find((e) => e.tipo === 'resposta')?.detalhe).toEqual({ automatica: true })
    })

    it('duas bolhas automáticas seguidas (link de agendamento e ausência): continua esperando', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerraria])
      await m.receber(
        doLead(
          cenario,
          'AUTO-A',
          {
            conversation:
              'Barbearia Exemplo D agradece seu contato. Agende seu horário. Pelo. Link https://exemplo.gendo.app',
          },
          T0 + 60_000,
        ),
      )
      await m.receber(
        doLead(
          cenario,
          'AUTO-B',
          {
            conversation:
              'Agradecemos sua mensagem. Não estamos disponíveis no momento, logo te respondo',
          },
          T0 + 61_000,
        ),
      )
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(0)
      expect(m.provedor.textos).toHaveLength(0)
      expect((await ultimaConversa(cenario)).encerradaEm).toBeNull()
    })

    it('depois da automática, a pessoa da empresa escreve: o modelo decide com o histórico inteiro', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [responder('Oi! Aqui é o Fulano. Posso te explicar?')])
      await m.receber(doLead(cenario, 'AUTO-2', { conversation: SALAO }, T0 + 60_000))
      await m.drenar()
      expect(m.modelo.pedidos).toHaveLength(0)
      expect((await ultimaConversa(cenario)).respondeuEm).toBeNull()

      const depois = T0 + 30 * 60_000
      await m.receber(doLead(cenario, 'HUMANO', { conversation: 'Oi, quem fala?' }, depois), depois)
      await m.drenar(depois + 60_000)

      expect(m.modelo.pedidos).toHaveLength(1)
      // a resposta conta a partir da mensagem da pessoa, não da automática
      expect(await ultimaConversa(cenario)).toMatchObject({
        respondeuEm: depois,
        estagio: 'respondeu',
      })
      const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
      expect(saude.map((e) => e.tipo)).toContain('resposta')
      const textos = m.modelo.pedidos[0].mensagens.map((x) => x.texto).join('\n')
      expect(textos).toContain('lista de espera')
      expect(textos).toContain('quem fala?')
      expect(m.provedor.textos.map((t) => t.texto)).toEqual([
        'Oi! Aqui é o Fulano. Posso te explicar?',
      ])
    })

    it('automática junto com recusa escrita pela pessoa: segue para o modelo e encerra', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerraria])
      await m.receber(doLead(cenario, 'AUTO-3', { conversation: SALAO }, T0 + 60_000))
      await m.receber(
        doLead(cenario, 'RECUSA-3', { conversation: 'não tenho interesse' }, T0 + 61_000),
      )
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(1)
      const conversa = await ultimaConversa(cenario)
      expect(conversa).toMatchObject({ motivoDoEncerramento: 'recusa' })
      expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
        true,
      )
    })

    it('pessoa que pergunta se é mensagem automática ou pede o link: o modelo decide', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [
        responder('Sim, uso uma ferramenta automática que me ajuda no primeiro contato.'),
      ])
      await m.receber(doLead(cenario, 'PERGUNTA', { conversation: 'Isso é mensagem automática?' }))
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(1)
      expect(m.provedor.textos).toHaveLength(1)
    })

    it('automática que manda chamar em outro número: vai ao usuário, sem modelo e sem aviso ao lead', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerraria])
      await m.receber(
        doLead(cenario, 'CANAL', {
          conversation:
            'Boa tarde! 💜 Agradecemos a sua mensagem. Para seguirmos com o atendimento, pedimos que nos chame pelo nosso número 34 3211-0000. 🌿',
        }),
      )
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(0)
      expect(m.provedor.textos).toHaveLength(0)
      expect(m.outros.map((x) => x.evento)).toEqual([
        expect.objectContaining({ tipo: 'passagem.pedida', motivo: 'outro_canal' }),
      ])
      expect(
        (m.outros[0].evento as Extract<EventoDoMotor, { tipo: 'passagem.pedida' }>).resumo,
      ).toContain('34 3211-0000')
    })

    it('resposta com pergunta agenda o acompanhamento; a resposta seguinte sem pergunta o cancela', async () => {
      const cenario = await prepararCenario()
      const { campanha } = await repositorioDeCampanhas(cenario.d1, cenario.contaId).criar(
        { nome: 'C', estilo: 'direto', abordagemPropria: null, leadIds: [cenario.lead.id] },
        T0,
      )
      const conversa = await abordar(cenario)
      const escopo = daConta(cenario.d1, cenario.contaId)
      await escopo.atualizar(
        tabelaDeConversas,
        { campanhaId: campanha.id },
        eq(tabelaDeConversas.id, conversa.id),
      )
      const m = montar(cenario, [
        responder('Bom dia! Como vocês marcam horário hoje?'),
        responder('Combinado, obrigado pelo retorno!'),
      ])
      const acompanhamento = async () =>
        (await escopo.selecionar(filaDeEnvio)).find((item) => item.tipo === 'acompanhamento')

      await m.receber(doLead(cenario, 'R1', { conversation: 'Bom dia, sou a dona' }))
      await m.drenar()
      expect(m.provedor.textos).toHaveLength(1)
      expect(await acompanhamento()).toMatchObject({ estado: 'pendente', conversaId: conversa.id })
      expect((await acompanhamento())!.naoAntesDe).toBeGreaterThanOrEqual(T0 + 24 * 60 * 60_000)

      const depois = T0 + 10 * 60_000
      await m.receber(
        doLead(cenario, 'R2', { conversation: 'Pelo WhatsApp mesmo' }, depois),
        depois,
      )
      await m.drenar(depois + 60_000)
      expect(m.provedor.textos).toHaveLength(2)
      expect(await acompanhamento()).toMatchObject({ estado: 'cancelado' })
    })

    it('cara de automática, mas chegou bem depois da abordagem: o modelo decide', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [responder('Oi! Posso te explicar como funciona?')])
      const depois = T0 + 2 * 60 * 60_000
      await m.receber(doLead(cenario, 'TARDE', { conversation: SALAO }, depois), depois)
      await m.drenar(depois + 60_000)

      expect(m.modelo.pedidos).toHaveLength(1)
      // fora da janela, conta como resposta do lead, como antes
      expect(await ultimaConversa(cenario)).toMatchObject({
        respondeuEm: depois,
        estagio: 'respondeu',
      })
    })

    it('"pare de mandar" continua encerrando pela regra fixa', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [])
      await m.receber(doLead(cenario, 'PARE-4', { conversation: 'pare de mandar mensagem' }))
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(0)
      expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
    })

    it('saudação com recusa na mesma mensagem não é tratada como automática', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerraria])
      await m.receber(
        doLead(cenario, 'MISTA', {
          conversation:
            'Olá, obrigado pelo contato! No momento não temos interesse nesse tipo de serviço.',
        }),
      )
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(1)
      expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
    })
  })

  it('áudio: baixa, transcreve com o Whisper, grava a transcrição e decide com o texto', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Te explico sim! Quer ver como funciona?')])
    await m.receber(
      doLead(cenario, 'AUDIO-1', {
        audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 4 },
        base64: 'AQIDBA==',
      }),
    )
    await m.drenar()

    expect(m.provedor.midias).toHaveLength(1)
    expect(m.transcricoes).toEqual([4])
    const audio = await m.repo.mensagemPeloIdProvedor('AUDIO-1')
    expect(audio).toMatchObject({ tipo: 'audio', transcricao: 'quanto custa um site?' })
    expect(m.modelo.pedidos).toHaveLength(1)
    expect(JSON.stringify(m.modelo.pedidos[0].mensagens)).toContain('quanto custa um site?')
    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Te explico sim! Quer ver como funciona?',
    ])
  })

  it('áudio sem fala reconhecível passa para o usuário', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario)
    m.transcreverComo('')
    await m.receber(
      doLead(cenario, 'AUDIO-2', { audioMessage: { mimetype: 'audio/ogg', seconds: 2 } }),
    )
    await m.drenar()
    expect((await ultimaConversa(cenario)).precisaDoUsuario).toBe(true)
    expect(m.outros[0].evento).toMatchObject({ tipo: 'passagem.pedida' })
  })

  it('imagem passa para o usuário sem chamar o modelo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario)
    await m.receber(
      doLead(cenario, 'IMG-1', { imageMessage: { mimetype: 'image/jpeg', caption: 'olha isso' } }),
    )
    await m.drenar()
    expect(m.outros.map((x) => x.evento)).toEqual([
      expect.objectContaining({ tipo: 'passagem.pedida', motivo: 'imagem' }),
    ])
    expect(m.modelo.pedidos).toHaveLength(0)
    expect((await ultimaConversa(cenario)).estagio).toBe('respondeu')
  })

  it('teto de mensagens do bot: passa para o usuário', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario)
    for (let i = 0; i < 14; i += 1)
      await m.repo.registrarEnvioDoBot(
        conversa.id,
        { texto: `mensagem ${i}`, idProvedor: `TETO-${i}`, iniciadaPeloBot: false },
        T0 + i,
      )
    await m.receber(doLead(cenario, 'T1', { conversation: 'e aí?' }))
    await m.drenar()
    expect(m.outros.map((x) => x.evento)).toEqual([
      expect.objectContaining({ tipo: 'passagem.pedida', motivo: 'teto_de_mensagens' }),
    ])
    expect(m.modelo.pedidos).toHaveLength(0)
  })
})

describe('corridas e falhas', () => {
  it('usuário assume durante o atraso: o bot não responde', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi!')])
    await m.receber(doLead(cenario, 'C1', { conversation: 'oi' }))
    await m.tratar(m.fila.shift()!.evento) // processa o aviso; a resposta fica agendada
    const conversa = await ultimaConversa(cenario)
    await m.repo.assumir(conversa.id, T0 + 70_000)
    await m.drenar()
    expect(m.modelo.pedidos).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
  })

  it('usuário assume durante o "digitando": confere de novo e não envia', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi!')])
    await m.receber(doLead(cenario, 'C2', { conversation: 'oi' }))
    const conversa = await ultimaConversa(cenario)
    m.provedor.aoDigitar = async () => {
      await m.repo.assumir(conversa.id, T0 + 100_000)
    }
    await m.drenar()
    expect(m.provedor.presencas).toHaveLength(1)
    expect(m.provedor.textos).toHaveLength(0)
    // a resposta que não saiu não fica na conversa
    const mensagens = await m.repo.mensagensDaConversa(conversa.id)
    expect(mensagens.filter((x) => x.autor === 'bot')).toHaveLength(1)
  })

  it('número bloqueado por outra conta nesse meio-tempo: o bot não responde', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi!')])
    await m.receber(doLead(cenario, 'C3', { conversation: 'oi' }))
    await repositorioDeBloqueios(cenario.d1).bloquear(cenario.lead.telefone, 'recusa', null, T0)
    await m.drenar()
    expect(m.provedor.textos).toHaveLength(0)
  })

  it('falha do provedor: a mensagem recebida fica, e a nova tentativa envia uma vez só', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Tudo bem?')])
    await m.receber(doLead(cenario, 'F1', { conversation: 'oi' }))
    await m.tratar(m.fila.shift()!.evento)
    const responder1 = m.fila.shift()!.evento

    m.provedor.falharEnvios(1)
    await expect(m.tratar(responder1)).rejects.toThrow('fora do ar')
    const conversa = await ultimaConversa(cenario)
    let mensagens = await m.repo.mensagensDaConversa(conversa.id)
    expect(mensagens.find((x) => x.idProvedor === 'F1')).toMatchObject({ autor: 'lead' })
    expect(mensagens.filter((x) => x.estado === 'falhou')).toHaveLength(1)

    // a fila tenta de novo (e entrega duplicado)
    await m.tratar(responder1, T0 + 200_000)
    await m.tratar(responder1, T0 + 260_000)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual(['Oi! Tudo bem?'])
    expect(m.modelo.pedidos).toHaveLength(1)
    mensagens = await m.repo.mensagensDaConversa(conversa.id)
    expect(mensagens.filter((x) => x.autor === 'bot').map((x) => x.estado)).toEqual([
      'enviada',
      'enviada',
    ])
    expect((await ultimaConversa(cenario)).mensagensDoBot).toBe(2)
  })

  it('erro 463 respondendo a quem já escreveu: registra a falha e a saúde, sem repetir nem pausar', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Tudo bem?')])
    await m.receber(doLead(cenario, 'R463', { conversation: 'oi, quanto custa?' }))
    await m.tratar(m.fila.shift()!.evento)
    const responderAoLead = m.fila.shift()!.evento

    let chamadas = 0
    m.provedor.enviarTexto = async () => {
      chamadas += 1
      throw new ErroDoProvedor(
        'restricao_de_envio',
        'WhatsMiau (enviar texto): o WhatsApp recusou o envio (erro 463) [500]',
        false,
        500,
      )
    }
    // não lança: a fila não repete em sequência
    await m.tratar(responderAoLead)
    expect(chamadas).toBe(1)
    expect(m.fila).toEqual([])

    // a mensagem do lead fica sem resposta, à vista na caixa de entrada; a resposta fica como falha
    const conversa = await ultimaConversa(cenario)
    const mensagens = await m.repo.mensagensDaConversa(conversa.id)
    expect(mensagens.find((x) => x.idProvedor === 'R463')).toMatchObject({ autor: 'lead' })
    expect(mensagens.filter((x) => x.autor === 'bot').map((x) => x.estado)).toEqual([
      'enviada', // a abordagem
      'falhou',
    ])
    expect(conversa.naoLidas).toBeGreaterThan(0)

    // vira evento de saúde, sem pausar as campanhas
    const eventos = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
    const restricoes = eventos.filter((e) => e.tipo === 'restricao')
    expect(restricoes).toHaveLength(1)
    expect(restricoes[0]).toMatchObject({ conversaId: conversa.id })
    expect(restricoes[0].detalhe).toMatchObject({ origem: 'resposta' })
    const estado = await repositorioDeEnvio(
      cenario.d1,
      cenario.contaId,
      vendedorPrincipalDa(cenario.contaId),
    ).obterEstado()
    expect(estado?.pausado ?? false).toBe(false)
  })

  it('falha ao processar o aviso: fica registrada e a nova tentativa processa', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi!')])
    await m.receber(doLead(cenario, 'F2', { conversation: 'oi' }))
    const evento = m.fila.shift()!.evento
    // a fila cai na hora de agendar a resposta
    const original = m.fila.push.bind(m.fila)
    let quebrar = true
    m.fila.push = (...itens) => {
      if (quebrar) {
        quebrar = false
        throw new Error('fila fora do ar')
      }
      return original(...itens)
    }
    await expect(m.tratar(evento)).rejects.toThrow('fila fora do ar')
    await m.tratar(evento)
    await m.drenar()
    expect(m.provedor.textos).toHaveLength(1)
    const conversa = await ultimaConversa(cenario)
    const doLeadGravadas = (await m.repo.mensagensDaConversa(conversa.id)).filter(
      (x) => x.autor === 'lead',
    )
    expect(doLeadGravadas).toHaveLength(1)
  })
})

describe('contexto da conversa (TS3)', () => {
  const DIA = 24 * 60 * 60_000
  const encerrar = {
    json: {
      acao: 'encerrar',
      texto: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
      resumo: '',
    },
  }

  it('o modelo recebe data e hora, anotações e o texto mascarado', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [responder('Combinado!')])
    await m.repo.salvarAnotacoes(
      conversa.id,
      'Combinei R$ 750 por telefone. CPF 529.982.247-25',
      T0,
    )
    await m.receber(
      doLead(cenario, 'CTX-1', { conversation: 'meu cpf é 529.982.247-25, pode fazer' }),
    )
    await m.drenar()

    const [pedido] = m.modelo.pedidos
    expect(pedido.sistema).toContain('Combinei R$ 750 por telefone.')
    expect(pedido.sistema).toMatch(/nunca contradiga/)
    const conteudo = JSON.stringify(pedido)
    expect(conteudo).not.toContain('529.982.247-25')
    expect(conteudo).toContain('[CPF oculto]')
    expect(pedido.mensagens.at(-1)?.texto).toMatch(
      /^\[11\/11\/2026 10:01\] meu cpf é \[CPF oculto\]/,
    )
    expect(pedido.mensagens.at(-1)?.texto).toMatch(/agora é quarta-feira, 11\/11\/2026 10:02/)
    // o banco e a tela continuam com o texto original
    const mensagens = await m.repo.mensagensDaConversa(conversa.id)
    expect(mensagens.some((x) => x.texto?.includes('529.982.247-25'))).toBe(true)
  })

  it('lead volta depois de a conversa ser encerrada por silêncio: reabre e o bot responde', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [responder('Que bom que escreveu! Posso te explicar?')])
    await m.repo.encerrarSemResposta(conversa.id, T0 + DIA)
    await m.receber(
      doLead(cenario, 'VOLTA-1', { conversation: 'oi, ainda faz site?' }, T0 + 20 * DIA),
      T0 + 20 * DIA,
    )
    await m.drenar(T0 + 20 * DIA + 60_000)

    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Que bom que escreveu! Posso te explicar?',
    ])
    const depois = await ultimaConversa(cenario)
    expect(depois).toMatchObject({ encerradaEm: null, estagio: 'respondeu' })
    const reserva = await global(cenario.d1).primeiro(
      reservas,
      eq(reservas.telefone, cenario.lead.telefone),
    )
    expect(reserva).toMatchObject({ reservadaPor: cenario.contaId, estado: 'em_conversa' })
    // o histórico inteiro foi ao modelo
    expect(JSON.stringify(m.modelo.pedidos[0].mensagens)).toContain('Padaria do Zé')
  })

  it('recusou e volta interessado: o agente reabre, o número sai do bloqueio e o bot responde', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      encerrar,
      { json: { reabrir: true, motivo: 'Pediu orçamento de site.' } },
      responder('Claro! O site sai a partir de R$ 900. Quer que eu explique?'),
    ])
    await m.receber(doLead(cenario, 'NAO-1', { conversation: 'não tenho interesse' }))
    await m.drenar()
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)

    const depois = T0 + 30 * DIA
    await m.receber(
      doLead(cenario, 'VOLTA-2', { conversation: 'mudei de ideia, quanto fica um site?' }, depois),
      depois,
    )
    await m.drenar(depois + 60_000)

    expect(m.modelo.pedidos).toHaveLength(3)
    expect(m.modelo.pedidos[1].esquemaJson).toMatchObject({ required: ['reabrir', 'motivo'] })
    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
      'Claro! O site sai a partir de R$ 900. Quer que eu explique?',
    ])
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )
    expect(await ultimaConversa(cenario)).toMatchObject({
      encerradaEm: null,
      motivoDoEncerramento: null,
    })
  })

  it('recusou e volta reclamando: segue bloqueado, sem resposta, e a mensagem fica na caixa', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [encerrar, { json: { reabrir: false, motivo: 'Reclamação.' } }])
    // Recusa decidida pelo modelo (com bloqueio global e sem despedida: o lead pediu para parar).
    // "para de mandar" sozinho hoje encerra pela regra fixa, sem modelo nem bloqueio.
    await m.receber(doLead(cenario, 'NAO-2', { conversation: 'já falei, para de mandar' }))
    await m.drenar()
    const depois = T0 + 10 * DIA
    await m.receber(
      doLead(cenario, 'RECLAMA', { conversation: 'eu falei pra parar, vou denunciar' }, depois),
      depois,
    )
    await m.drenar(depois + 60_000)

    expect(m.modelo.pedidos).toHaveLength(2)
    expect(m.provedor.textos).toHaveLength(0)
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)
    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({
      motivoDoEncerramento: 'recusa',
      ultimaMensagemPrevia: 'eu falei pra parar, vou denunciar',
    })
    expect(conversa.naoLidas).toBeGreaterThan(0)
  })

  it('evento repetido da própria recusa não reabre nem chama o modelo de novo', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [encerrar])
    await m.receber(doLead(cenario, 'NAO-3', { conversation: 'não quero' }))
    await m.tratar(m.fila.shift()!.evento)
    const responderEvento = m.fila.shift()!.evento
    await m.tratar(responderEvento)
    await m.tratar(responderEvento, T0 + 200_000)
    expect(m.modelo.pedidos).toHaveLength(1)
    expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
  })

  it('recusa que chega só com o código opaco (@lid) bloqueia o telefone da conversa', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Posso explicar?'), encerrar])
    const lid = '223456789012345@lid'
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'LIDR-1',
        remoteJid: lid,
        chave: { senderPn: jidDe(cenario.lead.telefone) },
        conteudo: { conversation: 'oi' },
      }),
    )
    await m.drenar()
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'LIDR-2',
        remoteJid: lid,
        conteudo: { conversation: 'não quero, para de mandar' },
        horario: T0 + 180_000,
      }),
      T0 + 180_000,
    )
    await m.drenar(T0 + 240_000)
    expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)
  })
})

describe('devolução ao bot (TS3)', () => {
  /** O evento `passagem.devolvida` é do módulo de passagem (registro): o teste passa por ele. */
  const devolver = (
    m: ReturnType<typeof montar>,
    cenario: Cenario,
    conversaId: string,
    agora: number,
  ) =>
    criarModuloDePassagem(m.deps).evento!(
      { tipo: 'passagem.devolvida', contaId: cenario.contaId, conversaId },
      m.contexto(agora),
    )

  it('mensagem do lead pendente: ao devolver, o bot responde com o histórico inteiro', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      { json: { acao: 'passar_interesse', texto: '', resumo: 'Quer orçamento.' } },
      responder('Isso, R$ 750 como combinamos, e o prazo eu confirmo por aqui.'),
    ])
    await m.receber(doLead(cenario, 'DV-1', { conversation: 'quero um orçamento' }))
    await m.drenar()
    const conversa = await ultimaConversa(cenario)
    await m.repo.registrarHumanaDoAparelho(
      conversa.id,
      {
        idProvedor: 'DV-H',
        tipo: 'texto',
        texto: 'Oi, aqui é o Marcio! Faço por R$ 750.',
        midia: null,
        horarioProvedor: T0 + 150_000,
      },
      T0 + 150_000,
    )
    await m.receber(
      doLead(cenario, 'DV-2', { conversation: 'fechado, e o prazo?' }, T0 + 200_000),
      T0 + 200_000,
    )
    await m.drenar(T0 + 210_000)
    expect(m.provedor.textos).toHaveLength(0)

    await m.repo.devolverAoBot(conversa.id, T0 + 300_000)
    await devolver(m, cenario, conversa.id, T0 + 301_000)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Isso, R$ 750 como combinamos, e o prazo eu confirmo por aqui.',
    ])
    const enviados = JSON.stringify(m.modelo.pedidos[1].mensagens)
    expect(enviados).toContain(
      '[escrita pela pessoa responsável] Oi, aqui é o Marcio! Faço por R$ 750.',
    )
    expect(enviados).toContain('fechado, e o prazo?')

    // evento repetido não responde de novo
    await devolver(m, cenario, conversa.id, T0 + 400_000)
    expect(m.provedor.textos).toHaveLength(1)
    expect(m.modelo.pedidos).toHaveLength(2)
  })

  it('última mensagem da pessoa responsável: ao devolver, não envia nada', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      { json: { acao: 'passar_interesse', texto: '', resumo: 'Quer orçamento.' } },
    ])
    await m.receber(doLead(cenario, 'DV-3', { conversation: 'quero um orçamento' }))
    await m.drenar()
    const conversa = await ultimaConversa(cenario)
    await m.repo.registrarHumanaDoAparelho(
      conversa.id,
      {
        idProvedor: 'DV-H2',
        tipo: 'texto',
        texto: 'Te mando a proposta amanhã!',
        midia: null,
        horarioProvedor: T0 + 150_000,
      },
      T0 + 150_000,
    )
    await m.repo.devolverAoBot(conversa.id, T0 + 300_000)
    await devolver(m, cenario, conversa.id, T0 + 301_000)
    expect(m.provedor.textos).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(1)
  })
})

describe('o bot responde qualquer que seja a oferta (#210)', () => {
  async function leadEscreve(cenario: Cenario, id: string) {
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
    await m.receber(doLead(cenario, id, { conversation: 'como funciona?' }))
    await m.drenar()
    return m
  }

  it('conta de antes das trilhas e conta com a trilha escolhida: o bot responde como sempre', async () => {
    const antiga = await prepararCenario()
    expect(
      (
        await repositorioDePerfil(
          antiga.d1,
          antiga.contaId,
          vendedorPrincipalDa(antiga.contaId),
        ).oferta()
      ).trilhaEscolhida,
    ).toBe(null)
    expect((await leadEscreve(antiga, 'OF-3')).provedor.textos).toHaveLength(1)

    const nova = await prepararCenario()
    await repositorioDePerfil(
      nova.d1,
      nova.contaId,
      vendedorPrincipalDa(nova.contaId),
    ).salvarTrilha('marketing', T0)
    expect((await leadEscreve(nova, 'OF-4')).provedor.textos).toHaveLength(1)
  })
})

describe('o bot consulta a assinatura antes de responder (TS7)', () => {
  const devolver = (
    m: ReturnType<typeof montar>,
    cenario: Cenario,
    conversaId: string,
    agora: number,
  ) =>
    criarModuloDePassagem(m.deps).evento!(
      { tipo: 'passagem.devolvida', contaId: cenario.contaId, conversaId },
      m.contexto(agora),
    )

  /** Recebe a mensagem do lead e entrega a fila; devolve o que o bot fez. */
  async function leadEscreve(cenario: Cenario, id: string) {
    await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
    await m.receber(doLead(cenario, id, { conversation: 'vocês fazem site?' }))
    await m.drenar()
    return m
  }

  it('conta sem assinatura: o bot não responde e a mensagem fica na caixa de entrada', async () => {
    const cenario = await prepararCenarioSemAssinatura()
    const m = await leadEscreve(cenario, 'AS-1')

    expect(m.provedor.textos).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(0)
    const conversa = await ultimaConversa(cenario)
    expect(conversa).toMatchObject({
      estagio: 'respondeu',
      ultimaMensagemPrevia: 'vocês fazem site?',
    })
    expect((await m.repo.historico(conversa.id)).at(-1)).toMatchObject({ autor: 'lead' })
  })

  it('abriu o pagamento e ainda não pagou: o bot não responde', async () => {
    const cenario = await prepararCenarioSemAssinatura()
    await repositorioDeAssinaturas(cenario.d1, cenario.contaId).reservarVaga({
      meio: 'pix_automatico',
      agora: T0,
    })
    const m = await leadEscreve(cenario, 'AS-2')
    expect(m.provedor.textos).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(0)
  })

  // Um cenário por teste: juntos, passavam do limite de 5 s na VPS do CI (#223).
  for (const estado of ['vencida_leitura', 'encerrada'] as const) {
    it(`assinatura ${estado === 'encerrada' ? 'encerrada' : 'vencida (dias de leitura)'}: o bot não responde`, async () => {
      const cenario = await prepararCenario()
      await daConta(cenario.d1, cenario.contaId).atualizar(assinaturas, {
        estado,
        periodoAte: T0 - 2 * DIA_EM_MS,
        vencidaEm: T0 - DIA_EM_MS,
        encerradaEm: estado === 'encerrada' ? T0 : null,
        proximaCobrancaEm: null,
      })
      const m = await leadEscreve(cenario, `AS-3-${estado}`)
      expect(m.provedor.textos).toHaveLength(0)
      expect(m.modelo.pedidos).toHaveLength(0)
    })
  }

  it('assinatura paga: o bot responde', async () => {
    const paga = await prepararCenario()
    expect((await leadEscreve(paga, 'AS-4')).provedor.textos).toHaveLength(1)
  })

  it('assinatura em nova tentativa de cobrança: o bot responde', async () => {
    const emTentativa = await prepararCenario()
    await daConta(emTentativa.d1, emTentativa.contaId).atualizar(assinaturas, {
      estado: 'em_tentativa',
      novaTentativaEm: T0 + DIA_EM_MS,
    })
    expect((await leadEscreve(emTentativa, 'AS-5')).provedor.textos).toHaveLength(1)
  })

  it('conta isenta do fundador, sem assinatura: o bot responde', async () => {
    const fundador = await prepararCenarioSemAssinatura()
    await daConta(fundador.d1, fundador.contaId).atualizar(contas, { papel: 'fundador' })
    expect((await leadEscreve(fundador, 'AS-6')).provedor.textos).toHaveLength(1)
  })

  it('devolução ao bot sem assinatura: a mensagem pendente do lead continua sem resposta', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    const m = montar(cenario, [
      { json: { acao: 'passar_interesse', texto: '', resumo: 'Quer orçamento.' } },
      responder('Claro, te explico.'),
    ])
    await m.receber(doLead(cenario, 'AS-7', { conversation: 'quero um orçamento' }))
    await m.drenar()
    const conversa = await ultimaConversa(cenario)
    await m.receber(
      doLead(cenario, 'AS-8', { conversation: 'e o prazo?' }, T0 + 200_000),
      T0 + 200_000,
    )
    await m.drenar(T0 + 210_000)

    // A assinatura venceu enquanto a pessoa cuidava da conversa.
    await daConta(cenario.d1, cenario.contaId).atualizar(assinaturas, {
      estado: 'vencida_leitura',
      periodoAte: T0,
      vencidaEm: T0 + 250_000,
      proximaCobrancaEm: null,
    })
    await m.repo.devolverAoBot(conversa.id, T0 + 300_000)
    await devolver(m, cenario, conversa.id, T0 + 301_000)
    expect(m.provedor.textos).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(1)

    // Voltou a pagar: a mesma devolução, entregue de novo, responde.
    await daConta(cenario.d1, cenario.contaId).atualizar(assinaturas, {
      estado: 'ativa',
      periodoAte: T0 + 30 * DIA_EM_MS,
      vencidaEm: null,
    })
    await devolver(m, cenario, conversa.id, T0 + 400_000)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual(['Claro, te explico.'])
  })
})

describe('conversa de quem o bot não abordou, gravada antes do número único e posta no fluxo (TS4a)', () => {
  /** Conversa de não abordado que já existia antes de 17/11/2026 (hoje elas não nascem mais). */
  async function externaAntiga(
    m: ReturnType<typeof montar>,
    telefone: string,
    id: string,
    texto: string,
    horario: number,
  ) {
    const externa = await m.repo.abrirConversaExterna(
      { telefone, jid: jidDe(telefone), nome: null },
      horario,
    )
    await m.repo.registrarRecebida(
      externa.id,
      { idProvedor: id, tipo: 'texto', texto, midia: null, horarioProvedor: horario },
      horario,
    )
    return externa
  }

  const devolver = (
    m: ReturnType<typeof montar>,
    cenario: Cenario,
    conversaId: string,
    agora: number,
  ) =>
    criarModuloDePassagem(m.deps).evento!(
      { tipo: 'passagem.devolvida', contaId: cenario.contaId, conversaId },
      m.contexto(agora),
    )

  const deFora = (cenario: Cenario, telefone: string, id: string, texto: string, horario: number) =>
    avisoDeMensagem({
      instancia: cenario.instancia,
      id,
      remoteJid: jidDe(telefone),
      conteudo: { conversation: texto },
      horario,
    })

  it('o bot só responde depois de posta no fluxo E devolvida ao bot', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [
      responder('Fazemos sim! Faço sites para pequenas empresas. O que você precisa?'),
      responder('Pode ser amanhã cedo?'),
    ])
    const estranho = celularNovo()

    // Fora do fluxo: a mensagem nova é ignorada.
    const externa = await externaAntiga(m, estranho, 'FX-1', 'vocês fazem site?', T0 + 60_000)
    await m.receber(deFora(cenario, estranho, 'FX-0', 'oi?', T0 + 65_000), T0 + 65_000)
    await m.drenar()
    expect(await m.repo.mensagemPeloIdProvedor('FX-0')).toBeNull()
    expect(m.provedor.textos).toHaveLength(0)

    // Posta no fluxo: aparece no funil, com o usuário falando; o bot continua calado.
    expect(await m.repo.colocarNoFluxo(externa.id, T0 + 70_000)).toMatchObject({
      origem: 'externa',
      estagio: 'respondeu',
      falando: 'usuario',
    })
    await m.receber(deFora(cenario, estranho, 'FX-2', 'alguém aí?', T0 + 80_000), T0 + 80_000)
    await m.drenar(T0 + 90_000)
    expect(m.fila).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(0)

    // Devolvida ao bot: responde a mensagem pendente, com o perfil e o histórico inteiro.
    await m.repo.devolverAoBot(externa.id, T0 + 100_000)
    await devolver(m, cenario, externa.id, T0 + 101_000)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Fazemos sim! Faço sites para pequenas empresas. O que você precisa?',
    ])
    const enviados = JSON.stringify(m.modelo.pedidos[0])
    expect(enviados).toContain('vocês fazem site?')
    expect(enviados).toContain('alguém aí?')
    expect(enviados).toContain('Marcio faz sites para pequenas empresas')
    // Foi o contato quem chamou (TS6): nada de "não encontramos site no Google".
    expect(m.modelo.pedidos[0].sistema).toContain('foi ele quem procurou')
    expect(m.modelo.pedidos[0].sistema).not.toContain('não encontramos site no Google')

    // Daí em diante o bot atende como em qualquer conversa.
    await m.receber(deFora(cenario, estranho, 'FX-3', 'quero ver', T0 + 200_000), T0 + 200_000)
    await m.drenar(T0 + 210_000)
    expect(m.provedor.textos).toHaveLength(2)

    // Não vira "abordado" nem resposta a abordagem no monitor de saúde.
    const depois = await m.repo.obter(externa.id)
    expect(depois).toMatchObject({ origem: 'externa', abordadoEm: null, respondeuEm: null })
    const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
    expect(saude).toHaveLength(0)
  })

  it('pedido claro de parar (regra fixa): encerra só nesta conta, sem bloqueio global, e solta a reserva', async () => {
    const cenario = await prepararCenario()
    // Se fosse consultado, o modelo encerraria com despedida (e a regra larga bloquearia).
    const m = montar(cenario, [
      {
        json: {
          acao: 'encerrar',
          texto: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
          resumo: '',
        },
      },
    ])
    const estranho = celularNovo()
    const externa = await externaAntiga(m, estranho, 'FP-1', 'oi', T0 + 60_000)
    await m.repo.colocarNoFluxo(externa.id, T0 + 70_000)
    await m.repo.devolverAoBot(externa.id, T0 + 80_000)

    await m.receber(
      deFora(cenario, estranho, 'FP-2', 'para de me mandar mensagem', T0 + 90_000),
      T0 + 90_000,
    )
    await m.drenar(T0 + 100_000)
    expect(m.modelo.pedidos).toHaveLength(0)
    expect(m.provedor.textos).toEqual([])
    expect(await m.repo.obter(externa.id)).toMatchObject({ motivoDoEncerramento: 'recusa' })
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(estranho)).toBe(false)
    expect(
      await global(cenario.d1).primeiro(
        reservas,
        eq(reservas.telefone, telefoneDeComparacao(estranho)),
      ),
    ).toBeNull()
  })

  it('recusa decidida pelo modelo com a regra larga: vai para a lista de bloqueio global, como na main', async () => {
    const cenario = await prepararCenario()
    const m = montar(cenario, [
      {
        json: {
          acao: 'encerrar',
          texto: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
          resumo: '',
        },
      },
    ])
    const estranho = celularNovo()
    const externa = await externaAntiga(m, estranho, 'FM-1', 'oi', T0 + 60_000)
    await m.repo.colocarNoFluxo(externa.id, T0 + 70_000)
    await m.repo.devolverAoBot(externa.id, T0 + 80_000)

    // não é a mensagem inteira de um pedido claro: quem decide é o modelo
    await m.receber(
      deFora(
        cenario,
        estranho,
        'FM-2',
        'olha, não tenho interesse, para de me mandar mensagem',
        T0 + 90_000,
      ),
      T0 + 90_000,
    )
    await m.drenar(T0 + 100_000)
    expect(m.modelo.pedidos).toHaveLength(1)
    // pediu para parar: encerra sem despedida
    expect(m.provedor.textos).toEqual([])
    expect(await m.repo.obter(externa.id)).toMatchObject({ motivoDoEncerramento: 'recusa' })
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(estranho)).toBe(true)
    expect(
      await global(cenario.d1).primeiro(
        reservas,
        eq(reservas.telefone, telefoneDeComparacao(estranho)),
      ),
    ).toBeNull()
  })
})

describe('resposta do bot que se perde: a varredura passa a conversa ao usuário', () => {
  /** O banco de teste junta conversas de todos os testes: a varredura olha todas. */
  const SEM_LIMITE = {
    candidatas: 100_000,
    passagens: 100_000,
    porConta: 100_000,
    porContaPorDia: 100_000,
  }
  /** A mensagem do lead chega aqui neste instante. */
  const RECEBIDA = T0 + 60_000
  const VENCIDO = RECEBIDA + PRAZO_SEM_RESPOSTA_MS + 60_000

  /** O lead escreve e o bot falha em responder (IA fora do ar em todas as entregas da fila). */
  async function leadSemResposta(cenario: Cenario, id: string) {
    const conversa = await abordar(cenario)
    const m = montar(cenario, []) // modelo sem respostas: toda decisão lança
    await m.receber(doLead(cenario, id, { conversation: 'quanto custa?' }, RECEBIDA), RECEBIDA)
    await m.tratar(m.fila.shift()!.evento, RECEBIDA)
    const responder1 = m.fila.shift()!.evento
    for (let entrega = 0; entrega < 6; entrega += 1)
      await expect(m.tratar(responder1, RECEBIDA + 30_000)).rejects.toThrow()
    // a fila desistiu: o evento some
    return { m, conversa }
  }

  const varrer = (m: ReturnType<typeof montar>, agora: number) =>
    passarConversasSemResposta(m.contexto(agora), SEM_LIMITE)

  const passagensDe = (m: ReturnType<typeof montar>, conversaId: string) =>
    m.fila
      .map((x) => x.evento)
      .filter(
        (e): e is EventoDoTipo<'passagem.pedida'> =>
          e.tipo === 'passagem.pedida' && e.conversaId === conversaId,
      )

  it('o prazo cobre o atraso da resposta e todas as novas entregas da fila, com folga', () => {
    // 30 s, 1, 2, 4 e 8 minutos (`atrasoDaNovaTentativa` em `motor/src/index.ts`, 5 novas entregas)
    expect(ESPERA_DAS_NOVAS_ENTREGAS_S).toBe(930)
    expect(PRAZO_SEM_RESPOSTA_MS).toBeGreaterThan(
      (ATRASO_MAXIMO_DA_RESPOSTA_S + ESPERA_DAS_NOVAS_ENTREGAS_S) * 1000,
    )
    expect(PRAZO_SEM_RESPOSTA_MS).toBe(21 * 60_000 + 15_000)
  })

  it('resposta automática sem resposta do bot é silêncio de propósito: a varredura não passa', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [])
    await m.receber(
      doLead(
        cenario,
        'SR-AUTO',
        {
          conversation:
            'Barbearia Exemplo B agradece seu contato. No momento estamos em atendimento e assim que possível retornaremos.',
        },
        RECEBIDA,
      ),
      RECEBIDA,
    )
    await m.drenar(RECEBIDA + 60_000)
    expect(m.modelo.pedidos).toHaveLength(0)

    await varrer(m, VENCIDO)
    expect(passagensDe(m, conversa.id)).toHaveLength(0)
    expect(await m.repo.obter(conversa.id)).toMatchObject({
      falando: 'bot',
      precisaDoUsuario: false,
      encerradaEm: null,
    })
  })

  describe('recusa que conta para a pausa de proteção', () => {
    const encerrar = {
      json: {
        acao: 'encerrar',
        texto: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
        resumo: '',
      },
    }
    const recusaDaSaude = async (cenario: Cenario) =>
      (await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)).find(
        (e) => e.tipo === 'recusa',
      )

    it('"já temos site": encerra, sem bloqueio global, e não conta para a pausa', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerrar])
      await m.receber(doLead(cenario, 'SITE', { conversation: 'Já temos site, obrigado.' }))
      await m.drenar()
      expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
      expect((await recusaDaSaude(cenario))?.detalhe).toEqual({ explicita: false })
      expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
        false,
      )
    })

    it('lead irritado ("isso é golpe?"): conta para a pausa, mas não entra na lista global', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerrar])
      await m.receber(
        doLead(cenario, 'GOLPE', { conversation: 'Isso é golpe? Quem te passou meu número?' }),
      )
      await m.drenar()
      expect((await recusaDaSaude(cenario))?.detalhe).toEqual({ explicita: true })
      expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
        false,
      )
    })

    it('"não tenho interesse": conta para a pausa e bloqueia para todos', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [encerrar])
      await m.receber(doLead(cenario, 'NAO-INT', { conversation: 'não tenho interesse' }))
      await m.drenar()
      expect((await recusaDaSaude(cenario))?.detalhe).toEqual({ explicita: true })
      expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
        true,
      )
    })

    it('recusa explícita depois de uma não explícita (conversa reaberta) promove o fato', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario)
      await m0(cenario, conversa.id)
      expect((await recusaDaSaude(cenario))?.detalhe).toEqual({ explicita: true })
    })
    async function m0(cenario: Cenario, conversaId: string) {
      const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
      await repo.encerrarPorRecusa(conversaId, null, T0 + 60_000, { bloquearParaTodos: false })
      expect((await recusaDaSaude(cenario))?.detalhe).toEqual({ explicita: false })
      await repo.encerrarPorRecusa(conversaId, null, T0 + 120_000, {
        bloquearParaTodos: false,
        explicita: true,
      })
      // e nunca rebaixa
      await repo.encerrarPorRecusa(conversaId, null, T0 + 180_000, { bloquearParaTodos: false })
    }
  })

  describe('atendente virtual da empresa: o modelo escolhe aguardar', () => {
    const EBJ =
      '*EBJ Odontologia:* Olá! No momento, posso ajudar apenas com assuntos relacionados ao atendimento odontológico da clínica'
    const aguardar = {
      json: { acao: 'aguardar', texto: '', resumo: 'Atendente virtual da clínica (triagem).' },
    }
    /** Passagens publicadas, na fila ou já separadas pelo `drenar`. */
    const todasAsPassagens = (m: ReturnType<typeof montar>, conversaId: string) =>
      [...m.outros, ...m.fila]
        .map((x) => x.evento)
        .filter((e) => e.tipo === 'passagem.pedida' && e.conversaId === conversaId)

    it('nada enviado, conversa aberta com o bot, e a varredura não passa ao usuário', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario)
      const m = montar(cenario, [aguardar])
      await m.receber(doLead(cenario, 'EBJ-1', { conversation: EBJ }, RECEBIDA), RECEBIDA)
      await m.drenar(RECEBIDA + 60_000)

      expect(m.modelo.pedidos).toHaveLength(1)
      expect(m.provedor.textos).toHaveLength(0)
      expect(todasAsPassagens(m, conversa.id)).toHaveLength(0)
      expect(await m.repo.obter(conversa.id)).toMatchObject({
        falando: 'bot',
        precisaDoUsuario: false,
        encerradaEm: null,
        motivoDoEncerramento: null,
        // não foi uma pessoa: volta a contar como sem resposta, e as retomadas seguem
        respondeuEm: null,
        estagio: 'abordado',
      })
      expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
        false,
      )
      const saude = await daConta(cenario.d1, cenario.contaId).selecionar(eventosDeSaude)
      expect(saude.map((e) => e.tipo)).toContain('resposta_automatica')
      expect(saude.map((e) => e.tipo)).not.toContain('recusa')

      await varrer(m, VENCIDO)
      expect(todasAsPassagens(m, conversa.id)).toHaveLength(0)
      expect(await m.repo.obter(conversa.id)).toMatchObject({
        falando: 'bot',
        precisaDoUsuario: false,
      })
    })

    it('depois do aguardar, a pessoa escreve e a resposta se perde: a varredura passa', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario)
      const m = montar(cenario, [aguardar]) // a segunda decisão lança (IA fora do ar)
      await m.receber(doLead(cenario, 'EBJ-2', { conversation: EBJ }, RECEBIDA), RECEBIDA)
      await m.drenar(RECEBIDA + 60_000)
      expect(m.modelo.pedidos).toHaveLength(1)

      const depois = RECEBIDA + 30 * 60_000
      await m.receber(
        doLead(
          cenario,
          'EBJ-HUMANO',
          { conversation: 'Oi, sou a dentista. Do que se trata?' },
          depois,
        ),
        depois,
      )
      await m.tratar(m.fila.shift()!.evento, depois)
      const evento = m.fila.shift()!.evento
      for (let entrega = 0; entrega < 6; entrega += 1)
        await expect(m.tratar(evento, depois + 30_000)).rejects.toThrow()

      await varrer(m, depois + PRAZO_SEM_RESPOSTA_MS + 60_000)
      expect(todasAsPassagens(m, conversa.id)).toEqual([
        expect.objectContaining({ motivo: 'sem_resposta_do_assistente' }),
      ])
    })

    it('aguardar com a mensagem chegando bem depois da abordagem: vira passagem ao usuário', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario)
      const m = montar(cenario, [aguardar])
      const tarde = T0 + 2 * 60 * 60_000
      await m.receber(doLead(cenario, 'EBJ-3', { conversation: EBJ }, tarde), tarde)
      await m.drenar(tarde + 60_000)

      expect(m.provedor.textos).toHaveLength(0)
      expect(todasAsPassagens(m, conversa.id)).toEqual([
        expect.objectContaining({ motivo: 'possivel_mensagem_automatica' }),
      ])
      expect(await m.repo.obter(conversa.id)).toMatchObject({ precisaDoUsuario: true })

      // O lead não recebe aviso: ele cairia no robô da empresa (casos reais de 18 e 19/11). Com o
      // número desconectado, o usuário é avisado por e-mail e nada passa pelo WhatsApp.
      await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { estado: 'desconectada' })
      const proibido = () => {
        throw new Error('o lead não pode receber aviso')
      }
      const pedida = todasAsPassagens(m, conversa.id)[0] as EventoDoTipo<'passagem.pedida'>
      const resultado = await tratarPassagemPedida(pedida, {
        d1: cenario.d1,
        provedor: { enviarTexto: proibido },
        criarModelo: proibido,
        gerarAviso: proibido,
        siteUrl: 'https://pj-closer.teste',
        agora: tarde + 60_000,
      })
      expect(resultado).toMatchObject({ nova: true, lead: 'sem_aviso_ao_lead' })

      // O usuário confere e devolve: o bot espera uma pessoa, sem decidir de novo (o modelo
      // simulado não tem mais respostas) e sem passar a conversa outra vez.
      await m.repo.devolverAoBot(conversa.id, tarde + 120_000)
      await responderAposDevolucao(
        { contaId: cenario.contaId, conversaId: conversa.id },
        m.contexto(tarde + 130_000),
        m.deps,
      )
      expect(m.modelo.pedidos).toHaveLength(1)
      expect(todasAsPassagens(m, conversa.id)).toHaveLength(1)
      expect(m.provedor.textos).toHaveLength(0)
    })

    it('"não tenho interesse" continua encerrando por recusa', async () => {
      const cenario = await prepararCenario()
      await abordar(cenario)
      const m = montar(cenario, [
        { json: { acao: 'encerrar', texto: 'Entendido, obrigado pela atenção.', resumo: '' } },
      ])
      await m.receber(doLead(cenario, 'EBJ-RECUSA', { conversation: 'não tenho interesse' }))
      await m.drenar()

      expect(m.modelo.pedidos).toHaveLength(1)
      expect((await ultimaConversa(cenario)).motivoDoEncerramento).toBe('recusa')
    })
  })

  it('IA fora do ar em todas as tentativas: passa ao usuário com motivo próprio, uma vez só', async () => {
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-1')
    expect(await m.repo.obter(conversa.id)).toMatchObject({
      falando: 'bot',
      precisaDoUsuario: false,
    })

    // dentro do prazo (a fila ainda poderia estar tentando): nada
    await varrer(m, RECEBIDA + PRAZO_SEM_RESPOSTA_MS - 60_000)
    expect(passagensDe(m, conversa.id)).toHaveLength(0)

    await varrer(m, VENCIDO)
    expect(passagensDe(m, conversa.id)).toEqual([
      {
        tipo: 'passagem.pedida',
        contaId: cenario.contaId,
        conversaId: conversa.id,
        motivo: 'sem_resposta_do_assistente',
        resumo: expect.stringContaining('não conseguiu responder'),
      },
    ])
    expect(await m.repo.obter(conversa.id)).toMatchObject({
      falando: 'usuario',
      precisaDoUsuario: true,
      pausadoAte: null,
      estagio: 'respondeu',
    })

    // rodar de novo (pela rotina do módulo) não passa duas vezes
    await m.modulo.rotina!(m.contexto(VENCIDO + 5 * 60_000))
    await varrer(m, VENCIDO + 10 * 60_000)
    expect(passagensDe(m, conversa.id)).toHaveLength(1)
  })

  it('com a IA fora do ar e o número desconectado, o usuário ainda é avisado (passagem e e-mail)', async () => {
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-2')
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { estado: 'desconectada' })
    await varrer(m, VENCIDO)
    const [pedida] = passagensDe(m, conversa.id)

    const proibido = () => {
      throw new Error('fora do ar')
    }
    const resultado = await tratarPassagemPedida(pedida, {
      d1: cenario.d1,
      provedor: { enviarTexto: proibido },
      criarModelo: proibido,
      gerarAviso: proibido,
      siteUrl: 'https://pj-closer.teste',
      agora: VENCIDO,
    })
    // o lead não recebe aviso automático nesta passagem; o usuário é avisado por e-mail
    expect(resultado).toMatchObject({ nova: true, lead: 'sem_aviso_ao_lead' })
    const passagem = await repositorioDePassagens(cenario.d1, cenario.contaId).daConversa(
      conversa.id,
    )
    expect(passagem).toMatchObject({ motivo: 'sem_resposta_do_assistente', estado: 'aberta' })
    const emails = await repositorioDeEmails(cenario.d1, cenario.contaId).listar()
    expect(emails).toHaveLength(1)
  })

  it('resposta recusada pelo WhatsApp sem nova tentativa (erro 463) também passa ao usuário', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [responder('Oi! Tudo bem?')])
    await m.receber(doLead(cenario, 'SR-463', { conversation: 'oi' }, RECEBIDA), RECEBIDA)
    m.provedor.enviarTexto = async () => {
      throw new ErroDoProvedor('restricao_de_envio', 'erro 463', false, 500)
    }
    await m.drenar(RECEBIDA)
    await varrer(m, VENCIDO)
    expect(passagensDe(m, conversa.id)).toHaveLength(1)
  })

  describe('fica de fora', () => {
    it('conversa que o bot respondeu', async () => {
      const cenario = await prepararCenario()
      const conversa = await abordar(cenario)
      const m = montar(cenario, [responder('Oi! Posso te contar como funciona?')])
      await m.receber(doLead(cenario, 'SR-OK', { conversation: 'oi' }, RECEBIDA), RECEBIDA)
      await m.drenar(RECEBIDA + 30_000)
      await varrer(m, VENCIDO)
      expect(passagensDe(m, conversa.id)).toHaveLength(0)
      expect((await m.repo.obter(conversa.id))?.falando).toBe('bot')
    })

    it('mensagem recebida há mais de 6 horas', async () => {
      const cenario = await prepararCenario()
      const { m, conversa } = await leadSemResposta(cenario, 'SR-VELHA')
      await varrer(m, RECEBIDA + JANELA_SEM_RESPOSTA_MS + 60_000)
      expect(passagensDe(m, conversa.id)).toHaveLength(0)
    })

    // Um cenário por teste: juntos, chegavam perto do limite de 5 s na VPS do CI (#223).
    for (const mudar of ['assumir', 'pausar', 'encerrar'] as const) {
      const titulo = {
        assumir: 'conversa com o usuário falando',
        pausar: 'conversa pausada por mensagem do aparelho',
        encerrar: 'conversa encerrada',
      }[mudar]
      it(titulo, async () => {
        const cenario = await prepararCenario()
        const { m, conversa } = await leadSemResposta(cenario, `SR-${mudar}`)
        if (mudar === 'assumir') await m.repo.assumir(conversa.id, RECEBIDA + 1_000)
        if (mudar === 'pausar')
          await m.repo.registrarHumanaDoAparelho(
            conversa.id,
            {
              idProvedor: `SR-HUMANA-${cenario.contaId}`,
              tipo: 'texto',
              texto: 'Oi, já te respondo!',
              midia: null,
              horarioProvedor: RECEBIDA - 5_000, // gravada antes da mensagem do lead
            },
            RECEBIDA + 1_000,
          )
        if (mudar === 'encerrar') await m.repo.marcarPerdido(conversa.id, RECEBIDA + 1_000)
        await varrer(m, VENCIDO)
        expect(passagensDe(m, conversa.id)).toHaveLength(0)
      })
    }

    it('conta sem assinatura que libere o bot', async () => {
      const cenario = await prepararCenarioSemAssinatura()
      const conversa = await abordar(cenario)
      const m = montar(cenario, [])
      await m.receber(doLead(cenario, 'SR-SEM', { conversation: 'oi' }, RECEBIDA), RECEBIDA)
      await m.drenar(RECEBIDA) // sem assinatura o bot nem tenta
      await varrer(m, VENCIDO)
      expect(passagensDe(m, conversa.id)).toHaveLength(0)
      expect((await m.repo.obter(conversa.id))?.precisaDoUsuario).toBe(false)
    })

    it('número na lista de bloqueio', async () => {
      const bloqueada = await prepararCenario()
      const a = await leadSemResposta(bloqueada, 'SR-BLOQ')
      await repositorioDeBloqueios(bloqueada.d1).bloquear(
        bloqueada.lead.telefone,
        'recusa',
        null,
        T0,
      )
      await varrer(a.m, VENCIDO)
      expect(passagensDe(a.m, a.conversa.id)).toHaveLength(0)
    })

    it('conversa que chegou ao teto de mensagens', async () => {
      const noTeto = await prepararCenario()
      const b = await leadSemResposta(noTeto, 'SR-TETO')
      await daConta(noTeto.d1, noTeto.contaId).atualizar(tabelaDeConversas, { mensagensDoBot: 15 })
      await varrer(b.m, VENCIDO)
      expect(passagensDe(b.m, b.conversa.id)).toHaveLength(0)
    })

    it('conversa devolvida ao bot há pouco: o prazo recomeça na devolução', async () => {
      const cenario = await prepararCenario()
      const { m, conversa } = await leadSemResposta(cenario, 'SR-DEV')
      await varrer(m, VENCIDO)
      expect(passagensDe(m, conversa.id)).toHaveLength(1)

      // horas depois a pessoa devolve; o bot ainda vai tentar responder (e a fila, repetir)
      const devolvida = RECEBIDA + 2 * 60 * 60_000
      await m.repo.devolverAoBot(conversa.id, devolvida)
      await varrer(m, devolvida + 5 * 60_000)
      expect(passagensDe(m, conversa.id)).toHaveLength(1)
      // se o bot continuar sem responder, a conversa volta para a pessoa
      await varrer(m, devolvida + PRAZO_SEM_RESPOSTA_MS + 60_000)
      expect(passagensDe(m, conversa.id)).toHaveLength(2)
    })
  })

  it('respeita o limite de passagens por rodada', async () => {
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-LIM')
    expect(await passarConversasSemResposta(m.contexto(VENCIDO), { passagens: 0 })).toBe(0)
    expect(passagensDe(m, conversa.id)).toHaveLength(0)
  })

  /** Mais uma conversa da mesma conta com a última mensagem do lead, recebida em `RECEBIDA`. */
  async function outraSemResposta(cenario: Cenario, m: ReturnType<typeof montar>) {
    const conversa = await m.repo.abrirConversaDoBot(
      {
        leadId: cenario.lead.id,
        campanhaId: null,
        telefone: celularNovo(),
        nomeDoContato: 'Outra empresa',
      },
      T0,
    )
    await m.repo.registrarEnvioDoBot(
      conversa.id,
      {
        texto: 'Oi! Posso te mostrar um site?',
        idProvedor: `AB-${conversa.id}`,
        iniciadaPeloBot: true,
      },
      T0,
    )
    await m.repo.registrarRecebida(
      conversa.id,
      {
        idProvedor: `LEAD-${conversa.id}`,
        tipo: 'texto',
        texto: 'quanto custa?',
        midia: null,
        horarioProvedor: RECEBIDA,
      },
      RECEBIDA,
    )
    return conversa.id
  }

  it('no máximo 3 conversas da mesma conta por rodada; as demais ficam para a seguinte', async () => {
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-CONTA')
    const ids = [conversa.id]
    for (let i = 0; i < 3; i += 1) ids.push(await outraSemResposta(cenario, m))
    expect(new Set(ids).size).toBe(4)
    const passadasDaConta = () => ids.filter((id) => passagensDe(m, id).length > 0).length

    const semLimiteGlobal = { candidatas: 100_000, passagens: 100_000, porContaPorDia: 100_000 }
    await passarConversasSemResposta(m.contexto(VENCIDO), semLimiteGlobal)
    expect(passadasDaConta()).toBe(3)
    await passarConversasSemResposta(m.contexto(VENCIDO + 5 * 60_000), semLimiteGlobal)
    expect(passadasDaConta()).toBe(4)
  })

  it('teto diário por conta: passado o teto, as conversas ficam como estão', async () => {
    expect(LIMITE_DE_PASSAGENS_POR_CONTA_POR_DIA).toBe(6)
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-DIA')
    const ids = [conversa.id]
    for (let i = 0; i < 3; i += 1) ids.push(await outraSemResposta(cenario, m))
    const passadas = () => ids.filter((id) => passagensDe(m, id).length > 0)
    const limites = { ...SEM_LIMITE, porContaPorDia: 2 }

    await passarConversasSemResposta(m.contexto(VENCIDO), limites)
    expect(passadas()).toHaveLength(2)
    // o módulo de passagem registra as duas (é a contagem do dia que a varredura lê)
    const proibido = () => {
      throw new Error('fora do ar')
    }
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { estado: 'desconectada' })
    for (const id of passadas())
      await tratarPassagemPedida(passagensDe(m, id)[0], {
        d1: cenario.d1,
        provedor: { enviarTexto: proibido },
        criarModelo: proibido,
        gerarAviso: proibido,
        siteUrl: 'https://pj-closer.teste',
        agora: VENCIDO,
      })

    // rodadas seguintes do mesmo dia: nada mais passa nesta conta
    await passarConversasSemResposta(m.contexto(VENCIDO + 5 * 60_000), limites)
    await passarConversasSemResposta(m.contexto(VENCIDO + 10 * 60_000), limites)
    expect(passadas()).toHaveLength(2)
    const deFora = ids.filter((id) => !passadas().includes(id))
    for (const id of deFora)
      expect(await m.repo.obter(id)).toMatchObject({ falando: 'bot', precisaDoUsuario: false })
  })

  it('pagina as candidatas: as que ficam de fora de propósito não tapam a vez das outras', async () => {
    // parada há mais tempo e fora de propósito (conta sem assinatura): vem antes na lista
    const semAssinatura = await prepararCenarioSemAssinatura()
    const fora = await abordar(semAssinatura)
    const mFora = montar(semAssinatura, [])
    await mFora.receber(
      doLead(semAssinatura, 'SR-PAG-FORA', { conversation: 'oi' }, RECEBIDA - 60_000),
      RECEBIDA - 60_000,
    )
    await mFora.drenar(RECEBIDA - 60_000)

    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-PAG')
    // uma candidata por página: sem continuar a lista, a varredura pararia na primeira
    await passarConversasSemResposta(m.contexto(VENCIDO), { ...SEM_LIMITE, pagina: 1 })
    expect(passagensDe(m, conversa.id)).toHaveLength(1)
    expect(passagensDe(m, fora.id)).toHaveLength(0)
  })

  it('segunda perda na mesma conversa: passagem e aviso próprios, de novo', async () => {
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-2X')
    const proibido = () => {
      throw new Error('fora do ar')
    }
    const passagem = (agora: number) => ({
      d1: cenario.d1,
      provedor: { enviarTexto: proibido },
      criarModelo: proibido,
      gerarAviso: proibido,
      siteUrl: 'https://pj-closer.teste',
      agora,
    })
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { estado: 'desconectada' })

    await varrer(m, VENCIDO)
    const [primeira] = passagensDe(m, conversa.id)
    expect(await tratarPassagemPedida(primeira, passagem(VENCIDO))).toMatchObject({ nova: true })

    // a pessoa devolve ao bot; horas depois o lead escreve de novo e o bot falha outra vez
    const devolvida = RECEBIDA + 60 * 60_000
    await m.repo.devolverAoBot(conversa.id, devolvida)
    await repositorioDePassagens(cenario.d1, cenario.contaId).devolver(conversa.id, devolvida)
    const outraVez = RECEBIDA + 3 * 60 * 60_000
    await m.receber(doLead(cenario, 'SR-2X-B', { conversation: 'alguém aí?' }, outraVez), outraVez)
    await m.tratar(m.fila.find((x) => x.evento.tipo === 'aviso.recebido')!.evento, outraVez)

    await varrer(m, outraVez + PRAZO_SEM_RESPOSTA_MS + 60_000)
    const pedidas = passagensDe(m, conversa.id)
    expect(pedidas).toHaveLength(2)
    expect(pedidas[1].resumo).not.toBe(pedidas[0].resumo)
    const segunda = await tratarPassagemPedida(
      pedidas[1],
      passagem(outraVez + PRAZO_SEM_RESPOSTA_MS + 60_000),
    )
    expect(segunda).toMatchObject({ nova: true })
    expect(segunda.passagemId).not.toBe(
      primeira && (await tratarPassagemPedida(primeira, passagem(VENCIDO))).passagemId,
    )
    // dois avisos ao usuário (um e-mail por passagem)
    expect(await repositorioDeEmails(cenario.d1, cenario.contaId).listar()).toHaveLength(2)
  })

  it('o lead não recebe aviso automático e, devolvida ao bot, a conversa é respondida', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const foraDoAr = () => {
      throw new Error('IA fora do ar')
    }
    // a IA falha nas 6 entregas e volta depois
    const m = montar(cenario, [
      ...Array.from({ length: 6 }, () => foraDoAr),
      responder('Oi! Um site simples sai a partir de R$ 900.'),
    ])
    await m.receber(
      doLead(cenario, 'SR-DEVOLVE', { conversation: 'quanto custa?' }, RECEBIDA),
      RECEBIDA,
    )
    await m.tratar(m.fila.shift()!.evento, RECEBIDA)
    const responder1 = m.fila.shift()!.evento
    for (let entrega = 0; entrega < 6; entrega += 1)
      await expect(m.tratar(responder1, RECEBIDA + 30_000)).rejects.toThrow('IA fora do ar')

    await varrer(m, VENCIDO)
    const [pedida] = passagensDe(m, conversa.id)
    // o módulo de passagem de verdade, com o número conectado e o provedor simulado
    const resultado = await tratarPassagemPedida(pedida, {
      d1: cenario.d1,
      provedor: m.provedor,
      criarModelo: foraDoAr,
      gerarAviso: foraDoAr,
      siteUrl: 'https://pj-closer.teste',
      agora: VENCIDO,
    })
    expect(resultado).toMatchObject({ nova: true, lead: 'sem_aviso_ao_lead', usuario: 'enviado' })
    // só o usuário foi avisado: nada saiu para o telefone do lead
    expect(m.provedor.textos.length).toBeGreaterThan(0)
    expect(
      m.provedor.textos.filter(
        (t) => 'telefone' in t.para && t.para.telefone === cenario.lead.telefone,
      ),
    ).toHaveLength(0)
    // a última mensagem da conversa continua sendo a do lead
    expect((await m.repo.historico(conversa.id)).at(-1)).toMatchObject({ autor: 'lead' })

    // devolvida ao bot (pelo módulo de passagem), ele responde a mensagem que tinha ficado
    const avisosAoUsuario = m.provedor.textos.length
    await m.repo.devolverAoBot(conversa.id, VENCIDO + 60_000)
    await criarModuloDePassagem(m.deps).evento!(
      { tipo: 'passagem.devolvida', contaId: cenario.contaId, conversaId: conversa.id },
      m.contexto(VENCIDO + 60_000),
    )
    expect(m.provedor.textos.slice(avisosAoUsuario).map((t) => t.texto)).toEqual([
      'Oi! Um site simples sai a partir de R$ 900.',
    ])
    expect((await m.repo.historico(conversa.id)).at(-1)).toMatchObject({ autor: 'bot' })
  })

  it('a falha de um passo da rotina não impede o outro', async () => {
    const cenario = await prepararCenario()
    const { m, conversa } = await leadSemResposta(cenario, 'SR-ROT')
    // um aviso parado, para o primeiro passo (a conferência) ter o que publicar
    const corpo = normalizarAviso(doLead(cenario, 'SR-ROT-PARADO', { conversation: 'oi?' }))[0]
    await repositorioDeAvisos(cenario.d1).registrar(
      {
        provedor: 'whatsmiau',
        idNoProvedor: corpo.idUnico,
        instancia: corpo.instancia,
        tipo: corpo.tipo,
        corpo,
      },
      VENCIDO - 10 * 60_000,
    )
    const contexto = m.contexto(VENCIDO)
    const enviar = contexto.ambiente.FILA_AVISOS.send.bind(contexto.ambiente.FILA_AVISOS)
    let falhas = 0
    // a publicação de aviso parado falha SEMPRE: o primeiro passo lança de verdade
    contexto.ambiente.FILA_AVISOS.send = (async (...args: Parameters<typeof enviar>) => {
      if ((args[0] as EventoDoMotor).tipo === 'aviso.recebido') {
        falhas += 1
        throw new Error('fila fora do ar')
      }
      return enviar(...args)
    }) as typeof enviar

    await expect(m.modulo.rotina!(contexto)).rejects.toThrow('fila fora do ar')
    expect(falhas).toBeGreaterThan(0)
    // o segundo passo rodou mesmo assim
    expect(passagensDe(m, conversa.id)).toHaveLength(1)
  })
})

describe('vendedores adicionais: cada aviso no vendedor da conexão (seção 16)', () => {
  async function comAdicional(cenario: Cenario) {
    const vendedorB = await criarAdicional(cenario.d1, cenario.contaId)
    const instanciaB = `${cenario.instancia}-b`
    const numeroB = celularNovo()
    await conectarVendedor(cenario.d1, cenario.contaId, vendedorB, {
      instancia: instanciaB,
      numero: numeroB,
      agora: T0,
    })
    return { vendedorB, instanciaB, numeroB }
  }

  it('o lead de A que escreve no número de B entra na conversa de A, marcado, e vai ao usuário sem resposta', async () => {
    const cenario = await prepararCenario()
    const conversaDeA = await abordar(cenario)
    const { vendedorB, instanciaB } = await comAdicional(cenario)
    const m = montar(cenario, [responder('não devia responder')])

    const corpo = avisoDeMensagem({
      instancia: instanciaB,
      id: 'LEAD-NO-B',
      remoteJid: jidDe(cenario.lead.telefone),
      conteudo: { conversation: 'oi, vi seu número' },
      horario: T0 + 60_000,
    })
    await m.receber(corpo)
    // a fila entrega de novo e o provedor repete o aviso: continua uma mensagem só
    m.fila.push(...m.fila.map((item) => ({ ...item })))
    await m.drenar()
    await m.receber(corpo, T0 + 90_000)
    await m.drenar()

    const doLead = (await m.repo.mensagensDaConversa(conversaDeA.id)).filter(
      (x) => x.autor === 'lead',
    )
    expect(doLead).toHaveLength(1)
    expect(doLead[0]).toMatchObject({
      texto: 'oi, vi seu número',
      recebidaPeloVendedorId: vendedorB,
    })
    const conversa = (await m.repo.obter(conversaDeA.id))!
    expect(conversa).toMatchObject({ vendedorId: cenario.contaId, falando: 'usuario' })
    // nenhuma conversa nova no vendedor B e nenhuma resposta do PJ Closer
    expect(
      await repositorioDeConversas(cenario.d1, cenario.contaId, vendedorB).obterPorContato({
        telefone: cenario.lead.telefone,
        jid: null,
      }),
    ).toBeNull()
    expect(m.provedor.textos).toHaveLength(0)
    expect(m.modelo.pedidos).toHaveLength(0)
    const passagens = m.outros.filter((x) => x.evento.tipo === 'passagem.pedida')
    expect(passagens.length).toBeGreaterThan(0)
    expect(passagens[0]!.evento).toMatchObject({
      conversaId: conversaDeA.id,
      motivo: 'numero_de_outro_vendedor',
    })
    expect(m.outros.filter((x) => x.evento.tipo === 'conversa.responder')).toHaveLength(0)
  })

  it('o lead de A que escreve no número de A segue com A', async () => {
    const cenario = await prepararCenario()
    await abordar(cenario)
    await comAdicional(cenario)
    const m = montar(cenario, [responder('Oi! Te conto como funciona.')])
    await m.receber(doLead(cenario, 'LEAD-NO-A', { conversation: 'oi, como funciona?' }))
    await m.drenar()
    const conversa = await ultimaConversa(cenario)
    expect(conversa.vendedorId).toBe(cenario.contaId)
    expect(m.provedor.textos.map((t) => t.instancia)).toEqual([cenario.instancia])
  })

  it('os números dos vendedores da conta se ignoram', async () => {
    const cenario = await prepararCenario()
    const { numeroB } = await comAdicional(cenario)
    const m = montar(cenario)
    await m.receber(
      avisoDeMensagem({
        instancia: cenario.instancia,
        id: 'DO-B-PARA-A',
        remoteJid: jidDe(numeroB),
        conteudo: { conversation: 'teste entre vendedores' },
      }),
    )
    await m.drenar()
    expect(
      await repositorioDeConversas(cenario.d1, cenario.contaId).obterPorContato({
        telefone: numeroB,
        jid: null,
      }),
    ).toBeNull()
    const [aviso] = await global(cenario.d1).selecionar(
      avisosRecebidos,
      eq(avisosRecebidos.instancia, cenario.instancia),
    )
    expect(aviso).toMatchObject({ estado: 'ignorado', erro: IGNORADO_NUMERO_DE_VENDEDOR })
  })

  it('o mesmo número conectado em dois vendedores da conta: a conexão nova é desfeita', async () => {
    const cenario = await prepararCenario()
    const vendedorB = await criarAdicional(cenario.d1, cenario.contaId)
    const instanciaB = `${cenario.instancia}-b`
    const idDeB = await conectarVendedor(cenario.d1, cenario.contaId, vendedorB, {
      instancia: instanciaB,
      numero: null,
      agora: T0 + 60_000,
    })
    const numeroDeA = (await conexaoAtiva(cenario))!.numero!
    const m = montar(cenario)
    const removidas: string[] = []
    m.provedor.removerConexao = async (instancia) => {
      removidas.push(instancia)
    }
    const aberta = {
      event: 'connection.update',
      instance: instanciaB,
      date_time: '2026-11-11T15:00:00.000Z',
      data: { instance: instanciaB, state: 'open', statusReason: 200, wuid: jidDe(numeroDeA) },
    }
    await m.receber(aberta)
    await m.drenar()
    // repetido: a conexão já saiu, nada mais acontece
    await m.receber({ ...aberta, date_time: '2026-11-11T15:00:01.000Z' })
    await m.drenar()

    expect(removidas).toEqual([instanciaB])
    const deB = await repositorioDeConexoes(cenario.d1, cenario.contaId, vendedorB).historico()
    expect(deB.find((c) => c.id === idDeB)).toMatchObject({
      motivoDaQueda: 'numero_de_outro_vendedor',
    })
    expect(deB.find((c) => c.id === idDeB)?.removidaEm).not.toBeNull()
    expect(await conexaoAtiva(cenario)).toMatchObject({ numero: numeroDeA })
    // o monitor de saúde não é acionado pela conexão desfeita
    expect(m.outros).toHaveLength(0)
  })
})

describe('fala de passagem e reforço do aviso (tema 4 das melhorias do feedback)', () => {
  const FALA = 'Perfeito, vou montar a proposta com o cardápio e te mando por aqui.'

  it('a fala da decisão sai na passagem e a mensagem nova do lead reforça o aviso ao usuário', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [
      { json: { acao: 'passar_interesse', texto: FALA, resumo: 'Quer orçamento.' } },
    ])
    await m.receber(doLead(cenario, 'PF-1', { conversation: 'quero um orçamento' }))
    await m.drenar()
    // A fala fica pendente: quem a envia é a passagem, junto do aviso ao usuário.
    expect(m.provedor.textos).toHaveLength(0)
    const [pedida] = m.outros
      .map((x) => x.evento)
      .filter((e) => e.tipo === 'passagem.pedida' && e.conversaId === conversa.id)
    const tratar = (agora: number) =>
      tratarPassagemPedida(pedida as EventoDoTipo<'passagem.pedida'>, {
        d1: cenario.d1,
        provedor: m.provedor,
        criarModelo: () => m.modelo,
        gerarAviso: gerarAvisoDePassagem,
        siteUrl: 'https://pj-closer.teste',
        agora,
      })
    await tratar(T0 + 130_000)
    // O evento repetido não manda a fala de novo.
    await tratar(T0 + 140_000)

    const aoLead = () =>
      m.provedor.textos.filter(
        (t) => 'telefone' in t.para && t.para.telefone === cenario.lead.telefone,
      )
    expect(aoLead().map((t) => t.texto)).toEqual([FALA])
    expect(m.modelo.pedidos).toHaveLength(1)
    const avisosAoUsuario = m.provedor.textos.length - 1

    // 20 minutos depois, o lead escreve de novo: o bot fica calado e o usuário é avisado na hora.
    const depois = T0 + 130_000 + 20 * 60_000
    await m.receber(
      doLead(cenario, 'PF-2', { conversation: 'consegue ainda hoje?' }, depois),
      depois,
    )
    await m.drenar(depois)
    expect(aoLead()).toHaveLength(1)
    const reforcos = m.provedor.textos.slice(avisosAoUsuario + 1)
    expect(reforcos.length).toBeGreaterThan(0)
    expect(reforcos.every((t) => t.texto.includes('mandou mensagem nova'))).toBe(true)

    // A mesma mensagem entregue de novo não reforça outra vez.
    await m.receber(
      doLead(cenario, 'PF-2', { conversation: 'consegue ainda hoje?' }, depois),
      depois,
    )
    await m.drenar(depois + 10_000)
    expect(m.provedor.textos.slice(avisosAoUsuario + 1)).toHaveLength(reforcos.length)
    expect(m.modelo.pedidos).toHaveLength(1)
  })
})
