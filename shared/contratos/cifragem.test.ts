import { describe, expect, it } from 'vitest'
import { cifrar, decifrar } from './cifragem'

// Chaves de teste fictícias (32 bytes em base64).
const CHAVE = btoa('a'.repeat(32))
const OUTRA = btoa('b'.repeat(32))

describe('cifragem', () => {
  it('cifra com versão e IV novo a cada vez, e decifra no mesmo uso', async () => {
    const um = await cifrar('token-de-teste', CHAVE, 'agenda')
    const dois = await cifrar('token-de-teste', CHAVE, 'agenda')
    expect(um).toMatch(/^v1:[^:]+:[^:]+$/)
    expect(um).not.toBe(dois)
    expect(um).not.toContain('token-de-teste')
    expect(await decifrar(um, CHAVE, 'agenda')).toBe('token-de-teste')
    expect(await decifrar(dois, CHAVE, 'agenda')).toBe('token-de-teste')
  })

  it('não abre com outro uso, outra chave ou texto alterado', async () => {
    const cifrado = await cifrar('segredo-de-teste', CHAVE, 'webhook')
    await expect(decifrar(cifrado, CHAVE, 'agenda')).rejects.toThrow(/decifrar/)
    await expect(decifrar(cifrado, OUTRA, 'webhook')).rejects.toThrow(/decifrar/)
    const [versao, iv, corpo] = cifrado.split(':')
    const alterado = `${versao}:${iv}:${corpo.startsWith('A') ? 'B' : 'A'}${corpo.slice(1)}`
    await expect(decifrar(alterado, CHAVE, 'webhook')).rejects.toThrow()
    await expect(decifrar(`v2:${iv}:${corpo}`, CHAVE, 'webhook')).rejects.toThrow(/formato/)
  })

  it('recusa chave ausente ou de tamanho errado com mensagem clara', async () => {
    await expect(cifrar('x', undefined, 'agenda')).rejects.toThrow(/não configurada/)
    await expect(cifrar('x', btoa('curta'), 'agenda')).rejects.toThrow(/32 bytes/)
    await expect(cifrar('x', '%%%', 'agenda')).rejects.toThrow(/base64/)
  })
})
