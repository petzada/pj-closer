import { describe, expect, it } from 'vitest'
import { MENSAGENS_DO_CLIENTE_POR_HORA } from '../../../contratos/suporte'
import { MINUTO_MS } from '../../../contratos/tempo'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  casosEmAberto,
  conversasEsperandoFundador,
  conversasParadas,
  inicioDoDiaDeBrasilia,
  LimiteDoSuporte,
  repositorioDeSuporte,
} from './suporte'
import { contaDaConversa, conversasNoPainel, detalheNoPainel, estaNaoLida } from './painel'

const T0 = Date.UTC(2026, 10, 25, 15, 0, 0)

describe('repositório do suporte', () => {
  it('abre uma conversa só por vez e grava as mensagens em ordem', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)

    const primeira = await repo.registrarDoCliente({ texto: '  Oi  ', pagina: '/numero' }, T0)
    const segunda = await repo.registrarDoCliente({ texto: 'tudo bem?', pagina: '/inicio' }, T0 + 1)
    expect(segunda.conversa.id).toBe(primeira.conversa.id)
    await repo.registrar(primeira.conversa.id, 'atendente', 'Olá!', T0 + 2)

    const naTela = await repo.naTela()
    expect(naTela).toMatchObject({ estado: 'com_atendente', respondendo: false })
    expect(naTela?.mensagens.map((m) => [m.autor, m.texto])).toEqual([
      ['cliente', 'Oi'],
      ['cliente', 'tudo bem?'],
      ['atendente', 'Olá!'],
    ])
    expect((await repo.obter(primeira.conversa.id))?.pagina).toBe('/inicio')
  })

  it('recusa mensagem vazia e passa do limite por hora com erro pronto para a tela', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
    await expect(repo.registrarDoCliente({ texto: '   ', pagina: null }, T0)).rejects.toThrow()
    for (let i = 0; i < MENSAGENS_DO_CLIENTE_POR_HORA; i += 1) {
      await repo.registrarDoCliente({ texto: `m${i}`, pagina: null }, T0 + i)
    }
    await expect(
      repo.registrarDoCliente({ texto: 'mais', pagina: null }, T0 + 100),
    ).rejects.toBeInstanceOf(LimiteDoSuporte)
    // Uma hora depois, volta a aceitar.
    await repo.registrarDoCliente({ texto: 'voltei', pagina: null }, T0 + 60 * 60 * 1000 + 100)
  })

  it('caso: abre uma vez, marca o envio com os complementos e volta ao atendente só com o código certo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)
    const { conversa } = await repo.registrarDoCliente(
      { texto: 'quero reembolso', pagina: null },
      T0,
    )

    expect(
      await repo.abrirCaso(
        conversa.id,
        { codigo: 'G-AAAAAA', motivo: 'dinheiro', pergunta: 'P' },
        T0,
      ),
    ).toBe(true)
    expect(
      await repo.abrirCaso(
        conversa.id,
        { codigo: 'G-BBBBBB', motivo: 'dinheiro', pergunta: 'P' },
        T0,
      ),
    ).toBe(false)
    expect(await casosEmAberto(d1)).toContainEqual(
      expect.objectContaining({ conversaId: conversa.id, caso: 'G-AAAAAA', casoEnviadoEm: null }),
    )

    await repo.marcarCasoEnviado(
      conversa.id,
      { tarefa: 'tarefa-1', canal: 'canal-1', ate: T0 },
      T0 + 1,
    )
    expect(await repo.complementosParaRepassar(conversa.id)).toEqual([])
    await repo.registrarDoCliente({ texto: 'é urgente', pagina: null }, T0 + 2)
    const complementos = await repo.complementosParaRepassar(conversa.id)
    expect(complementos.map((m) => m.texto)).toEqual(['é urgente'])
    await repo.marcarRepassadas(conversa.id, complementos[0].criadoEm, T0 + 3)
    expect(await repo.complementosParaRepassar(conversa.id)).toEqual([])

    expect(await repo.voltarAoAtendente(conversa.id, 'G-OUTRO', T0 + 4)).toBe(false)
    expect(await repo.voltarAoAtendente(conversa.id, 'G-AAAAAA', T0 + 4)).toBe(true)
    expect(await repo.voltarAoAtendente(conversa.id, 'G-AAAAAA', T0 + 5)).toBe(false)
    expect((await repo.obter(conversa.id))?.estado).toBe('com_atendente')
  })

  it('a mensagem escrita durante o envio do caso não é marcada como repassada', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
    const { conversa } = await repo.registrarDoCliente({ texto: 'reembolso', pagina: null }, T0)
    await repo.abrirCaso(conversa.id, { codigo: 'G-CCCCCC', motivo: 'dinheiro', pergunta: 'P' }, T0)
    // O texto do caso foi montado com a mensagem de T0; o cliente escreveu de novo em T0 + 5,
    // antes de o agentes.chat confirmar o envio.
    await repo.registrarDoCliente({ texto: 'no meio do envio', pagina: null }, T0 + 5)
    await repo.marcarCasoEnviado(conversa.id, { tarefa: 't', canal: 'c', ate: T0 }, T0 + 10)
    expect((await repo.complementosParaRepassar(conversa.id)).map((m) => m.texto)).toEqual([
      'no meio do envio',
    ])
  })

  it('encerrar uma vez; a tela pede avaliação no fim pelo cliente e esquece depois de avaliada', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
    const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, T0)
    expect(
      await repo.avaliar(conversa.id, { nota: 5, resolvido: true, comentario: null }, T0),
    ).toBe(false)
    expect(await repo.encerrar(conversa.id, 'pediu_humano', T0 + 1)).toBe(true)
    expect(await repo.encerrar(conversa.id, 'cliente', T0 + 2)).toBe(false)
    expect(await repo.naTela()).toMatchObject({
      estado: 'encerrada',
      pedeAvaliacao: true,
      avaliada: false,
    })

    expect(
      await repo.avaliar(conversa.id, { nota: 4, resolvido: false, comentario: ' ok ' }, T0 + 3),
    ).toBe(true)
    expect(
      await repo.avaliar(conversa.id, { nota: 1, resolvido: false, comentario: null }, T0 + 4),
    ).toBe(false)
    expect(await repo.obter(conversa.id)).toMatchObject({
      nota: 4,
      resolvido: false,
      comentario: 'ok',
    })
    expect(await repo.naTela()).toBeNull()

    // Mensagem nova depois do fim abre outra conversa.
    const nova = await repo.registrarDoCliente({ texto: 'de novo', pagina: null }, T0 + 5)
    expect(nova.conversa.id).not.toBe(conversa.id)
  })

  it('fim por inatividade não pede avaliação; a rotina acha as conversas paradas', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)
    const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, T0)
    expect(await conversasParadas(d1, { antesDe: T0 + 1, esperaAntesDe: T0 + 1 })).toContainEqual({
      contaId: conta,
      conversaId: conversa.id,
    })
    expect(await conversasParadas(d1, { antesDe: T0, esperaAntesDe: T0 })).not.toContainEqual(
      expect.objectContaining({ conversaId: conversa.id }),
    )
    await repo.encerrar(conversa.id, 'inatividade', T0 + 2)
    expect(await repo.naTela()).toBeNull()
  })

  it('resposta do atendente: uma por mensagem e só com a conversa ainda com ele', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
    const { conversa, mensagem } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, T0)
    expect(await repo.responderPeloAtendente(conversa.id, mensagem.id, 'Olá!', T0 + 1)).toBe(true)
    expect(await repo.responderPeloAtendente(conversa.id, mensagem.id, 'De novo', T0 + 2)).toBe(
      false,
    )

    // O caso abriu enquanto a IA pensava: a resposta atrasada não entra.
    const outra = await repo.registrarDoCliente({ texto: 'e o reembolso?', pagina: null }, T0 + 3)
    await repo.abrirCaso(
      conversa.id,
      { codigo: 'G-DDDDDD', motivo: 'dinheiro', pergunta: 'P' },
      T0 + 4,
    )
    expect(
      await repo.responderPeloAtendente(conversa.id, outra.mensagem.id, 'Atrasada', T0 + 5),
    ).toBe(false)
    expect((await repo.mensagens(conversa.id)).map((m) => m.texto)).toEqual([
      'oi',
      'Olá!',
      'e o reembolso?',
    ])
    expect((await repo.obter(conversa.id))?.ultimaMensagemEm).toBe(T0 + 3)
  })

  it('esperas do fundador: lê todas em páginas, sem deixar a nova de fora', async () => {
    const d1 = bancoDeTeste()
    const antigas: string[] = []
    const novas: string[] = []
    // Três esperas antigas, avisadas agora há pouco (o próximo aviso é só em 30 min)...
    for (let i = 0; i < 3; i += 1) {
      const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
      const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, T0)
      await repo.abrirCaso(
        conversa.id,
        { codigo: `G-ANTIG${i}`, motivo: 'nao_sabe', pergunta: 'P' },
        T0,
      )
      await repo.contarAvisoNaEspera(conversa.id, { desde: T0, numero: 1 }, T0)
      antigas.push(conversa.id)
    }
    // ...e duas novas, ainda sem aviso.
    for (let i = 0; i < 2; i += 1) {
      const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
      const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, T0 + 1)
      await repo.abrirCaso(
        conversa.id,
        { codigo: `G-NOVA${i}0`, motivo: 'nao_sabe', pergunta: 'P' },
        T0 + 1,
      )
      novas.push(conversa.id)
    }
    const esperas = await conversasEsperandoFundador(d1, T0 + 10 * MINUTO_MS, 1)
    // As antigas ainda não venceram: o banco já as tira. As novas vêm todas, mesmo em páginas de 1.
    const vencidas = esperas.filter((e) => [...antigas, ...novas].includes(e.conversaId))
    // As duas têm o mesmo horário: o desempate é pelo id, que é aleatório.
    expect(vencidas.map((e) => e.conversaId).sort()).toEqual([...novas].sort())
    expect(vencidas.every((e) => e.avisos === 0 && !e.depoisDaResposta)).toBe(true)
  })

  it('conta as respostas do atendente desde a meia-noite de Brasília', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeSuporte(d1, await criarContaDeTeste(d1))
    const meiaNoite = inicioDoDiaDeBrasilia(T0)
    expect(new Date(meiaNoite).toISOString()).toBe('2026-11-25T03:00:00.000Z')
    const { conversa } = await repo.registrarDoCliente(
      { texto: 'oi', pagina: null },
      meiaNoite - 10,
    )
    await repo.registrar(conversa.id, 'atendente', 'ontem', meiaNoite - 5)
    await repo.registrar(conversa.id, 'atendente', 'hoje', meiaNoite + 5)
    expect(await repo.respostasDoAtendenteHoje(T0)).toBe(1)
  })
})

describe('painel de suporte do /admin', () => {
  it('lido e não lido: nunca aberta é não lida; abrir marca; mensagem nova do cliente desmarca', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)
    const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: '/numero' }, T0)
    await repo.registrar(conversa.id, 'atendente', 'Olá!', T0 + 1)

    const item = async () =>
      (await conversasNoPainel(d1, T0 + 10)).itens.find((c) => c.id === conversa.id)
    expect(await item()).toMatchObject({ naoLida: true, situacao: 'com_bot', pagina: '/numero' })

    await repo.marcarLeitura(conversa.id, T0 + 2)
    expect(await item()).toMatchObject({ naoLida: false })
    // Resposta do atendente não desmarca; só mensagem do cliente.
    await repo.registrar(conversa.id, 'atendente', 'Mais algo?', T0 + 3)
    expect(await item()).toMatchObject({ naoLida: false })
    await repo.registrarDoCliente({ texto: 'sim', pagina: null }, T0 + 4)
    expect(await item()).toMatchObject({ naoLida: true, ultimaDoClienteEm: T0 + 4 })

    // "Marcar como não lida" volta a não lida.
    // O banco é do arquivo: as contagens comparam com e sem esta conversa.
    await repo.marcarLeitura(conversa.id, T0 + 5)
    const lida = await conversasNoPainel(d1, T0 + 10)
    expect(lida.naoLidas).toBe(lida.itens.filter((c) => c.naoLida).length)
    await repo.marcarLeitura(conversa.id, null)
    expect((await conversasNoPainel(d1, T0 + 10)).naoLidas).toBe(lida.naoLidas + 1)

    expect(estaNaoLida(null, null)).toBe(true)
    expect(estaNaoLida(10, 10)).toBe(false)
    expect(estaNaoLida(10, 11)).toBe(true)
  })

  it('assumir e devolver: o caso sai da espera, o atendente pausa e a tela não mostra "escrevendo"', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeSuporte(d1, conta)
    const { conversa } = await repo.registrarDoCliente({ texto: 'reembolso', pagina: null }, T0)
    await repo.abrirCaso(conversa.id, { codigo: 'G-PAINEL', motivo: 'dinheiro', pergunta: 'P' }, T0)

    expect(await repo.assumirPeloFundador(conversa.id, T0 + 10)).toEqual({
      casoRespondido: 'G-PAINEL',
    })
    expect(await repo.obter(conversa.id)).toMatchObject({
      estado: 'com_atendente',
      respondidoPeloFundadorEm: T0 + 10,
      fundadorNoControleDesde: T0 + 10,
    })
    // Repetir não fecha o caso de novo nem troca o início do comando.
    expect(await repo.assumirPeloFundador(conversa.id, T0 + 20)).toEqual({ casoRespondido: null })
    expect((await repo.obter(conversa.id))?.fundadorNoControleDesde).toBe(T0 + 10)

    // A resposta do agentes.chat que chegar depois não vale mais.
    expect(await repo.voltarAoAtendente(conversa.id, 'G-PAINEL', T0 + 30)).toBe(false)
    expect(await repo.encerrar(conversa.id, 'fundador_assumiu', T0 + 30, 'G-PAINEL')).toBe(false)
    // Com o fundador no comando, o atendente não abre caso novo.
    expect(
      await repo.abrirCaso(
        conversa.id,
        { codigo: 'G-OUTRO', motivo: 'nao_sabe', pergunta: 'P' },
        T0,
      ),
    ).toBe(false)

    await repo.registrarDoCliente({ texto: 'e aí?', pagina: null }, T0 + 40)
    expect(await repo.naTela()).toMatchObject({ respondendo: false, fundadorNoComando: true })
    expect(
      (await conversasNoPainel(d1, T0 + 50)).itens.find((c) => c.id === conversa.id),
    ).toMatchObject({ situacao: 'voce_no_comando' })

    expect(await repo.devolverAoAssistente(conversa.id, T0 + 60)).toBe(true)
    expect(await repo.devolverAoAssistente(conversa.id, T0 + 61)).toBe(false)
    expect(await repo.naTela()).toMatchObject({ respondendo: true, fundadorNoComando: false })

    await repo.encerrar(conversa.id, 'fundador_encerrou', T0 + 70)
    expect(await repo.assumirPeloFundador(conversa.id, T0 + 80)).toBeNull()
  })

  it('lista: esperando você no topo, depois as abertas, depois as encerradas dos últimos 7 dias', async () => {
    const d1 = bancoDeTeste()
    const DIA = 24 * 60 * 60 * 1000
    const agora = T0 + 30 * DIA
    const nova = async (nome: string, quando: number) => {
      const conta = await criarContaDeTeste(d1, nome)
      const repo = repositorioDeSuporte(d1, conta)
      const { conversa } = await repo.registrarDoCliente({ texto: nome, pagina: null }, quando)
      return { conta, repo, id: conversa.id }
    }
    const bot = await nova('bot', agora - 1000)
    const esperando = await nova('esperando', agora - 5000)
    await esperando.repo.abrirCaso(
      esperando.id,
      { codigo: 'G-ESPERA', motivo: 'nao_sabe', pergunta: 'P' },
      agora - 4000,
    )
    const comando = await nova('comando', agora - 3000)
    await comando.repo.assumirPeloFundador(comando.id, agora - 2000)
    const recente = await nova('recente', agora - 3 * DIA)
    await recente.repo.encerrar(recente.id, 'cliente', agora - 3 * DIA)
    const antiga = await nova('antiga', agora - 10 * DIA)
    await antiga.repo.encerrar(antiga.id, 'cliente', agora - 9 * DIA)

    const minhas = new Set([bot.id, esperando.id, comando.id, recente.id, antiga.id])
    const itens = (await conversasNoPainel(d1, agora)).itens.filter((c) => minhas.has(c.id))
    expect(itens.map((c) => [c.id, c.situacao])).toEqual([
      [esperando.id, 'esperando_voce'],
      [bot.id, 'com_bot'],
      [comando.id, 'voce_no_comando'],
      [recente.id, 'encerrada'],
    ])
    expect(itens[0].nomeDoCliente).toBeTruthy()
    expect(await contaDaConversa(d1, esperando.id)).toBe(esperando.conta)
    expect(await contaDaConversa(d1, 'nao-existe')).toBeNull()
  })
})

testarIsolamento('suporte', {
  async semear(d1, contaA) {
    const repo = repositorioDeSuporte(d1, contaA)
    const { conversa, mensagem } = await repo.registrarDoCliente(
      { texto: 'segredo de A', pagina: '/conta' },
      T0,
    )
    await repo.abrirCaso(
      conversa.id,
      { codigo: `G-${contaA.slice(-6)}`, motivo: 'dinheiro', pergunta: 'P' },
      T0,
    )
    return { conversaId: conversa.id, mensagemId: mensagem.id, caso: `G-${contaA.slice(-6)}` }
  },
  tentativas: {
    obter: (d1, contaB, a) => repositorioDeSuporte(d1, contaB).obter(a.conversaId),
    mensagens: (d1, contaB, a) => repositorioDeSuporte(d1, contaB).mensagens(a.conversaId),
    naTela: (d1, contaB) => repositorioDeSuporte(d1, contaB).naTela(),
    aberta: (d1, contaB) => repositorioDeSuporte(d1, contaB).aberta(),
    // A conversa de A não é da conta B: lança antes de gravar.
    registrar: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).registrar(a.conversaId, 'atendente', 'x', T0),
    encerrar: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).encerrar(a.conversaId, 'cliente', T0),
    avaliar: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).avaliar(
        a.conversaId,
        { nota: 1, resolvido: false, comentario: null },
        T0,
      ),
    voltarAoAtendente: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).voltarAoAtendente(a.conversaId, a.caso, T0),
    marcarCasoEnviado: async (d1, contaB, a) => {
      await repositorioDeSuporte(d1, contaB).marcarCasoEnviado(
        a.conversaId,
        { tarefa: 't', canal: 'c', ate: T0 },
        T0,
      )
      return null
    },
    marcarFalhaNoCaso: async (d1, contaB, a) => {
      await repositorioDeSuporte(d1, contaB).marcarFalhaNoCaso(a.conversaId, 'erro', T0)
      return null
    },
    complementos: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).complementosParaRepassar(a.conversaId),
    // Painel do /admin: a escrita usa a conta dona da conversa; com outra conta, nada muda.
    assumirPeloFundador: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).assumirPeloFundador(a.conversaId, T0),
    devolverAoAssistente: (d1, contaB, a) =>
      repositorioDeSuporte(d1, contaB).devolverAoAssistente(a.conversaId, T0),
    marcarLeitura: async (d1, contaB, a) => {
      await repositorioDeSuporte(d1, contaB).marcarLeitura(a.conversaId, T0 + 5)
      return null
    },
    detalheNoPainel: (d1, contaB, a) => detalheNoPainel(d1, contaB, a.conversaId),
  },
})
