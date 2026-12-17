import { describe, expect, it } from 'vitest'
import { daConta } from '../../dono'
import { leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { empresasQueConsomemCota, gravarValidacoes, leadsPendentesDaConta } from './validacao'

async function lead(
  d1: ReturnType<typeof bancoDeTeste>,
  contaId: Parameters<typeof daConta>[1],
  telefone: string,
  extra = {},
) {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(leads, {
    id,
    lugarId: `lugar-${telefone}`,
    nome: 'Empresa de Teste',
    telefone,
    criadoEm: 1,
    ...extra,
  })
  return id
}

describe('gravação da validação', () => {
  it('só mexe no lead ainda pendente e grava em lotes', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const ids: string[] = []
    for (let i = 0; i < 60; i += 1)
      ids.push(await lead(d1, conta, `55219000060${String(i).padStart(2, '0')}`))
    const decisoes = ids.map((leadId) => ({
      leadId,
      validacao: 'valida' as const,
      whatsapp: 'confirmado' as const,
    }))
    expect(await gravarValidacoes(d1, conta, decisoes, 1_000)).toBe(60)
    // Já não estão pendentes: repetir (ou outra decisão no meio) não desfaz.
    expect(
      await gravarValidacoes(
        d1,
        conta,
        [{ leadId: ids[0]!, validacao: 'invalida', whatsapp: null }],
        2_000,
      ),
    ).toBe(0)
    expect(await leadsPendentesDaConta(d1, conta, 100)).toEqual([])
  })
})

testarIsolamento('validação dos leads', {
  async semear(d1, contaA) {
    const pendente = await lead(d1, contaA, '5521900007001')
    await lead(d1, contaA, '5521900007002', { validacao: 'valida', abordadoEm: 10 })
    return { pendente }
  },
  tentativas: {
    'ler os pendentes de A': (d1, contaB) => leadsPendentesDaConta(d1, contaB, 100),
    'validar o lead de A': (d1, contaB, { pendente }) =>
      gravarValidacoes(
        d1,
        contaB,
        [{ leadId: pendente, validacao: 'valida', whatsapp: 'confirmado' }],
        20,
      ),
    'contar a cota de A': (d1, contaB) => empresasQueConsomemCota(d1, contaB, 0, 100),
  },
})
