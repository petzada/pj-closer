import { describe, expect, it } from 'vitest'
import {
  ehConversaIgnorada,
  ehLid,
  mesmoNumero,
  numeroCompleto,
  paraEnvio,
  soDigitos,
  telefoneDoJid,
} from './numero'

describe('números', () => {
  it('tira domínio e aparelho do identificador', () => {
    expect(soDigitos('5511999990000:12@s.whatsapp.net')).toBe('5511999990000')
    expect(soDigitos('+55 (11) 99999-0000')).toBe('5511999990000')
  })

  it('acrescenta o DDI ao número nacional', () => {
    expect(paraEnvio('(11) 99999-0000')).toBe('5511999990000')
    expect(paraEnvio('5511999990000')).toBe('5511999990000')
  })

  it('só aceita número brasileiro completo para envio', () => {
    expect(numeroCompleto(paraEnvio('11999990000'))).toBe(true)
    expect(numeroCompleto(paraEnvio('1133334444'))).toBe(true)
    expect(numeroCompleto(paraEnvio('999990000'))).toBe(false)
    expect(numeroCompleto(paraEnvio('+1 415 555 0100'))).toBe(false)
  })

  it('compara ignorando DDI e nono dígito', () => {
    expect(mesmoNumero('551199990000@s.whatsapp.net', '11999990000')).toBe(true)
    expect(mesmoNumero('5511999990000:3@s.whatsapp.net', '11999990000')).toBe(true)
    expect(mesmoNumero('5521999990000', '11999990000')).toBe(false)
  })

  it('nunca transforma código opaco (@lid) em telefone', () => {
    expect(ehLid('123456789012345@lid')).toBe(true)
    expect(telefoneDoJid('123456789012345@lid')).toBeNull()
    expect(telefoneDoJid('5511999990000@s.whatsapp.net')).toBe('5511999990000')
    expect(telefoneDoJid('123-456@g.us')).toBeNull()
    expect(telefoneDoJid(null)).toBeNull()
  })

  it('reconhece grupos, status e canais', () => {
    expect(ehConversaIgnorada('123-456@g.us')).toBe(true)
    expect(ehConversaIgnorada('status@broadcast')).toBe(true)
    expect(ehConversaIgnorada('1@newsletter')).toBe(true)
    expect(ehConversaIgnorada('5511999990000@s.whatsapp.net')).toBe(false)
  })
})
