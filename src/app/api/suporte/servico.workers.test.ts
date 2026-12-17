// Rotas de /api/suporte pelo que elas fazem (`servico.ts`): banco em memória do ambiente de testes
// e fila do motor simulada.
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import { MENSAGENS_DO_CLIENTE_POR_HORA } from '@shared/contratos/suporte'
import { repositorioDeSuporte } from '@shared/db/repos/suporte/suporte'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  avaliarSuporte,
  encerrarSuporte,
  enviarAoSuporte,
  lerSuporte,
  type Dependencias,
  type RespostaDoSuporte,
} from './servico'

const T0 = Date.UTC(2026, 10, 25, 15, 0, 0)

async function bancada() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1)
  const eventos: EventoDoMotor[] = []
  const deps = (agora = T0): Dependencias => ({
    d1,
    contaId,
    fila: { send: async (evento) => eventos.push(evento) },
    agora,
  })
  return { d1, contaId, eventos, deps }
}

const conversaDe = (corpo: unknown) => (corpo as RespostaDoSuporte).conversa

describe('/api/suporte', () => {
  it('sem conversa, a tela começa vazia', async () => {
    const { deps } = await bancada()
    expect(await lerSuporte(deps())).toEqual({ status: 200, corpo: { conversa: null } })
  })

  it('a mensagem do cliente grava, publica o evento do motor e a tela mostra "escrevendo"', async () => {
    const { contaId, eventos, deps } = await bancada()
    const resposta = await enviarAoSuporte(deps(), {
      texto: ' Oi, meu número caiu ',
      pagina: '/numero?aba=1#x',
    })
    expect(resposta.status).toBe(200)
    const conversa = conversaDe(resposta.corpo)!
    expect(conversa).toMatchObject({
      estado: 'com_atendente',
      respondendo: true,
      pessoaCuidando: false,
      linkDoWhatsapp: null,
      noHorarioComercial: true,
    })
    expect(conversa.mensagens).toMatchObject([{ autor: 'cliente', texto: 'Oi, meu número caiu' }])
    expect(eventos).toEqual([
      {
        tipo: 'suporte.responder',
        contaId,
        conversaId: conversa.id,
        mensagemId: conversa.mensagens[0].id,
      },
    ])
  })

  it('caso aberto: uma pessoa cuida e o WhatsApp de suporte já leva o caso e a mensagem que o abriu', async () => {
    const { d1, contaId, deps } = await bancada()
    await enviarAoSuporte(deps(), { texto: 'fui cobrado\n duas vezes' })
    const repo = repositorioDeSuporte(d1, contaId)
    const aberta = (await repo.aberta())!
    await repo.abrirCaso(aberta.id, { codigo: 'G-ZAP123', motivo: 'dinheiro', pergunta: 'P' }, T0)
    // O "ok" depois do caso aberto não vira o assunto.
    await enviarAoSuporte(deps(T0 + 1), { texto: 'ok, obrigado' })

    const conversa = conversaDe((await lerSuporte(deps(T0 + 1))).corpo)!
    expect(conversa).toMatchObject({
      estado: 'com_fundador',
      caso: 'G-ZAP123',
      pessoaCuidando: true,
    })
    const link = new URL(conversa.linkDoWhatsapp!)
    expect(link.origin + link.pathname).toBe('https://wa.me/5511999990000')
    expect(link.searchParams.get('text')).toBe(
      'Oi, Marcio! Vim do chat de suporte do PJ Closer (caso G-ZAP123).\nSobre: fui cobrado duas vezes',
    )
    // Sábado: fora do horário comercial (a tela diz "no próximo dia útil").
    const sabado = Date.UTC(2026, 10, 28, 15)
    expect(conversaDe((await lerSuporte(deps(sabado))).corpo)?.noHorarioComercial).toBe(false)
  })

  it('fundador no comando sem caso aberto: sem código de caso e o assunto é a mensagem que diz algo', async () => {
    const { d1, contaId, deps } = await bancada()
    await enviarAoSuporte(deps(), { texto: 'meu número caiu ontem à noite' })
    const repo = repositorioDeSuporte(d1, contaId)
    const aberta = (await repo.aberta())!
    await repo.abrirCaso(aberta.id, { codigo: 'G-ANTIGO', motivo: 'nao_sabe', pergunta: 'P' }, T0)
    await repo.assumirPeloFundador(aberta.id, T0 + 1)
    await repo.registrar(aberta.id, 'fundador', 'Reconectei, confere?', T0 + 1)
    await enviarAoSuporte(deps(T0 + 2), { texto: 'valeu' })

    const conversa = conversaDe((await lerSuporte(deps(T0 + 3))).corpo)!
    expect(conversa).toMatchObject({ caso: null, pessoaCuidando: true })
    expect(conversa).not.toHaveProperty('casoAbertoEm')
    expect(new URL(conversa.linkDoWhatsapp!).searchParams.get('text')).toBe(
      'Oi, Marcio! Vim do chat de suporte do PJ Closer.\nSobre: meu número caiu ontem à noite',
    )
  })

  it('recusa mensagem vazia, longa demais e acima do limite por hora', async () => {
    const { deps, eventos } = await bancada()
    expect((await enviarAoSuporte(deps(), { texto: '  ' })).status).toBe(400)
    expect((await enviarAoSuporte(deps(), { texto: 'x'.repeat(2001) })).status).toBe(400)
    expect((await enviarAoSuporte(deps(), 'não é objeto')).status).toBe(400)
    for (let i = 0; i < MENSAGENS_DO_CLIENTE_POR_HORA; i += 1) {
      await enviarAoSuporte(deps(T0 + i), { texto: `m${i}` })
    }
    const acima = await enviarAoSuporte(deps(T0 + 100), { texto: 'mais uma' })
    expect(acima.status).toBe(429)
    expect(eventos).toHaveLength(MENSAGENS_DO_CLIENTE_POR_HORA)
  })

  it('pedir uma pessoa encerra e leva à avaliação; avaliar uma vez só', async () => {
    const { deps } = await bancada()
    await enviarAoSuporte(deps(), { texto: 'oi' })
    const encerrada = conversaDe(
      (await encerrarSuporte(deps(T0 + 1), { motivo: 'pediu_humano' })).corpo,
    )!
    expect(encerrada).toMatchObject({
      estado: 'encerrada',
      motivoDoFim: 'pediu_humano',
      pedeAvaliacao: true,
    })

    expect((await avaliarSuporte(deps(), { conversaId: encerrada.id, nota: 9 })).status).toBe(400)
    const avaliada = await avaliarSuporte(deps(T0 + 2), {
      conversaId: encerrada.id,
      nota: 5,
      resolvido: true,
      comentario: 'ótimo',
    })
    expect(avaliada).toEqual({ status: 200, corpo: { conversa: null } })
    expect((await avaliarSuporte(deps(T0 + 3), { conversaId: encerrada.id, nota: 1 })).status).toBe(
      409,
    )
  })

  it('não avalia nem lê a conversa de outra conta', async () => {
    const a = await bancada()
    await enviarAoSuporte(a.deps(), { texto: 'oi' })
    const daA = conversaDe((await encerrarSuporte(a.deps(T0 + 1), { motivo: 'cliente' })).corpo)!

    const contaB = await criarContaDeTeste(a.d1)
    const depsB: Dependencias = { ...a.deps(T0 + 2), contaId: contaB }
    expect(await lerSuporte(depsB)).toEqual({ status: 200, corpo: { conversa: null } })
    expect((await avaliarSuporte(depsB, { conversaId: daA.id, nota: 1 })).status).toBe(409)
    expect(conversaDe((await lerSuporte(a.deps())).corpo)).toMatchObject({ avaliada: false })
  })
})
