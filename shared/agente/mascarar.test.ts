import { describe, expect, it } from 'vitest'
import {
  cpfValido,
  mascararDadosSensiveis as mascarar,
  ROTULOS_DA_MASCARAGEM as R,
} from './mascarar'

describe('mascararDadosSensiveis', () => {
  it('CPF formatado, com a palavra e em 11 dígitos juntos', () => {
    expect(mascarar('meu cpf é 123.456.789-09')).toBe(`meu cpf é ${R.cpf}`)
    expect(mascarar('CPF: 52998224725 ok')).toBe(`CPF: ${R.cpf} ok`)
    expect(mascarar('segue 529.982.247-25')).toBe(`segue ${R.cpf}`)
    expect(mascarar('segue 52998224725')).toBe(`segue ${R.cpf}`)
    expect(cpfValido('52998224725')).toBe(true)
    expect(cpfValido('11111111111')).toBe(false)
  })

  it('telefone celular fica (o bot pode precisar), número longo que não é telefone sai', () => {
    expect(mascarar('me liga no 11987654321')).toBe('me liga no 11987654321')
    expect(mascarar('me liga no (11) 98765-4321')).toBe('me liga no (11) 98765-4321')
    expect(mascarar('+55 11 98765-4321')).toBe('+55 11 98765-4321')
    expect(mascarar('protocolo 012345678901')).toBe(`protocolo ${R.numero}`)
    expect(mascarar('código 01234567899')).toMatch(/^código \[(número|CPF) oculto\]$/)
  })

  it('RG e CNH', () => {
    expect(mascarar('RG 12.345.678-9')).toBe(`RG ${R.rg}`)
    expect(mascarar('segue 12.345.678-X')).toBe(`segue ${R.rg}`)
    expect(mascarar('meu rg: 123456789')).toBe(`meu rg: ${R.rg}`)
    expect(mascarar('CNH 01234567890')).toBe(`CNH ${R.cnh}`)
    expect(mascarar('número da habilitação é 98765432100')).toContain(R.cnh)
  })

  it('cartão e código de segurança', () => {
    expect(mascarar('cartão 4111 1111 1111 1111 cvv 123')).toBe(
      `cartão ${R.cartao} cvv ${R.codigoDoCartao}`,
    )
    expect(mascarar('4111111111111111')).toBe(R.cartao)
    expect(mascarar('5500-0000-0000-0004')).toBe(R.cartao)
  })

  it('dados bancários', () => {
    expect(mascarar('agência 1234-5 conta corrente 12345-6')).toBe(
      `agência ${R.agencia} conta corrente ${R.conta}`,
    )
    expect(mascarar('ag. 0001, conta: 998877-0')).toBe(`ag. ${R.agencia}, conta: ${R.conta}`)
    expect(mascarar('vou fazer a conta e te falo')).toBe('vou fazer a conta e te falo')
  })

  it('chave Pix apresentada como chave', () => {
    expect(mascarar('minha chave pix é joao@exemplo.com')).toBe(`minha chave pix é ${R.pix}`)
    expect(mascarar('pix: 11987654321')).toBe(`pix: ${R.pix}`)
    expect(mascarar('chave pix 529.982.247-25')).toBe(`chave pix ${R.pix}`)
    expect(mascarar('pix (11) 98765-4321')).toBe(`pix ${R.pix}`)
    expect(mascarar('chave 123e4567-e89b-12d3-a456-426614174000')).toBe(`chave ${R.pix}`)
    expect(mascarar('aceita pix?')).toBe('aceita pix?')
    // e-mail fora de contexto de Pix fica
    expect(mascarar('meu email é joao@exemplo.com')).toBe('meu email é joao@exemplo.com')
  })

  it('senhas', () => {
    expect(mascarar('a senha é Abc@123')).toBe(`a senha é ${R.senha}`)
    expect(mascarar('login joao senha: segredo1, ok')).toBe(`login joao senha: ${R.senha}, ok`)
  })

  it('saúde: CID e condição dita em primeira pessoa', () => {
    expect(mascarar('atestado CID F32.1')).toBe(`atestado ${R.saude}`)
    expect(mascarar('eu tenho diabetes e não posso')).toBe(`eu tenho ${R.saude} e não posso`)
    expect(mascarar('fui diagnosticada com câncer')).toBe(`fui diagnosticada com ${R.saude}`)
    expect(mascarar('sou soropositivo')).toBe(`sou ${R.saude}`)
    expect(mascarar('estou grávida')).toBe(`estou ${R.saude}`)
  })

  it('não mexe em conversa comum, preço, prazo, data e CEP', () => {
    const comum =
      'Oi! O site sai a partir de R$ 900, entrega em 7 dias. Pode ser dia 12/11 às 14h? CEP 01310-100.'
    expect(mascarar(comum)).toBe(comum)
    expect(mascarar('')).toBe('')
  })

  it('é idempotente', () => {
    const texto =
      'cpf 529.982.247-25, senha xyz, pix joao@exemplo.com, cartão 4111 1111 1111 1111, ag 1234 conta 5678-9, RG 12.345.678-9'
    const uma = mascarar(texto)
    expect(mascarar(uma)).toBe(uma)
    expect(uma).not.toMatch(/529|xyz|joao@|4111|1234|5678|345/)
  })
})
