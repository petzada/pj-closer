// Consulta da base da Receita pelos filtros do ICP. Banco da Receita em memória (`env.RECEITA`),
// dividido entre os testes: semeado uma vez, com códigos de município e CNAE só deste arquivo.
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { criteriosDaBase, icpPadrao } from '../../../base/filtros'
import type { IcpDoAgente } from '../../../contratos/agentes'
import { DIA_MS } from '../../../contratos/tempo'
import { lugarIdDaReceita } from '../../../contratos/receita'
import { daConta } from '../../dono'
import { empresasOcultas } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { suprimirCnpj } from '../protecao/cnpjs-suprimidos'
import { semearReceita, type EmpresaSemeada } from '../receita/testes/semear'
import {
  blocoDeEmpresasDoIcp,
  contarEmpresasDoIcp,
  contarEmpresasDoIcpDaConta,
} from './empresas-do-icp'
import { cnpjsOcultosDaConta } from './ocultas'

const receita = () => env.RECEITA
const AGORA = Date.parse('2026-11-20T15:00:00Z')
const CNAE = '9101001'
const OUTRO_CNAE = '9101002'

let sequencia = 0
function empresa(
  municipio: string,
  diasAtras: number,
  extra: Partial<EmpresaSemeada> = {},
): EmpresaSemeada {
  sequencia += 1
  return {
    cnpj: String(33_000_000_000_000 + sequencia),
    cnae: CNAE,
    municipio,
    abertaEm: AGORA - diasAtras * DIA_MS,
    telefone1: '552130000000',
    temCelular: false,
    ...extra,
  }
}

const icp = (parcial: Partial<IcpDoAgente> = {}): IcpDoAgente => ({
  ...icpPadrao([CNAE]),
  ...parcial,
})

let semente: ReturnType<typeof semearUmaVez> | null = null
const semear = () => (semente ??= semearUmaVez())

async function semearUmaVez() {
  await semearReceita(receita(), {
    municipios: [
      { codigo: '9001', nome: 'Alfa', uf: 'RJ', nomeNormalizado: 'alfa' },
      { codigo: '9002', nome: 'Beta', uf: 'RJ', nomeNormalizado: 'beta' },
      { codigo: '9003', nome: 'Gama', uf: 'ES', nomeNormalizado: 'gama' },
      { codigo: '9004', nome: 'Delta', uf: 'AC', nomeNormalizado: 'delta' },
    ],
  })
  const recente = empresa('9001', 10, { temCelular: true })
  const empresas = [
    recente,
    empresa('9001', 40),
    empresa('9001', 200),
    empresa('9001', 15, { porte: 'mei' }),
    empresa('9001', 15, { cnae: OUTRO_CNAE }),
    empresa('9002', 20),
    empresa('9003', 30, { temCelular: true }),
    empresa('9004', 5),
  ]
  await semearReceita(receita(), { empresas })
  return { recente, empresas }
}

describe('empresas do ICP na base da Receita', () => {
  it('a região é a união de UFs e municípios; vazia, o Brasil todo', async () => {
    await semear()
    const contar = (parcial: Partial<IcpDoAgente>, vizinhas: string[] = []) =>
      contarEmpresasDoIcp(receita(), criteriosDaBase(icp(parcial), AGORA, vizinhas).criterios, [])

    expect(await contar({})).toBe(6)
    expect(await contar({ regiao: { ufs: ['RJ'], municipios: [], raio: null } })).toBe(4)
    expect(await contar({ regiao: { ufs: ['RJ'], municipios: ['9003'], raio: null } })).toBe(5)
    expect(await contar({ regiao: { ufs: [], municipios: ['9002'], raio: null } })).toBe(1)
    expect(
      await contar({ regiao: { ufs: [], municipios: [], raio: { municipio: '9002', km: 20 } } }, [
        '9003',
      ]),
    ).toBe(2)
  })

  it('porte, idade e CNAE entram na consulta; só filiais não acha nenhuma', async () => {
    await semear()
    const contar = (parcial: Partial<IcpDoAgente>) =>
      contarEmpresasDoIcp(receita(), criteriosDaBase(icp(parcial), AGORA).criterios, [])

    expect(await contar({ portes: ['mei'] })).toBe(1)
    // Até 1 mês: as de 5, 10, 20 e 30 dias (a de 15 dias é MEI e fica de fora pelo porte).
    expect(await contar({ idadeMaximaMeses: 1 })).toBe(4)
    // Pelo menos 1 mês e até 12.
    expect(await contar({ idadeMinimaMeses: 1, idadeMaximaMeses: 12 })).toBe(2)
    expect(await contar({ cnaes: [CNAE, OUTRO_CNAE] })).toBe(7)
    expect(await contar({ matrizOuFilial: 'filial' })).toBe(0)
  })

  it('a contagem desconta os suprimidos que atendem aos filtros', async () => {
    const { empresas } = await semear()
    const doRj = criteriosDaBase(
      icp({ regiao: { ufs: ['RJ'], municipios: [], raio: null } }),
      AGORA,
    )
    const suprimidos = [
      empresas[0]!.cnpj, // RJ: sai
      empresas[3]!.cnpj, // MEI: já estava fora
      empresas[6]!.cnpj, // ES: já estava fora
      '00000000000000', // fora da base
    ]
    expect(await contarEmpresasDoIcp(receita(), doRj.criterios, suprimidos)).toBe(3)
  })

  it('o bloco vem com celular primeiro e da mais recente para a mais antiga', async () => {
    const { recente } = await semear()
    const { criterios } = criteriosDaBase(
      icp({ regiao: { ufs: ['RJ', 'ES'], municipios: [], raio: null } }),
      AGORA,
    )
    const bloco = await blocoDeEmpresasDoIcp(receita(), criterios, 0, 3)
    expect(bloco.map((e) => [e.municipio, e.temCelular])).toEqual([
      ['9001', true],
      ['9003', true],
      ['9002', false],
    ])
    expect(bloco[0]!.cnpj).toBe(recente.cnpj)
    const seguinte = await blocoDeEmpresasDoIcp(receita(), criterios, 3, 10)
    expect(seguinte.map((e) => e.municipio)).toEqual(['9001', '9001'])
  })

  it('o total da conta tira as suprimidas de todas e as ocultas só dela', async () => {
    const { empresas } = await semear()
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'icp-a')
    const outra = await criarContaDeTeste(d1, 'icp-b')
    const doRj = criteriosDaBase(
      icp({ regiao: { ufs: ['RJ'], municipios: [], raio: null } }),
      AGORA,
    )

    await suprimirCnpj(d1, empresas[0]!.cnpj, 'pedido_de_parar', AGORA)
    // Oculta pela busca da Receita (lugar `receita:<cnpj>`) e cliente atual importado pelo CNPJ.
    await repositorioDeOcultos(d1, conta).ocultar(
      { telefone: '552130009999', lugarId: lugarIdDaReceita(empresas[1]!.cnpj), nome: 'Oculta' },
      AGORA,
    )
    await daConta(d1, conta).inserir(empresasOcultas, {
      id: crypto.randomUUID(),
      nome: 'Cliente atual',
      cnpj: empresas[5]!.cnpj,
      motivo: 'cliente_da_conta',
      criadoEm: AGORA,
    })

    const receitaDe = (contaId: typeof conta) => ({ d1, receita: receita(), contaId })
    expect(await contarEmpresasDoIcpDaConta(receitaDe(conta), doRj.criterios)).toBe(1)
    expect(await contarEmpresasDoIcpDaConta(receitaDe(outra), doRj.criterios)).toBe(3)
  })
})

testarIsolamento('CNPJs ocultos na contagem do ICP', {
  async semear(d1, contaA) {
    await daConta(d1, contaA).inserir(empresasOcultas, {
      id: crypto.randomUUID(),
      nome: 'Cliente de A',
      cnpj: '44000000000001',
      motivo: 'cliente_da_conta',
      criadoEm: 1,
    })
    return null
  },
  tentativas: {
    'ver os CNPJs ocultos de A': (d1, contaB) => cnpjsOcultosDaConta(d1, contaB),
  },
})
