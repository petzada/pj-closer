import { describe, expect, it } from 'vitest'
import { formatarCnpj, lerCnpj } from './cnpj'

describe('lerCnpj', () => {
  it('aceita com ou sem máscara e devolve só os 14 caracteres', () => {
    expect(lerCnpj('11.222.333/0001-81')).toBe('11222333000181')
    expect(lerCnpj(' 11222333000181 ')).toBe('11222333000181')
  })

  it('aceita o CNPJ alfanumérico, também em minúsculas', () => {
    expect(lerCnpj('12.ABC.345/01DE-35')).toBe('12ABC34501DE35')
    expect(lerCnpj('12abc34501de35')).toBe('12ABC34501DE35')
  })

  it('recusa dígito verificador errado, tamanho errado, letra no verificador e caracteres iguais', () => {
    expect(lerCnpj('11.222.333/0001-80')).toBeNull()
    expect(lerCnpj('12ABC34501DE36')).toBeNull()
    expect(lerCnpj('1122233300018')).toBeNull()
    expect(lerCnpj('112223330001811')).toBeNull()
    expect(lerCnpj('12ABC34501DEA5')).toBeNull()
    expect(lerCnpj('00000000000000')).toBeNull()
    expect(lerCnpj('')).toBeNull()
    expect(lerCnpj(null)).toBeNull()
  })

  it('formata para exibir', () => {
    expect(formatarCnpj('12ABC34501DE35')).toBe('12.ABC.345/01DE-35')
  })
})
