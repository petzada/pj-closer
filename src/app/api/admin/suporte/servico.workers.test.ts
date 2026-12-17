// Rotas do painel de suporte (`/api/admin/suporte`) pelo que elas fazem (`servico.ts`): banco em
// memória do ambiente de testes e fila do motor simulada. O acesso (só o fundador; 404 para as
// demais contas) é testado em `../acesso.workers.test.ts`.
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import { AVISO_DE_ENCERRAMENTO_PELO_FUNDADOR } from '@shared/contratos/suporte'
import { repositorioDeSuporte } from '@shared/db/repos/suporte/suporte'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { fichaDaConta } from '@shared/suporte/ficha'
import {
  abrirConversa,
  devolverAoAssistente,
  encerrarConversa,
  fichaNoPainel,
  listarSuporte,
  mandarMensagem,
  marcarLeitura,
  type ConversaDoPainel,
  type Dependencias,
  type ListaDoSuporte,
} from './servico'

const T0 = Date.UTC(2026, 10, 25, 15, 0, 0)

function bancada() {
  const d1 = bancoDeTeste()
  const eventos: EventoDoMotor[] = []
  const deps = (agora = T0 + 60_000): Dependencias => ({
    d1,
    fila: { send: async (evento) => eventos.push(evento) },
    agora,
  })
  return { d1, eventos, deps }
}

async function conversaDoCliente(d1: ReturnType<typeof bancoDeTeste>, texto = 'oi', em = T0) {
  const contaId = await criarContaDeTeste(d1)
  const repo = repositorioDeSuporte(d1, contaId)
  const { conversa, mensagem } = await repo.registrarDoCliente({ texto, pagina: '/numero' }, em)
  return { contaId, repo, conversaId: conversa.id, mensagemId: mensagem.id }
}

const detalhe = (corpo: unknown) => (corpo as ConversaDoPainel).conversa
const lista = (corpo: unknown) => corpo as ListaDoSuporte

describe('/api/admin/suporte', () => {
  it('a lista põe "esperando você" no topo e não traz o texto das mensagens', async () => {
    const { d1, deps } = bancada()
    const comBot = await conversaDoCliente(d1, 'texto secreto do cliente', T0 + 2000)
    const esperando = await conversaDoCliente(d1, 'reembolso', T0)
    await esperando.repo.abrirCaso(
      esperando.conversaId,
      { codigo: 'G-LISTA1', motivo: 'dinheiro', pergunta: 'P' },
      T0,
    )

    const resposta = await listarSuporte(deps())
    expect(resposta.status).toBe(200)
    const itens = lista(resposta.corpo).itens.filter((c) =>
      [comBot.conversaId, esperando.conversaId].includes(c.id),
    )
    expect(itens.map((c) => [c.id, c.situacao, c.naoLida])).toEqual([
      [esperando.conversaId, 'esperando_voce', true],
      [comBot.conversaId, 'com_bot', true],
    ])
    expect(JSON.stringify(resposta.corpo)).not.toContain('texto secreto do cliente')
  })

  it('abrir a conversa marca como lida; dá para voltar a não lida e a releitura respeita isso', async () => {
    const { d1, deps } = bancada()
    const { conversaId } = await conversaDoCliente(d1)

    const aberta = await abrirConversa(deps(), conversaId, {})
    expect(aberta.status).toBe(200)
    expect(detalhe(aberta.corpo)).toMatchObject({ naoLida: false, situacao: 'com_bot' })
    expect(detalhe(aberta.corpo).mensagens).toMatchObject([{ autor: 'cliente', texto: 'oi' }])

    const naoLida = await marcarLeitura(deps(), conversaId, { lida: false })
    expect(detalhe(naoLida.corpo).naoLida).toBe(true)
    // A releitura de 10 s com `marcarLida: false` não marca de novo.
    const relida = await abrirConversa(deps(), conversaId, { marcarLida: false })
    expect(detalhe(relida.corpo).naoLida).toBe(true)

    expect((await marcarLeitura(deps(), conversaId, {})).status).toBe(400)
    expect((await abrirConversa(deps(), 'nao-existe', {})).status).toBe(404)
  })

  it('mandar mensagem com caso aberto: grava como fundador, fecha o caso e acaba a espera', async () => {
    const { d1, eventos, deps } = bancada()
    const { repo, conversaId } = await conversaDoCliente(d1, 'fui cobrado duas vezes')
    await repo.abrirCaso(conversaId, { codigo: 'G-PAINEL', motivo: 'dinheiro', pergunta: 'P' }, T0)

    const resposta = await mandarMensagem(deps(), conversaId, { texto: '  Já devolvi o valor.  ' })
    expect(resposta.status).toBe(200)
    expect(detalhe(resposta.corpo)).toMatchObject({
      estado: 'com_atendente',
      situacao: 'voce_no_comando',
      naoLida: false,
    })
    // Texto puro: o "Marcio:" é só da tela do cliente.
    expect(detalhe(resposta.corpo).mensagens.at(-1)).toMatchObject({
      autor: 'fundador',
      texto: 'Já devolvi o valor.',
    })
    // A resposta acaba a espera do fundador (os lembretes no Telegram param) e nada vai ao motor:
    // o agentes.chat não recebe mais casos.
    expect(await repo.obter(conversaId)).toMatchObject({
      respondidoPeloFundadorEm: T0 + 60_000,
      fundadorNoControleDesde: T0 + 60_000,
      esperandoFundadorDesde: null,
      avisosAoFundadorNaEspera: 0,
    })
    expect(eventos).toEqual([])

    // Com o fundador já no comando, a mensagem nova do cliente abre outra espera; a resposta seguinte
    // a acaba e o comando continua desde a primeira.
    await repo.registrarDoCliente({ texto: 'e agora?', pagina: null }, T0 + 61_000)
    await repo.comecarEspera(conversaId, T0 + 61_000)
    await mandarMensagem(deps(T0 + 62_000), conversaId, { texto: 'Mais alguma coisa?' })
    expect(await repo.obter(conversaId)).toMatchObject({
      fundadorNoControleDesde: T0 + 60_000,
      esperandoFundadorDesde: null,
    })
    // O cliente vê a conversa sem "escrevendo" e com o fundador no comando.
    expect(await repo.naTela()).toMatchObject({ respondendo: false, fundadorNoComando: true })
  })

  it('a conta da escrita é a da conversa: o corpo não escolhe conta', async () => {
    const { d1, deps } = bancada()
    const a = await conversaDoCliente(d1)
    const b = await conversaDoCliente(d1)
    await mandarMensagem(deps(), a.conversaId, { texto: 'para A', contaId: b.contaId })
    expect((await a.repo.mensagens(a.conversaId)).at(-1)).toMatchObject({ texto: 'para A' })
    expect((await b.repo.mensagens(b.conversaId)).map((m) => m.autor)).toEqual(['cliente'])
  })

  it('não manda em conversa encerrada nem mensagem vazia', async () => {
    const { d1, deps } = bancada()
    const { repo, conversaId } = await conversaDoCliente(d1)
    expect((await mandarMensagem(deps(), conversaId, { texto: '   ' })).status).toBe(400)
    await repo.encerrar(conversaId, 'cliente', T0 + 1)
    const resposta = await mandarMensagem(deps(), conversaId, { texto: 'oi?' })
    expect(resposta.status).toBe(409)
    expect((await repo.mensagens(conversaId)).map((m) => m.autor)).toEqual(['cliente'])
    expect((await mandarMensagem(deps(), 'nao-existe', { texto: 'oi' })).status).toBe(404)
  })

  it('devolver ao assistente: a IA responde a mensagem do cliente que ficou sem resposta', async () => {
    const { d1, eventos, deps } = bancada()
    const { contaId, repo, conversaId } = await conversaDoCliente(d1)
    await mandarMensagem(deps(), conversaId, { texto: 'Oi, aqui é o Marcio.' })
    const { mensagem } = await repo.registrarDoCliente({ texto: 'oi!', pagina: null }, T0 + 70_000)

    const resposta = await devolverAoAssistente(deps(T0 + 80_000), conversaId)
    expect(detalhe(resposta.corpo).situacao).toBe('com_bot')
    expect(eventos).toEqual([
      { tipo: 'suporte.responder', contaId, conversaId, mensagemId: mensagem.id },
    ])
    // Repetir não publica de novo.
    await devolverAoAssistente(deps(T0 + 90_000), conversaId)
    expect(eventos).toHaveLength(1)
  })

  it('encerrar: o cliente vê o aviso do fim e a espera do fundador acaba', async () => {
    const { d1, eventos, deps } = bancada()
    const { repo, conversaId } = await conversaDoCliente(d1)
    await repo.abrirCaso(conversaId, { codigo: 'G-FIM', motivo: 'nao_sabe', pergunta: 'P' }, T0)

    const resposta = await encerrarConversa(deps(), conversaId)
    expect(detalhe(resposta.corpo)).toMatchObject({
      estado: 'encerrada',
      motivoDoFim: 'fundador_encerrou',
      situacao: 'encerrada',
    })
    expect(detalhe(resposta.corpo).mensagens.at(-1)).toMatchObject({
      autor: 'sistema',
      texto: AVISO_DE_ENCERRAMENTO_PELO_FUNDADOR,
    })
    expect(eventos).toEqual([])
    expect(await repo.obter(conversaId)).toMatchObject({ esperandoFundadorDesde: null })
    // Repetir não grava outro aviso.
    await encerrarConversa(deps(), conversaId)
    expect((await repo.mensagens(conversaId)).filter((m) => m.autor === 'sistema')).toHaveLength(1)
  })

  it('a ficha da conta é a mesma que o atendente recebe', async () => {
    const { d1, deps } = bancada()
    const { contaId } = await conversaDoCliente(d1)
    const resposta = await fichaNoPainel(deps(), contaId)
    expect(resposta.status).toBe(200)
    const doAtendente = await fichaDaConta(d1, contaId, T0 + 60_000, null)
    expect(resposta.corpo).toEqual({ ficha: doAtendente.texto })
  })
})
