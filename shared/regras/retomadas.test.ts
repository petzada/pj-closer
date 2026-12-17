import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../contratos/tempo'
import { JANELA_PADRAO } from './janela'
import { proximoPassoSemResposta } from './retomadas'
import { br } from './testes/apoio'

const passo = (retomadasFeitas: number, ultimoInicioEm: number, leadRespondeu = false) =>
  proximoPassoSemResposta({ retomadasFeitas, ultimoInicioEm, leadRespondeu, janela: JANELA_PADRAO })

describe('retomadas', () => {
  it('lead que respondeu não recebe retomada', () => {
    expect(passo(0, br('2026-11-09T10:00'), true)).toEqual({ acao: 'nenhuma' })
    expect(passo(2, br('2026-11-09T10:00'), true)).toEqual({ acao: 'nenhuma' })
  })

  it('1ª retomada 2 dias depois da abordagem, no mesmo horário se estiver na janela', () => {
    expect(passo(0, br('2026-11-09T10:00'))).toEqual({
      acao: 'retomar',
      tipo: 'retomada_1',
      naoAntesDe: br('2026-11-11T10:00'),
    })
  })

  it('só uma retomada: depois dela, encerra 3 dias depois', () => {
    expect(passo(1, br('2026-11-11T10:00'))).toEqual({
      acao: 'encerrar',
      naoAntesDe: br('2026-11-14T10:00'),
    })
  })

  it('fora da janela, mantém a hora no próximo dia de envio: quinta 15h vira segunda 15h', () => {
    // 2 dias depois de quinta (12/11) cai no sábado, fora dos dias de envio. A hora é a de
    // Brasília: 15h aqui são 18h em UTC, já fora da janela se ela fosse lida em UTC.
    expect(passo(0, br('2026-11-12T15:00'))).toMatchObject({ naoAntesDe: br('2026-11-16T15:00') })
  })

  it('hora fora da janela vai para a próxima abertura; o último minuto já conta como fechado', () => {
    // antes da abertura (janela alterada depois da abordagem): a abertura do dia do vencimento
    expect(passo(0, br('2026-11-10T08:00'))).toMatchObject({ naoAntesDe: br('2026-11-12T09:00') })
    // o limite: 17h59 menos 1 ms mantém a hora; 17h59 em ponto vai para a abertura seguinte
    expect(passo(0, br('2026-11-09T17:59') - 1)).toMatchObject({
      naoAntesDe: br('2026-11-11T17:59') - 1,
    })
    expect(passo(0, br('2026-11-09T17:59'))).toMatchObject({ naoAntesDe: br('2026-11-12T09:00') })
  })

  it('conversa antiga com 2 retomadas também encerra', () => {
    expect(passo(2, br('2026-11-16T09:00'))).toEqual({
      acao: 'encerrar',
      naoAntesDe: br('2026-11-16T09:00') + 3 * DIA_MS,
    })
  })
})
