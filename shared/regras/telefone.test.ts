import { describe, expect, it } from 'vitest'
import { ehCelularBrasileiro, normalizarCelular } from './telefone'

describe('filtro de celular brasileiro', () => {
  it.each([
    ['11987654321', '5511987654321'],
    ['5511987654321', '5511987654321'],
    ['+55 (11) 98765-4321', '5511987654321'],
    ['(55) 99876-5432', '5555998765432'], // DDD 55 (RS), sem DDI
    ['+55 55 99876-5432', '5555998765432'],
    ['011 98765-4321', '5511987654321'],
    ['21 9 8765 4321', '5521987654321'],
  ])('%s vira %s', (entrada, esperado) => {
    expect(normalizarCelular(entrada)).toBe(esperado)
  })

  it.each([
    ['fixo com DDD', '1133334444'],
    ['fixo com DDI', '551133334444'],
    ['celular antigo de 8 dígitos', '1188887777'],
    ['nono dígito diferente de 9', '11887654321'],
    ['DDD inexistente', '20987654321'],
    ['DDD começando em 0', '01987654321'],
    ['DDI de outro país', '+1 415 555 0123'],
    ['DDI 351 com 9 dígitos', '351912345678'],
    ['dígito a mais', '119876543210'],
    ['dígito a menos', '1198765432'],
    ['vazio', ''],
    ['texto', 'sem telefone'],
  ])('recusa %s', (_, entrada) => {
    expect(normalizarCelular(entrada)).toBeNull()
    expect(ehCelularBrasileiro(entrada)).toBe(false)
  })
})
