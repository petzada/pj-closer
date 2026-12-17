import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  leadsMarcadosComoContador,
  limiteDoContador,
  marcarContadores,
  mudarLimiteDoContador,
} from './contador'

async function lead(
  d1: D1Database,
  contaId: IdConta,
  telefone: string,
  extra: { email?: string; abordadoEm?: number } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(leads, {
    id,
    lugarId: `lugar-${telefone}`,
    nome: 'Empresa de Teste',
    telefone,
    criadoEm: 1,
    ...extra,
  })
  return id
}

describe('limite do contador', () => {
  it('lê o padrão, grava e recusa fora da faixa', async () => {
    const d1 = bancoDeTeste()
    expect(await limiteDoContador(d1)).toBe(5)
    await mudarLimiteDoContador(d1, 8, 1_000)
    expect(await limiteDoContador(d1)).toBe(8)
    await expect(mudarLimiteDoContador(d1, 1, 2_000)).rejects.toThrow()
    expect(await limiteDoContador(d1)).toBe(8)
    await mudarLimiteDoContador(d1, 5, 3_000)
  })
})

describe('marca de contador nos leads', () => {
  it('marca pelo telefone e pelo e-mail; o abordado só ganha a marca; repetir não muda', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const peloTelefone = await lead(d1, conta, '552130001001')
    const peloEmail = await lead(d1, conta, '552130001002', { email: 'Contador@Teste.Invalid' })
    const abordado = await lead(d1, conta, '552130001003', { abordadoEm: 500 })
    await lead(d1, conta, '552130001004')

    const achados = {
      // Sem DDI e com pontuação: casa com o lead gravado com DDI.
      telefones: ['(21) 3000-1001', '552130001003'],
      emails: ['contador@teste.invalid'],
    }
    expect(await marcarContadores(d1, conta, achados, 1_000)).toBe(3)
    expect(await marcarContadores(d1, conta, achados, 2_000)).toBe(0)

    const marcados = new Map((await leadsMarcadosComoContador(d1, conta)).map((l) => [l.id, l]))
    expect([...marcados.keys()].sort()).toEqual([peloTelefone, peloEmail, abordado].sort())
    expect(marcados.get(peloTelefone)).toMatchObject({
      validacao: 'contador',
      contadorMarcadoEm: 1_000,
    })
    expect(marcados.get(peloEmail)?.validacao).toBe('contador')
    expect(marcados.get(abordado)).toMatchObject({
      validacao: 'pendente',
      contadorMarcadoEm: 1_000,
    })
  })

  it('aguenta mais contatos do que cabem numa consulta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    await lead(d1, conta, '552130002199')
    const telefones = Array.from({ length: 200 }, (_, i) => `55213000${2000 + i}`)
    expect(await marcarContadores(d1, conta, { telefones, emails: [] }, 1_000)).toBe(1)
  })
})

testarIsolamento('marca de contador', {
  async semear(d1, contaA) {
    await lead(d1, contaA, '552130003001')
    await marcarContadores(d1, contaA, { telefones: ['552130003001'], emails: [] }, 1_000)
    // Um lead de A ainda sem marca: é ele que B tenta marcar.
    await lead(d1, contaA, '552130003002', { email: 'semmarca@teste.invalid' })
    return null
  },
  tentativas: {
    'ver os leads de A marcados': (d1, contaB) => leadsMarcadosComoContador(d1, contaB),
    'marcar os leads de A': (d1, contaB) =>
      marcarContadores(
        d1,
        contaB,
        { telefones: ['552130003002'], emails: ['semmarca@teste.invalid'] },
        2_000,
      ),
  },
})
