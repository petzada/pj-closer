import { describe, expect, it } from 'vitest'
import {
  PRECO_ANUAL_CENTAVOS,
  descontoDoAnual,
  ehParcelasDoAnual,
  precoRiscadoDoAnual,
  somarUmAno,
  totalDoAnual,
  valorDaParcela,
} from './anual'
import {
  confirmarPagamento,
  estornar,
  novaReserva,
  periodoDoPagamento,
  podeAssinarOAnual,
} from './estados'
import { comTetoDoPrecoVigente } from './plano'

const INICIO = Date.UTC(2026, 11, 7, 15, 30, 0)

describe('preço do anual no cartão (seção 17)', () => {
  it('em 1x é o preço; em 2x e 3x só o acréscimo da taxa do parcelado', () => {
    expect(totalDoAnual(1)).toBe(38_320)
    expect(totalDoAnual(2)).toBe(38_938)
    expect(totalDoAnual(3)).toBe(39_357)
    expect(valorDaParcela(totalDoAnual(2), 2)).toBe(19_469)
    expect(valorDaParcela(totalDoAnual(3), 3)).toBe(13_119)
  })

  it('só aceita 1, 2 ou 3 parcelas', () => {
    expect([0, 1, 2, 3, 4, '2', null].map(ehParcelasDoAnual)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
      false,
    ])
  })

  it('selo: desconto inteiro, arredondado para baixo, sobre 12 mensalidades; nunca negativo', () => {
    expect(descontoDoAnual(9_700)).toBe(67)
    expect(descontoDoAnual(4_790)).toBe(33)
    expect(descontoDoAnual(2_000)).toBe(0)
    expect(precoRiscadoDoAnual(9_700)).toBe(116_400)
  })
})

describe('período do anual', () => {
  it('soma 12 meses no mesmo dia e horário; 29/02 vira 28/02', () => {
    expect(somarUmAno(INICIO)).toBe(Date.UTC(2027, 11, 7, 15, 30, 0))
    expect(somarUmAno(Date.UTC(2028, 1, 29, 10, 0, 0))).toBe(Date.UTC(2029, 1, 28, 10, 0, 0))
  })

  it('o pagamento do anual cobre 12 meses; o mensal continua um mês', () => {
    const anual = novaReserva({ meio: 'cartao', agora: INICIO, ciclo: 'anual' })
    expect(anual).toMatchObject({ ciclo: 'anual', precoCentavos: PRECO_ANUAL_CENTAVOS })
    expect(periodoDoPagamento(anual, INICIO).periodoAte).toBe(somarUmAno(INICIO))
    const mensal = novaReserva({ meio: 'cartao', agora: INICIO })
    expect(periodoDoPagamento(mensal, INICIO).periodoAte).toBe(Date.UTC(2027, 0, 7, 15, 30, 0))
  })

  it('o estorno do anual devolve o preço ao do ano', () => {
    const reserva = novaReserva({ meio: 'cartao', agora: INICIO, ciclo: 'anual' })
    const paga = confirmarPagamento(reserva, {
      pagoEm: INICIO,
      periodoAte: somarUmAno(INICIO),
      agora: INICIO,
    }).assinatura
    expect(estornar(paga, { agora: INICIO + 1 }).assinatura.precoCentavos).toBe(
      PRECO_ANUAL_CENTAVOS,
    )
  })
})

describe('regras do mensal que não valem no anual', () => {
  it('o teto do preço vigente não rebaixa o anual', () => {
    expect(comTetoDoPrecoVigente(PRECO_ANUAL_CENTAVOS, 'anual')).toBe(PRECO_ANUAL_CENTAVOS)
  })

  it('quem tem assinatura em vigor não assina o anual; quem nunca pagou ou já venceu, sim', () => {
    const reserva = novaReserva({ meio: 'cartao', agora: INICIO })
    const ativa = confirmarPagamento(reserva, {
      pagoEm: INICIO,
      periodoAte: Date.UTC(2027, 0, 7, 15, 30, 0),
      agora: INICIO,
    }).assinatura
    expect(podeAssinarOAnual(null, INICIO)).toBe(true)
    expect(podeAssinarOAnual(reserva, INICIO)).toBe(true)
    expect(podeAssinarOAnual(ativa, INICIO)).toBe(false)
    // Cancelada ainda no período pago continua em vigor.
    expect(podeAssinarOAnual({ ...ativa, canceladaEm: INICIO }, INICIO + 1)).toBe(false)
    // Venceu (cancelada e o período acabou): pode.
    expect(
      podeAssinarOAnual({ ...ativa, canceladaEm: INICIO }, Date.UTC(2027, 0, 8, 0, 0, 0)),
    ).toBe(true)
  })
})
