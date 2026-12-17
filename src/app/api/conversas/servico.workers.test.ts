// Rotas de /api/conversas e /api/funil, pelo que elas fazem (`servico.ts`): banco em memória do
// ambiente de testes, provedor de WhatsApp e fila do motor simulados. Nada aqui chama API real.
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import type { IdUsuarioDaConta } from '@shared/contratos/usuarios-da-conta'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import {
  repositorioDeConversas,
  TAMANHO_MAXIMO_DAS_ANOTACOES,
} from '@shared/db/repos/conversas/conversas'
import {
  T0,
  abordar,
  celularNovo,
  prepararCenario,
  provedorSimulado,
  type Cenario,
  type ProvedorSimulado,
} from '@shared/db/repos/conversas/testes/apoio'
import { repositorioDeFatosDoLead } from '@shared/db/repos/ensino/ensino'
import { repositorioDePassagens } from '@shared/db/repos/passagens/passagens'
import { repositorioDeBloqueios, repositorioDeReservas } from '@shared/db/repos/protecao/protecao'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import type {
  ErroDaApi,
  ItemDeConversa,
  RespostaDaConversa,
  RespostaDaLista,
  RespostaDoQuadro,
} from '@/app/(app)/conversas/tipos'
import {
  CONTATO_BLOQUEADO,
  abrirConversa,
  colocarNoFluxo,
  assumirConversa,
  devolverAoBot,
  enviarMensagem,
  listarConversas,
  marcarComoLida,
  marcarFechado,
  marcarPerdido,
  salvarAnotacoes,
  type Dependencias,
  type Resultado,
} from './servico'
// O quadro do funil mora em `/api/funil` (`quadro.ts`); os casos dele daqui seguem valendo para ele.
import { montarQuadroDoFunil as montarQuadro } from '../funil/quadro'

const MIN = 60_000

interface Bancada {
  cenario: Cenario
  provedor: ProvedorSimulado
  eventos: EventoDoMotor[]
  deps: Dependencias
}

async function bancada(): Promise<Bancada> {
  const cenario = await prepararCenario()
  const provedor = provedorSimulado()
  const eventos: EventoDoMotor[] = []
  return {
    cenario,
    provedor,
    eventos,
    deps: {
      d1: cenario.d1,
      contaId: cenario.contaId,
      provedor: () => provedor,
      fila: {
        async send(evento) {
          eventos.push(evento)
        },
      },
      agora: T0 + 10 * MIN,
    },
  }
}

/** Corpo de uma resposta que deu certo (falha o teste se veio erro). */
function certo<T>(resultado: Resultado<T>, status = 200): T {
  expect(resultado.corpo, JSON.stringify(resultado.corpo)).not.toHaveProperty('erro')
  expect(resultado.status).toBe(status)
  return resultado.corpo as T
}

/** Mensagem de erro de uma resposta que falhou com o status esperado. */
function falha(resultado: Resultado<unknown>, status: number): string {
  expect(resultado.status).toBe(status)
  const { erro } = resultado.corpo as ErroDaApi
  expect(erro).toEqual(expect.any(String))
  // Mensagem para gente: sem código técnico.
  expect(erro).not.toMatch(/undefined|null|Error|SQL|\b[45]\d\d\b/)
  return erro
}

let sequencia = 0
/** O lead responde à abordagem. */
async function leadResponde(b: Bancada, conversaId: string, texto: string, horario: number) {
  sequencia += 1
  return repositorioDeConversas(b.cenario.d1, b.cenario.contaId).registrarRecebida(
    conversaId,
    {
      idProvedor: `RECEBIDA-${sequencia}-${crypto.randomUUID()}`,
      tipo: 'texto',
      texto,
      midia: null,
      horarioProvedor: horario,
    },
    horario,
  )
}

/** Alguém que o bot não abordou escreve para o número. */
async function externoEscreve(b: Bancada, texto: string, horario: number, nome = 'Fulano') {
  const repo = repositorioDeConversas(b.cenario.d1, b.cenario.contaId)
  const telefone = celularNovo()
  const conversa = await repo.abrirConversaExterna(
    { telefone, jid: `${telefone}@s.whatsapp.net`, nome },
    horario,
  )
  sequencia += 1
  await repo.registrarRecebida(
    conversa.id,
    {
      idProvedor: `EXTERNA-${sequencia}-${crypto.randomUUID()}`,
      tipo: 'texto',
      texto,
      midia: null,
      horarioProvedor: horario,
    },
    horario,
  )
  return { ...conversa, telefone }
}

describe('GET /api/conversas', () => {
  it('lista quem o bot abordou, com empresa, prévia, estágio e quem fala', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await leadResponde(b, conversa.id, 'Oi, quanto custa?', T0 + MIN)

    const { conversas, proxima, precisaDeVoce } = certo<RespostaDaLista>(
      await listarConversas(b.deps, {}),
    )
    expect(conversas).toHaveLength(1)
    expect(conversas[0]).toMatchObject({
      id: conversa.id,
      empresa: 'Padaria do Zé',
      cidade: 'São Paulo',
      origem: 'bot',
      estagio: 'abordado',
      falando: 'bot',
      precisaDoUsuario: false,
      naoLidas: 1,
      previa: 'Oi, quanto custa?',
      ultimaMensagemEm: T0 + MIN,
      encerrada: false,
    })
    expect(proxima).toBeNull()
    expect(precisaDeVoce).toBe(0)
  })

  it('separa em outra aba quem o bot não abordou', async () => {
    const b = await bancada()
    const doBot = await abordar(b.cenario)
    const externa = await externoEscreve(b, 'Vocês fazem site?', T0 + MIN, 'Maria')

    const abordadas = certo<RespostaDaLista>(await listarConversas(b.deps, { aba: 'abordadas' }))
    expect(abordadas.conversas.map((c) => c.id)).toEqual([doBot.id])

    const outras = certo<RespostaDaLista>(await listarConversas(b.deps, { aba: 'outras' }))
    expect(outras.conversas.map((c) => c.id)).toEqual([externa.id])
    expect(outras.conversas[0]).toMatchObject({
      empresa: 'Maria',
      origem: 'externa',
      estagio: null,
      falando: 'usuario',
    })
  })

  it('filtra por estágio e por "precisa de você"', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const repo = repositorioDeConversas(b.cenario.d1, b.cenario.contaId)

    const semFiltro = async (parametros: Record<string, string>) =>
      certo<RespostaDaLista>(await listarConversas(b.deps, parametros))

    expect((await semFiltro({ estagio: 'abordado' })).conversas).toHaveLength(1)
    expect((await semFiltro({ estagio: 'interessado' })).conversas).toHaveLength(0)
    expect((await semFiltro({ precisa: '1' })).conversas).toHaveLength(0)

    await repo.passarAoUsuario(conversa.id, 'interesse', T0 + MIN)
    const precisa = await semFiltro({ precisa: '1' })
    expect(precisa.conversas.map((c) => c.id)).toEqual([conversa.id])
    expect(precisa.conversas[0]).toMatchObject({
      estagio: 'interessado',
      falando: 'usuario',
      precisaDoUsuario: true,
    })
    expect(precisa.precisaDeVoce).toBe(1)
    expect((await semFiltro({ estagio: 'interessado' })).conversas).toHaveLength(1)
  })

  it('pagina pela última mensagem, sem repetir nem pular', async () => {
    const b = await bancada()
    const ids: string[] = []
    for (let i = 1; i <= 3; i += 1) ids.push((await externoEscreve(b, `oi ${i}`, T0 + i * MIN)).id)

    const primeira = certo<RespostaDaLista>(
      await listarConversas(b.deps, { aba: 'outras', limite: '2' }),
    )
    expect(primeira.conversas.map((c) => c.id)).toEqual([ids[2], ids[1]])
    expect(primeira.proxima).toEqual({ antesDe: T0 + 2 * MIN, depoisDe: ids[1] })

    const segunda = certo<RespostaDaLista>(
      await listarConversas(b.deps, {
        aba: 'outras',
        limite: '2',
        antesDe: String(primeira.proxima!.antesDe),
        depoisDe: primeira.proxima!.depoisDe,
      }),
    )
    expect(segunda.conversas.map((c) => c.id)).toEqual([ids[0]])
    expect(segunda.proxima).toBeNull()

    // Só com `antesDe` (o formato antigo), continua valendo o corte pelo horário.
    const antiga = certo<RespostaDaLista>(
      await listarConversas(b.deps, { aba: 'outras', antesDe: String(T0 + 2 * MIN) }),
    )
    expect(antiga.conversas.map((c) => c.id)).toEqual([ids[0]])
  })

  it('conversas com o mesmo horário não somem entre uma página e outra', async () => {
    const b = await bancada()
    const ids = new Set<string>()
    for (let i = 0; i < 5; i += 1) ids.add((await externoEscreve(b, `oi ${i}`, T0 + MIN)).id)

    const vistas: string[] = []
    let parametros: Record<string, string> = { aba: 'outras', limite: '2' }
    for (let pagina = 0; pagina < 5; pagina += 1) {
      const { conversas, proxima } = certo<RespostaDaLista>(
        await listarConversas(b.deps, parametros),
      )
      vistas.push(...conversas.map((c) => c.id))
      if (!proxima) break
      parametros = {
        aba: 'outras',
        limite: '2',
        antesDe: String(proxima.antesDe),
        depoisDe: proxima.depoisDe,
      }
    }
    expect(vistas).toHaveLength(5)
    expect(new Set(vistas)).toEqual(ids)
  })

  it('recusa parâmetros inválidos com mensagem para a tela', async () => {
    const b = await bancada()
    for (const parametros of [
      { aba: 'todas' },
      { estagio: 'ganho' },
      { limite: '0' },
      { limite: '1000' },
      { antesDe: 'ontem' },
    ]) {
      falha(await listarConversas(b.deps, parametros), 400)
    }
  })

  it('não mostra conversas de outra conta', async () => {
    const b = await bancada()
    await abordar(b.cenario)
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    const lista = certo<RespostaDaLista>(
      await listarConversas({ ...b.deps, contaId: outraConta }, {}),
    )
    expect(lista.conversas).toEqual([])
  })
})

describe('GET /api/conversas/:id', () => {
  it('devolve as mensagens em ordem, com quem escreveu cada uma', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await leadResponde(b, conversa.id, 'Quero saber mais', T0 + MIN)

    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))
    expect(aberta.conversa).toMatchObject({ id: conversa.id, empresa: 'Padaria do Zé' })
    expect(aberta.mensagens.map((m) => [m.autor, m.estado, m.texto])).toEqual([
      ['bot', 'enviada', expect.stringContaining('assistente do Marcio')],
      ['lead', 'recebida', 'Quero saber mais'],
    ])
    expect(aberta.mensagens[1].horario).toBe(T0 + MIN)
    expect(aberta.passagem).toBeNull()
    expect(aberta.anotacoes).toBe('')
    expect(aberta.limiteDasAnotacoes).toBe(TAMANHO_MAXIMO_DAS_ANOTACOES)
  })

  it('traz o resumo da passagem enquanto a conversa está com o usuário', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const repo = repositorioDeConversas(b.cenario.d1, b.cenario.contaId)
    await repo.passarAoUsuario(conversa.id, 'interesse', T0 + MIN)
    await repositorioDePassagens(b.cenario.d1, b.cenario.contaId).registrar(
      { conversaId: conversa.id, motivo: 'interesse', resumo: 'Quer um site com cardápio.' },
      T0 + 5 * MIN,
    )

    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))
    expect(aberta.passagem).toEqual({
      motivo: 'interesse',
      resumo: 'Quer um site com cardápio.',
      ha: '5 min',
    })

    // Devolvida ao bot, o resumo sai da tela.
    await repo.devolverAoBot(conversa.id, T0 + 6 * MIN)
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id)).passagem).toBeNull()
  })

  it('traz a ficha da empresa, o resumo escrito na passagem e o que a empresa contou', async () => {
    const b = await bancada()
    const { d1, contaId } = b.cenario
    const conversa = await abordar(b.cenario)
    const ficha = { ramo: 'Padaria', nota: null, avaliacoes: 40, siteUrl: null, mapsUrl: null }
    const RESUMO = ['Padaria em São Paulo.', 'Pediu o preço.', 'Continue pelo valor.'].join(
      String.fromCharCode(10),
    )

    // Sem passagem nem fatos: só a ficha do que a busca guardou.
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))).toMatchObject({
      ficha,
      resumoDoLead: null,
      fatosDoLead: [],
    })

    const repo = repositorioDeConversas(d1, contaId)
    const passagens = repositorioDePassagens(d1, contaId)
    await repo.passarAoUsuario(conversa.id, 'interesse', T0 + MIN)
    const registrada = await passagens.registrar(
      { conversaId: conversa.id, motivo: 'interesse', resumo: 'Quer um site.' },
      T0 + 5 * MIN,
    )
    await passagens.gravarResumoDoLead(registrada!.passagem.id, RESUMO, T0 + 5 * MIN)
    await repositorioDeFatosDoLead(d1, contaId).gravar(conversa.id, ['Perguntou o preço'])

    // Devolvida ao bot, a passagem sai da tela; a ficha, o resumo escrito e os fatos continuam.
    await repo.devolverAoBot(conversa.id, T0 + 6 * MIN)
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))).toMatchObject({
      passagem: null,
      ficha,
      resumoDoLead: RESUMO,
      fatosDoLead: ['Perguntou o preço'],
    })
  })

  it('responde 404 para conversa inexistente ou de outra conta', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    falha(await abrirConversa(b.deps, 'nao-existe'), 404)

    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    falha(await abrirConversa({ ...b.deps, contaId: outraConta }, conversa.id), 404)
  })
})

describe('POST /api/conversas/:id/lida', () => {
  it('zera as não lidas', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await leadResponde(b, conversa.id, 'oi', T0 + MIN)

    certo(await marcarComoLida(b.deps, conversa.id))
    const { conversas } = certo<RespostaDaLista>(await listarConversas(b.deps, {}))
    expect(conversas[0].naoLidas).toBe(0)
  })

  it('responde 404 para conversa de outra conta, sem mexer nela', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await leadResponde(b, conversa.id, 'oi', T0 + MIN)
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')

    falha(await marcarComoLida({ ...b.deps, contaId: outraConta }, conversa.id), 404)
    const { conversas } = certo<RespostaDaLista>(await listarConversas(b.deps, {}))
    expect(conversas[0].naoLidas).toBe(1)
  })
})

describe('POST /api/conversas/:id/mensagens', () => {
  it('envia pelo provedor, grava a mensagem e cala o bot na conversa', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)

    const { mensagem } = certo<{ mensagem: RespostaDaConversa['mensagens'][number] }>(
      await enviarMensagem(b.deps, conversa.id, { texto: '  Oi, aqui é o Marcio.  ' }),
      201,
    )
    expect(mensagem).toMatchObject({
      autor: 'usuario_plataforma',
      estado: 'enviada',
      texto: 'Oi, aqui é o Marcio.',
    })
    expect(b.provedor.textos).toEqual([
      expect.objectContaining({ instancia: b.cenario.instancia, texto: 'Oi, aqui é o Marcio.' }),
    ])

    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))
    expect(aberta.conversa).toMatchObject({ falando: 'usuario', precisaDoUsuario: false })
    expect(aberta.mensagens.at(-1)).toMatchObject({ id: mensagem.id, estado: 'enviada' })
  })

  it('número na lista global de bloqueios não recebe envio manual', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await repositorioDeBloqueios(b.cenario.d1).bloquear(b.cenario.lead.telefone, 'pedido', null, T0)
    expect(falha(await enviarMensagem(b.deps, conversa.id, { texto: 'Oi' }), 409)).toBe(
      CONTATO_BLOQUEADO,
    )
    expect(b.provedor.textos).toEqual([])
  })

  it('tira a conversa de "precisa de você" quando o usuário responde', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await repositorioDeConversas(b.cenario.d1, b.cenario.contaId).passarAoUsuario(
      conversa.id,
      'interesse',
      T0 + MIN,
    )

    certo(await enviarMensagem(b.deps, conversa.id, { texto: 'Vamos conversar?' }), 201)
    const lista = certo<RespostaDaLista>(await listarConversas(b.deps, {}))
    expect(lista.precisaDeVoce).toBe(0)
    expect(lista.conversas[0]).toMatchObject({ precisaDoUsuario: false, falando: 'usuario' })
  })

  it('recusa texto vazio, ausente ou longo demais, sem chamar o provedor', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    for (const corpo of [
      { texto: '   ' },
      {},
      undefined,
      { texto: 12 },
      { texto: 'a'.repeat(4001) },
    ])
      falha(await enviarMensagem(b.deps, conversa.id, corpo), 400)
    expect(b.provedor.textos).toEqual([])
  })

  it('quando o provedor falha, avisa e deixa a mensagem como não enviada', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    b.provedor.falharEnvios(1)

    const erro = falha(await enviarMensagem(b.deps, conversa.id, { texto: 'Oi' }), 502)
    expect(erro).toMatch(/WhatsApp/)
    expect(erro).not.toMatch(/WhatsMiau|fora do ar/)

    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))
    expect(aberta.mensagens.at(-1)).toMatchObject({ autor: 'usuario_plataforma', estado: 'falhou' })
  })

  it('sem número conectado, explica e não envia', async () => {
    const provedor = provedorSimulado()
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'sem-numero')
    const telefone = celularNovo()
    const conversa = await repositorioDeConversas(d1, contaId).abrirConversaExterna(
      { telefone, jid: `${telefone}@s.whatsapp.net`, nome: 'Fulano' },
      T0,
    )
    const deps: Dependencias = {
      d1,
      contaId,
      provedor: () => provedor,
      fila: { send: async () => undefined },
      agora: T0,
    }

    expect(falha(await enviarMensagem(deps, conversa.id, { texto: 'Oi' }), 409)).toMatch(/número/)
    expect(provedor.textos).toEqual([])
  })

  it('responde 404 para conversa de outra conta', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    falha(
      await enviarMensagem({ ...b.deps, contaId: outraConta }, conversa.id, { texto: 'Oi' }),
      404,
    )
    expect(b.provedor.textos).toEqual([])
  })
})

describe('nota do bot calado por assinatura', () => {
  const vencida = (b: Bancada): Dependencias => ({ ...b.deps, assinaturaLiberaOBot: false })
  const nota = async (deps: Dependencias, id: string) =>
    certo<RespostaDaConversa>(await abrirConversa(deps, id)).botCaladoPorAssinatura

  it('aparece quando a empresa escreveu por último, a conversa é do bot e a assinatura não libera', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    // Só a abordagem do bot: ninguém ficou sem resposta.
    expect(await nota(vencida(b), conversa.id)).toBe(false)

    await leadResponde(b, conversa.id, 'Quanto custa?', T0 + MIN)
    expect(await nota(vencida(b), conversa.id)).toBe(true)
    // Com a assinatura em dia o bot responde: não há nota (nem com o campo ausente).
    expect(await nota({ ...b.deps, assinaturaLiberaOBot: true }, conversa.id)).toBe(false)
    expect(await nota(b.deps, conversa.id)).toBe(false)
  })

  it('some quando a pessoa responde, e não aparece em conversa passada, encerrada ou fora do fluxo', async () => {
    const b = await bancada()
    const repo = repositorioDeConversas(b.cenario.d1, b.cenario.contaId)

    const respondida = await abordar(b.cenario)
    await leadResponde(b, respondida.id, 'Quanto custa?', T0 + MIN)
    certo(await enviarMensagem(vencida(b), respondida.id, { texto: 'A partir de R$ 900.' }), 201)
    expect(await nota(vencida(b), respondida.id)).toBe(false)

    const passada = await abordar(b.cenario)
    await leadResponde(b, passada.id, 'Quero fechar', T0 + MIN)
    await repo.passarAoUsuario(passada.id, 'interesse', T0 + 2 * MIN)
    expect(await nota(vencida(b), passada.id)).toBe(false)

    const perdida = await abordar(b.cenario)
    await leadResponde(b, perdida.id, 'Não quero', T0 + MIN)
    certo(await marcarPerdido(vencida(b), perdida.id))
    expect(await nota(vencida(b), perdida.id)).toBe(false)

    const externa = await externoEscreve(b, 'Vocês fazem site?', T0 + MIN)
    expect(await nota(vencida(b), externa.id)).toBe(false)
  })
})

describe('POST /api/conversas/:id/assumir', () => {
  it('cala o PJ Closer e publica conversa.assumida uma vez; repetir não muda nada', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const usuarioId = 'gestor-de-teste' as IdUsuarioDaConta
    const deps: Dependencias = { ...b.deps, usuarioId }

    const { conversa: assumida } = certo<{ conversa: ItemDeConversa }>(
      await assumirConversa(deps, conversa.id),
    )
    expect(assumida).toMatchObject({ falando: 'usuario', precisaDoUsuario: false })
    certo(await assumirConversa(deps, conversa.id))
    expect(b.eventos).toEqual([
      {
        tipo: 'conversa.assumida',
        contaId: b.cenario.contaId,
        conversaId: conversa.id,
        usuarioId,
        origem: 'painel',
      },
    ])

    certo(await marcarPerdido(b.deps, conversa.id))
    falha(await assumirConversa(deps, conversa.id), 409)
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    falha(await assumirConversa({ ...deps, contaId: outraConta }, conversa.id), 404)
  })

  it('na pausa de 24 horas (resposta pelo celular), assumir tira a pausa e avisa o motor', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await repositorioDeConversas(b.cenario.d1, b.cenario.contaId).registrarHumanaDoAparelho(
      conversa.id,
      {
        idProvedor: 'CELULAR-1',
        tipo: 'texto',
        texto: 'Oi, sou eu.',
        midia: null,
        horarioProvedor: T0,
      },
      T0 + MIN,
    )
    expect(
      await repositorioDeConversas(b.cenario.d1, b.cenario.contaId).obter(conversa.id),
    ).toMatchObject({ falando: 'usuario', pausadoAte: T0 + MIN + 24 * 60 * MIN })
    const deps: Dependencias = { ...b.deps, usuarioId: 'gestor-de-teste' as IdUsuarioDaConta }
    const { conversa: assumida } = certo<{ conversa: ItemDeConversa }>(
      await assumirConversa(deps, conversa.id),
    )
    expect(assumida).toMatchObject({ falando: 'usuario', pausadoAte: null })
    expect(b.eventos.map((e) => e.tipo)).toEqual(['conversa.assumida'])
  })
})

describe('POST /api/conversas/:id/devolver', () => {
  it('põe o bot de volta e publica passagem.devolvida na fila do motor', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    certo(await enviarMensagem(b.deps, conversa.id, { texto: 'Oi' }), 201)

    const { conversa: devolvida } = certo<{ conversa: ItemDeConversa }>(
      await devolverAoBot(b.deps, conversa.id),
    )
    expect(devolvida).toMatchObject({ falando: 'bot', precisaDoUsuario: false })
    expect(b.eventos).toEqual([
      { tipo: 'passagem.devolvida', contaId: b.cenario.contaId, conversaId: conversa.id },
    ])
  })

  it('devolve mesmo se a fila falhar (o motor acerta depois pela conversa)', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const deps: Dependencias = {
      ...b.deps,
      fila: {
        send: async () => {
          throw new Error('fila fora do ar')
        },
      },
    }
    const { conversa: devolvida } = certo<{ conversa: ItemDeConversa }>(
      await devolverAoBot(deps, conversa.id),
    )
    expect(devolvida.falando).toBe('bot')
  })

  it('recusa conversa de quem o bot não abordou, encerrada ou de outra conta', async () => {
    const b = await bancada()
    const externa = await externoEscreve(b, 'oi', T0 + MIN)
    falha(await devolverAoBot(b.deps, externa.id), 409)

    const conversa = await abordar(b.cenario)
    certo(await marcarPerdido(b.deps, conversa.id))
    falha(await devolverAoBot(b.deps, conversa.id), 409)

    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    falha(await devolverAoBot({ ...b.deps, contaId: outraConta }, conversa.id), 404)
    expect(b.eventos).toEqual([])
  })
})

describe('POST /api/conversas/:id/fechado e /perdido', () => {
  it('marca fechado com o valor da venda', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)

    const { conversa: fechada } = certo<{ conversa: ItemDeConversa }>(
      await marcarFechado(b.deps, conversa.id, { valorCentavos: 150_000 }),
    )
    expect(fechada).toMatchObject({
      estagio: 'fechado',
      encerrada: true,
      valorDaVendaCentavos: 150_000,
      precisaDoUsuario: false,
    })
  })

  it('marca fechado sem valor (o valor é opcional)', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    for (const corpo of [undefined, {}, { valorCentavos: null }]) {
      const { conversa: fechada } = certo<{ conversa: ItemDeConversa }>(
        await marcarFechado(b.deps, conversa.id, corpo),
      )
      expect(fechada).toMatchObject({ estagio: 'fechado', valorDaVendaCentavos: null })
    }
  })

  it('recusa valor que não é um número inteiro de centavos, sem fechar', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    for (const valorCentavos of [-1, 10.5, '1500', 1e15])
      falha(await marcarFechado(b.deps, conversa.id, { valorCentavos }), 400)

    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))
    expect(aberta.conversa).toMatchObject({ estagio: 'abordado', encerrada: false })
  })

  it('marca perdido e encerra a conversa', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await repositorioDeConversas(b.cenario.d1, b.cenario.contaId).passarAoUsuario(
      conversa.id,
      'interesse',
      T0 + MIN,
    )

    const { conversa: perdida } = certo<{ conversa: ItemDeConversa }>(
      await marcarPerdido(b.deps, conversa.id),
    )
    expect(perdida).toMatchObject({ estagio: 'perdido', encerrada: true, precisaDoUsuario: false })
    expect(certo<RespostaDaLista>(await listarConversas(b.deps, {})).precisaDeVoce).toBe(0)
  })

  it('não marca conversa de quem o bot não abordou nem de outra conta', async () => {
    const b = await bancada()
    const externa = await externoEscreve(b, 'oi', T0 + MIN)
    falha(await marcarFechado(b.deps, externa.id, {}), 409)
    falha(await marcarPerdido(b.deps, externa.id), 409)

    const conversa = await abordar(b.cenario)
    const intrusa = { ...b.deps, contaId: await criarContaDeTeste(bancoDeTeste(), 'intrusa') }
    falha(await marcarFechado(intrusa, conversa.id, { valorCentavos: 100 }), 404)
    falha(await marcarPerdido(intrusa, conversa.id), 404)

    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id))
    expect(aberta.conversa).toMatchObject({ estagio: 'abordado', encerrada: false })
  })
})

describe('POST /api/conversas/:id/fluxo', () => {
  it('põe a conversa na caixa de entrada e no quadro, em "respondeu", com o usuário falando', async () => {
    const b = await bancada()
    const externa = await externoEscreve(b, 'Vocês fazem site?', T0 + MIN, 'Maria')

    const { conversa } = certo<{ conversa: ItemDeConversa }>(
      await colocarNoFluxo(b.deps, externa.id),
    )
    expect(conversa).toMatchObject({
      id: externa.id,
      origem: 'externa',
      estagio: 'respondeu',
      falando: 'usuario',
      encerrada: false,
    })

    const outras = certo<RespostaDaLista>(await listarConversas(b.deps, { aba: 'outras' }))
    expect(outras.conversas).toEqual([])
    const caixa = certo<RespostaDaLista>(await listarConversas(b.deps, { estagio: 'respondeu' }))
    expect(caixa.conversas.map((c) => c.id)).toEqual([externa.id])

    const { colunas } = certo<RespostaDoQuadro>(await montarQuadro(b.deps))
    const respondeu = colunas.find((c) => c.estagio === 'respondeu')!
    expect(respondeu.total).toBe(1)
    // a origem `externa` é a marca de "contato que chamou você" no cartão
    expect(respondeu.conversas[0]).toMatchObject({ id: externa.id, origem: 'externa' })

    // a empresa fica reservada para a conta
    expect(
      await repositorioDeReservas(b.cenario.d1).situacao(
        externa.telefone,
        b.cenario.contaId,
        b.deps.agora,
      ),
    ).toBe('sua')
    // nada foi enviado nem publicado: o bot continua calado
    expect(b.provedor.textos).toEqual([])
    expect(b.eventos).toEqual([])

    // repetir o pedido não é erro nem muda nada
    const denovo = certo<{ conversa: ItemDeConversa }>(await colocarNoFluxo(b.deps, externa.id))
    expect(denovo.conversa).toMatchObject({ estagio: 'respondeu', falando: 'usuario' })
  })

  it('depois de entrar no fluxo, devolver ao bot, fechado e perdido ficam disponíveis', async () => {
    const b = await bancada()
    const externa = await externoEscreve(b, 'oi', T0 + MIN)
    certo(await colocarNoFluxo(b.deps, externa.id))

    const { conversa: devolvida } = certo<{ conversa: ItemDeConversa }>(
      await devolverAoBot(b.deps, externa.id),
    )
    expect(devolvida).toMatchObject({ falando: 'bot', origem: 'externa' })
    expect(b.eventos).toEqual([
      { tipo: 'passagem.devolvida', contaId: b.cenario.contaId, conversaId: externa.id },
    ])

    const { conversa: fechada } = certo<{ conversa: ItemDeConversa }>(
      await marcarFechado(b.deps, externa.id, { valorCentavos: 120_000 }),
    )
    expect(fechada).toMatchObject({ estagio: 'fechado', valorDaVendaCentavos: 120_000 })

    const outra = await externoEscreve(b, 'olá', T0 + 2 * MIN)
    certo(await colocarNoFluxo(b.deps, outra.id))
    const { conversa: perdida } = certo<{ conversa: ItemDeConversa }>(
      await marcarPerdido(b.deps, outra.id),
    )
    expect(perdida).toMatchObject({ estagio: 'perdido', encerrada: true })
  })

  it('responde 404 para conversa inexistente ou de outra conta, sem mexer nela', async () => {
    const b = await bancada()
    const externa = await externoEscreve(b, 'oi', T0 + MIN)
    falha(await colocarNoFluxo(b.deps, 'nao-existe'), 404)

    const intrusa = { ...b.deps, contaId: await criarContaDeTeste(bancoDeTeste(), 'intrusa') }
    falha(await colocarNoFluxo(intrusa, externa.id), 404)
    const aberta = certo<RespostaDaConversa>(await abrirConversa(b.deps, externa.id))
    expect(aberta.conversa).toMatchObject({ estagio: null, origem: 'externa' })
    expect(certo<RespostaDaLista>(await listarConversas(intrusa, {})).conversas).toEqual([])
  })
})

describe('POST /api/conversas/:id/anotacoes', () => {
  it('salva, devolve o texto como ficou e a conversa aberta passa a trazê-lo', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)

    const { anotacoes } = certo<{ anotacoes: string }>(
      await salvarAnotacoes(b.deps, conversa.id, {
        texto: '  Combinei R$ 750.\r\nLigar de manhã. ',
      }),
    )
    expect(anotacoes).toBe('Combinei R$ 750.\nLigar de manhã.')
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id)).anotacoes).toBe(
      'Combinei R$ 750.\nLigar de manhã.',
    )

    // texto vazio apaga
    expect(
      certo<{ anotacoes: string }>(await salvarAnotacoes(b.deps, conversa.id, { texto: '' }))
        .anotacoes,
    ).toBe('')
  })

  it('vale também para a conversa de quem o bot não abordou', async () => {
    const b = await bancada()
    const externa = await externoEscreve(b, 'oi', T0 + MIN)
    certo(await salvarAnotacoes(b.deps, externa.id, { texto: 'Indicação da Ana.' }))
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, externa.id)).anotacoes).toBe(
      'Indicação da Ana.',
    )
  })

  it('recusa texto acima do limite ou pedido sem texto, dizendo o limite', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const longo = 'a'.repeat(TAMANHO_MAXIMO_DAS_ANOTACOES + 1)
    expect(falha(await salvarAnotacoes(b.deps, conversa.id, { texto: longo }), 400)).toMatch(
      /4\.000 caracteres/,
    )
    for (const corpo of [undefined, {}, { texto: 12 }])
      falha(await salvarAnotacoes(b.deps, conversa.id, corpo), 400)
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id)).anotacoes).toBe('')
  })

  it('responde 404 para conversa de outra conta, sem gravar', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    const intrusa = { ...b.deps, contaId: await criarContaDeTeste(bancoDeTeste(), 'intrusa') }
    falha(await salvarAnotacoes(intrusa, conversa.id, { texto: 'intrusa' }), 404)
    expect(certo<RespostaDaConversa>(await abrirConversa(b.deps, conversa.id)).anotacoes).toBe('')
  })
})

describe('GET /api/funil', () => {
  it('"Na fila" mostra as empresas das campanhas que ainda esperam a primeira mensagem', async () => {
    const b = await bancada()
    const campanhas = repositorioDeCampanhas(b.cenario.d1, b.cenario.contaId)
    const { campanha } = await campanhas.criar(
      { nome: 'Padarias de SP', estilo: 'direto', leadIds: [b.cenario.lead.id] },
      T0,
    )

    const { colunas } = certo<RespostaDoQuadro>(await montarQuadro(b.deps))
    expect(colunas[0]).toMatchObject({ estagio: 'na_fila', total: 1, conversas: [] })
    expect(colunas[0].naFila).toEqual([
      {
        leadId: b.cenario.lead.id,
        empresa: 'Padaria do Zé',
        cidade: 'São Paulo',
        categoria: 'Padaria',
        campanha: 'Padarias de SP',
        campanhaPausada: false,
      },
    ])
    expect(colunas.slice(1).every((c) => c.naFila === undefined)).toBe(true)

    await campanhas.pausar(campanha.id, T0 + MIN)
    const pausada = certo<RespostaDoQuadro>(await montarQuadro(b.deps))
    expect(pausada.colunas[0].naFila?.[0]).toMatchObject({ campanhaPausada: true })

    // a fila de outra conta não aparece
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    const alheio = certo<RespostaDoQuadro>(await montarQuadro({ ...b.deps, contaId: outraConta }))
    expect(alheio.colunas[0]).toMatchObject({ total: 0, naFila: [] })
  })

  it('agrupa as conversas da conta nas seis colunas, com o total de cada uma', async () => {
    const b = await bancada()
    const conversa = await abordar(b.cenario)
    await externoEscreve(b, 'oi', T0 + MIN)

    const { colunas } = certo<RespostaDoQuadro>(await montarQuadro(b.deps))
    expect(colunas.map((c) => [c.estagio, c.total, c.conversas.map((x) => x.id)])).toEqual([
      ['na_fila', 0, []],
      ['abordado', 1, [conversa.id]],
      ['respondeu', 0, []],
      ['interessado', 0, []],
      ['fechado', 0, []],
      ['perdido', 0, []],
    ])
    expect(colunas[1].conversas[0].empresa).toBe('Padaria do Zé')

    certo(await marcarFechado(b.deps, conversa.id, { valorCentavos: 90_000 }))
    const depois = certo<RespostaDoQuadro>(await montarQuadro(b.deps))
    expect(depois.colunas.map((c) => c.total)).toEqual([0, 0, 0, 0, 1, 0])
    expect(depois.colunas[4].conversas[0]).toMatchObject({
      id: conversa.id,
      valorDaVendaCentavos: 90_000,
    })
  })

  it('o quadro de outra conta fica vazio', async () => {
    const b = await bancada()
    await abordar(b.cenario)
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    const { colunas } = certo<RespostaDoQuadro>(
      await montarQuadro({ ...b.deps, contaId: outraConta }),
    )
    expect(colunas.every((c) => c.total === 0 && c.conversas.length === 0)).toBe(true)
    expect(colunas[0].naFila).toEqual([])
  })
})
