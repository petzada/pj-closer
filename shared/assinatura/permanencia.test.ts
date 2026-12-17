import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../contratos/tempo'
import {
  FOLGA_DA_PERMANENCIA_MS,
  alternativaDoMotivo,
  diasDasParcelasComDesconto,
  permanenciaValidaAte,
  podeReceberOfertaDePermanencia,
  valorDoDescontoDePermanencia,
  type ContaParaPermanencia,
} from './permanencia'

const PODE: ContaParaPermanencia = {
  papel: 'cliente',
  assinatura: { estado: 'ativa', meio: 'cartao', precoCentavos: 14_700, canceladaEm: null },
  emGarantia: false,
  emTrial: false,
  jaTeveOferta: false,
}

describe('oferta de permanência: quem recebe', () => {
  it('preço único (ou o R$ 147 gravado, pelo teto), no cartão ou no Pix, fora da garantia', () => {
    expect(podeReceberOfertaDePermanencia(PODE)).toBe(true)
    expect(
      podeReceberOfertaDePermanencia({
        ...PODE,
        assinatura: { ...PODE.assinatura!, meio: 'pix_automatico', precoCentavos: 9_700 },
      }),
    ).toBe(true)
  })

  it('o Completo fica de fora, mesmo no preço único mais o acréscimo (que o teto antigo cortava)', () => {
    expect(
      podeReceberOfertaDePermanencia({
        ...PODE,
        assinatura: { ...PODE.assinatura!, plano: 'crescimento', precoCentavos: 9_700 + 5_191 },
      }),
    ).toBe(false)
  })

  it('quem paga com desconto (Black Friday, recuperação) fica de fora', () => {
    for (const preco of [5_880, 4_410, 7_760, 7_275]) {
      expect(
        podeReceberOfertaDePermanencia({
          ...PODE,
          assinatura: { ...PODE.assinatura!, precoCentavos: preco },
        }),
        `preço ${preco}`,
      ).toBe(false)
    }
  })

  it('garantia, trial, oferta já usada, cancelada, em nova tentativa ou isenta ficam de fora', () => {
    expect(podeReceberOfertaDePermanencia({ ...PODE, emGarantia: true })).toBe(false)
    expect(podeReceberOfertaDePermanencia({ ...PODE, emTrial: true })).toBe(false)
    expect(podeReceberOfertaDePermanencia({ ...PODE, jaTeveOferta: true })).toBe(false)
    expect(podeReceberOfertaDePermanencia({ ...PODE, papel: 'fundador' })).toBe(false)
    expect(podeReceberOfertaDePermanencia({ ...PODE, assinatura: null })).toBe(false)
    expect(
      podeReceberOfertaDePermanencia({
        ...PODE,
        assinatura: { ...PODE.assinatura!, canceladaEm: 1 },
      }),
    ).toBe(false)
    expect(
      podeReceberOfertaDePermanencia({
        ...PODE,
        assinatura: { ...PODE.assinatura!, estado: 'em_tentativa' },
      }),
    ).toBe(false)
    expect(
      podeReceberOfertaDePermanencia({
        ...PODE,
        assinatura: { ...PODE.assinatura!, meio: 'isenta' },
      }),
    ).toBe(false)
  })
})

describe('oferta de permanência: valores e prazos', () => {
  it('30% de cada mensalidade, arredondado ao centavo', () => {
    expect(valorDoDescontoDePermanencia(9_700)).toBe(2_910)
    // Nenhuma assinatura cobra acima do preço vigente: o R$ 147 gravado vale como R$ 97.
    expect(valorDoDescontoDePermanencia(14_700)).toBe(2_910)
  })

  it('2 mensalidades: no fim do período pago e um mês depois; vale até a segunda + folga', () => {
    const fim = Date.UTC(2026, 11, 12, 12)
    expect(diasDasParcelasComDesconto(fim)).toEqual([fim, Date.UTC(2027, 0, 12, 12)])
    expect(permanenciaValidaAte(fim)).toBe(Date.UTC(2027, 0, 12, 12) + FOLGA_DA_PERMANENCIA_MS)
    expect(FOLGA_DA_PERMANENCIA_MS).toBe(10 * DIA_MS)
  })
})

describe('alternativa conforme o motivo', () => {
  it('cada motivo leva à sua alternativa', () => {
    expect(alternativaDoMotivo('preco', true)).toBe('desconto')
    expect(alternativaDoMotivo('preco', false)).toBe('nenhuma')
    expect(alternativaDoMotivo('poucas_respostas', false)).toBe('fundador')
    expect(alternativaDoMotivo('dificil_de_usar', false)).toBe('suporte')
    expect(alternativaDoMotivo('problema_no_whatsapp', false)).toBe('trocar_numero')
    expect(alternativaDoMotivo('sem_tempo', false)).toBe('pausar')
    expect(alternativaDoMotivo('outra_ferramenta', true)).toBe('nenhuma')
    expect(alternativaDoMotivo('outro', true)).toBe('nenhuma')
    expect(alternativaDoMotivo(null, true)).toBe('nenhuma')
  })
})
