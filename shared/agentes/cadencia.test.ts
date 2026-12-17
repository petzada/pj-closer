import { describe, expect, it } from 'vitest'
import { JANELA_PADRAO } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import { br } from '../regras/testes/apoio'
import {
  DIA_DA_ULTIMA_MENSAGEM,
  DIA_DO_ENCERRAMENTO,
  MAXIMO_DE_RETOMADAS_DA_CADENCIA,
  proximoPassoDaCadencia,
  retomadasDoTipo,
} from './cadencia'

/** Segunda-feira, 10h em Brasília (janela padrão: segunda a sexta, 9h às 18h). */
const SEGUNDA_10H = br('2026-11-09T10:00')

const passo = (retomadasFeitas: number, ultimoInicioEm: number, leadRespondeu = false) =>
  proximoPassoDaCadencia({ retomadasFeitas, ultimoInicioEm, leadRespondeu, janela: JANELA_PADRAO })

describe('cadência da fase A (RF19)', () => {
  it('abertura e até 2 retomadas, com a última mensagem e o encerramento entre o 7º e o 10º dia', () => {
    expect(MAXIMO_DE_RETOMADAS_DA_CADENCIA).toBe(2)
    expect(DIA_DA_ULTIMA_MENSAGEM).toBeGreaterThanOrEqual(7)
    expect(DIA_DO_ENCERRAMENTO).toBeLessThanOrEqual(10)
  })

  it('a abertura agenda a 1ª retomada no 3º dia, na mesma hora', () => {
    expect(passo(0, SEGUNDA_10H)).toEqual({
      acao: 'retomar',
      tipo: 'retomada_1',
      naoAntesDe: br('2026-11-12T10:00'),
    })
  })

  it('a 1ª retomada agenda a 2ª quatro dias depois; dia sem envio vai para o próximo, na mesma hora', () => {
    // quinta + 4 = segunda
    expect(passo(1, br('2026-11-12T10:00'))).toEqual({
      acao: 'retomar',
      tipo: 'retomada_2',
      naoAntesDe: br('2026-11-16T10:00'),
    })
    // sexta + 4 = terça
    expect(passo(1, br('2026-11-13T15:00'))).toMatchObject({ naoAntesDe: br('2026-11-17T15:00') })
    // terça + 4 = sábado, sem envio: segunda, mesma hora
    expect(passo(1, br('2026-11-10T15:00'))).toMatchObject({ naoAntesDe: br('2026-11-16T15:00') })
  })

  it('depois da 2ª, encerra três dias depois dela', () => {
    expect(passo(2, br('2026-11-16T10:00'))).toEqual({
      acao: 'encerrar',
      naoAntesDe: br('2026-11-16T10:00') + 3 * DIA_MS,
    })
    expect(passo(5, br('2026-11-16T10:00'))).toMatchObject({ acao: 'encerrar' })
  })

  it('qualquer resposta (o "não" inclusive) para a cadência', () => {
    expect(passo(0, SEGUNDA_10H, true)).toEqual({ acao: 'nenhuma' })
    expect(passo(1, SEGUNDA_10H, true)).toEqual({ acao: 'nenhuma' })
  })

  it('conta as retomadas pelo tipo: a abertura e o acompanhamento não são retomada', () => {
    expect(retomadasDoTipo('abordagem')).toBe(0)
    expect(retomadasDoTipo('acompanhamento')).toBe(0)
    expect(retomadasDoTipo('retomada_1')).toBe(1)
    expect(retomadasDoTipo('retomada_2')).toBe(2)
  })
})
