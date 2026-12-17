import { describe, expect, it } from 'vitest'
import {
  CAMINHO_DO_CONVITE,
  PRAZO_DO_CONVITE_MS,
  conviteVencido,
  hashDoToken,
  lerEmailDoConvite,
  lerWhatsappDoResponsavel,
  linkDoConvite,
  novoToken,
} from './convite'
import { idConta } from '../contratos/conta'

describe('convite', () => {
  it('o token é aleatório, cabe no link e o banco só guarda o hash', async () => {
    const a = await novoToken()
    const b = await novoToken()
    expect(a.token).not.toBe(b.token)
    expect(a.hash).toBe(await hashDoToken(a.token))
    expect(a.hash).not.toContain(a.token)
    const link = linkDoConvite('https://exemplo.invalid/', idConta('conta-1'), a.token)
    expect(link).toBe(`https://exemplo.invalid/convite/conta-1/${a.token}`)
    expect(CAMINHO_DO_CONVITE.test(new URL(link).pathname)).toBe(true)
  })

  it('vence em 7 dias desde o envio', () => {
    expect(conviteVencido(0, PRAZO_DO_CONVITE_MS - 1)).toBe(false)
    expect(conviteVencido(0, PRAZO_DO_CONVITE_MS)).toBe(true)
    expect(conviteVencido(null, 0)).toBe(true)
  })

  it('lê o e-mail em minúsculas e recusa o incompleto', () => {
    expect(lerEmailDoConvite(' Joao@Exemplo.INVALID ')).toBe('joao@exemplo.invalid')
    for (const ruim of ['joao@', 'joao', 'joao@exemplo', 'jo ao@exemplo.invalid', '', null]) {
      expect(lerEmailDoConvite(ruim)).toBeNull()
    }
  })

  it('o WhatsApp sai só com dígitos e DDI; o que não é celular do Brasil é recusado', () => {
    expect(lerWhatsappDoResponsavel('(11) 90000-0000')).toBe('5511900000000')
    expect(lerWhatsappDoResponsavel('+55 11 90000-0000')).toBe('5511900000000')
    expect(lerWhatsappDoResponsavel('(11) 3000-0000')).toBeNull()
    expect(lerWhatsappDoResponsavel('123')).toBeNull()
  })
})
