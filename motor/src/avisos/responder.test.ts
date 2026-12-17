import { describe, expect, it } from 'vitest'
import type { Mensagem } from '../../../shared/db/repos/conversas/conversas'
import { aindaPedeResposta, idDaResposta, naOrdemDaDecisao } from './responder'

let n = 0
const msg = (autor: Mensagem['autor'], extra: Partial<Mensagem> = {}): Mensagem =>
  ({
    id: `m${(n += 1)}`,
    autor,
    tipo: 'texto',
    estado: autor === 'lead' ? 'recebida' : 'enviada',
    texto: 'x',
    ...extra,
  }) as Mensagem

describe('aindaPedeResposta', () => {
  it('a última mensagem do lead, sem nada nosso depois: sim', () => {
    const lead = msg('lead')
    expect(aindaPedeResposta([msg('bot'), lead], lead.id)).toBe(true)
  })

  it('há mensagem mais nova do lead: não (o evento dela responde)', () => {
    const a = msg('lead')
    expect(aindaPedeResposta([a, msg('lead')], a.id)).toBe(false)
  })

  it('a resposta do bot a uma mensagem anterior saiu depois desta: sim (ela não a levou em conta)', () => {
    const oi = msg('lead')
    const recusa = msg('lead')
    const respostaAoOi = msg('bot', { id: idDaResposta(oi.id) })
    expect(aindaPedeResposta([oi, recusa, respostaAoOi], recusa.id)).toBe(true)
  })

  it('o bot já respondeu esta mensagem: não', () => {
    const lead = msg('lead')
    expect(aindaPedeResposta([lead, msg('bot', { id: idDaResposta(lead.id) })], lead.id)).toBe(
      false,
    )
  })

  it('o usuário escreveu, ou saiu aviso ou despedida depois: não', () => {
    const lead = msg('lead')
    expect(aindaPedeResposta([lead, msg('usuario_aparelho')], lead.id)).toBe(false)
    expect(aindaPedeResposta([lead, msg('sistema')], lead.id)).toBe(false)
    expect(aindaPedeResposta([lead, msg('bot', { id: `despedida:${lead.id}` })], lead.id)).toBe(
      false,
    )
  })

  it('resposta ainda pendente de outro evento não conta', () => {
    const oi = msg('lead')
    const recusa = msg('lead')
    const pendente = msg('bot', { id: idDaResposta(oi.id), estado: 'pendente' })
    expect(aindaPedeResposta([oi, recusa, pendente], recusa.id)).toBe(true)
    expect(aindaPedeResposta([oi, recusa, pendente], oi.id)).toBe(false)
  })

  it('mensagem que não existe ou não é do lead: não', () => {
    const bot = msg('bot')
    expect(aindaPedeResposta([bot], bot.id)).toBe(false)
    expect(aindaPedeResposta([bot], 'nao-existe')).toBe(false)
  })
})

describe('naOrdemDaDecisao', () => {
  it('a resposta velha volta para logo depois da mensagem que ela respondia', () => {
    const abordagem = msg('bot')
    const oi = msg('lead')
    const recusa = msg('lead')
    const respostaAoOi = msg('bot', { id: idDaResposta(oi.id) })
    expect(naOrdemDaDecisao([abordagem, oi, recusa, respostaAoOi]).map((m) => m.id)).toEqual([
      abordagem.id,
      oi.id,
      respostaAoOi.id,
      recusa.id,
    ])
  })

  it('sem mensagem do lead no meio, nada muda', () => {
    const oi = msg('lead')
    const resposta = msg('bot', { id: idDaResposta(oi.id) })
    const usuario = msg('usuario_plataforma')
    const lista = [oi, usuario, resposta, msg('lead')]
    expect(naOrdemDaDecisao(lista)).toEqual(lista)
  })
})
