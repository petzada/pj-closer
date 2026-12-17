import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../contratos/tempo'
import {
  cabeNoLimite,
  contaNoLimiteDiario,
  contarDiaDeSaude,
  type ContagemDeSaude,
  iniciadasNoDia,
  limiteAtualPorSaude,
  limiteRecuperado,
  limiteReduzidoAposPausa,
  reduzirPorQueda,
  registrarMensagem,
} from './rampa'
import { br } from './testes/apoio'

describe('limite por saúde', () => {
  it('abre o dia 4 com 40, para no teto de 40 e cai para 30 depois de três dias ruins', () => {
    let estado: ContagemDeSaude = { limitePorSaude: 30, diasSeguidos: 0, ultimaAvaliacaoEm: null }
    const limites = [estado.limitePorSaude]
    for (let dia = 0; dia < 9; dia++) {
      const horario = br('2026-11-01T23:59') + dia * DIA_MS
      estado = contarDiaDeSaude(estado, horario, dia < 6)
      expect(contarDiaDeSaude(estado, horario, dia < 6)).toEqual(estado)
      limites.push(estado.limitePorSaude)
    }
    expect(limites).toEqual([30, 30, 30, 40, 40, 40, 40, 40, 40, 30])
  })

  it('o limite do dia é o menor entre saúde, volta de pausa e ritmo; o 50 antigo vale 40', () => {
    const estado = { limitePorSaude: 50, limiteReduzido: null }
    expect(limiteAtualPorSaude(estado)).toBe(40)
    expect(limiteAtualPorSaude({ ...estado, ritmoDeEnvio: 'equilibrado' })).toBe(25)
    expect(limiteAtualPorSaude({ ...estado, ritmoDeEnvio: 'cuidadoso' })).toBe(15)
    expect(limiteAtualPorSaude({ ...estado, limiteReduzido: 8, ritmoDeEnvio: 'equilibrado' })).toBe(
      8,
    )
  })

  it('a queda tira 10 até o mínimo de 30 e zera a sequência', () => {
    expect(reduzirPorQueda({ limitePorSaude: 40, diasSeguidos: 2 })).toEqual({
      limitePorSaude: 30,
      diasSeguidos: 0,
    })
    expect(reduzirPorQueda({ limitePorSaude: 30, diasSeguidos: -1 }).limitePorSaude).toBe(30)
    expect(reduzirPorQueda({ limitePorSaude: 50, diasSeguidos: 0 }).limitePorSaude).toBe(30)
  })

  it('interrompe a sequência quando falta um dia ou a saúde muda', () => {
    const dia = br('2026-11-01T23:59')
    const estado = { limitePorSaude: 30, diasSeguidos: 2, ultimaAvaliacaoEm: dia }
    expect(contarDiaDeSaude(estado, dia + DIA_MS, false).diasSeguidos).toBe(-1)
    expect(contarDiaDeSaude(estado, dia + 2 * DIA_MS, true).diasSeguidos).toBe(1)
  })
})

describe('o que conta no limite', () => {
  it('toda mensagem iniciada conta; a resposta a quem conversa não', () => {
    expect(contaNoLimiteDiario('abordagem')).toBe(true)
    expect(contaNoLimiteDiario('acompanhamento')).toBe(true)
    expect(contaNoLimiteDiario('retomada_1')).toBe(true)
    expect(contaNoLimiteDiario('resposta')).toBe(false)
  })

  it('soma abordagens e retomadas e ignora respostas', () => {
    const t = br('2026-11-09T10:00')
    let contagem = { iniciadasNoDia: 0, diaDaContagem: null as string | null }
    contagem = registrarMensagem(contagem, 'abordagem', t)
    contagem = registrarMensagem(contagem, 'resposta', t)
    contagem = registrarMensagem(contagem, 'retomada_2', t)
    expect(contagem).toEqual({ iniciadasNoDia: 2, diaDaContagem: '2026-11-09' })
  })

  it('zera na virada do dia de Brasília', () => {
    const contagem = { iniciadasNoDia: 10, diaDaContagem: '2026-11-09' }
    expect(iniciadasNoDia(contagem, br('2026-11-09T23:59:59'))).toBe(10)
    expect(iniciadasNoDia(contagem, br('2026-11-10T00:00'))).toBe(0)
    expect(registrarMensagem(contagem, 'abordagem', br('2026-11-10T09:00'))).toEqual({
      iniciadasNoDia: 1,
      diaDaContagem: '2026-11-10',
    })
  })

  it('cabe até a última do limite e para nela', () => {
    const t = br('2026-11-09T10:00')
    expect(cabeNoLimite({ iniciadasNoDia: 9, diaDaContagem: '2026-11-09' }, 10, t)).toBe(true)
    expect(cabeNoLimite({ iniciadasNoDia: 10, diaDaContagem: '2026-11-09' }, 10, t)).toBe(false)
  })
})

describe('recuperação depois de pausa', () => {
  it('retoma na metade do limite atual, arredondando para cima', () => {
    expect(limiteReduzidoAposPausa(30)).toBe(15)
    expect(limiteReduzidoAposPausa(50)).toBe(25)
    expect(limiteReduzidoAposPausa(15)).toBe(8)
    expect(limiteReduzidoAposPausa(1)).toBe(1)
  })

  it('sobe 10% do limite por saúde por dia até voltar ao cheio', () => {
    expect(limiteRecuperado(30, 15, 1)).toBe(18)
    expect(limiteRecuperado(30, 15, 4)).toBe(27)
    expect(limiteRecuperado(30, 15, 5)).toBeNull()
    expect(limiteRecuperado(50, 25, 1)).toBe(30)
    expect(limiteRecuperado(50, 25, 5)).toBeNull()
    expect(limiteRecuperado(30, 15, 0)).toBe(15)
  })
})
