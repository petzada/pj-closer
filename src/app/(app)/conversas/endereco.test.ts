import { describe, expect, it } from 'vitest'
import { ESTAGIOS_DO_FUNIL } from '@shared/contratos/funil'

import { urlDaLista } from './_componentes/cliente'
import {
  ehEstagioDaCaixa,
  ESTAGIOS_DA_CAIXA,
  lerEndereco,
  montarEndereco,
  SEM_FILTRO,
} from './endereco'

const ler = (consulta: string) => lerEndereco(new URLSearchParams(consulta))

describe('ESTAGIOS_DA_CAIXA', () => {
  it('são os estágios do funil, na ordem, sem "Na fila" (quem está na fila só existe no quadro)', () => {
    expect(ESTAGIOS_DA_CAIXA).toEqual(ESTAGIOS_DO_FUNIL.filter((e) => e !== 'na_fila'))
    expect(ESTAGIOS_DA_CAIXA).toHaveLength(5)
    expect(ehEstagioDaCaixa('na_fila')).toBe(false)
    expect(ehEstagioDaCaixa('abordado')).toBe(true)
    expect(ehEstagioDaCaixa('')).toBe(false)
    expect(ehEstagioDaCaixa(null)).toBe(false)
  })
})

describe('lerEndereco', () => {
  it('sem parâmetros, abre "No fluxo" sem filtro e sem conversa', () => {
    expect(ler('')).toEqual({ filtro: SEM_FILTRO, aberta: null, vendedor: null })
  })

  it('lê a aba, o estágio, "precisa de você" e a conversa aberta', () => {
    expect(ler('estagio=interessado&precisa=1&conversa=c1')).toEqual({
      filtro: { aba: 'abordadas', estagio: 'interessado', precisa: true },
      aberta: 'c1',
      vendedor: null,
    })
    expect(ler('aba=outras').filtro.aba).toBe('outras')
  })

  it('ignora "Na fila" e valores desconhecidos em vez de mostrar uma lista sempre vazia', () => {
    expect(ler('estagio=na_fila').filtro).toEqual(SEM_FILTRO)
    expect(ler('estagio=qualquer&aba=xyz&precisa=sim').filtro).toEqual(SEM_FILTRO)
  })

  it('aceita o parâmetro antigo `c` para a conversa aberta', () => {
    expect(ler('c=c9').aberta).toBe('c9')
  })
})

describe('montarEndereco', () => {
  it('sem filtro e sem conversa é o endereço limpo', () => {
    expect(montarEndereco(SEM_FILTRO, null)).toBe('/conversas')
  })

  it('ida e volta: o que monta é o que lê', () => {
    const filtros = [
      SEM_FILTRO,
      { aba: 'abordadas', estagio: 'respondeu', precisa: false },
      { aba: 'abordadas', estagio: 'fechado', precisa: true },
      { aba: 'outras', estagio: null, precisa: false },
    ] as const
    for (const filtro of filtros) {
      const endereco = montarEndereco(filtro, 'c1', 'v2')
      expect(ler(endereco.split('?')[1] ?? '')).toEqual({ filtro, aberta: 'c1', vendedor: 'v2' })
    }
  })
})

describe('urlDaLista', () => {
  it('manda estágio e "precisa de você" só na aba "No fluxo"', () => {
    const filtro = { aba: 'abordadas', estagio: 'respondeu', precisa: true } as const
    expect(urlDaLista(filtro, null)).toBe(
      '/api/conversas?aba=abordadas&estagio=respondeu&precisa=1',
    )
    expect(urlDaLista({ ...filtro, aba: 'outras' }, null)).toBe('/api/conversas?aba=outras')
  })

  it('acrescenta o cursor da página seguinte', () => {
    expect(urlDaLista(SEM_FILTRO, { antesDe: 1000, depoisDe: 'c1' })).toBe(
      '/api/conversas?aba=abordadas&antesDe=1000&depoisDe=c1',
    )
  })
})
