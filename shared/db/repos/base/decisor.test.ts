import { describe, expect, it } from 'vitest'
import { lugarIdDaReceita } from '../../../contratos/receita'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { decisoresGravados, gravarDecisores } from './decisor'
import type { D1Database } from '@cloudflare/workers-types'

const DECISOR = {
  nome: 'Fulana de Teste',
  primeiroNome: 'Fulana',
  qualificacao: 'Sócio-Administrador',
}

async function leadDaReceita(d1: D1Database, contaId: IdConta, cnpj: string, telefone: string) {
  await daConta(d1, contaId).inserir(leads, {
    id: crypto.randomUUID(),
    lugarId: lugarIdDaReceita(cnpj),
    nome: 'Empresa de Teste',
    telefone,
    origem: 'receita',
    cnpj,
    criadoEm: 1,
  })
}

describe('gravação do decisor', () => {
  it('grava, troca e limpa o decisor dos leads com o CNPJ; repetir não muda nada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    await leadDaReceita(d1, conta, '55000000000101', '5521900000101')
    await leadDaReceita(d1, conta, '55000000000102', '5521900000102')

    const pedido = [
      { cnpj: '55000000000101', decisor: DECISOR },
      { cnpj: '55000000000102', decisor: null },
      { cnpj: '55000000000199', decisor: DECISOR },
    ]
    expect(await gravarDecisores(d1, conta, pedido)).toBe(2)
    expect(await gravarDecisores(d1, conta, pedido)).toBe(2)
    const gravados = await decisoresGravados(d1, conta, ['55000000000101', '55000000000102'])
    expect(gravados.get('55000000000101')).toEqual({
      nome: 'Fulana de Teste',
      qualificacao: 'Sócio-Administrador',
    })
    expect(gravados.get('55000000000102')).toEqual({ nome: null, qualificacao: null })

    await gravarDecisores(d1, conta, [{ cnpj: '55000000000101', decisor: null }])
    expect((await decisoresGravados(d1, conta, ['55000000000101'])).get('55000000000101')).toEqual({
      nome: null,
      qualificacao: null,
    })
  })

  it('grava mais CNPJs do que cabem num lote', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const cnpjs = Array.from({ length: 120 }, (_, i) => String(56_000_000_000_000 + i))
    for (const [i, cnpj] of cnpjs.entries()) {
      await leadDaReceita(d1, conta, cnpj, String(5_521_900_010_000 + i))
    }
    expect(
      await gravarDecisores(
        d1,
        conta,
        cnpjs.map((cnpj) => ({ cnpj, decisor: DECISOR })),
      ),
    ).toBe(120)
    expect((await decisoresGravados(d1, conta, cnpjs)).get(cnpjs[119]!)?.nome).toBe(
      'Fulana de Teste',
    )
  })
})

testarIsolamento('decisor do QSA nos leads', {
  async semear(d1, contaA) {
    await leadDaReceita(d1, contaA, '55000000000201', '5521900000201')
    await gravarDecisores(d1, contaA, [{ cnpj: '55000000000201', decisor: DECISOR }])
    return { cnpj: '55000000000201' }
  },
  tentativas: {
    'ler o decisor de A': (d1, contaB, { cnpj }) => decisoresGravados(d1, contaB, [cnpj]),
    'trocar o decisor de A': (d1, contaB, { cnpj }) =>
      gravarDecisores(d1, contaB, [{ cnpj, decisor: null }]),
  },
})
