import { describe, expect, it } from 'vitest'
import { idVendedor } from '../contratos/vendedor'
import { agentesNasVagas, podeCriarAgente, vagasDeAgentes, type AgenteParaVaga } from './vagas'

const agente = (id: string, criadoEm: number, extra: Partial<AgenteParaVaga> = {}) =>
  ({
    id: idVendedor(id),
    papel: 'adicional',
    estado: 'ativo',
    apagadoEm: null,
    criadoEm,
    ...extra,
  }) satisfies AgenteParaVaga

const principal = agente('principal', 50, { papel: 'principal' })

describe('vagas de agentes (RF50)', () => {
  it('somam os agentes do plano e os adicionais; adicional negativo ou quebrado não conta', () => {
    expect(vagasDeAgentes('inicial', 0)).toBe(1)
    expect(vagasDeAgentes('crescimento', 1)).toBe(3)
    expect(vagasDeAgentes('escala', 2)).toBe(7)
    expect(vagasDeAgentes('inicial', -3)).toBe(1)
    expect(vagasDeAgentes('inicial', 1.9)).toBe(2)
    expect(vagasDeAgentes('inicial', Number.NaN)).toBe(1)
  })

  it('o principal fica sempre; os outros entram por ordem de criação até acabar a vaga', () => {
    const agentes = [agente('c', 300), principal, agente('a', 100), agente('b', 100)]
    expect([...agentesNasVagas(agentes, 3)]).toEqual(['principal', 'a', 'b'])
    // Desceu de plano: os mais novos param.
    expect([...agentesNasVagas(agentes, 1)]).toEqual(['principal'])
    expect([...agentesNasVagas(agentes, 0)]).toEqual(['principal'])
  })

  it('encerrado e apagado não ocupam vaga nem entram', () => {
    const agentes = [
      principal,
      agente('encerrado', 10, { estado: 'encerrado' }),
      agente('apagado', 20, { apagadoEm: 30 }),
      agente('novo', 40, { estado: 'criando' }),
    ]
    expect([...agentesNasVagas(agentes, 2)]).toEqual(['principal', 'novo'])
    expect(podeCriarAgente(agentes, 2)).toBe(false)
    expect(podeCriarAgente(agentes, 3)).toBe(true)
  })

  it('o principal ocupa vaga: no Inicial não cabe outro agente', () => {
    expect(podeCriarAgente([principal], vagasDeAgentes('inicial', 0))).toBe(false)
    expect(podeCriarAgente([principal], vagasDeAgentes('crescimento', 0))).toBe(true)
  })
})
