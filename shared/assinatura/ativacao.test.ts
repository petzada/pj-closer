import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../contratos/tempo'
import {
  ativou,
  emailDeAtivacaoDaVez,
  emailDeProgressoDaVez,
  motivoSemEnvio,
  type SituacaoDoPagante,
  resumirAtivacao,
  semAcessoPara,
  type PaganteNaAtivacao,
} from './ativacao'

const PAGO = Date.UTC(2026, 10, 1, 15, 0)

describe('ativou', () => {
  it('primeira resposta em até 7 dias depois do primeiro pagamento', () => {
    expect(ativou(PAGO, PAGO + HORA_MS)).toBe(true)
    expect(ativou(PAGO, PAGO + 7 * DIA_MS)).toBe(true)
    expect(ativou(PAGO, PAGO + 7 * DIA_MS + 1)).toBe(false)
    expect(ativou(PAGO, null)).toBe(false)
    // Resposta de antes do pagamento (trial) não conta.
    expect(ativou(PAGO, PAGO - HORA_MS)).toBe(false)
  })
})

describe('emailDeProgressoDaVez', () => {
  it('o 1 do dia 3 ao dia 6, o 2 do dia 6 ao fim da primeira semana', () => {
    expect(emailDeProgressoDaVez(PAGO, PAGO + 3 * DIA_MS - 1)).toBeNull()
    expect(emailDeProgressoDaVez(PAGO, PAGO + 3 * DIA_MS)).toBe(1)
    expect(emailDeProgressoDaVez(PAGO, PAGO + 6 * DIA_MS - 1)).toBe(1)
    expect(emailDeProgressoDaVez(PAGO, PAGO + 6 * DIA_MS)).toBe(2)
    expect(emailDeProgressoDaVez(PAGO, PAGO + 7 * DIA_MS - 1)).toBe(2)
    expect(emailDeProgressoDaVez(PAGO, PAGO + 7 * DIA_MS)).toBeNull()
  })
})

describe('semAcessoPara', () => {
  it('48 h sem entrar, com o primeiro pagamento como piso', () => {
    const agora = PAGO + 3 * DIA_MS
    expect(semAcessoPara(null, PAGO, agora)).toBe(true)
    expect(semAcessoPara(agora - 48 * HORA_MS, PAGO, agora)).toBe(true)
    expect(semAcessoPara(agora - 47 * HORA_MS, PAGO, agora)).toBe(false)
    // Pagou há menos de 48 h: mesmo sem acesso gravado, não sai.
    expect(semAcessoPara(null, agora - DIA_MS, agora)).toBe(false)
    // Acesso gravado antes do pagamento não vale mais que o pagamento.
    expect(semAcessoPara(PAGO - 10 * DIA_MS, agora - DIA_MS, agora)).toBe(false)
  })
})

describe('resumirAtivacao', () => {
  const pagante = (dados: Partial<PaganteNaAtivacao> & { pagoHa: number }): PaganteNaAtivacao => ({
    primeiroPagoEm: AGORA - dados.pagoHa,
    fimDoPrimeiroPeriodo: dados.fimDoPrimeiroPeriodo ?? AGORA - dados.pagoHa + 30 * DIA_MS,
    primeiraRespostaEm: dados.primeiraRespostaEm ?? null,
    segundoPagamento: dados.segundoPagamento ?? null,
  })
  const AGORA = Date.UTC(2026, 11, 20, 15, 0)

  it('sem pagantes, tudo vazio', () => {
    const vazio = resumirAtivacao([], AGORA)
    expect(vazio).toMatchObject({
      pagantes: 0,
      taxaDeAtivacao: null,
      medianaAtePrimeiraRespostaMs: null,
      renovacao: { todos: { contas: 0, renovaram: 0, taxa: null } },
    })
  })

  it('ativação, mediana e o cruzamento ativou × renovou', () => {
    const resumo = resumirAtivacao(
      [
        // Ativou (resposta em 2 dias) e renovou.
        pagante({
          pagoHa: 40 * DIA_MS,
          primeiraRespostaEm: AGORA - 38 * DIA_MS,
          segundoPagamento: 'pago',
        }),
        // Ativou (resposta em 4 dias) e não renovou (segundo reembolsado).
        pagante({
          pagoHa: 39 * DIA_MS,
          primeiraRespostaEm: AGORA - 35 * DIA_MS,
          segundoPagamento: 'reembolsado',
        }),
        // Não ativou (resposta só no dia 10) e renovou.
        pagante({
          pagoHa: 45 * DIA_MS,
          primeiraRespostaEm: AGORA - 35 * DIA_MS,
          segundoPagamento: 'pago',
        }),
        // Não ativou, sem resposta, não renovou.
        pagante({ pagoHa: 37 * DIA_MS }),
        // Ativou, mas ainda não chegou à segunda cobrança (com a folga de 6 dias).
        pagante({ pagoHa: 31 * DIA_MS, primeiraRespostaEm: AGORA - 30 * DIA_MS }),
        // Na primeira semana, já ativou.
        pagante({ pagoHa: 2 * DIA_MS, primeiraRespostaEm: AGORA - DIA_MS }),
        // Na primeira semana, ainda não.
        pagante({ pagoHa: DIA_MS }),
      ],
      AGORA,
    )
    expect(resumo.pagantes).toBe(7)
    expect(resumo.avaliados).toBe(5)
    expect(resumo.ativados).toBe(3)
    expect(resumo.taxaDeAtivacao).toBeCloseTo(3 / 5)
    expect(resumo.naPrimeiraSemana).toBe(2)
    expect(resumo.ativadosNaPrimeiraSemana).toBe(1)
    // Tempos: 1, 1, 2, 4 e 10 dias.
    expect(resumo.comResposta).toBe(5)
    expect(resumo.medianaAtePrimeiraRespostaMs).toBe(2 * DIA_MS)
    expect(resumo.renovacao.ativaram).toEqual({ contas: 2, renovaram: 1, taxa: 0.5 })
    expect(resumo.renovacao.naoAtivaram).toEqual({ contas: 2, renovaram: 1, taxa: 0.5 })
    expect(resumo.renovacao.todos).toEqual({ contas: 4, renovaram: 2, taxa: 0.5 })
  })

  it('sem o fim do período, a segunda cobrança é 30 dias depois do pagamento', () => {
    const resumo = resumirAtivacao(
      [
        { ...pagante({ pagoHa: 31 * DIA_MS }), fimDoPrimeiroPeriodo: null },
        { ...pagante({ pagoHa: 37 * DIA_MS }), fimDoPrimeiroPeriodo: null },
      ],
      AGORA,
    )
    expect(resumo.renovacao.todos.contas).toBe(1)
  })
})

describe('ativação de quem pagou (4.5)', () => {
  const base: SituacaoDoPagante = {
    primeiroPagoEm: PAGO,
    conexao: null,
    conectouEm: null,
    pausado: false,
    campanhasAtivas: 1,
    naFila: 10,
    ultimoEnvioEm: null,
  }
  const conectada: SituacaoDoPagante = { ...base, conexao: 'conectada', conectouEm: PAGO + HORA_MS }

  it('motivo sem envio, do primeiro passo que falta', () => {
    const agora = PAGO + 2 * DIA_MS
    expect(motivoSemEnvio(base, agora)).toBe('sem_numero')
    expect(motivoSemEnvio({ ...base, conexao: 'aguardando_qr' }, agora)).toBe('aguardando_qr')
    expect(motivoSemEnvio({ ...conectada, conexao: 'desconectada' }, agora)).toBe('numero_caiu')
    expect(motivoSemEnvio({ ...conectada, pausado: true }, agora)).toBe('pausado')
    expect(motivoSemEnvio({ ...conectada, campanhasAtivas: 0, naFila: 0 }, agora)).toBe(
      'sem_campanha',
    )
    expect(motivoSemEnvio({ ...conectada, naFila: 0 }, agora)).toBe('campanha_vazia')
    expect(motivoSemEnvio(conectada, agora)).toBe('parado')
    expect(motivoSemEnvio({ ...conectada, ultimoEnvioEm: agora - HORA_MS }, agora)).toBeNull()
    // conectou há pouco: a carência e a janela ainda podem segurar
    expect(motivoSemEnvio({ ...conectada, conectouEm: agora - HORA_MS }, agora)).toBeNull()
  })

  it('sem número: e-mail depois de 2 h e depois de 24 h; para ao conectar', () => {
    expect(emailDeAtivacaoDaVez(base, PAGO + HORA_MS)).toBeNull()
    expect(emailDeAtivacaoDaVez(base, PAGO + 2 * HORA_MS)).toBe('sem_numero_2h')
    expect(emailDeAtivacaoDaVez(base, PAGO + 24 * HORA_MS)).toBe('sem_numero_24h')
    expect(emailDeAtivacaoDaVez(conectada, PAGO + 24 * HORA_MS)).toBeNull()
    expect(emailDeAtivacaoDaVez(base, PAGO + 7 * DIA_MS)).toBeNull()
  })

  it('conectou e ficou 24 h sem envio por pausa ou sem campanha: um e-mail com o motivo', () => {
    const agora = PAGO + 26 * HORA_MS
    expect(emailDeAtivacaoDaVez({ ...conectada, campanhasAtivas: 0, naFila: 0 }, agora)).toBe(
      'sem_envio_24h',
    )
    expect(emailDeAtivacaoDaVez({ ...conectada, pausado: true }, agora)).toBe('sem_envio_24h')
    expect(emailDeAtivacaoDaVez({ ...conectada, pausado: true }, PAGO + 20 * HORA_MS)).toBeNull()
    expect(emailDeAtivacaoDaVez(conectada, agora)).toBeNull()
    // Campanha sem empresas na fila: quem avisa é o aviso de fila acabando (#675), não este.
    expect(emailDeAtivacaoDaVez({ ...conectada, naFila: 0 }, agora)).toBeNull()
  })
})
