import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { lugarIdDaReceita, type FiltrosDaReceita } from '../../../contratos/receita'
import { daConta } from '../../dono'
import { buscas, contas } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  buscarCnaes,
  cnaesParecidos,
  cnaesPorCodigos,
  municipioPorNomeEUf,
  normalizarNome,
} from './base'
import { municipioDaUltimaBusca, repositorioDeBuscasDaReceita } from './buscas'

const AGORA = Date.parse('2026-11-20T15:00:00Z')
const FILTROS: FiltrosDaReceita = {
  fonte: 'receita',
  cnaes: ['9602501'],
  municipio: '7107',
  janelaDias: 90,
  portes: ['mei', 'micro'],
}

function empresa(cnpj: string, telefone: string) {
  return {
    cnpj,
    lugarId: lugarIdDaReceita(cnpj),
    nome: `Empresa ${cnpj}`,
    telefone,
    categoria: 'Cabeleireiros',
    cidade: 'São Paulo',
    abertaEm: AGORA - 1_000,
    porte: 'micro' as const,
    primeiroNomeTitular: null,
    whatsapp: 'confirmado' as const,
    prioridade: 1,
  }
}

describe('buscas da Receita', () => {
  it('a reserva conta na cota até a busca concluir vazia; o limite recusa a reserva', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeBuscasDaReceita(d1, conta)
    const pedido = { nicho: 'salão', cidade: 'São Paulo', filtros: FILTROS }
    const id = await repo.reservar(pedido, AGORA, 2)
    expect(id).not.toBeNull()
    expect(await repo.usadasNoMes(AGORA)).toBe(1)
    await repo.concluir(
      id!,
      { resultadosBrutos: 0, resultadosAproveitaveis: 0, numerosVerificados: 0, verificacao: 'ok' },
      [],
      AGORA,
    )
    expect(await repo.usadasNoMes(AGORA)).toBe(0)

    const a = await repo.reservar(pedido, AGORA, 2)
    const b = await repo.reservar(pedido, AGORA, 2)
    expect([a, b].every(Boolean)).toBe(true)
    expect(await repo.reservar(pedido, AGORA, 2)).toBeNull()
    expect(await repo.reservar(pedido, AGORA, null)).not.toBeNull()
    await repo.cancelar(b!)
    expect(await repo.usadasNoMes(AGORA)).toBe(2)
    // Mês seguinte: a cota renova.
    expect(await repo.usadasNoMes(AGORA + 40 * 24 * 3_600_000)).toBe(0)
  })

  it('não conta as buscas do Google', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    await daConta(d1, conta).inserir(buscas, {
      id: `${conta}-google`,
      nicho: 'salão',
      cidade: 'São Paulo',
      resultadosAproveitaveis: 10,
      criadoEm: AGORA,
    })
    const repo = repositorioDeBuscasDaReceita(d1, conta)
    expect(await repo.usadasNoMes(AGORA)).toBe(0)
    expect(await repo.obter(`${conta}-google`)).toBeNull()
    expect(await repo.listar()).toEqual([])
  })

  it('concluir grava os leads novos e enriquece só o lead sem CNPJ', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    await daConta(d1, conta).atualizar(contas, { papel: 'cliente' })
    const repo = repositorioDeBuscasDaReceita(d1, conta)
    const id = (await repo.reservar({ nicho: 's', cidade: 'c', filtros: FILTROS }, AGORA, null))!
    const gravados = await repo.concluir(
      id,
      { resultadosBrutos: 2, resultadosAproveitaveis: 2, numerosVerificados: 2, verificacao: 'ok' },
      [empresa('100', '5511900000100'), empresa('200', '5511900000200')],
      AGORA,
    )
    expect(gravados.map((g) => [g.lead.cnpj, g.jaEraLead])).toEqual([
      ['100', false],
      ['200', false],
    ])
    const outra = (await repo.reservar({ nicho: 's', cidade: 'c', filtros: FILTROS }, AGORA, null))!
    const deNovo = await repo.concluir(
      outra,
      { resultadosBrutos: 1, resultadosAproveitaveis: 1, numerosVerificados: 0, verificacao: 'ok' },
      [empresa('300', '5511900000100')],
      AGORA,
    )
    // O lead já tinha CNPJ (de outra empresa da Receita): fica como estava.
    expect(deNovo.map((g) => [g.lead.cnpj, g.jaEraLead, g.lead.buscaId])).toEqual([
      ['100', true, id],
    ])
    expect((await repo.listar()).map((b) => b.id)).toEqual(expect.arrayContaining([id, outra]))
    expect(await municipioDaUltimaBusca(d1, conta)).toBe('7107')
  })
})

describe('leitura da base', () => {
  it('casa município por nome sem acento e UF, e busca CNAE por código ou palavras', async () => {
    const banco = env.RECEITA
    await banco.batch([
      banco.prepare(
        `insert into municipios (codigo, nome, uf, nome_normalizado) values ('8801', 'Embu-Guaçu', 'SP', 'embu guacu')`,
      ),
      banco.prepare(
        `insert into cnaes (codigo, descricao) values ('4721102', 'Padaria e confeitaria com predominância de revenda'), ('1091101', 'Fabricação de produtos de panificação industrial')`,
      ),
    ])
    expect(normalizarNome('Embu-Guaçu')).toBe('embu guacu')
    expect(await municipioPorNomeEUf(banco, 'EMBU-GUAÇU', 'sp')).toEqual({
      codigo: '8801',
      nome: 'Embu-Guaçu',
      uf: 'SP',
    })
    expect(await municipioPorNomeEUf(banco, 'Embu-Guaçu', 'RJ')).toBeNull()
    expect((await buscarCnaes(banco, '4721')).map((a) => a.cnae)).toEqual(['4721102'])
    expect((await buscarCnaes(banco, 'padaria confeitaria')).map((a) => a.cnae)).toEqual([
      '4721102',
    ])
    expect((await buscarCnaes(banco, 'PANIFICAÇÃO')).map((a) => a.cnae)).toEqual(['1091101'])
    expect((await cnaesPorCodigos(banco, ['1091101', 'x', '4721102'])).map((a) => a.cnae)).toEqual([
      '1091101',
      '4721102',
    ])

    // Com o filtro, só as atividades com empresa aberta a partir da data.
    await banco
      .prepare(
        `insert into empresas (cnpj, razao_social, cnae, municipio, aberta_em, tem_celular, porte, natureza, mei)
         values ('88000000000001', 'PADARIA', '4721102', '8801', ?, 0, 'micro', '2062', 0)`,
      )
      .bind(AGORA - 10_000)
      .run()
    const desde = { comEmpresasDesde: AGORA - 20_000 }
    expect((await buscarCnaes(banco, 'padaria', 20, desde)).map((a) => a.cnae)).toEqual(['4721102'])
    expect(await buscarCnaes(banco, '1091', 20, desde)).toEqual([])
    expect(await buscarCnaes(banco, 'padaria', 20, { comEmpresasDesde: AGORA })).toEqual([])
    expect(
      (await cnaesPorCodigos(banco, ['1091101', '4721102'], desde)).map((a) => a.cnae),
    ).toEqual(['4721102'])
  })

  it('busca CNAE com seis palavras sem passar o limite de 100 parâmetros do D1', async () => {
    const banco = env.RECEITA
    await banco
      .prepare(
        `insert into cnaes (codigo, descricao) values ('8630501', 'Atividade médica ambulatorial com recursos para realização de procedimentos cirúrgicos')`,
      )
      .run()
    await banco
      .prepare(
        `insert into empresas (cnpj, razao_social, cnae, municipio, aberta_em, tem_celular, porte, natureza, mei)
         values ('88000000000002', 'CLINICA', '8630501', '8801', ?, 0, 'micro', '2062', 0)`,
      )
      .bind(AGORA - 10_000)
      .run()
    const desde = { comEmpresasDesde: AGORA - 20_000 }
    const texto = 'atividade médica ambulatorial recursos realização procedimentos'
    expect((await buscarCnaes(banco, texto, 20, desde)).map((a) => a.cnae)).toEqual(['8630501'])
    expect((await cnaesParecidos(banco, texto, 60, desde)).map((a) => a.cnae)).toEqual(['8630501'])
  })
})

testarIsolamento('buscas da Receita', {
  async semear(d1, contaA) {
    const repo = repositorioDeBuscasDaReceita(d1, contaA)
    const buscaId = (await repo.reservar(
      { nicho: 's', cidade: 'c', filtros: FILTROS },
      AGORA,
      null,
    ))!
    await repo.concluir(
      buscaId,
      { resultadosBrutos: 1, resultadosAproveitaveis: 1, numerosVerificados: 1, verificacao: 'ok' },
      [empresa(`cnpj-${contaA}`, `55119${String(Math.random()).slice(2, 10)}`)],
      AGORA,
    )
    return { buscaId }
  },
  tentativas: {
    'ler a busca da conta A': async (d1, contaB, { buscaId }) =>
      repositorioDeBuscasDaReceita(d1, contaB).obter(buscaId),
    'listar as buscas da conta A': async (d1, contaB) =>
      repositorioDeBuscasDaReceita(d1, contaB).listar(),
    'contar a cota da conta A': async (d1, contaB) =>
      repositorioDeBuscasDaReceita(d1, contaB).usadasNoMes(AGORA),
    'cancelar a busca da conta A': async (d1, contaB, { buscaId }) => {
      await repositorioDeBuscasDaReceita(d1, contaB).cancelar(buscaId)
      return null
    },
    'concluir a busca da conta A': async (d1, contaB, { buscaId }) =>
      repositorioDeBuscasDaReceita(d1, contaB).concluir(
        buscaId,
        {
          resultadosBrutos: 0,
          resultadosAproveitaveis: 0,
          numerosVerificados: 0,
          verificacao: 'ok',
        },
        [],
        AGORA,
      ),
    'ler a cidade da última busca da conta A': async (d1, contaB) =>
      municipioDaUltimaBusca(d1, contaB),
  },
})
