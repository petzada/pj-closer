// Suporte ao vivo no motor, de ponta a ponta: cliente escreve, atendente responde ou abre o caso,
// o fundador é avisado no Telegram (fila `avisos_ao_fundador`) e lembrado sem resposta, e a
// mensagem sem resposta volta à fila. Modelo de IA simulado; nada chama API real.
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { chaveDoAvisoDeSuporte } from '../../../shared/contratos/suporte'
import { HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import {
  modeloSimulado,
  type RespostaSimulada,
} from '../../../shared/agente/testes/modelo-simulado'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { repositorioDeSuporte } from '../../../shared/db/repos/suporte/suporte'
import { repositorioDeUso } from '../../../shared/db/repos/uso/uso'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { semAChaveDosPlanos } from '../../../shared/db/repos/assinaturas/testes/chave-fora-do-ar'
import { responderNoSuporte, rotinaDoSuporte, type DependenciasDoSuporte } from './suporte'

// Quarta-feira, 12h de Brasília: horário comercial.
const T0 = Date.UTC(2026, 10, 25, 15, 0, 0)

const CASO = {
  json: {
    acao: 'chamar_fundador',
    texto: 'Chamei o Marcio, ele responde aqui em até 4 horas úteis.',
    motivo: 'dinheiro',
    pergunta: 'Cliente pede reembolso de cobrança duplicada.',
  },
}

function bancada(respostas: RespostaSimulada[], opcoes: { semChave?: boolean } = {}) {
  const d1 = bancoDeTeste()
  const modelo = modeloSimulado(respostas)
  const fila: EventoDoMotor[] = []
  const deps = (agora: number): DependenciasDoSuporte => ({
    d1,
    modelo: () => {
      if (opcoes.semChave) throw new Error('Chave de IA não configurada.')
      return modelo
    },
    dev: false,
    siteUrl: 'https://pjcloser.com/',
    fila: { send: async (evento) => void fila.push(evento) },
    agora,
  })
  /**
   * Avisos ao fundador gravados para a conversa (ainda não enviados pelo módulo `alertas`). O D1 dos
   * testes é um só no arquivo: filtra pela conversa.
   */
  const avisos = async (agora: number, conversaId: string) =>
    (await avisosPendentes(d1, agora, 100)).filter((a) =>
      a.chave.startsWith(`suporte:${conversaId}:`),
    )
  return { d1, modelo, fila, deps, avisos }
}

type D1 = ReturnType<typeof bancoDeTeste>

type Conta = Awaited<ReturnType<typeof criarContaDeTeste>>

async function escrever(d1: D1, contaId: Conta, texto: string, agora: number) {
  return repositorioDeSuporte(d1, contaId).registrarDoCliente({ texto, pagina: '/numero' }, agora)
}

/** Cliente escreve em T0 e o atendente abre o caso em T0 + 1 s. */
async function casoAberto(b: ReturnType<typeof bancada>) {
  const conta = await criarContaDeTeste(b.d1)
  const { conversa, mensagem } = await escrever(b.d1, conta, 'fui cobrado duas vezes', T0)
  const evento = { contaId: conta, conversaId: conversa.id, mensagemId: mensagem.id }
  await responderNoSuporte(b.deps(T0 + 1000), evento)
  return { conta, conversaId: conversa.id, evento, repo: repositorioDeSuporte(b.d1, conta) }
}

describe('suporte no motor', () => {
  it('responde com o atendente e não repete a resposta se o evento chegar de novo', async () => {
    const { d1, modelo, deps, avisos } = bancada([
      {
        json: {
          acao: 'responder',
          texto: 'Abra a tela [Número](/numero).',
          motivo: '',
          pergunta: '',
        },
      },
    ])
    const conta = await criarContaDeTeste(d1)
    const { conversa, mensagem } = await escrever(d1, conta, 'como conecto?', T0)
    const evento = { contaId: conta, conversaId: conversa.id, mensagemId: mensagem.id }

    await responderNoSuporte(deps(T0 + 1000), evento)
    await responderNoSuporte(deps(T0 + 2000), evento)

    const mensagens = await repositorioDeSuporte(d1, conta).mensagens(conversa.id)
    expect(mensagens.map((m) => [m.autor, m.texto])).toEqual([
      ['cliente', 'como conecto?'],
      ['atendente', 'Abra a tela [Número](/numero).'],
    ])
    expect(modelo.pedidos).toHaveLength(1)
    expect(await avisos(T0 + 2000, conversa.id)).toEqual([])
    // O custo da IA do suporte entra no uso da conta.
    const uso = await repositorioDeUso(d1, conta).doMes(
      new Date(T0 - 3 * 3600_000).toISOString().slice(0, 7),
    )
    expect(uso).toContainEqual(expect.objectContaining({ item: 'ia_haiku', chamadas: 1 }))
    // A ficha da conta vai no pedido, e o pedido é só desta conta.
    expect(modelo.pedidos[0].mensagens[0].texto).toContain('FICHA DA CONTA')
    expect(modelo.pedidos[0].mensagens[0].texto).toContain('/numero')
  })

  it('a tentativa original e a recolocada rodando juntas gravam uma resposta só', async () => {
    const resposta = (texto: string) => ({
      json: { acao: 'responder', texto, motivo: '', pergunta: '' },
    })
    const { d1, deps } = bancada([resposta('Primeira.'), resposta('Segunda.')])
    const conta = await criarContaDeTeste(d1)
    const { conversa, mensagem } = await escrever(d1, conta, 'como conecto?', T0)
    const evento = { contaId: conta, conversaId: conversa.id, mensagemId: mensagem.id }

    await Promise.all([
      responderNoSuporte(deps(T0 + 1000), evento),
      responderNoSuporte(deps(T0 + 1500), evento),
    ])

    const mensagens = await repositorioDeSuporte(d1, conta).mensagens(conversa.id)
    expect(mensagens.map((m) => m.autor)).toEqual(['cliente', 'atendente'])
  })

  it('caso aberto: avisa o fundador na hora, uma vez, com o resumo e o link do painel', async () => {
    const b = bancada([CASO])
    const { conversaId, evento, repo } = await casoAberto(b)
    // O mesmo evento de novo não abre outro caso nem avisa de novo.
    await responderNoSuporte(b.deps(T0 + 2000), evento)

    const conversa = (await repo.obter(conversaId))!
    expect(conversa).toMatchObject({
      estado: 'com_fundador',
      esperandoFundadorDesde: T0 + 1000,
      avisosAoFundadorNaEspera: 1,
      ultimoAvisoAoFundadorEm: T0 + 1000,
    })
    const avisos = await b.avisos(T0 + 2000, conversaId)
    expect(avisos.map((a) => a.chave)).toEqual([chaveDoAvisoDeSuporte(conversaId, T0 + 1000, 1)])
    expect(avisos[0].texto).toContain('caso aberto')
    expect(avisos[0].texto).toContain(`Caso ${conversa.caso}`)
    expect(avisos[0].texto).toContain('Resumo: Cliente pede reembolso de cobrança duplicada.')
    expect(avisos[0].texto).toContain('Cliente: fui cobrado duas vezes')
    expect(avisos[0].texto).toContain('https://pjcloser.com/admin/suporte')
    expect((await repo.mensagens(conversaId)).map((m) => m.autor)).toEqual(['cliente', 'atendente'])
  })

  it('sem chave de IA, o caso abre e o fundador é avisado', async () => {
    const b = bancada([], { semChave: true })
    const { conversaId, repo } = await casoAberto(b)
    expect((await repo.obter(conversaId))?.estado).toBe('com_fundador')
    expect((await repo.mensagens(conversaId)).at(-1)?.texto).toContain('em até 4 horas úteis')
    expect(await b.avisos(T0 + 2000, conversaId)).toHaveLength(1)
  })

  it('mensagem nova com o caso aberto: a IA não responde e o fundador é avisado uma vez', async () => {
    const b = bancada([CASO])
    const { conta, conversaId } = await casoAberto(b)
    const nova = await escrever(b.d1, conta, 'é urgente, por favor', T0 + 60_000)
    const evento = { contaId: conta, conversaId, mensagemId: nova.mensagem.id }
    await responderNoSuporte(b.deps(T0 + 61_000), evento)
    await responderNoSuporte(b.deps(T0 + 62_000), evento)

    expect(b.modelo.pedidos).toHaveLength(1)
    const avisos = await b.avisos(T0 + 62_000, conversaId)
    expect(avisos.map((a) => a.chave)).toEqual([
      chaveDoAvisoDeSuporte(conversaId, T0 + 1000, 1),
      chaveDoAvisoDeSuporte(conversaId, T0 + 1000, 2),
    ])
    expect(avisos[1].texto).toContain('mensagem nova')
    expect(avisos[1].texto).toContain('Cliente: é urgente, por favor')
  })

  it('fundador no comando: a mensagem do cliente avisa e espera por ele; a resposta acaba a espera', async () => {
    const { d1, modelo, deps, avisos } = bancada([
      { json: { acao: 'responder', texto: 'Resposta da IA.', motivo: '', pergunta: '' } },
    ])
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)
    const { conversa } = await escrever(d1, conta, 'oi', T0)
    await repo.assumirPeloFundador(conversa.id, T0 + 1)
    await repo.registrar(conversa.id, 'fundador', 'Oi, aqui é o Marcio.', T0 + 1)
    const segunda = await escrever(d1, conta, 'oi, Marcio!', T0 + 2)
    const evento = { contaId: conta, conversaId: conversa.id, mensagemId: segunda.mensagem.id }

    await responderNoSuporte(deps(T0 + 3), evento)
    expect(modelo.pedidos).toHaveLength(0)
    expect(await repo.obter(conversa.id)).toMatchObject({
      esperandoFundadorDesde: T0 + 3,
      avisosAoFundadorNaEspera: 1,
    })
    expect((await avisos(T0 + 3, conversa.id))[0].texto).toContain('mensagem nova')

    // O fundador responde pelo painel: a espera acaba e a rotina não lembra mais.
    await repo.assumirPeloFundador(conversa.id, T0 + 4)
    expect((await repo.obter(conversa.id))?.esperandoFundadorDesde).toBeNull()
    await rotinaDoSuporte(deps(T0 + 3 * HORA_MS))
    expect(await avisos(T0 + 3 * HORA_MS, conversa.id)).toHaveLength(1)

    // Devolvido ao assistente, o mesmo evento é respondido pela IA.
    await repo.devolverAoAssistente(conversa.id, T0 + 5)
    await responderNoSuporte(deps(T0 + 6), evento)
    expect(modelo.pedidos).toHaveLength(1)
    expect((await repo.mensagens(conversa.id)).at(-1)).toMatchObject({
      autor: 'atendente',
      texto: 'Resposta da IA.',
    })
  })

  it('lembretes sem resposta: 30 min e 2 h depois do caso, sem repetir no mesmo minuto', async () => {
    const b = bancada([CASO])
    const { conversaId } = await casoAberto(b)
    const desde = T0 + 1000
    const avisosDepois = async (agora: number) => {
      await rotinaDoSuporte(b.deps(agora))
      return (await b.avisos(agora, conversaId)).length
    }

    expect(await avisosDepois(desde + 29 * MINUTO_MS)).toBe(1)
    expect(await avisosDepois(desde + 30 * MINUTO_MS)).toBe(2)
    expect(await avisosDepois(desde + 30 * MINUTO_MS)).toBe(2)
    expect(await avisosDepois(desde + 119 * MINUTO_MS)).toBe(2)
    expect(await avisosDepois(desde + 2 * HORA_MS)).toBe(3)
    const avisos = await b.avisos(desde + 2 * HORA_MS, conversaId)
    expect(avisos.map((a) => a.chave)).toEqual(
      [1, 2, 3].map((n) => chaveDoAvisoDeSuporte(conversaId, desde, n)),
    )
    expect(avisos.at(-1)?.texto).toContain('sem resposta há 2 h')
  })

  it('espera depois de o fundador já ter respondido: avisa, lembra em 30 min e 2 h e encerra em 72 h', async () => {
    const { d1, deps, avisos } = bancada([])
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)
    const { conversa } = await escrever(d1, conta, 'meu número caiu', T0)
    await repo.assumirPeloFundador(conversa.id, T0 + 1)
    await repo.registrar(conversa.id, 'fundador', 'Já reconectei, confere?', T0 + 1)
    const valeu = await escrever(d1, conta, 'valeu, obrigado', T0 + 2)
    await responderNoSuporte(deps(T0 + 3), {
      contaId: conta,
      conversaId: conversa.id,
      mensagemId: valeu.mensagem.id,
    })
    const avisosDepois = async (agora: number) => {
      await rotinaDoSuporte(deps(agora))
      return (await avisos(agora, conversa.id)).length
    }

    expect(await avisosDepois(T0 + 3)).toBe(1)
    expect(await avisosDepois(T0 + 3 + 30 * MINUTO_MS)).toBe(2)
    expect(await avisosDepois(T0 + 3 + 2 * HORA_MS)).toBe(3)
    // Nada mais: nem 4 h depois, nem no dia seguinte.
    expect(await avisosDepois(T0 + 3 + 6 * HORA_MS)).toBe(3)
    expect(await avisosDepois(T0 + 24 * HORA_MS)).toBe(3)
    // Ainda aberta com 71 h; encerra por inatividade com 72 h sem mensagem.
    await rotinaDoSuporte(deps(T0 + 2 + 71 * HORA_MS))
    expect((await repo.obter(conversa.id))?.estado).toBe('com_atendente')
    await rotinaDoSuporte(deps(T0 + 2 + 72 * HORA_MS + 1))
    expect(await repo.obter(conversa.id)).toMatchObject({
      estado: 'encerrada',
      motivoDoFim: 'inatividade',
    })
  })

  it('mensagem do cliente sem resposta volta à fila uma vez por vez; parada demais, vira caso', async () => {
    const b = bancada([CASO])
    const conta = await criarContaDeTeste(b.d1)
    const { conversa, mensagem } = await escrever(b.d1, conta, 'meu número caiu', T0)
    const recolocado = {
      tipo: 'suporte.responder',
      contaId: conta,
      conversaId: conversa.id,
      mensagemId: mensagem.id,
    }

    const recolocadasDepois = async (agora: number) => {
      await rotinaDoSuporte(b.deps(agora))
      return b.fila.filter((e) => 'conversaId' in e && e.conversaId === conversa.id)
    }

    // O evento se perdeu: antes de 2 minutos, nada; depois, volta à fila, sem empilhar.
    expect(await recolocadasDepois(T0 + 2 * MINUTO_MS)).toEqual([])
    expect(await recolocadasDepois(T0 + 2 * MINUTO_MS + 1)).toEqual([recolocado])
    expect(await recolocadasDepois(T0 + 3 * MINUTO_MS)).toEqual([recolocado])
    expect(await recolocadasDepois(T0 + 5 * MINUTO_MS)).toEqual([recolocado, recolocado])

    // Nem assim respondeu em 5 minutos: o caso vai ao fundador, com aviso, e a conversa sai da
    // recolocação.
    expect(await recolocadasDepois(T0 + 5 * MINUTO_MS + 1)).toHaveLength(2)
    const repo = repositorioDeSuporte(b.d1, conta)
    expect(await repo.obter(conversa.id)).toMatchObject({
      estado: 'com_fundador',
      motivoDoCaso: 'problema_tecnico',
    })
    expect(await b.avisos(T0 + 6 * MINUTO_MS, conversa.id)).toHaveLength(1)
    await rotinaDoSuporte(b.deps(T0 + 7 * MINUTO_MS))
    expect((await repo.mensagens(conversa.id)).map((m) => m.autor)).toEqual([
      'cliente',
      'atendente',
    ])
  })

  it('sem a leitura da chave dos planos, o evento cai (a fila repete) e nada é respondido', async () => {
    const { d1, modelo, deps } = bancada([
      { json: { acao: 'responder', texto: 'Resposta.', motivo: '', pergunta: '' } },
    ])
    const conta = await criarContaDeTeste(d1)
    const { conversa, mensagem } = await escrever(d1, conta, 'quanto custa?', T0)
    const evento = { contaId: conta, conversaId: conversa.id, mensagemId: mensagem.id }
    await expect(
      responderNoSuporte({ ...deps(T0 + 1000), d1: semAChaveDosPlanos(d1) }, evento),
    ).rejects.toThrow(/configuracoes/)
    expect(modelo.pedidos).toHaveLength(0)
    const mensagens = await repositorioDeSuporte(d1, conta).mensagens(conversa.id)
    expect(mensagens.map((m) => m.autor)).toEqual(['cliente'])
  })

  it('pedido de pessoa: encerra com a saída para o WhatsApp', async () => {
    const { d1, deps } = bancada([
      {
        json: {
          acao: 'humano',
          texto: 'Tudo bem, vou encerrar e mostrar o WhatsApp.',
          motivo: '',
          pergunta: '',
        },
      },
    ])
    const conta = await criarContaDeTeste(d1)
    const { conversa, mensagem } = await escrever(d1, conta, 'quero falar com um humano', T0)
    await responderNoSuporte(deps(T0 + 1000), {
      contaId: conta,
      conversaId: conversa.id,
      mensagemId: mensagem.id,
    })
    expect(await repositorioDeSuporte(d1, conta).naTela()).toMatchObject({
      estado: 'encerrada',
      motivoDoFim: 'pediu_humano',
      pedeAvaliacao: true,
    })
  })

  it('encerra por inatividade as conversas paradas com o atendente, não as que esperam o fundador', async () => {
    const { d1, deps } = bancada([])
    const conta = await criarContaDeTeste(d1)
    const { conversa } = await escrever(d1, conta, 'oi', T0)
    const outra = await criarContaDeTeste(d1)
    const esperando = await escrever(d1, outra, 'oi', T0)
    const repoDaOutra = repositorioDeSuporte(d1, outra)
    await repoDaOutra.assumirPeloFundador(esperando.conversa.id, T0)
    await repoDaOutra.comecarEspera(esperando.conversa.id, T0)

    await rotinaDoSuporte(deps(T0 + 25 * HORA_MS))
    expect((await repositorioDeSuporte(d1, conta).obter(conversa.id))?.motivoDoFim).toBe(
      'inatividade',
    )
    expect((await repoDaOutra.obter(esperando.conversa.id))?.estado).toBe('com_atendente')
  })
})
