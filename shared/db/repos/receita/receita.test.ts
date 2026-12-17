import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { lugarIdDaReceita } from '../../../contratos/receita'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { acoesAdministrativas, empresasVistas, leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  cnpjsSuprimidosEntre,
  suprimirCnpj,
  todosOsCnpjsSuprimidos,
} from '../protecao/cnpjs-suprimidos'
import { mudarChaveDaReceita, receitaLigada } from './chave'
import {
  cnpjsJaVistos,
  expurgarEmpresasVistas,
  registrarEmpresasVistas,
  todosOsCnpjsVistos,
} from './empresas-vistas'

describe('empresas vistas', () => {
  it('registra sem duplicar e responde quais já foram vistas', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    await registrarEmpresasVistas(d1, conta, ['11', '22', '22'], 1_000)
    await registrarEmpresasVistas(d1, conta, ['22', '33'], 2_000)
    expect([...(await cnpjsJaVistos(d1, conta, ['11', '33', '44']))].sort()).toEqual(['11', '33'])
    expect((await todosOsCnpjsVistos(d1, conta)).sort()).toEqual(['11', '22', '33'])
    const linha = await daConta(d1, conta).primeiro(empresasVistas, eq(empresasVistas.cnpj, '22'))
    expect(linha?.criadoEm).toBe(1_000)
  })

  it('registra mais CNPJs do que cabe numa consulta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const cnpjs = Array.from({ length: 60 }, (_, i) => String(10_000 + i))
    await registrarEmpresasVistas(d1, conta, cnpjs, 1_000)
    expect((await cnpjsJaVistos(d1, conta, cnpjs)).size).toBe(60)
  })

  it('o expurgo tira só o que passou de 30 dias', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const agora = 100 * DIA_MS
    await registrarEmpresasVistas(d1, conta, ['velha'], agora - 31 * DIA_MS)
    await registrarEmpresasVistas(d1, conta, ['nova'], agora - 29 * DIA_MS)
    // Os testes acima, no mesmo banco, também deixaram linhas antigas.
    expect(await expurgarEmpresasVistas(d1, agora)).toBeGreaterThanOrEqual(1)
    expect(await todosOsCnpjsVistos(d1, conta)).toEqual(['nova'])
  })
})

describe('CNPJs suprimidos', () => {
  it('suprime para sempre, sem trocar o motivo da primeira vez', async () => {
    const d1 = bancoDeTeste()
    await suprimirCnpj(d1, '12345678000199', 'pedido_de_parar', 1_000)
    await suprimirCnpj(d1, '12345678000199', 'pedido_de_apagamento', 2_000)
    expect([...(await cnpjsSuprimidosEntre(d1, ['12345678000199', '1']))]).toEqual([
      '12345678000199',
    ])
    expect(await todosOsCnpjsSuprimidos(d1)).toEqual(['12345678000199'])
  })
})

describe('chave receita_ligada', () => {
  it('nasce desligada e muda com auditoria', async () => {
    const d1 = bancoDeTeste()
    expect(await receitaLigada(d1)).toBe(false)
    await mudarChaveDaReceita(d1, true, 'fundador', 5_000, 'lançamento')
    expect(await receitaLigada(d1)).toBe(true)
    await mudarChaveDaReceita(d1, false, 'fundador', 6_000)
    expect(await receitaLigada(d1)).toBe(false)
    const auditoria = await global(d1)
      .selecionar(acoesAdministrativas, eq(acoesAdministrativas.autor, 'fundador'))
      .orderBy(acoesAdministrativas.criadoEm)
    expect(auditoria.map((acao) => acao.tipo)).toEqual(['ligar_receita', 'desligar_receita'])
    expect(auditoria[0]!.detalhe).toEqual({ justificativa: 'lançamento' })
  })
})

describe('lead da Receita', () => {
  it('grava origem, CNPJ, abertura, porte e primeiro nome; o lead antigo fica como Google', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const escopo = daConta(d1, conta)
    await escopo.inserir(leads, [
      {
        id: 'lead-google',
        lugarId: 'lugar-1',
        nome: 'Padaria',
        telefone: '5511999990001',
        criadoEm: 1,
      },
      {
        id: 'lead-receita',
        lugarId: lugarIdDaReceita('12345678000199'),
        nome: 'Maria Doces (MEI)',
        telefone: '5511999990002',
        origem: 'receita',
        cnpj: '12345678000199',
        abertaEm: 10 * DIA_MS,
        porte: 'mei',
        primeiroNomeTitular: 'Maria',
        criadoEm: 2,
      },
    ])
    const google = await escopo.primeiro(leads, eq(leads.id, 'lead-google'))
    const receita = await escopo.primeiro(leads, eq(leads.id, 'lead-receita'))
    expect(google).toMatchObject({ origem: 'google', cnpj: null, porte: null })
    expect(receita).toMatchObject({
      origem: 'receita',
      lugarId: 'receita:12345678000199',
      porte: 'mei',
      primeiroNomeTitular: 'Maria',
    })
  })
})

testarIsolamento('empresas vistas e lead da Receita', {
  async semear(d1, contaA) {
    await registrarEmpresasVistas(d1, contaA, ['12345678000199'], 1_000)
    await daConta(d1, contaA).inserir(leads, {
      id: `lead-${contaA}`,
      lugarId: lugarIdDaReceita('12345678000199'),
      nome: 'Empresa',
      telefone: '5511999990003',
      origem: 'receita',
      cnpj: '12345678000199',
      criadoEm: 1,
    })
    return { cnpj: '12345678000199' }
  },
  tentativas: {
    'saber quais CNPJs a conta A viu': async (d1, contaB, { cnpj }) => [
      ...(await cnpjsJaVistos(d1, contaB, [cnpj])),
    ],
    'listar os CNPJs vistos pela conta A': async (d1, contaB) => todosOsCnpjsVistos(d1, contaB),
    'ler o lead da Receita da conta A pelo CNPJ': async (d1, contaB, { cnpj }) =>
      daConta(d1, contaB).selecionar(leads, eq(leads.cnpj, cnpj)),
    'enriquecer o lead da conta A': async (d1, contaB, { cnpj }) => {
      await daConta(d1, contaB).atualizar(leads, { porte: 'micro' }, eq(leads.cnpj, cnpj))
      return null
    },
  },
})
