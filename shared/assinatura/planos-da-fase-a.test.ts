import { describe, expect, it } from 'vitest'
import {
  capacidadeDoPedido,
  lerPedidoDeCheckout,
  mensalidadeDoPedido,
  TABELA_DOS_PLANOS,
  TETO_DE_EXTRAS_POR_PEDIDO,
} from './planos-da-fase-a'

describe('tabela dos planos da fase A (RF50, D22.1)', () => {
  it('R$ 297 / 697 / 1.497 com 1 / 2 / 5 agentes e 500 / 1.500 / 4.000 empresas por mês', () => {
    expect(TABELA_DOS_PLANOS.inicial).toMatchObject({
      precoCentavos: 29_700,
      agentes: 1,
      empresasPorMes: 500,
    })
    expect(TABELA_DOS_PLANOS.crescimento).toMatchObject({
      precoCentavos: 69_700,
      agentes: 2,
      empresasPorMes: 1_500,
    })
    expect(TABELA_DOS_PLANOS.escala).toMatchObject({
      precoCentavos: 149_700,
      agentes: 5,
      empresasPorMes: 4_000,
    })
  })
})

describe('mensalidade do pedido (D22.2)', () => {
  it('só o plano, sem extras', () => {
    expect(
      mensalidadeDoPedido({ plano: 'inicial', agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 }),
    ).toEqual({
      itens: [
        {
          descricao: 'Plano Inicial',
          quantidade: 1,
          unitarioCentavos: 29_700,
          totalCentavos: 29_700,
        },
      ],
      totalCentavos: 29_700,
    })
  })

  it('plano mais agentes a R$ 197 e pacotes de +500 empresas a R$ 97', () => {
    const mensalidade = mensalidadeDoPedido({
      plano: 'crescimento',
      agentesAdicionais: 2,
      pacotesDeEmpresasExtras: 3,
    })
    // 697 + 2 × 197 + 3 × 97 = 1.382
    expect(mensalidade.totalCentavos).toBe(138_200)
    expect(mensalidade.itens.map((i) => i.totalCentavos)).toEqual([69_700, 39_400, 29_100])
  })

  it('a capacidade soma os extras à do plano', () => {
    expect(
      capacidadeDoPedido({ plano: 'escala', agentesAdicionais: 1, pacotesDeEmpresasExtras: 2 }),
    ).toEqual({ agentes: 6, empresasPorMes: 5_000 })
  })
})

describe('leitura do pedido da tela', () => {
  it('aceita o pedido e põe 0 nos extras ausentes', () => {
    expect(lerPedidoDeCheckout({ plano: 'escala', meio: 'pix' })).toEqual({
      ok: true,
      pedido: { plano: 'escala', meio: 'pix', agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 },
    })
  })

  it.each([
    ['plano herdado', { plano: 'essencial', meio: 'pix' }],
    ['meio fora da lista', { plano: 'inicial', meio: 'boleto' }],
    ['extra negativo', { plano: 'inicial', meio: 'cartao', agentesAdicionais: -1 }],
    ['extra fracionado', { plano: 'inicial', meio: 'cartao', pacotesDeEmpresasExtras: 1.5 }],
    ['extra em texto', { plano: 'inicial', meio: 'cartao', agentesAdicionais: '2' }],
    [
      'extra acima do teto',
      { plano: 'inicial', meio: 'cartao', pacotesDeEmpresasExtras: TETO_DE_EXTRAS_POR_PEDIDO + 1 },
    ],
    ['corpo vazio', null],
  ])('recusa %s', (_caso, corpo) => {
    expect(lerPedidoDeCheckout(corpo).ok).toBe(false)
  })

  it('ignora valor mandado pela tela', () => {
    const leitura = lerPedidoDeCheckout({ plano: 'inicial', meio: 'pix', valorCentavos: 1 })
    expect(leitura).toEqual({
      ok: true,
      pedido: { plano: 'inicial', meio: 'pix', agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 },
    })
  })
})
