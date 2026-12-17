import { describe, expect, it } from 'vitest'
import { daConta } from '../../dono'
import { leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { acrescentarOrigens, origensDosLeads, preencherOrigensFaltantes } from './origem'

async function lead(
  d1: ReturnType<typeof bancoDeTeste>,
  contaId: Parameters<typeof daConta>[1],
  extra: Partial<typeof leads.$inferInsert> = {},
) {
  const id = crypto.randomUUID()
  const telefone = `552199${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`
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

  it('lê o lead antigo pelas colunas e a manutenção grava a lista', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const planilha = await lead(d1, conta, { origem: 'planilha', origemDoTelefone: 'usuario' })
    const receita = await lead(d1, conta, { origem: 'receita', origemDoTelefone: 'receita' })
    expect(await origensDosLeads(d1, conta, [planilha, receita])).toEqual(
      new Map([
        [planilha, ['importacao']],
        [receita, ['receita']],
      ]),
    )
    expect(await preencherOrigensFaltantes(d1, conta)).toBe(2)
    expect(await preencherOrigensFaltantes(d1, conta)).toBe(0)
    const gravadas = await daConta(d1, conta).selecionarCampos(
      { origensDoDado: leads.origensDoDado },
      leads,
    )
    expect(gravadas.map((l) => l.origensDoDado).sort()).toEqual([['importacao'], ['receita']])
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
