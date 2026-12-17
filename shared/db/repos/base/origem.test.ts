import { describe, expect, it } from 'vitest'
import { daConta } from '../../dono'
import { leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { acrescentarOrigens, origensDosLeads, preencherOrigensFaltantes } from './origem'

/** Telefones fixos e obviamente fictícios (5521 90000-0001, -0002...), um por lead. */
let proximoTelefone = 0

/** Lead como os criadores gravam: `origem_do_telefone` fica com o padrão da coluna. */
async function lead(
  d1: ReturnType<typeof bancoDeTeste>,
  contaId: Parameters<typeof daConta>[1],
  extra: Pick<Partial<typeof leads.$inferInsert>, 'origem' | 'cnpj'> = {},
) {
  const id = crypto.randomUUID()
  proximoTelefone += 1
  const telefone = `55219000${String(proximoTelefone).padStart(5, '0')}`
  await daConta(d1, contaId).inserir(leads, {
    id,
    lugarId: `lugar-${id}`,
    nome: 'Empresa de Teste',
    telefone,
    criadoEm: 1,
    ...extra,
  })
  return id
}

describe('origem do dado nos leads', () => {
  it('acrescenta sem tirar, e repetir não muda nada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const id = await lead(d1, conta)
    expect(await acrescentarOrigens(d1, conta, [id], ['site'])).toBe(1)
    expect(await acrescentarOrigens(d1, conta, [id], ['site'])).toBe(0)
    expect(await acrescentarOrigens(d1, conta, [id], ['receita'])).toBe(1)
    expect((await origensDosLeads(d1, conta, [id])).get(id)).toEqual(['receita', 'maps', 'site'])
  })

  it('chamadas ao mesmo tempo não perdem origem', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const ids = [await lead(d1, conta, { origem: 'receita' }), await lead(d1, conta)]
    await Promise.all(
      (['site', 'inbound', 'importacao', 'site', 'inbound'] as const).map((origem) =>
        acrescentarOrigens(d1, conta, ids, [origem]),
      ),
    )
    const origens = await origensDosLeads(d1, conta, ids)
    expect(origens.get(ids[0]!)).toEqual(['receita', 'site', 'importacao', 'inbound'])
    expect(origens.get(ids[1]!)).toEqual(['maps', 'site', 'importacao', 'inbound'])
  })

  it('lê o lead antigo pelas colunas e a manutenção grava a lista', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const planilha = await lead(d1, conta, { origem: 'planilha' })
    const receita = await lead(d1, conta, { origem: 'receita', cnpj: '00000000000000' })
    const inbound = await lead(d1, conta, { origem: 'inbound' })
    expect(await origensDosLeads(d1, conta, [planilha, receita, inbound])).toEqual(
      new Map([
        [planilha, ['importacao']],
        [receita, ['receita']],
        [inbound, ['inbound']],
      ]),
    )
    expect(await preencherOrigensFaltantes(d1, conta)).toBe(3)
    expect(await preencherOrigensFaltantes(d1, conta)).toBe(0)
    const gravadas = await daConta(d1, conta).selecionarCampos(
      { origensDoDado: leads.origensDoDado },
      leads,
    )
    expect(gravadas.map((l) => l.origensDoDado?.join()).sort()).toEqual([
      'importacao',
      'inbound',
      'receita',
    ])
  })
})

testarIsolamento('origem do dado', {
  semear: async (d1, contaId) => ({ id: await lead(d1, contaId) }),
  tentativas: {
    'ler as origens dos leads de A': async (d1, contaB, { id }) =>
      origensDosLeads(d1, contaB, [id]),
    'acrescentar origem aos leads de A': (d1, contaB, { id }) =>
      acrescentarOrigens(d1, contaB, [id], ['inbound']),
    'preencher as origens dos leads de A': (d1, contaB) => preencherOrigensFaltantes(d1, contaB),
  },
})
