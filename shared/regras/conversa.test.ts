import { describe, expect, it } from 'vitest'
import { atingiuTetoDeMensagens, TETO_DE_MENSAGENS_DO_BOT } from './conversa'

describe('teto de mensagens do bot por conversa', () => {
  it('é 15', () => {
    expect(TETO_DE_MENSAGENS_DO_BOT).toBe(15)
  })

  it('14 ainda pode; 15 passa para o usuário', () => {
    expect(atingiuTetoDeMensagens(14, 'respondeu')).toBe(false)
    expect(atingiuTetoDeMensagens(15, 'respondeu')).toBe(true)
    expect(atingiuTetoDeMensagens(15, 'abordado')).toBe(true)
  })

  it('não vale depois de chegar a interesse', () => {
    expect(atingiuTetoDeMensagens(20, 'interessado')).toBe(false)
    expect(atingiuTetoDeMensagens(20, 'fechado')).toBe(false)
    expect(atingiuTetoDeMensagens(20, 'perdido')).toBe(false)
  })
})
