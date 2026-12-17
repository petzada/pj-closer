import { describe, expect, it } from 'vitest'
import { MAXIMO_DE_MENSAGENS_NO_TESTE } from '../contratos/teste-do-vendedor'
import { historicoDoTeste } from './teste-do-vendedor'

describe('histórico do teste do vendedor', () => {
  it('vendedor vira bot, a mensagem nova fecha a conversa e só as últimas do limite entram', () => {
    const agora = Date.UTC(2026, 11, 8, 15, 0, 0)
    const historico = Array.from({ length: MAXIMO_DE_MENSAGENS_NO_TESTE + 5 }, (_, i) => ({
      autor: i % 2 === 0 ? ('vendedor' as const) : ('lead' as const),
      texto: `mensagem ${i}`,
    }))
    const convertido = historicoDoTeste(historico, 'e agora?', agora)
    expect(convertido).toHaveLength(MAXIMO_DE_MENSAGENS_NO_TESTE)
    expect(convertido.at(-1)).toMatchObject({ autor: 'lead', texto: 'e agora?', criadoEm: agora })
    expect(convertido.at(-2)).toMatchObject({ autor: 'bot', texto: 'mensagem 64' })
    expect(convertido.every((m) => m.tipo === 'texto' && m.criadoEm <= agora)).toBe(true)
  })
})
