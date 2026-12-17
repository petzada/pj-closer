import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../contratos/tempo'
import { INTERVALO_PADRAO, proximoEnvio } from './agenda'
import {
  CARENCIA_DA_CONEXAO_NOVA_MS,
  registrarNoInicio,
  ritmoDaConexao,
  type InicioDaConexao,
} from './inicio'
import { diaEmBrasilia } from './brasilia'
import { JANELA_PADRAO } from './janela'
import { registrarMensagem } from './rampa'
import { br } from './testes/apoio'

/** Linha do tempo do bloqueio de 18/11/2026 (issue #116), em horário de Brasília. */
const CONECTOU = br('2026-11-18T11:22:37')
const PRIMEIRA = br('2026-11-18T11:25')

const nova: InicioDaConexao = { inicioDaSessao: CONECTOU, primeiraAbordagemEm: null }

const PERIODO_INICIAL = { minimoMs: 8 * MINUTO_MS, maximoMs: 16 * MINUTO_MS }

describe('ritmoDaConexao', () => {
  it('conexão que acabou de abrir espera a carência antes da primeira mensagem', () => {
    // em produção a primeira abordagem saiu 2 min 23 s depois de conectar
    const ritmo = ritmoDaConexao(nova, PRIMEIRA)
    expect(ritmo).toEqual({
      periodo: 'carencia',
      naoAntesDe: CONECTOU + CARENCIA_DA_CONEXAO_NOVA_MS,
      intervalo: PERIODO_INICIAL,
    })
    expect(CARENCIA_DA_CONEXAO_NOVA_MS).toBeGreaterThanOrEqual(HORA_MS)
  })

  it('passada a carência, a primeira mensagem já segue o intervalo do período inicial', () => {
    const ritmo = ritmoDaConexao(nova, CONECTOU + CARENCIA_DA_CONEXAO_NOVA_MS)
    expect(ritmo).toEqual({
      periodo: 'periodo_inicial',
      naoAntesDe: null,
      intervalo: PERIODO_INICIAL,
    })
  })

  it('sessão antiga que nunca enviou: sem carência, mas com o intervalo do período inicial', () => {
    const ritmo = ritmoDaConexao({ ...nova, inicioDaSessao: CONECTOU - 10 * DIA_MS }, PRIMEIRA)
    expect(ritmo).toEqual({
      periodo: 'periodo_inicial',
      naoAntesDe: null,
      intervalo: PERIODO_INICIAL,
    })
  })

  it('nos 3 primeiros dias, intervalo de 8 a 16 minutos e nenhuma trava depois de enviar', () => {
    const inicio = { ...nova, primeiraAbordagemEm: PRIMEIRA }
    for (const agora of [PRIMEIRA + MINUTO_MS, PRIMEIRA + 2 * HORA_MS, PRIMEIRA + 3 * DIA_MS - 1]) {
      expect(ritmoDaConexao(inicio, agora)).toEqual({
        periodo: 'periodo_inicial',
        naoAntesDe: null,
        intervalo: PERIODO_INICIAL,
      })
    }
  })

  it('depois de 3 dias, o ritmo de sempre', () => {
    const inicio = { ...nova, primeiraAbordagemEm: PRIMEIRA }
    expect(ritmoDaConexao(inicio, PRIMEIRA + 3 * DIA_MS)).toEqual({
      periodo: 'normal',
      naoAntesDe: null,
      intervalo: INTERVALO_PADRAO,
    })
  })
})

describe('registrarNoInicio', () => {
  it('a primeira abordagem marca o começo; as seguintes não o mudam', () => {
    const depois = registrarNoInicio(nova, 'abordagem', PRIMEIRA)
    expect(depois).toEqual({ ...nova, primeiraAbordagemEm: PRIMEIRA })
    expect(registrarNoInicio(depois, 'abordagem', PRIMEIRA + HORA_MS)).toBe(depois)
  })

  it('retomadas e respostas não marcam o começo', () => {
    expect(registrarNoInicio(nova, 'retomada_1', PRIMEIRA)).toBe(nova)
    expect(registrarNoInicio(nova, 'resposta', PRIMEIRA)).toBe(nova)
  })
})

describe('primeiro dia de uma conexão nova', () => {
  it('depois da carência, saem 15 no mesmo dia, com pelo menos 8 minutos entre elas', () => {
    const limite = 15
    let inicio = nova
    let contagem: { iniciadasNoDia: number; diaDaContagem: string | null } = {
      iniciadasNoDia: 0,
      diaDaContagem: null,
    }
    let ultimoEnvioEm: number | null = null
    let agora = CONECTOU
    const envios: number[] = []
    for (let i = 0; i < limite + 1; i++) {
      const ritmo = ritmoDaConexao(inicio, agora)
      const horario = proximoEnvio({
        agora,
        ultimoEnvioEm,
        janela: JANELA_PADRAO,
        limite,
        contagem,
        aleatorio: () => 0.5,
        intervalo: ritmo.intervalo,
        naoAntesDe: ritmo.naoAntesDe,
      })
      if (horario === null) break
      envios.push(horario)
      inicio = registrarNoInicio(inicio, 'abordagem', horario)
      contagem = registrarMensagem(contagem, 'abordagem', horario)
      ultimoEnvioEm = horario
      agora = horario
    }
    const doPrimeiroDia = envios.filter((t) => diaEmBrasilia(t) === diaEmBrasilia(CONECTOU))
    expect(doPrimeiroDia).toHaveLength(limite)
    expect(doPrimeiroDia[0]).toBeGreaterThanOrEqual(CONECTOU + CARENCIA_DA_CONEXAO_NOVA_MS)
    for (let i = 1; i < doPrimeiroDia.length; i++) {
      expect(doPrimeiroDia[i] - doPrimeiroDia[i - 1]).toBeGreaterThanOrEqual(8 * MINUTO_MS)
    }
  })
})

describe('proximoEnvio com o começo da conexão', () => {
  const comum = {
    janela: JANELA_PADRAO,
    limite: 5,
    contagem: { iniciadasNoDia: 0, diaDaContagem: null },
  }

  it('espera a trava da carência e espalha a saída depois dela', () => {
    const ritmo = ritmoDaConexao(nova, PRIMEIRA)
    const fim = CONECTOU + CARENCIA_DA_CONEXAO_NOVA_MS
    const semAtraso = proximoEnvio({
      ...comum,
      agora: PRIMEIRA,
      ultimoEnvioEm: null,
      aleatorio: () => 0,
      intervalo: ritmo.intervalo,
      naoAntesDe: ritmo.naoAntesDe,
    })
    expect(semAtraso).toBe(fim)
    const comAtraso = proximoEnvio({
      ...comum,
      agora: PRIMEIRA,
      ultimoEnvioEm: null,
      aleatorio: () => 0.5,
      intervalo: ritmo.intervalo,
      naoAntesDe: ritmo.naoAntesDe,
    })
    expect(comAtraso).toBeGreaterThan(fim)
    expect(comAtraso).toBeLessThanOrEqual(fim + 11 * MINUTO_MS)
  })

  it('sorteia o intervalo na faixa do começo', () => {
    const ritmo = ritmoDaConexao({ ...nova, primeiraAbordagemEm: PRIMEIRA }, PRIMEIRA)
    const base = { ...comum, agora: PRIMEIRA, ultimoEnvioEm: PRIMEIRA, intervalo: ritmo.intervalo }
    expect(proximoEnvio({ ...base, aleatorio: () => 0 })).toBe(PRIMEIRA + 8 * MINUTO_MS)
    expect(proximoEnvio({ ...base, aleatorio: () => 0.999999 })).toBe(PRIMEIRA + 16 * MINUTO_MS)
  })

  it('trava no passado não muda nada', () => {
    const entrada = {
      ...comum,
      agora: PRIMEIRA,
      ultimoEnvioEm: null,
      aleatorio: () => 0.5,
    }
    expect(proximoEnvio({ ...entrada, naoAntesDe: PRIMEIRA - HORA_MS })).toBe(proximoEnvio(entrada))
  })
})
