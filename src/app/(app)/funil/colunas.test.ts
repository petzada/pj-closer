import { describe, expect, it } from 'vitest'
import { ESTAGIOS_DO_FUNIL, type EstagioDoFunil } from '@shared/contratos/funil'
import type { ItemDeConversa } from '../conversas/tipos'
import {
  ehEstagioDoUsuario,
  montarColunas,
  moverCartao,
  podeMoverPara,
  tirarCartao,
} from './colunas'

function conversa(
  id: string,
  estagio: EstagioDoFunil | null,
  ultimaMensagemEm: number | null = 1000,
): ItemDeConversa {
  return {
    id,
    empresa: `Empresa ${id}`,
    telefone: '5511999990000',
    cidade: null,
    origem: estagio ? 'bot' : 'externa',
    estagio,
    falando: 'bot',
    pausadoAte: null,
    precisaDoUsuario: false,
    naoLidas: 0,
    ultimaMensagemEm,
    previa: 'oi',
    encerrada: false,
    valorDaVendaCentavos: null,
  }
}

describe('montarColunas', () => {
  it('devolve sempre as seis colunas, na ordem do funil, mesmo sem conversas', () => {
    const colunas = montarColunas([])
    expect(colunas.map((c) => c.estagio)).toEqual([...ESTAGIOS_DO_FUNIL])
    expect(colunas.every((c) => c.total === 0 && c.conversas.length === 0)).toBe(true)
  })

  it('põe cada conversa na coluna do seu estágio, a mais recente primeiro', () => {
    const colunas = montarColunas([
      conversa('a', 'respondeu', 100),
      conversa('b', 'abordado', 300),
      conversa('c', 'respondeu', 900),
      conversa('d', 'fechado', 50),
    ])
    const ids = Object.fromEntries(colunas.map((c) => [c.estagio, c.conversas.map((x) => x.id)]))
    expect(ids).toEqual({
      na_fila: [],
      abordado: ['b'],
      respondeu: ['c', 'a'],
      interessado: [],
      fechado: ['d'],
      perdido: [],
    })
  })

  it('deixa de fora quem o bot não abordou e não repete a mesma conversa', () => {
    const colunas = montarColunas([
      conversa('a', 'abordado'),
      conversa('a', 'abordado'),
      conversa('externa', null),
    ])
    expect(colunas.flatMap((c) => c.conversas.map((x) => x.id))).toEqual(['a'])
  })

  it('usa o total do banco, nunca menor que os cartões mostrados', () => {
    const colunas = montarColunas(
      [conversa('a', 'abordado'), conversa('b', 'abordado'), conversa('c', 'perdido')],
      { na_fila: 7, abordado: 40, perdido: 0 },
    )
    const total = Object.fromEntries(colunas.map((c) => [c.estagio, c.total]))
    expect(total).toMatchObject({ na_fila: 7, abordado: 40, respondeu: 0, perdido: 1 })
  })

  it('com a fila das campanhas, "Na fila" mostra as empresas e o total da fila', () => {
    const empresa = (leadId: string) => ({
      leadId,
      empresa: `Empresa ${leadId}`,
      cidade: 'São Paulo',
      categoria: 'Padaria',
      campanha: 'Padarias',
      campanhaPausada: false,
    })
    const colunas = montarColunas(
      [conversa('a', 'abordado')],
      { na_fila: 3, abordado: 1 },
      {
        total: 12,
        empresas: [empresa('l1'), empresa('l2')],
      },
    )
    expect(colunas[0]).toMatchObject({ estagio: 'na_fila', total: 12, conversas: [] })
    expect(colunas[0].naFila?.map((e) => e.leadId)).toEqual(['l1', 'l2'])
    // as outras colunas não ganham a lista
    expect(colunas.slice(1).every((c) => c.naFila === undefined)).toBe(true)
  })

  it('conversa posta no fluxo (origem externa, com estágio) entra na coluna dela', () => {
    const colunas = montarColunas([{ ...conversa('x', 'respondeu'), origem: 'externa' }])
    expect(colunas.find((c) => c.estagio === 'respondeu')?.conversas.map((c) => c.id)).toEqual([
      'x',
    ])
  })
})

describe('podeMoverPara', () => {
  it('só aceita fechado e perdido como destino', () => {
    for (const destino of ['na_fila', 'abordado', 'respondeu', 'interessado'] as const) {
      expect(podeMoverPara('abordado', destino)).toBe(false)
      expect(podeMoverPara('fechado', destino)).toBe(false)
    }
    for (const origem of ESTAGIOS_DO_FUNIL) {
      expect(podeMoverPara(origem, 'fechado')).toBe(origem !== 'fechado')
      expect(podeMoverPara(origem, 'perdido')).toBe(origem !== 'perdido')
    }
  })

  it('recusa soltar fora de coluna e conversa sem estágio', () => {
    expect(podeMoverPara('respondeu', null)).toBe(false)
    expect(podeMoverPara('respondeu', 'coluna-que-nao-existe')).toBe(false)
    expect(podeMoverPara(null, 'fechado')).toBe(false)
  })

  it('reconhece os estágios que o usuário marca', () => {
    expect(ESTAGIOS_DO_FUNIL.filter(ehEstagioDoUsuario)).toEqual(['fechado', 'perdido'])
    expect(ehEstagioDoUsuario(null)).toBe(false)
  })
})

describe('moverCartao', () => {
  const colunas = montarColunas(
    [conversa('a', 'interessado'), conversa('b', 'interessado'), conversa('c', 'fechado')],
    { interessado: 5, fechado: 1 },
  )

  it('leva o cartão para o topo da coluna de destino e acerta os totais', () => {
    const depois = montarComoMapa(moverCartao(colunas, 'a', 'fechado', 150_000))
    expect(depois.interessado.conversas.map((x) => x.id)).toEqual(['b'])
    expect(depois.interessado.total).toBe(4)
    expect(depois.fechado.conversas.map((x) => x.id)).toEqual(['a', 'c'])
    expect(depois.fechado.total).toBe(2)
    expect(depois.fechado.conversas[0]).toMatchObject({
      estagio: 'fechado',
      encerrada: true,
      precisaDoUsuario: false,
      valorDaVendaCentavos: 150_000,
    })
  })

  it('não muda nada se o cartão não existe ou já está na coluna', () => {
    expect(moverCartao(colunas, 'nao-existe', 'perdido')).toBe(colunas)
    expect(moverCartao(colunas, 'c', 'fechado')).toBe(colunas)
  })

  it('não altera as colunas recebidas', () => {
    const antes = JSON.stringify(colunas)
    moverCartao(colunas, 'b', 'perdido')
    expect(JSON.stringify(colunas)).toBe(antes)
  })
})

function montarComoMapa(colunas: ReturnType<typeof montarColunas>) {
  return Object.fromEntries(colunas.map((c) => [c.estagio, c])) as Record<
    EstagioDoFunil,
    (typeof colunas)[number]
  >
}

describe('tirarCartao (empresa excluída)', () => {
  const naFila = (leadId: string) => ({
    leadId,
    empresa: `Empresa ${leadId}`,
    cidade: null,
    categoria: null,
    campanha: 'Campanha',
    campanhaPausada: false,
  })
  const colunas = montarColunas(
    [conversa('a', 'respondeu'), conversa('b', 'respondeu')],
    { respondeu: 5 },
    { total: 9, empresas: [naFila('l1'), naFila('l2')] },
  )

  it('tira o cartão da conversa e baixa o total da coluna', () => {
    const depois = montarComoMapa(tirarCartao(colunas, { conversaId: 'a' }))
    expect(depois.respondeu.conversas.map((x) => x.id)).toEqual(['b'])
    expect(depois.respondeu.total).toBe(4)
    expect(depois.na_fila.total).toBe(9)
  })

  it('tira a empresa da fila pelo leadId', () => {
    const depois = montarComoMapa(tirarCartao(colunas, { leadId: 'l1' }))
    expect(depois.na_fila.naFila?.map((e) => e.leadId)).toEqual(['l2'])
    expect(depois.na_fila.total).toBe(8)
    expect(depois.respondeu.total).toBe(5)
  })

  it('sem o cartão no quadro, as colunas ficam como estão', () => {
    expect(tirarCartao(colunas, { conversaId: 'nao-existe' })).toEqual(colunas)
    expect(tirarCartao(colunas, { leadId: 'a' })).toEqual(colunas)
  })
})
