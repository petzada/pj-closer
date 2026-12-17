// A escolha dos agentes na descida de plano: a visão para a tela, as vagas, o prazo até a véspera e
// a conta de outra pessoa. A descida marcada e a gravação são dublês (E9.1 e #124).
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../contratos/conta'
import { vendedorPrincipalDa, type IdVendedor } from '../contratos/vendedor'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'
import { br } from '../regras/testes/apoio'
import { repositorioDeAgentes } from './agentes'
import {
  gravacaoDaEscolhaIndisponivel,
  salvarEscolhaDaDescida,
  visaoDaDescida,
  type DependenciasDaDescida,
} from './descida'

const AGORA = br('2026-12-17T10:00')
const DESCIDA = br('2027-01-05T00:00')

async function contaComAgentes(d1: D1Database, quantos: number) {
  const contaId = await criarContaDeTeste(d1)
  const ids: IdVendedor[] = []
  for (let i = 0; i < quantos; i++) {
    const criado = await repositorioDeAgentes(d1, contaId).criar({
      nome: `Agente ${i + 1}`,
      vagas: 10,
      agora: AGORA - (quantos - i) * 1000,
    })
    if (criado.resultado !== 'criado') throw new Error('o agente devia caber')
    await repositorioDeVendedores(d1, contaId).ativar(criado.agente.id, AGORA - 1)
    ids.push(criado.agente.id)
  }
  return { contaId, ids }
}

/** Descida para `vagas` em 05/01/2027 e a escolha guardada em memória. */
function dependencias(vagas: number) {
  const salvas = new Map<IdConta, readonly IdVendedor[]>()
  const deps: DependenciasDaDescida = {
    descidaMarcada: async () => ({ em: DESCIDA, vagas }),
    escolhaDaDescida: async (_d1, contaId) => salvas.get(contaId) ?? null,
    gravarEscolha: async (_d1, contaId, escolhidos) => {
      salvas.set(contaId, escolhidos)
    },
  }
  return { deps, salvas }
}

describe('descida de plano: a escolha dos agentes', () => {
  it('sem escolha, ficam o principal e os mais antigos; o prazo é a véspera', async () => {
    const d1 = bancoDeTeste()
    const { contaId, ids } = await contaComAgentes(d1, 4)
    const { deps } = dependencias(3)

    const visao = await visaoDaDescida(d1, contaId, AGORA, deps)
    expect(visao).toMatchObject({
      em: DESCIDA,
      vagas: 3,
      mudarAte: br('2027-01-04T00:00'),
      escolheu: false,
      precisaEscolher: true,
    })
    expect(visao!.agentes.map((a) => [a.id, a.fica])).toEqual([
      [vendedorPrincipalDa(contaId), true],
      [ids[0], true],
      [ids[1], true],
      [ids[2], false],
      [ids[3], false],
    ])
  })

  it('a escolha salva muda quem fica e pode ser refeita até a véspera', async () => {
    const d1 = bancoDeTeste()
    const { contaId, ids } = await contaComAgentes(d1, 4)
    const { deps, salvas } = dependencias(3)

    const salva = await salvarEscolhaDaDescida(d1, contaId, [ids[3], ids[2]], AGORA, deps)
    expect(salva.ok).toBe(true)
    if (!salva.ok) return
    expect(salva.visao.escolheu).toBe(true)
    expect(salva.visao.agentes.filter((a) => a.fica).map((a) => a.id)).toEqual([
      vendedorPrincipalDa(contaId),
      ids[2],
      ids[3],
    ])

    const vespera = br('2027-01-04T23:59')
    expect((await salvarEscolhaDaDescida(d1, contaId, [ids[0]], vespera, deps)).ok).toBe(true)
    expect(salvas.get(contaId)).toEqual([ids[0]])

    // Na data, a descida já valeu: não há o que escolher.
    expect(await salvarEscolhaDaDescida(d1, contaId, [ids[1]], DESCIDA, deps)).toEqual({
      ok: false,
      problema: 'sem_descida',
    })
  })

  it('no dia da descida, antes da hora, a escolha já não muda', async () => {
    const d1 = bancoDeTeste()
    const { contaId, ids } = await contaComAgentes(d1, 2)
    const { deps, salvas } = dependencias(2)
    const descidaAoMeioDia = {
      ...deps,
      descidaMarcada: async () => ({ em: br('2027-01-05T12:00'), vagas: 2 }),
    }

    expect(
      await salvarEscolhaDaDescida(d1, contaId, [ids[1]], br('2027-01-05T08:00'), descidaAoMeioDia),
    ).toEqual({ ok: false, problema: 'fora_do_prazo' })
    expect(salvas.size).toBe(0)
  })

  it('mais agentes que as vagas, o principal ou agente de outra conta: nada é gravado', async () => {
    const d1 = bancoDeTeste()
    const { contaId, ids } = await contaComAgentes(d1, 4)
    const outra = await contaComAgentes(d1, 1)
    const { deps, salvas } = dependencias(3)

    expect(await salvarEscolhaDaDescida(d1, contaId, ids.slice(0, 3), AGORA, deps)).toEqual({
      ok: false,
      problema: 'passa_das_vagas',
    })
    expect(
      await salvarEscolhaDaDescida(d1, contaId, [vendedorPrincipalDa(contaId)], AGORA, deps),
    ).toEqual({ ok: false, problema: 'inclui_o_principal' })
    expect(await salvarEscolhaDaDescida(d1, contaId, [outra.ids[0]], AGORA, deps)).toEqual({
      ok: false,
      problema: 'agente_invalido',
    })
    expect(salvas.size).toBe(0)
  })

  it('todos cabem no plano novo: nada a escolher; sem descida marcada, nada a mostrar', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaComAgentes(d1, 2)

    expect(await visaoDaDescida(d1, contaId, AGORA, dependencias(3).deps)).toMatchObject({
      precisaEscolher: false,
    })
    expect(await visaoDaDescida(d1, contaId, AGORA)).toBeNull()
  })

  it('até a coluna da #124, a gravação avisa que ainda não pode salvar', async () => {
    const d1 = bancoDeTeste()
    const { contaId, ids } = await contaComAgentes(d1, 2)
    const { deps } = dependencias(2)

    await expect(
      salvarEscolhaDaDescida(d1, contaId, [ids[0]], AGORA, {
        ...deps,
        gravarEscolha: gravacaoDaEscolhaIndisponivel,
      }),
    ).rejects.toThrow('A escolha ainda não pode ser salva')
  })
})
