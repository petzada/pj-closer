// Raio do ICP: banco da Receita em memória e o Google simulado (nenhuma chamada real).
import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import { semearReceita } from '../db/repos/receita/testes/semear'
import { municipiosNoRaio, type DependenciasDoRaio } from './regiao'

const receita = () => env.RECEITA
const CENTRO = { latitude: -1, longitude: -2 }

async function semear() {
  await semearReceita(receita(), {
    municipios: [
      { codigo: '8101', nome: 'Cidade Central', uf: 'RJ', nomeNormalizado: 'cidade central' },
      { codigo: '8102', nome: 'Vizinha Um', uf: 'RJ', nomeNormalizado: 'vizinha um' },
      { codigo: '8103', nome: 'Vizinha Dois', uf: 'RJ', nomeNormalizado: 'vizinha dois' },
      { codigo: '8104', nome: 'Vizinha Um', uf: 'SP', nomeNormalizado: 'vizinha um' },
    ],
  })
}

function dependencias(parcial: Partial<DependenciasDoRaio> = {}): DependenciasDoRaio {
  return {
    receita: receita(),
    localizarCidade: vi.fn(async () => ({ centro: CENTRO })),
    cidadesVizinhas: vi.fn(async () => [
      'Cidade Central',
      'Vizinha Um',
      'Vizinha Um',
      'Lugar Fora da Base',
      'Vizinha Dois',
    ]),
    ...parcial,
  }
}

describe('municípios no raio', () => {
  it('centro primeiro, vizinhas da mesma UF que a base conhece, sem repetir', async () => {
    await semear()
    const deps = dependencias()
    expect(await municipiosNoRaio({ municipio: '8101', km: 25 }, deps)).toEqual([
      '8101',
      '8102',
      '8103',
    ])
    expect(deps.localizarCidade).toHaveBeenCalledWith('Cidade Central', 'RJ')
    expect(deps.cidadesVizinhas).toHaveBeenCalledWith(CENTRO, 25_000, 'RJ')
  })

  it('o Google sem o centro fica só com o centro; centro fora da base, nada', async () => {
    await semear()
    const semCentro = dependencias({ localizarCidade: vi.fn(async () => null) })
    expect(await municipiosNoRaio({ municipio: '8101', km: 10 }, semCentro)).toEqual(['8101'])
    expect(semCentro.cidadesVizinhas).not.toHaveBeenCalled()

    const foraDaBase = dependencias()
    expect(await municipiosNoRaio({ municipio: '8999', km: 10 }, foraDaBase)).toEqual([])
    expect(foraDaBase.localizarCidade).not.toHaveBeenCalled()
  })
})
