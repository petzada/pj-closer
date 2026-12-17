// Chave dos planos e plano da conta (seção 20).
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { assinaturas, configuracoes } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { planoDaConta } from './planos'

const AGORA = Date.parse('2026-12-10T15:00:00Z')

async function ligar(d1: D1Database) {
  await global(d1)
    .inserir(configuracoes, { chave: 'planos', valor: 'ligado', atualizadoEm: 1 })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor: 'ligado' } })
}

async function completo(d1: D1Database, contaId: IdConta, pago: boolean) {
  await daConta(d1, contaId).inserir(assinaturas, {
    id: crypto.randomUUID(),
    estado: pago ? 'ativa' : 'pendente',
    meio: 'cartao',
    plano: 'crescimento',
    precoCentavos: 11_990,
    iniciadaEm: pago ? AGORA - DIA_MS : null,
    periodoAte: pago ? AGORA + 29 * DIA_MS : null,
    proximaCobrancaEm: pago ? AGORA + 29 * DIA_MS : null,
    criadoEm: AGORA - DIA_MS,
    atualizadoEm: AGORA - DIA_MS,
  })
}

describe('planoDaConta', () => {
  it('Completo só pago e em dia: reserva não paga busca como Essencial', async () => {
    const d1 = bancoDeTeste()
    await ligar(d1)
    const pago = await criarContaDeTeste(d1, 'pago')
    const reserva = await criarContaDeTeste(d1, 'reserva')
    await completo(d1, pago, true)
    await completo(d1, reserva, false)
    expect(await planoDaConta(d1, pago, AGORA)).toBe('crescimento')
    expect(await planoDaConta(d1, reserva, AGORA)).toBe('inicial')
  })
})

describe('o plano gravado vale com a chave desligada', () => {
  it('o Completo pago continua Completo; o Essencial fica exatamente como antes', async () => {
    const d1 = bancoDeTeste()
    const pago = await criarContaDeTeste(d1, 'pago-desligada')
    const essencial = await criarContaDeTeste(d1, 'essencial-desligada')
    await completo(d1, pago, true)
    await completo(d1, essencial, true)
    await daConta(d1, essencial).atualizar(assinaturas, {
      plano: 'inicial',
      precoCentavos: 9_700,
    })
    // Sem a linha da chave (desligada).
    expect(await planoDaConta(d1, pago, AGORA)).toBe('crescimento')
    expect(await planoDaConta(d1, essencial, AGORA)).toBe('inicial')
  })
})

testarIsolamento('plano da conta', {
  async semear(d1, contaA) {
    await ligar(d1)
    await completo(d1, contaA, true)
  },
  tentativas: {
    'herdar o Completo da conta A': async (d1, contaB) =>
      (await planoDaConta(d1, contaB, AGORA)) === 'crescimento',
  },
})
