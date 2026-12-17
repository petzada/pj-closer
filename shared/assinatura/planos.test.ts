import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../contratos/tempo'
import type { DadosDaAssinatura } from './estados'
import {
  CAPACIDADES_DOS_PLANOS,
  acrescimoDaSubida,
  comTetoDoPrecoDoPlano,
  completoEmVigor,
  marcarDescida,
  mesesQueFaltam,
  planoEm,
  podeSubirParaOCompleto,
  precoDepoisDeDescer,
  precoDepoisDeSubir,
  precoDoPlano,
  precoNaData,
  valorDaSubidaAgora,
  type PlanoGravado,
} from './planos'
import { somarUmAno } from './anual'

const AGORA = Date.UTC(2026, 11, 10, 15)

const ATIVA: DadosDaAssinatura & PlanoGravado = {
  estado: 'ativa',
  meio: 'cartao',
  ciclo: 'mensal',
  plano: 'inicial',
  precoCentavos: 6_799,
  fundador: false,
  iniciadaEm: AGORA - 10 * DIA_MS,
  periodoAte: AGORA + 20 * DIA_MS,
  proximaCobrancaEm: AGORA + 20 * DIA_MS,
  novaTentativaEm: null,
  vencidaEm: null,
  canceladaEm: null,
  encerradaEm: null,
}

describe('capacidades dos planos (decisão do fundador, 10/12/2026)', () => {
  it('Essencial: 30 prévias por mês, sem site no ar, buscas da tabela; Completo: prévias sem teto, 10 sites no ar e o triplo de buscas', () => {
    expect(CAPACIDADES_DOS_PLANOS.inicial).toMatchObject({
      multiplicadorDeBusca: 1,
    })
    expect(CAPACIDADES_DOS_PLANOS.crescimento).toMatchObject({
      multiplicadorDeBusca: 3,
    })
  })
})

describe('preços dos planos (seção 21)', () => {
  it('a promoção do painel só mexe no Essencial mensal, com o teto da tabela', () => {
    expect(precoDoPlano('inicial', 'mensal', 3_900)).toBe(3_900)
    expect(precoDoPlano('inicial', 'mensal', 6_799)).toBe(4_790)
    expect(precoDoPlano('crescimento', 'mensal', 3_900)).toBe(9_700)
    expect(precoDoPlano('inicial', 'anual', 3_900)).toBe(38_320)
    expect(precoDoPlano('crescimento', 'anual')).toBe(77_600)
  })

  it('teto de leitura: Completo mensal na tabela; Essencial de quem já assina, R$ 97', () => {
    expect(comTetoDoPrecoDoPlano(9_700 + 5_191, 'mensal', 'crescimento')).toBe(9_700)
    expect(comTetoDoPrecoDoPlano(4_410 + 5_191, 'mensal', 'crescimento')).toBe(9_601)
    // O assinante ativo do Essencial não muda de preço.
    expect(comTetoDoPrecoDoPlano(7_760, 'mensal', 'inicial')).toBe(7_760)
    expect(comTetoDoPrecoDoPlano(14_700, 'mensal', 'inicial')).toBe(9_700)
  })
})

describe('subida para o Completo', () => {
  it('o recorrente é a tabela do Completo, seja qual for o preço travado', () => {
    expect(precoDepoisDeSubir('mensal')).toBe(9_700)
    expect(precoDepoisDeSubir('anual')).toBe(77_600)
    expect(acrescimoDaSubida(4_410, 'mensal')).toBe(5_290)
    expect(acrescimoDaSubida(9_700, 'mensal')).toBe(0)
  })

  it('no mensal cobra agora a diferença para a tabela pelos dias que faltam, teto de 30 dias', () => {
    const hoje = { precoCentavos: 6_799 }
    expect(valorDaSubidaAgora({ ...hoje, periodoAte: AGORA + 15 * DIA_MS }, AGORA)).toBe(1_451)
    expect(valorDaSubidaAgora({ ...hoje, periodoAte: AGORA + 31 * DIA_MS }, AGORA)).toBe(2_901)
    // Limite de baixo: falta 1 hora, cobra 1 dia; período acabado, nada.
    expect(valorDaSubidaAgora({ ...hoje, periodoAte: AGORA + HORA_MS }, AGORA)).toBe(97)
    expect(valorDaSubidaAgora({ ...hoje, periodoAte: AGORA - HORA_MS }, AGORA)).toBe(0)
  })

  it('no anual cobra o menor entre os dias sobre 365 e os meses dos Termos aceitos', () => {
    // Essencial anual de tabela: a diferença cheia é R$ 392,80.
    const anual = { ciclo: 'anual' as const, precoCentavos: 38_320 }
    // De 10/12/2026 a 10/06/2027: 182 dias (19586) contra 6 meses (19640).
    expect(valorDaSubidaAgora({ ...anual, periodoAte: Date.UTC(2027, 5, 10, 15) }, AGORA)).toBe(
      19_586,
    )
    // 11 meses exatos (335 dias): 36052 por dia, mas os meses dão 36007 e é o que vale.
    expect(valorDaSubidaAgora({ ...anual, periodoAte: Date.UTC(2027, 10, 10, 15) }, AGORA)).toBe(
      36_007,
    )
    // Teto: o período de 366 dias (passa por 29/02/2028) não passa da diferença cheia.
    const bissexto = Date.UTC(2027, 11, 10, 15)
    expect(valorDaSubidaAgora({ ...anual, periodoAte: somarUmAno(bissexto) }, bissexto)).toBe(
      39_280,
    )
  })

  it('os meses contam da data original, sem escorregar no fim do mês', () => {
    // Anual que vence em 31/03; subida em 31/01 às 11h: faltam 2 meses (somar mês a mês daria
    // 28/02 e 28/03, e contaria 3).
    expect(mesesQueFaltam(Date.UTC(2027, 2, 31, 10), Date.UTC(2027, 0, 31, 11))).toBe(2)
  })

  it('só sobe com a assinatura ativa, paga, sem pendência e ainda no Essencial', () => {
    expect(podeSubirParaOCompleto(ATIVA, AGORA, false)).toEqual({ pode: true })
    expect(podeSubirParaOCompleto(null, AGORA, false)).toMatchObject({
      motivo: 'sem_assinatura_em_dia',
    })
    expect(podeSubirParaOCompleto(ATIVA, AGORA, true)).toMatchObject({
      motivo: 'pagamento_pendente',
    })
    expect(
      podeSubirParaOCompleto(
        {
          ...ATIVA,
          estado: 'em_tentativa',
          periodoAte: AGORA - HORA_MS,
          novaTentativaEm: AGORA + DIA_MS,
        },
        AGORA,
        false,
      ),
    ).toMatchObject({ motivo: 'renovacao_recusada' })
    // Na confirmação da diferença já paga, o período dela acabado (inclusive em nova tentativa do
    // MESMO período) ou trocado recusa, pelo lado seguro: o valor é devolvido.
    const emTentativa = {
      ...ATIVA,
      estado: 'em_tentativa' as const,
      periodoAte: AGORA - HORA_MS,
      novaTentativaEm: AGORA + DIA_MS,
    }
    expect(
      podeSubirParaOCompleto(emTentativa, AGORA, false, { periodoAte: AGORA - HORA_MS }),
    ).toMatchObject({ motivo: 'periodo_mudou' })
    expect(
      podeSubirParaOCompleto(ATIVA, AGORA, false, { periodoAte: ATIVA.periodoAte! - 30 * DIA_MS }),
    ).toMatchObject({ motivo: 'periodo_mudou' })
    // Renovação aberta (mensalidade pendente) também recusa a confirmação.
    expect(
      podeSubirParaOCompleto(ATIVA, AGORA, true, { periodoAte: ATIVA.periodoAte }),
    ).toMatchObject({ motivo: 'pagamento_pendente' })
    // Na entrada, menos de 24 horas de período recusa; na confirmação, não.
    const noFim = {
      ...ATIVA,
      periodoAte: AGORA + DIA_MS - 1,
      proximaCobrancaEm: AGORA + DIA_MS - 1,
    }
    expect(podeSubirParaOCompleto(noFim, AGORA, false)).toMatchObject({
      motivo: 'menos_de_um_dia',
    })
    expect(podeSubirParaOCompleto({ ...noFim, periodoAte: AGORA + DIA_MS }, AGORA, false)).toEqual({
      pode: true,
    })
    expect(podeSubirParaOCompleto(noFim, AGORA, false, { periodoAte: noFim.periodoAte })).toEqual({
      pode: true,
    })
    // Descida vencida e ainda não aplicada: já vale o Essencial, não `ja_completo`.
    expect(
      podeSubirParaOCompleto(
        { ...ATIVA, plano: 'crescimento', descidaDoPlanoEm: AGORA - HORA_MS },
        AGORA,
        false,
      ),
    ).toEqual({ pode: true })
    expect(podeSubirParaOCompleto({ ...ATIVA, canceladaEm: AGORA }, AGORA, false)).toMatchObject({
      motivo: 'cancelada',
    })
    expect(podeSubirParaOCompleto({ ...ATIVA, plano: 'crescimento' }, AGORA, false)).toMatchObject({
      motivo: 'ja_completo',
    })
    expect(
      podeSubirParaOCompleto({ ...ATIVA, meio: 'pix_automatico' }, AGORA, false),
    ).toMatchObject({ motivo: 'pix_precisa_de_autorizacao_nova' })
  })

  it('o Completo só vale pago e em dia: reserva não paga e vencida não', () => {
    const completo = { ...ATIVA, plano: 'crescimento' as const }
    expect(completoEmVigor(completo, AGORA)).toBe(true)
    expect(completoEmVigor({ ...completo, estado: 'pendente', iniciadaEm: null }, AGORA)).toBe(
      false,
    )
    expect(
      completoEmVigor({ ...completo, estado: 'vencida_leitura', vencidaEm: AGORA }, AGORA),
    ).toBe(false)
  })
})

describe('descida para o Essencial', () => {
  const COMPLETO = { ...ATIVA, plano: 'crescimento' as const, precoCentavos: 9_700 }

  it('marca para o fim do período pago e só no Completo sem descida marcada', () => {
    expect(marcarDescida(COMPLETO, AGORA, false)).toEqual({
      pode: true,
      descidaEm: COMPLETO.periodoAte,
    })
    expect(marcarDescida(ATIVA, AGORA, false)).toMatchObject({ motivo: 'nao_e_completo' })
    expect(marcarDescida({ ...COMPLETO, descidaDoPlanoEm: AGORA }, AGORA, false)).toMatchObject({
      motivo: 'ja_marcada',
    })
  })

  it('não desce com o período vencido nem com cobrança pendente (a renovação do Completo)', () => {
    expect(marcarDescida(COMPLETO, COMPLETO.periodoAte!, false)).toMatchObject({
      motivo: 'periodo_vencido',
    })
    expect(marcarDescida(COMPLETO, AGORA, true)).toMatchObject({ motivo: 'pagamento_pendente' })
  })

  it('o Completo vale até a data da descida, e o Essencial a partir dela', () => {
    const marcado = { plano: 'crescimento' as const, descidaDoPlanoEm: AGORA }
    expect(planoEm(marcado, AGORA - 1)).toBe('crescimento')
    expect(planoEm(marcado, AGORA)).toBe('inicial')
    expect(planoEm({ plano: 'crescimento' }, AGORA)).toBe('crescimento')
    expect(planoEm({}, AGORA)).toBe('inicial')
  })

  it('o preço volta ao travado de antes da subida, com o teto do Essencial de tabela', () => {
    expect(precoDepoisDeDescer('mensal', 4_410)).toBe(4_410)
    // Quem subiu de R$ 67,99, ou veio da cortesia dos R$ 97, desce para R$ 47,90.
    expect(precoDepoisDeDescer('mensal', 6_799)).toBe(4_790)
    // Sem preço de antes (assinou o Completo direto): a tabela do Essencial no ciclo.
    expect(precoDepoisDeDescer('mensal')).toBe(4_790)
    expect(precoDepoisDeDescer('anual')).toBe(38_320)
  })

  it('a cobrança na data da descida sai com o preço de depois de descer', () => {
    const descendo = {
      plano: 'crescimento' as const,
      descidaDoPlanoEm: AGORA,
      precoCentavos: 9_700,
      precoAntesDoCompletoCentavos: 4_410,
    }
    expect(precoNaData(descendo, AGORA - 1)).toBe(9_700)
    expect(precoNaData(descendo, AGORA)).toBe(4_410)
  })
})
