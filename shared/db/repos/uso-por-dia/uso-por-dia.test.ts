import { describe, expect, it } from 'vitest'
import { TETO_DO_TESTE_DO_VENDEDOR_POR_DIA } from '../../../contratos/uso'
import { daConta } from '../../dono'
import { usoPorDia } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeUsoPorDia } from './uso-por-dia'

/** 08/12/2026 22:00 de Brasília. */
const NOITE = Date.UTC(2026, 11, 9, 1, 0, 0)
/** 09/12/2026 00:30 de Brasília: dia novo em Brasília. */
const DIA_SEGUINTE = Date.UTC(2026, 11, 9, 3, 30, 0)

describe('uso por dia', () => {
  it('soma até o teto do dia e recusa a seguinte; o dia novo de Brasília zera', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'uso-dia')
    const uso = repositorioDeUsoPorDia(d1, conta)

    const consumos = await Promise.all(
      Array.from({ length: TETO_DO_TESTE_DO_VENDEDOR_POR_DIA + 1 }, () =>
        uso.consumir('teste_do_vendedor', NOITE),
      ),
    )
    expect(consumos.filter((c) => c.permitido)).toHaveLength(TETO_DO_TESTE_DO_VENDEDOR_POR_DIA)
    expect(await uso.consumir('teste_do_vendedor', NOITE)).toEqual({
      permitido: false,
      restantes: 0,
    })
    expect(await uso.usados('teste_do_vendedor', NOITE)).toBe(TETO_DO_TESTE_DO_VENDEDOR_POR_DIA)
    // Outro item tem o próprio teto.
    expect(await uso.restantes('previa_de_mensagem', NOITE)).toBe(30)

    expect(await uso.consumir('teste_do_vendedor', DIA_SEGUINTE)).toEqual({
      permitido: true,
      restantes: TETO_DO_TESTE_DO_VENDEDOR_POR_DIA - 1,
    })
  })

  it('devolve a unidade de um pedido que falhou, sem passar de zero', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'uso-dia-devolver')
    const uso = repositorioDeUsoPorDia(d1, conta)
    // Sem nada consumido: nada a devolver, nem fica negativo.
    expect(await uso.devolver('previa_de_mensagem', NOITE)).toBe(30)
    expect(await uso.usados('previa_de_mensagem', NOITE)).toBe(0)

    await uso.consumir('previa_de_mensagem', NOITE)
    await uso.consumir('previa_de_mensagem', NOITE)
    expect(await uso.devolver('previa_de_mensagem', NOITE)).toBe(29)
    expect(await uso.devolver('previa_de_mensagem', NOITE)).toBe(30)
    expect(await uso.devolver('previa_de_mensagem', NOITE)).toBe(30)
    expect(await uso.usados('previa_de_mensagem', NOITE)).toBe(0)
  })
})

testarIsolamento('uso por dia', {
  async semear(d1, contaA) {
    await repositorioDeUsoPorDia(d1, contaA).consumir('previa_de_mensagem', NOITE)
    return null
  },
  tentativas: {
    'ler o uso de A': (d1, contaB) =>
      repositorioDeUsoPorDia(d1, contaB).usados('previa_de_mensagem', NOITE),
    'devolver no mesmo dia e item': async (d1, contaB) => {
      await repositorioDeUsoPorDia(d1, contaB).devolver('previa_de_mensagem', NOITE)
      return null
    },
    'consumir no mesmo dia e item': async (d1, contaB) => {
      await repositorioDeUsoPorDia(d1, contaB).consumir('previa_de_mensagem', NOITE)
      return null
    },
    'ler a tabela pelo escopo de B': async (d1, contaB) =>
      daConta(d1, contaB).selecionar(usoPorDia),
  },
})
