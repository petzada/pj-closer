import { describe, expect, it } from 'vitest'
import { idConta } from '../contratos/conta'
import {
  contaDoTokenDeDescadastro,
  linhaDeDescadastro,
  linkDeDescadastroDosLembretes,
  tokenDeDescadastro,
} from './descadastro'

const SEGREDO = 'segredo-de-teste-do-webhook'
const CONTA = idConta('conta-abc-123')

describe('token do link de descadastro', () => {
  it('volta à conta com o mesmo segredo, sem a conta legível no token', async () => {
    const token = await tokenDeDescadastro(SEGREDO, CONTA)
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(token).not.toContain('conta')
    const decodificado = atob(token.replace(/-/g, '+').replace(/_/g, '/'))
    expect(decodificado).not.toContain(CONTA)
    expect(await contaDoTokenDeDescadastro(SEGREDO, token)).toBe(CONTA)
    // Cada token é diferente (IV aleatório), e todos valem.
    const outro = await tokenDeDescadastro(SEGREDO, CONTA)
    expect(outro).not.toBe(token)
    expect(await contaDoTokenDeDescadastro(SEGREDO, outro)).toBe(CONTA)
  })

  it('recusa token alterado, de outro segredo, vazio ou malformado', async () => {
    const token = await tokenDeDescadastro(SEGREDO, CONTA)
    // Um caractere do meio trocado (no fim, parte dos bits do base64 é ignorada).
    const trocado = token.slice(0, 20) + (token[20] === 'A' ? 'B' : 'A') + token.slice(21)
    expect(await contaDoTokenDeDescadastro(SEGREDO, trocado)).toBeNull()
    expect(await contaDoTokenDeDescadastro('outro-segredo', token)).toBeNull()
    expect(await contaDoTokenDeDescadastro('', token)).toBeNull()
    expect(await contaDoTokenDeDescadastro(SEGREDO, '')).toBeNull()
    expect(await contaDoTokenDeDescadastro(SEGREDO, 'não é base64!')).toBeNull()
    expect(await contaDoTokenDeDescadastro(SEGREDO, 'abc')).toBeNull()
    expect(await contaDoTokenDeDescadastro(SEGREDO, 'A'.repeat(500))).toBeNull()
  })

  it('o link e a linha do rodapé; sem segredo, volta a pedir para responder', async () => {
    const link = await linkDeDescadastroDosLembretes(SEGREDO, 'https://pj-closer.teste/', CONTA)
    expect(link).toMatch(/^https:\/\/pj-closer\.teste\/api\/email\/descadastro\?t=[A-Za-z0-9_-]+$/)
    expect(linhaDeDescadastro(link)).toBe(`Não quero mais receber estes e-mails: ${link}`)
    expect(
      await linkDeDescadastroDosLembretes(undefined, 'https://pj-closer.teste', CONTA),
    ).toBeNull()
    expect(linhaDeDescadastro(null)).toBe(
      'Não quer receber? Responda este e-mail pedindo para parar.',
    )
  })
})
