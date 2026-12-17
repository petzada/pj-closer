import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it } from 'vitest'
import type { ResultadoDaCarga } from '../../../contratos/receita'
import { baseDaReceitaNoPainel, CARGAS_NO_PAINEL } from './base-da-receita'

const DIA = 24 * 60 * 60 * 1000
const NOV = Date.UTC(2026, 10, 14, 6, 12)

interface Carga {
  mes: string
  inicioEm: number
  resultado: ResultadoDaCarga
  total?: number | null
  contador?: number | null
  falha?: string | null
}

/** Grava cargas no banco da Receita em memória (nos Workers ele é só leitura). */
async function semearCargas(lista: Carga[]) {
  await env.RECEITA.batch(
    lista.map((c) =>
      env.RECEITA.prepare(
        `insert into cargas (mes, inicio_em, fim_em, resultado, total_de_empresas,
           telefones_de_contador_removidos, falha) values (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        c.mes,
        c.inicioEm,
        c.resultado === 'em_andamento' ? null : c.inicioEm + 3_600_000,
        c.resultado,
        c.total ?? null,
        c.contador ?? null,
        c.falha ?? null,
      ),
    ),
  )
}

afterEach(async () => {
  await env.RECEITA.exec('delete from cargas')
})

describe('cartão da base da Receita', () => {
  it('sem nenhuma carga, diz que não há carga', async () => {
    expect(await baseDaReceitaNoPainel(env.RECEITA)).toEqual({
      emUso: null,
      ultima: null,
      ultimaFalha: null,
      cargas: [],
    })
  })

  it('com carga ok: mês em uso, total, contadores removidos, sem falha', async () => {
    await semearCargas([
      { mes: '2026-10', inicioEm: NOV - 30 * DIA, resultado: 'ok', total: 4_705_912 },
      { mes: '2026-11', inicioEm: NOV, resultado: 'ok', total: 4_812_330, contador: 182_044 },
    ])
    const base = await baseDaReceitaNoPainel(env.RECEITA)
    expect(base.emUso).toMatchObject({
      mes: '2026-11',
      inicioEm: NOV,
      fimEm: NOV + 3_600_000,
      totalDeEmpresas: 4_812_330,
      telefonesDeContadorRemovidos: 182_044,
    })
    expect(base.ultima?.mes).toBe('2026-11')
    expect(base.ultimaFalha).toBeNull()
    expect(base.cargas.map((c) => c.mes)).toEqual(['2026-11', '2026-10'])
  })

  it('com falha depois da ok: a base em uso continua a anterior e a falha traz o motivo', async () => {
    await semearCargas([
      { mes: '2026-10', inicioEm: NOV - 30 * DIA, resultado: 'ok', total: 4_705_912 },
      {
        mes: '2026-11',
        inicioEm: NOV,
        resultado: 'falhou',
        falha: 'download interrompido',
      },
    ])
    const base = await baseDaReceitaNoPainel(env.RECEITA)
    expect(base.emUso?.mes).toBe('2026-10')
    expect(base.ultima).toMatchObject({ mes: '2026-11', resultado: 'falhou' })
    expect(base.ultimaFalha).toMatchObject({
      mes: '2026-11',
      resultado: 'falhou',
      falha: 'download interrompido',
    })
  })

  it('recusa conta como falha; sem nenhuma ok, não há mês em uso', async () => {
    await semearCargas([
      {
        mes: '2026-11',
        inicioEm: NOV,
        resultado: 'recusada',
        falha: 'menos da metade das empresas do mês anterior',
      },
    ])
    const base = await baseDaReceitaNoPainel(env.RECEITA)
    expect(base.emUso).toBeNull()
    expect(base.ultimaFalha?.falha).toBe('menos da metade das empresas do mês anterior')
  })

  it(`mostra só as ${CARGAS_NO_PAINEL} mais recentes, mas acha a ok mais antiga`, async () => {
    await semearCargas([
      { mes: '2026-01', inicioEm: NOV - 300 * DIA, resultado: 'ok', total: 10 },
      ...Array.from({ length: CARGAS_NO_PAINEL + 2 }, (_, i) => ({
        mes: '2026-11',
        inicioEm: NOV - i * DIA,
        resultado: 'falhou' as const,
        falha: `tentativa ${i}`,
      })),
    ])
    const base = await baseDaReceitaNoPainel(env.RECEITA)
    expect(base.cargas).toHaveLength(CARGAS_NO_PAINEL)
    expect(base.cargas[0]?.falha).toBe('tentativa 0')
    expect(base.emUso?.mes).toBe('2026-01')
  })

  it('sem a tabela de cargas (antes da primeira carga), diz que não há carga', async () => {
    await env.RECEITA.exec('alter table cargas rename to cargas_guardada')
    try {
      const base = await baseDaReceitaNoPainel(env.RECEITA)
      expect(base).toEqual({ emUso: null, ultima: null, ultimaFalha: null, cargas: [] })
    } finally {
      await env.RECEITA.exec('alter table cargas_guardada rename to cargas')
    }
  })
})
