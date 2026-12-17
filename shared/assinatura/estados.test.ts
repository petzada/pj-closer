import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../contratos/tempo'
import {
  avancarNoTempo,
  cancelar,
  confirmarPagamento,
  estornar,
  falharCobranca,
  garantia,
  novaReserva,
  ocupaVaga,
  periodoDoPagamento,
  permissoesDaAssinatura,
  removerConexaoEm,
  situacaoDaAssinatura,
  toleraAtrasoDoPix,
  type DadosDaAssinatura,
} from './estados'
import {
  SEM_LIMITE_DE_CONEXOES,
  MARGEM_DA_NOVA_TENTATIVA_MS,
  TOLERANCIA_DO_PIX_AUTOMATICO_MS,
  PRECO_CENTAVOS,
  PRECO_ANTERIOR_CENTAVOS,
  apagarDadosEm,
  conexoesDoFundador,
  conexoesParaAssinantes,
  precoDoAssinante,
  somarUmMes,
} from './plano'

const INICIO = Date.UTC(2026, 0, 10, 12, 0, 0)

function reserva(agora = INICIO): DadosDaAssinatura {
  return novaReserva({ meio: 'cartao', agora })
}

/** Reserva paga em `INICIO`: ativa até um mês depois. */
function ativa(): DadosDaAssinatura {
  const a = reserva()
  const { periodoAte } = periodoDoPagamento(a, INICIO)
  const r = confirmarPagamento(a, { pagoEm: INICIO, periodoAte, agora: INICIO })
  return r.assinatura
}

describe('plano', () => {
  it('preço único de R$ 97 para todo mundo; o de R$ 147 fica só como referência antiga', () => {
    expect(PRECO_CENTAVOS).toBe(9_700)
    expect(precoDoAssinante()).toBe(9_700)
    expect(PRECO_ANTERIOR_CENTAVOS).toBe(14_700)
  })

  it('soma um mês mantendo o dia, ou o último dia do mês quando ele não existe', () => {
    expect(somarUmMes(Date.UTC(2026, 0, 10, 12))).toBe(Date.UTC(2026, 1, 10, 12))
    expect(somarUmMes(Date.UTC(2026, 0, 31, 12))).toBe(Date.UTC(2026, 1, 28, 12))
    expect(somarUmMes(Date.UTC(2028, 0, 31, 12))).toBe(Date.UTC(2028, 1, 29, 12))
    expect(somarUmMes(Date.UTC(2026, 11, 15))).toBe(Date.UTC(2027, 0, 15))
  })
})

describe('reserva e primeiro pagamento', () => {
  it('a reserva aguarda o pagamento e não libera nada', () => {
    const a = reserva()
    expect(situacaoDaAssinatura(a)).toBe('aguardando_pagamento')
    expect(a.precoCentavos).toBe(PRECO_CENTAVOS)
    expect(a.fundador).toBe(false)
    expect(permissoesDaAssinatura(a, INICIO)).toEqual({
      podeIniciarEnvios: false,
      botPodeResponder: false,
      podeLerEResponder: false,
      manterConexao: false,
    })
    expect(ocupaVaga(a, INICIO)).toBe(true)
  })

  it('a reserva expira em um dia e libera a vaga', () => {
    const r = avancarNoTempo(reserva(), INICIO + DIA_MS)
    expect(r.assinatura.estado).toBe('encerrada')
    expect(r.avisos).toEqual(['reserva_expirada'])
    expect(ocupaVaga(reserva(), INICIO + DIA_MS)).toBe(false)
  })

  it('o primeiro pagamento ativa por um mês, com a próxima cobrança no vencimento', () => {
    const a = ativa()
    expect(a).toMatchObject({
      estado: 'ativa',
      iniciadaEm: INICIO,
      periodoAte: Date.UTC(2026, 1, 10, 12),
      proximaCobrancaEm: Date.UTC(2026, 1, 10, 12),
      novaTentativaEm: null,
      precoCentavos: PRECO_CENTAVOS,
    })
    expect(permissoesDaAssinatura(a, INICIO).podeIniciarEnvios).toBe(true)
  })

  it('o mesmo pagamento duas vezes não estende o período', () => {
    const a = ativa()
    const repetido = confirmarPagamento(a, {
      pagoEm: INICIO,
      periodoAte: a.periodoAte!,
      agora: INICIO + HORA_MS,
    })
    expect(repetido.resultado).toBe('repetido')
    expect(repetido.mudou).toBe(false)
  })

  it('a renovação emenda no período anterior', () => {
    const a = ativa()
    const pagoEm = a.periodoAte! - HORA_MS
    const periodo = periodoDoPagamento(a, pagoEm)
    expect(periodo.periodoDe).toBe(a.periodoAte)
    const r = confirmarPagamento(a, { pagoEm, periodoAte: periodo.periodoAte, agora: pagoEm })
    expect(r.assinatura.periodoAte).toBe(Date.UTC(2026, 2, 10, 12))
    expect(r.assinatura.iniciadaEm).toBe(INICIO)
  })
})

describe('falha no cartão e vencimento', () => {
  it('falha depois de o período acabar sem resultado ainda conta como a primeira', () => {
    const a = ativa()
    const vence = a.periodoAte!
    const r = falharCobranca(a, { agora: vence + HORA_MS })
    expect(r.assinatura).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: vence + HORA_MS + DIA_MS,
    })
    expect(r.avisos).toEqual(['cobranca_falhou'])
  })

  it('falha antes do primeiro pagamento mantém a reserva', () => {
    expect(falharCobranca(reserva(), { agora: INICIO + HORA_MS }).mudou).toBe(false)
  })

  it('primeira falha: nova tentativa em um dia, com aviso, e tudo segue liberado', () => {
    const a = ativa()
    const agora = a.periodoAte!
    const r = falharCobranca(a, { agora })
    expect(r.assinatura).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: agora + DIA_MS,
      proximaCobrancaEm: agora + DIA_MS,
    })
    expect(r.avisos).toEqual(['cobranca_falhou'])
    expect(permissoesDaAssinatura(r.assinatura, agora + HORA_MS).podeIniciarEnvios).toBe(true)
  })

  it('cartão: novas tentativas 1, 3 e 5 dias depois da primeira recusa; a quarta recusa vence', () => {
    const dia0 = Date.UTC(2026, 1, 10, 12)
    let a = falharCobranca(ativa(), { agora: dia0 }).assinatura
    for (const [falhas, dia] of [
      [2, 3],
      [3, 5],
    ]) {
      const recusa = falharCobranca(a, { agora: a.novaTentativaEm!, falhasNoPeriodo: falhas })
      expect(recusa.assinatura).toMatchObject({
        estado: 'em_tentativa',
        novaTentativaEm: dia0 + dia * DIA_MS,
        proximaCobrancaEm: dia0 + dia * DIA_MS,
      })
      expect(recusa.avisos).toEqual(['cobranca_falhou'])
      a = recusa.assinatura
    }
    const agora = a.novaTentativaEm!
    expect(permissoesDaAssinatura(a, agora).podeIniciarEnvios).toBe(true)
    const r = falharCobranca(a, { agora, falhasNoPeriodo: 4 })
    expect(r.assinatura).toMatchObject({ estado: 'vencida_leitura', vencidaEm: agora })
    expect(r.avisos).toEqual(['vencida'])
    expect(permissoesDaAssinatura(r.assinatura, agora)).toEqual({
      podeIniciarEnvios: false,
      botPodeResponder: false,
      podeLerEResponder: true,
      manterConexao: true,
    })
  })

  it('a nova tentativa que dá certo volta para ativa no mesmo dia de cobrança', () => {
    const a = falharCobranca(ativa(), { agora: Date.UTC(2026, 1, 10, 12) }).assinatura
    const pagoEm = a.novaTentativaEm!
    const periodo = periodoDoPagamento(a, pagoEm)
    const r = confirmarPagamento(a, { pagoEm, periodoAte: periodo.periodoAte, agora: pagoEm })
    expect(r.assinatura).toMatchObject({
      estado: 'ativa',
      periodoAte: Date.UTC(2026, 2, 10, 12),
      novaTentativaEm: null,
    })
  })

  it('sem resultado nenhum, o tempo leva de ativa a encerrada pelos prazos', () => {
    const a = ativa()
    const vence = a.periodoAte!

    const emTentativa = avancarNoTempo(a, vence)
    expect(emTentativa.assinatura.estado).toBe('em_tentativa')
    expect(emTentativa.assinatura.novaTentativaEm).toBe(vence + DIA_MS)

    const fimDaTentativa = vence + DIA_MS + MARGEM_DA_NOVA_TENTATIVA_MS
    expect(avancarNoTempo(a, fimDaTentativa - 1).assinatura.estado).toBe('em_tentativa')
    const vencida = avancarNoTempo(a, fimDaTentativa)
    expect(vencida.assinatura).toMatchObject({
      estado: 'vencida_leitura',
      vencidaEm: fimDaTentativa,
    })
    expect(vencida.avisos).toEqual(['vencida'])

    const encerrada = avancarNoTempo(a, fimDaTentativa + 3 * DIA_MS)
    expect(encerrada.assinatura).toMatchObject({
      estado: 'encerrada',
      encerradaEm: fimDaTentativa + 3 * DIA_MS,
      // O preço não muda ao encerrar.
      precoCentavos: a.precoCentavos,
    })
    expect(encerrada.avisos).toEqual(['vencida', 'encerrada'])
    // Aplicar de novo não muda nada.
    expect(avancarNoTempo(encerrada.assinatura, fimDaTentativa + 3 * DIA_MS).mudou).toBe(false)
  })

  it('encerrada: sem acesso; a conexão continua até 7 dias do vencimento e depois sai', () => {
    const a = falharCobranca(
      falharCobranca(ativa(), { agora: Date.UTC(2026, 1, 10, 12) }).assinatura,
      { agora: Date.UTC(2026, 1, 11, 12), falhasNoPeriodo: 4 },
    ).assinatura
    const vencidaEm = a.vencidaEm!
    const dia4 = vencidaEm + 4 * DIA_MS
    expect(permissoesDaAssinatura(a, dia4)).toEqual({
      podeIniciarEnvios: false,
      botPodeResponder: false,
      podeLerEResponder: false,
      manterConexao: true,
    })
    expect(removerConexaoEm(a, dia4)).toBe(vencidaEm + 7 * DIA_MS)
    expect(ocupaVaga(a, dia4)).toBe(true)
    expect(permissoesDaAssinatura(a, vencidaEm + 7 * DIA_MS).manterConexao).toBe(false)
    expect(ocupaVaga(a, vencidaEm + 7 * DIA_MS)).toBe(false)
  })

  it('pagou depois de vencer: volta a ativa com um período novo a partir do pagamento', () => {
    const a = falharCobranca(
      falharCobranca(ativa(), { agora: Date.UTC(2026, 1, 10, 12) }).assinatura,
      { agora: Date.UTC(2026, 1, 11, 12), falhasNoPeriodo: 4 },
    ).assinatura
    const pagoEm = Date.UTC(2026, 1, 13, 9)
    const periodo = periodoDoPagamento(a, pagoEm)
    expect(periodo.periodoDe).toBe(pagoEm)
    const r = confirmarPagamento(a, { pagoEm, periodoAte: periodo.periodoAte, agora: pagoEm })
    expect(r.resultado).toBe('aplicado')
    expect(r.assinatura).toMatchObject({ estado: 'ativa', vencidaEm: null, iniciadaEm: INICIO })
  })

  it('encerrada e já sem conexão: pagamento não reativa (a vaga foi liberada)', () => {
    const a = estornar(ativa(), { agora: INICIO + DIA_MS }).assinatura
    const pagoEm = INICIO + 10 * DIA_MS
    const periodo = periodoDoPagamento(a, pagoEm)
    const r = confirmarPagamento(a, { pagoEm, periodoAte: periodo.periodoAte, agora: pagoEm })
    expect(r.resultado).toBe('sem_vaga')
  })
})

describe('cancelamento e estorno', () => {
  it('cancelar: mantém o preço gravado, para de cobrar e mantém o acesso até o fim do período', () => {
    // Quem pagava R$ 58,80 (Black Friday) segue com R$ 58,80 gravado depois de cancelar.
    const a = { ...ativa(), precoCentavos: 5_880, fundador: true }
    const agora = INICIO + 5 * DIA_MS
    const r = cancelar(a, { agora })
    expect(r.assinatura).toMatchObject({
      estado: 'ativa',
      canceladaEm: agora,
      proximaCobrancaEm: null,
      precoCentavos: 5_880,
      fundador: true,
    })
    expect(cancelar(r.assinatura, { agora: agora + 1 }).mudou).toBe(false)

    const noFim = avancarNoTempo(r.assinatura, a.periodoAte!)
    expect(noFim.assinatura).toMatchObject({ estado: 'vencida_leitura', vencidaEm: a.periodoAte })
    expect(noFim.avisos).toEqual(['vencida'])
    // Nem ao encerrar o preço muda.
    const encerrada = avancarNoTempo(r.assinatura, a.periodoAte! + 3 * DIA_MS).assinatura
    expect(encerrada).toMatchObject({ estado: 'encerrada', precoCentavos: 5_880 })
  })

  it('renovação mantém o preço gravado', () => {
    const a = { ...ativa(), precoCentavos: 7_760 }
    const pagoEm = a.periodoAte!
    const { periodoAte } = periodoDoPagamento(a, pagoEm)
    const r = confirmarPagamento(a, { pagoEm, periodoAte, agora: pagoEm })
    expect(r.resultado).toBe('aplicado')
    expect(r.assinatura).toMatchObject({ estado: 'ativa', periodoAte, precoCentavos: 7_760 })
  })

  it('cancelar não mexe em nenhum preço gravado, nem no antigo de R$ 147', () => {
    const a = { ...ativa(), precoCentavos: PRECO_ANTERIOR_CENTAVOS }
    const r = cancelar(a, { agora: INICIO + DIA_MS })
    expect(r.assinatura.precoCentavos).toBe(PRECO_ANTERIOR_CENTAVOS)
  })

  it('cancelar a reserva ainda não paga libera a vaga na hora', () => {
    const r = cancelar(reserva(), { agora: INICIO + HORA_MS })
    expect(r.assinatura.estado).toBe('encerrada')
    expect(ocupaVaga(r.assinatura, INICIO + HORA_MS)).toBe(false)
  })

  it('estorno encerra na hora, volta ao preço vigente e não se repete', () => {
    const agora = INICIO + 2 * DIA_MS
    // O pagamento foi devolvido: não há preço pago a manter.
    const r = estornar({ ...ativa(), precoCentavos: 4_410 }, { agora })
    expect(r.assinatura).toMatchObject({
      estado: 'encerrada',
      encerradaEm: agora,
      vencidaEm: agora,
      precoCentavos: PRECO_CENTAVOS,
    })
    expect(r.avisos).toEqual(['encerrada'])
    expect(estornar(r.assinatura, { agora: agora + 1 }).mudou).toBe(false)
    expect(permissoesDaAssinatura(r.assinatura, agora).podeLerEResponder).toBe(false)
  })
})

describe('garantia', () => {
  it('vale 7 dias desde o primeiro pagamento; antes de pagar não há garantia', () => {
    expect(garantia(reserva(), INICIO)).toBeNull()
    const a = ativa()
    expect(garantia(a, INICIO + 6 * DIA_MS)).toEqual({
      prazoAte: INICIO + 7 * DIA_MS,
      vigente: true,
    })
    expect(garantia(a, INICIO + 7 * DIA_MS)?.vigente).toBe(false)
  })
})

describe('permissões', () => {
  it('a conta do fundador sempre pode tudo, com ou sem assinatura', () => {
    const tudo = {
      podeIniciarEnvios: true,
      botPodeResponder: true,
      podeLerEResponder: true,
      manterConexao: true,
    }
    expect(permissoesDaAssinatura(null, INICIO, 'fundador')).toEqual(tudo)
    const encerrada = estornar(ativa(), { agora: INICIO }).assinatura
    expect(permissoesDaAssinatura(encerrada, INICIO, 'fundador')).toEqual(tudo)
  })

  it('sem assinatura, nada', () => {
    expect(permissoesDaAssinatura(null, INICIO).manterConexao).toBe(false)
  })

  it('assinatura isenta pode tudo e não ocupa vaga', () => {
    const isenta: DadosDaAssinatura = { ...ativa(), meio: 'isenta', periodoAte: null }
    expect(permissoesDaAssinatura(isenta, INICIO).podeIniciarEnvios).toBe(true)
    expect(ocupaVaga(isenta, INICIO)).toBe(false)
  })

  it('ativa vencida e não regravada já pausa os envios pelo relógio', () => {
    const a = ativa()
    const depois = a.periodoAte! + DIA_MS + MARGEM_DA_NOVA_TENTATIVA_MS
    expect(permissoesDaAssinatura(a, depois).podeIniciarEnvios).toBe(false)
    expect(permissoesDaAssinatura(a, depois).podeLerEResponder).toBe(true)
  })

  it('ativa sem período gravado (manual) não vence', () => {
    const manual: DadosDaAssinatura = { ...ativa(), periodoAte: null }
    expect(permissoesDaAssinatura(manual, INICIO + 400 * DIA_MS).podeIniciarEnvios).toBe(true)
  })
})

describe('estado pendente (TS7)', () => {
  it('a reserva nova é gravada como pendente e lida como aguardando pagamento', () => {
    const a = reserva()
    expect(a.estado).toBe('pendente')
    expect(situacaoDaAssinatura(a)).toBe('aguardando_pagamento')
    expect(permissoesDaAssinatura(a, INICIO).botPodeResponder).toBe(false)
  })

  it('a forma antiga (em_tentativa nunca paga) se comporta igual à pendente', () => {
    const antiga: DadosDaAssinatura = { ...reserva(), estado: 'em_tentativa' }
    expect(situacaoDaAssinatura(antiga)).toBe('aguardando_pagamento')
    expect(permissoesDaAssinatura(antiga, INICIO)).toEqual(
      permissoesDaAssinatura(reserva(), INICIO),
    )
    expect(ocupaVaga(antiga, INICIO)).toBe(true)
    expect(avancarNoTempo(antiga, INICIO + DIA_MS).assinatura.estado).toBe('encerrada')
    const { periodoAte } = periodoDoPagamento(antiga, INICIO)
    const paga = confirmarPagamento(antiga, { pagoEm: INICIO, periodoAte, agora: INICIO })
    expect(paga.assinatura.estado).toBe('ativa')
  })

  it('pendente paga vira ativa; falha de cobrança antes do pagamento mantém a reserva', () => {
    expect(ativa().estado).toBe('ativa')
    const falha = falharCobranca(reserva(), { agora: INICIO + HORA_MS })
    expect(falha.assinatura.estado).toBe('pendente')
    expect(falha.mudou).toBe(false)
  })
})

describe('capacidade e apagamento (TS7)', () => {
  it('uma das conexões contratadas é da conta do fundador', () => {
    expect(conexoesDoFundador()).toBe(1)
    // O padrão da plataforma não tem limite: o pagamento nunca trava por falta de conexão.
    expect(conexoesParaAssinantes()).toBe(SEM_LIMITE_DE_CONEXOES - 1)
    expect(conexoesParaAssinantes({ conexoesContratadas: 0 })).toBe(0)
    expect(conexoesParaAssinantes({ conexoesContratadas: 5, conexoesDoFundador: 0 })).toBe(5)
  })

  it('os dados saem 30 dias depois do fim do período pago (ou do pedido, sem período pela frente)', () => {
    const fim = INICIO + 10 * DIA_MS
    expect(apagarDadosEm(fim, INICIO)).toBe(fim + 30 * DIA_MS)
    expect(apagarDadosEm(INICIO - DIA_MS, INICIO)).toBe(INICIO + 30 * DIA_MS)
    expect(apagarDadosEm(null, INICIO)).toBe(INICIO + 30 * DIA_MS)
  })
})

describe('trial dado pelo fundador', () => {
  const FIM = INICIO + 7 * DIA_MS

  it('no prazo libera tudo, mesmo sem assinatura', () => {
    expect(permissoesDaAssinatura(null, FIM - HORA_MS, 'cliente', FIM)).toEqual({
      podeIniciarEnvios: true,
      botPodeResponder: true,
      podeLerEResponder: true,
      manterConexao: true,
    })
  })

  it('acabou: nada, nem a conexão (sem carência)', () => {
    const nada = {
      podeIniciarEnvios: false,
      botPodeResponder: false,
      podeLerEResponder: false,
      manterConexao: false,
    }
    expect(permissoesDaAssinatura(null, FIM, 'cliente', FIM)).toEqual(nada)
    expect(permissoesDaAssinatura(null, FIM + DIA_MS, 'cliente', FIM)).toEqual(nada)
  })

  it('sem trial, nada muda para quem não assina', () => {
    expect(permissoesDaAssinatura(null, INICIO).podeIniciarEnvios).toBe(false)
  })
})

describe('tolerância do Pix Automático (decisão do fundador, 26/11/2026)', () => {
  /** Pix Automático pago em `INICIO`, com a recorrência da Woovi vinculada. */
  function pixAtiva(
    vinculo: { provedor: 'woovi' | null; idNoProvedor: string | null } = {
      provedor: 'woovi',
      idNoProvedor: 'rec-1',
    },
  ): DadosDaAssinatura {
    return { ...ativa(), meio: 'pix_automatico', ...vinculo }
  }

  it('fica em nova tentativa, com tudo liberado e o preço, até 8 dias depois do período', () => {
    const a = pixAtiva()
    const fim = a.periodoAte!
    expect(toleraAtrasoDoPix(a)).toBe(true)
    const dentro = avancarNoTempo(a, fim + TOLERANCIA_DO_PIX_AUTOMATICO_MS - 1)
    expect(dentro.assinatura).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: fim + TOLERANCIA_DO_PIX_AUTOMATICO_MS,
      precoCentavos: PRECO_CENTAVOS,
    })
    expect(dentro.avisos).toEqual([])
    expect(
      permissoesDaAssinatura(a, fim + TOLERANCIA_DO_PIX_AUTOMATICO_MS - 1).podeIniciarEnvios,
    ).toBe(true)

    const venceu = avancarNoTempo(a, fim + TOLERANCIA_DO_PIX_AUTOMATICO_MS)
    expect(venceu.assinatura).toMatchObject({
      estado: 'vencida_leitura',
      vencidaEm: fim + TOLERANCIA_DO_PIX_AUTOMATICO_MS,
    })
    expect(venceu.avisos).toEqual(['vencida'])
  })

  it('a parcela paga na tolerância emenda no período anterior', () => {
    const a = pixAtiva()
    const pagoEm = a.periodoAte! + 7 * DIA_MS
    const atual = avancarNoTempo(a, pagoEm).assinatura
    const { periodoDe, periodoAte } = periodoDoPagamento(atual, pagoEm)
    expect(periodoDe).toBe(a.periodoAte)
    const r = confirmarPagamento(a, { pagoEm, periodoAte, agora: pagoEm })
    expect(r.assinatura).toMatchObject({ estado: 'ativa', periodoAte: somarUmMes(a.periodoAte!) })
  })

  it('a recusa definitiva vence na hora; o cancelamento na tolerância também', () => {
    const a = pixAtiva()
    const agora = a.periodoAte! + 3 * DIA_MS
    expect(falharCobranca(a, { agora, definitiva: true })).toMatchObject({
      assinatura: { estado: 'vencida_leitura', vencidaEm: agora },
      avisos: ['vencida'],
    })
    expect(cancelar(a, { agora }).assinatura).toMatchObject({
      estado: 'vencida_leitura',
      vencidaEm: agora,
    })
  })

  it('sem recorrência vinculada, ou cancelado, segue os prazos do cartão', () => {
    const semVinculo = pixAtiva({ provedor: null, idNoProvedor: null })
    expect(toleraAtrasoDoPix(semVinculo)).toBe(false)
    expect(
      avancarNoTempo(semVinculo, semVinculo.periodoAte! + DIA_MS + MARGEM_DA_NOVA_TENTATIVA_MS)
        .assinatura.estado,
    ).toBe('vencida_leitura')
    const cancelada = { ...pixAtiva(), canceladaEm: INICIO + DIA_MS }
    expect(toleraAtrasoDoPix(cancelada)).toBe(false)
    expect(avancarNoTempo(cancelada, cancelada.periodoAte!).assinatura.estado).toBe(
      'vencida_leitura',
    )
  })
})

describe('cartão: os prazos não mudam com a tolerância do Pix', () => {
  it('sem resultado da cobrança: vence 1 dia e 2 h depois do período, encerra 3 dias depois', () => {
    const a: DadosDaAssinatura = { ...ativa(), provedor: 'abacatepay', idNoProvedor: 'card_1' }
    const fim = a.periodoAte!
    expect(avancarNoTempo(a, fim).assinatura).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: fim + DIA_MS,
    })
    const limite = fim + DIA_MS + MARGEM_DA_NOVA_TENTATIVA_MS
    expect(avancarNoTempo(a, limite - 1).assinatura.estado).toBe('em_tentativa')
    expect(avancarNoTempo(a, limite).assinatura).toMatchObject({
      estado: 'vencida_leitura',
      vencidaEm: limite,
    })
    expect(avancarNoTempo(a, limite + 3 * DIA_MS).assinatura.estado).toBe('encerrada')
  })

  it('cartão: sem resultado da tentativa do dia 3, vence com a margem, sem esperar o dia 5', () => {
    const dia0 = Date.UTC(2026, 1, 10, 12)
    const dia1 = falharCobranca(ativa(), { agora: dia0 }).assinatura
    const a = falharCobranca(dia1, { agora: dia0 + DIA_MS, falhasNoPeriodo: 2 }).assinatura
    const limite = dia0 + 3 * DIA_MS + MARGEM_DA_NOVA_TENTATIVA_MS
    expect(avancarNoTempo(a, limite - 1).assinatura.estado).toBe('em_tentativa')
    expect(avancarNoTempo(a, limite).assinatura).toMatchObject({
      estado: 'vencida_leitura',
      vencidaEm: limite,
    })
    // Recusa além da última tentativa nunca abre outra.
    expect(
      falharCobranca(a, { agora: dia0 + 3 * DIA_MS, falhasNoPeriodo: 5 }).assinatura.estado,
    ).toBe('vencida_leitura')
  })

  it('fora do cartão a nova tentativa é uma só: a segunda recusa vence', () => {
    const a: DadosDaAssinatura = { ...ativa(), meio: 'pix_automatico' }
    const agora = a.periodoAte!
    expect(falharCobranca(a, { agora })).toMatchObject({
      assinatura: { estado: 'em_tentativa', novaTentativaEm: agora + DIA_MS },
      avisos: ['cobranca_falhou'],
    })
    expect(falharCobranca(a, { agora, falhasNoPeriodo: 2 }).assinatura.estado).toBe(
      'vencida_leitura',
    )
  })
})
