// Contagem ao vivo, sugestão de atividades e cidades (autocompletar, CEP e última cidade). D1 em
// memória, IA e fetch simulados.
import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { modeloSimulado } from '../../agente/testes/modelo-simulado'
import { DIA_MS } from '../../contratos/tempo'
import { daConta } from '../../db/dono'
import { buscas } from '../../db/esquema'
import { suprimirCnpj } from '../../db/repos/protecao/cnpjs-suprimidos'
import { semearReceita, type EmpresaSemeada } from '../../db/repos/receita/testes/semear'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import { buscarMunicipios, cidadeDaUltimaBusca, cidadeDoCep } from './cidades'
import { contarMercado, limparCacheDaContagem } from './contagem'
import { modeloMaisBarato, sugerirAtividades } from './sugestao'

const receita = () => env.RECEITA
const AGORA = Date.parse('2026-11-20T15:00:00Z')

let cnpjs = 0
function empresa(
  municipio: string,
  cnae: string,
  diasAtras: number,
  extra: Partial<EmpresaSemeada> = {},
): EmpresaSemeada {
  cnpjs += 1
  return {
    cnpj: String(22_000_000_000_000 + cnpjs),
    cnae,
    municipio,
    abertaEm: AGORA - diasAtras * DIA_MS,
    telefone1: '552130000000',
    temCelular: false,
    ...extra,
  }
}

afterEach(() => limparCacheDaContagem())

describe('contagem ao vivo', () => {
  it('conta no Brasil, no município, por janela e com celular, tirando os suprimidos', async () => {
    const d1 = bancoDeTeste()
    await semearReceita(receita(), {
      municipios: [
        { codigo: '7001', nome: 'Niterói', uf: 'RJ', nomeNormalizado: 'niteroi' },
        { codigo: '7002', nome: 'Campos', uf: 'RJ', nomeNormalizado: 'campos' },
        { codigo: '7003', nome: 'Petrópolis', uf: 'RJ', nomeNormalizado: 'petropolis' },
        { codigo: '7004', nome: 'Vazia', uf: 'RJ', nomeNormalizado: 'vazia' },
        { codigo: '7005', nome: 'Paulista', uf: 'SP', nomeNormalizado: 'paulista' },
      ],
      cargas: [{ mes: '2026-10', inicioEm: AGORA - 10 * DIA_MS, resultado: 'ok' }],
    })
    const suprimida = empresa('7001', '1111111', 10, { temCelular: true })
    await semearReceita(receita(), {
      empresas: [
        empresa('7001', '1111111', 10, { temCelular: true }),
        empresa('7001', '1111111', 50, { porte: 'mei' }),
        empresa('7001', '1111111', 100, { temCelular: true }),
        empresa('7001', '1111111', 300),
        empresa('7001', '1111111', 400),
        empresa('7001', '2222222', 10),
        suprimida,
        empresa('7002', '1111111', 20),
        empresa('7002', '1111111', 21),
        empresa('7003', '1111111', 22),
        empresa('7005', '1111111', 23),
        empresa('7005', '1111111', 24),
        empresa('7005', '1111111', 25),
      ],
    })
    await suprimirCnpj(d1, suprimida.cnpj, 'pedido_de_parar', AGORA)

    const deps = { d1, receita: receita(), agora: () => AGORA }
    expect(await contarMercado(deps, { cnaes: ['1111111'] })).toEqual({
      brasil: 10,
      municipio: null,
      porJanela: null,
      cidadesSugeridas: [],
      mesDaBase: '2026-10',
    })
    const noMunicipio = await contarMercado(deps, {
      cnaes: ['1111111'],
      municipio: '7001',
      portes: ['micro'],
    })
    expect(noMunicipio.municipio).toBe(4)
    expect(noMunicipio.porJanela).toEqual([
      { janelaDias: 30, total: 1, comCelular: 1 },
      { janelaDias: 90, total: 1, comCelular: 1 },
      { janelaDias: 180, total: 2, comCelular: 2 },
      { janelaDias: 365, total: 3, comCelular: 2 },
    ])
    expect(noMunicipio.cidadesSugeridas).toEqual([])

    const vazia = await contarMercado(deps, { cnaes: ['1111111'], municipio: '7004' })
    expect(vazia.municipio).toBe(0)
    expect(vazia.cidadesSugeridas).toEqual([
      { cidade: { codigo: '7001', nome: 'Niterói', uf: 'RJ' }, total: 4 },
      { cidade: { codigo: '7002', nome: 'Campos', uf: 'RJ' }, total: 2 },
      { cidade: { codigo: '7003', nome: 'Petrópolis', uf: 'RJ' }, total: 1 },
    ])
  })

  it('guarda a resposta até a próxima carga', async () => {
    const d1 = bancoDeTeste()
    await semearReceita(receita(), {
      municipios: [{ codigo: '7101', nome: 'Cache', uf: 'MG', nomeNormalizado: 'cache' }],
      empresas: [empresa('7101', '3333333', 5)],
    })
    const deps = { d1, receita: receita(), agora: () => AGORA }
    const pedido = { cnaes: ['3333333'], municipio: '7101' }
    expect((await contarMercado(deps, pedido)).municipio).toBe(1)
    await semearReceita(receita(), { empresas: [empresa('7101', '3333333', 6)] })
    expect((await contarMercado(deps, pedido)).municipio).toBe(1)
    await semearReceita(receita(), {
      cargas: [{ mes: '2026-11', inicioEm: AGORA - DIA_MS, resultado: 'ok' }],
    })
    const nova = await contarMercado(deps, pedido)
    expect(nova).toMatchObject({ municipio: 2, mesDaBase: '2026-11' })
  })

  // sem estatísticas, o SQLite estimava o índice de CNAE como mais barato que dezenas de
  // buscas pela chave e lia todas as empresas da atividade só para descontar os suprimidos. Em
  // produção cada desconto lia ~150 mil linhas e o banco da Receita ficou sobrecarregado.
  it('desconta os suprimidos pela chave do CNPJ, sem varrer o índice de CNAE', async () => {
    const d1 = bancoDeTeste()
    await semearReceita(receita(), {
      municipios: [
        { codigo: '7601', nome: 'Plano', uf: 'PR', nomeNormalizado: 'plano' },
        { codigo: '7602', nome: 'Sem Nada', uf: 'PR', nomeNormalizado: 'sem nada' },
      ],
    })
    const suprimida = empresa('7601', '4444444', 10)
    await semearReceita(receita(), { empresas: [suprimida, empresa('7601', '4444444', 20)] })
    // Com uma lista longa (em produção, dezenas) o planejador trocava a chave pelo índice de CNAE.
    for (const cnpj of [
      suprimida.cnpj,
      ...Array.from({ length: 59 }, (_, i) => String(23e12 + i)),
    ]) {
      await suprimirCnpj(d1, cnpj, 'pedido_de_parar', AGORA)
    }

    const consultas: { sql: string; valores: unknown[] }[] = []
    const original = receita()
    const espiao = new Proxy(original, {
      get(alvo, nome) {
        if (nome !== 'prepare') return Reflect.get(alvo, nome)
        return (sql: string) => {
          // eslint-disable-next-line no-restricted-syntax -- espia o SQL gerado pela camada de dados
          const preparada = alvo.prepare(sql)
          return new Proxy(preparada, {
            get(p, campo) {
              if (campo !== 'bind') return Reflect.get(p, campo).bind(p)
              return (...valores: unknown[]) => {
                consultas.push({ sql, valores })
                return p.bind(...valores)
              }
            },
          })
        }
      },
    })
    const deps = { d1, receita: espiao, agora: () => AGORA }
    await contarMercado(deps, { cnaes: ['4444444'], municipio: '7601', portes: ['micro'] })
    await contarMercado(deps, { cnaes: ['4444444'], municipio: '7602' })

    const descontos = consultas.filter((c) => c.sql.includes('"empresas"."cnpj" in'))
    // Brasil, município, janelas e cidades sugeridas (a junção com os municípios).
    expect(descontos.length).toBeGreaterThanOrEqual(4)
    expect(descontos.some((c) => c.sql.includes('inner join "municipios"'))).toBe(true)
    for (const { sql, valores } of descontos) {
      // eslint-disable-next-line no-restricted-syntax -- plano da consulta, só no teste
      const plano = await original
        .prepare(`explain query plan ${sql}`)
        .bind(...valores)
        .all<{ detail: string }>()
      const empresasNoPlano = plano.results
        .map((linha) => linha.detail)
        .filter((detalhe) => /\bempresas\b/.test(detalhe))
      expect(empresasNoPlano.join(' | '), sql).toMatch(/sqlite_autoindex_empresas_1|PRIMARY KEY/)
      expect(empresasNoPlano.join(' | '), sql).not.toMatch(/empresas_(cnae|busca)_idx/)
    }
  })

  it('recusa pedido inválido', async () => {
    const deps = { d1: bancoDeTeste(), receita: receita(), agora: () => AGORA }
    await expect(contarMercado(deps, { cnaes: [] })).rejects.toMatchObject({
      codigo: 'filtros_invalidos',
    })
    await expect(contarMercado(deps, { cnaes: ['1'], municipio: '424242' })).rejects.toMatchObject({
      codigo: 'filtros_invalidos',
    })
  })
})

describe('sugestão de atividades', () => {
  const CABELEIREIROS = { codigo: '9602501', descricao: 'Cabeleireiros, manicure e pedicure' }
  const ESTETICA = {
    codigo: '9602502',
    descricao: 'Atividades de estética e outros serviços de cuidados com a beleza',
  }
  // Código antigo, sem nenhuma empresa: sugerido sozinho, a busca daria zero.
  const CLINICAS_ANTIGAS = { codigo: '9609201', descricao: 'Clinicas de estética e similares' }

  it('só devolve CNAEs da tabela com empresa aberta no último ano, e guarda a resposta', async () => {
    const d1 = bancoDeTeste()
    await semearReceita(receita(), {
      cnaes: [CABELEIREIROS, ESTETICA, CLINICAS_ANTIGAS],
      empresas: [empresa('7201', '9602501', 30), empresa('7201', '9602502', 200)],
    })
    const modelo = modeloSimulado([
      { json: { cnaes: ['9602-5/01', '0000000', '9609201', '9602502'] } },
    ])
    const atividades = await sugerirAtividades(
      { receita: receita(), d1, modelo: () => modelo, agora: AGORA },
      'salão de beleza',
    )
    expect(atividades).toEqual([
      { cnae: '9602501', descricao: CABELEIREIROS.descricao },
      { cnae: '9602502', descricao: ESTETICA.descricao },
    ])
    expect(modelo.pedidos[0]!.mensagens[0]!.texto).toContain('salão de beleza')
    expect(modelo.pedidos[0]!.mensagens[0]!.texto).toContain('9602502')
    // A candidata sem empresas nem chega à IA.
    expect(modelo.pedidos[0]!.mensagens[0]!.texto).not.toContain('9609201')

    // O mesmo nicho, com outra grafia, sai do guardado sem chamar a IA.
    const semIa = modeloSimulado([])
    expect(
      await sugerirAtividades(
        { receita: receita(), d1, modelo: () => semIa, agora: AGORA + DIA_MS },
        '  Salao de  BELEZA ',
      ),
    ).toEqual(atividades)
    expect(semIa.pedidos).toHaveLength(0)

    // Depois de 30 dias, pergunta de novo.
    const deNovo = modeloSimulado([{ json: { cnaes: ['9602502'] } }])
    expect(
      await sugerirAtividades(
        { receita: receita(), d1, modelo: () => deNovo, agora: AGORA + 31 * DIA_MS },
        'salão de beleza',
      ),
    ).toEqual([{ cnae: '9602502', descricao: ESTETICA.descricao }])
    expect(deNovo.pedidos).toHaveLength(1)
  })

  it('o formato pedido à IA não usa palavras que a Anthropic recusa', async () => {
    const modelo = modeloSimulado([{ json: { cnaes: [] } }])
    await sugerirAtividades(
      { receita: receita(), d1: bancoDeTeste(), modelo: () => modelo, agora: AGORA },
      'pet shop',
    )
    // A Anthropic devolve 400 com `maxItems`/`minItems` no esquema (produção, 30/11/2026).
    expect(JSON.stringify(modelo.pedidos[0]!.esquemaJson)).not.toMatch(/maxItems|minItems/)
  })

  it('sem a IA, as atividades saem pelo texto, das que mais abriram empresas', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await semearReceita(receita(), {
      cnaes: [
        {
          codigo: '4789004',
          descricao: 'Comércio varejista de animais vivos e de artigos para animais de estimação',
        },
        { codigo: '7500100', descricao: 'Atividades veterinárias' },
        { codigo: '9609208', descricao: 'Higiene e embelezamento de animais domésticos' },
        { codigo: '0155501', descricao: 'Criação de frangos para corte' },
      ],
      empresas: [
        empresa('7301', '9609208', 10),
        empresa('7301', '4789004', 10),
        empresa('7301', '4789004', 20),
      ],
    })
    const falha = modeloSimulado([
      () => {
        throw new Error('fora do ar')
      },
    ])
    // Todas as palavras ("animais"): as com empresa, da que mais abriu para a que menos.
    expect(
      (
        await sugerirAtividades(
          { receita: receita(), d1: bancoDeTeste(), modelo: () => falha, agora: AGORA },
          'animais',
        )
      ).map((a) => a.cnae),
    ).toEqual(['4789004', '9609208'])
    // Nenhuma com todas as palavras: as parecidas, sem a IA.
    expect(
      (
        await sugerirAtividades(
          { receita: receita(), d1: bancoDeTeste(), modelo: () => null, agora: AGORA },
          'banho de animais',
        )
      ).map((a) => a.cnae),
    ).toEqual(['4789004', '9609208'])
  })

  it('sem IA e sem nada parecido, a resposta vem vazia', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const d1 = bancoDeTeste()
    expect(
      await sugerirAtividades({ receita: receita(), d1, modelo: () => null }, 'padaria'),
    ).toEqual([])
    const falha = modeloSimulado([
      () => {
        throw new Error('fora do ar')
      },
    ])
    expect(
      await sugerirAtividades({ receita: receita(), d1, modelo: () => falha }, 'padaria'),
    ).toEqual([])
  })

  it('escolhe o modelo mais barato entre os configurados', () => {
    expect(modeloMaisBarato({})).toBeNull()
    expect(modeloMaisBarato({ DEEPSEEK_API_KEY: 'x' })).toBe('deepseek-flash')
    expect(modeloMaisBarato({ ANTHROPIC_API_KEY: 'x', DEEPSEEK_API_KEY: 'y' })).toBe('haiku')
  })
})

describe('cidades', () => {
  it('autocompleta pelo começo do nome, com ou sem a UF', async () => {
    await semearReceita(receita(), {
      municipios: [
        { codigo: '7201', nome: 'Santo André', uf: 'SP', nomeNormalizado: 'santo andre' },
        { codigo: '7202', nome: 'Santo André', uf: 'PB', nomeNormalizado: 'santo andre' },
        {
          codigo: '7203',
          nome: 'Santo Antônio de Pádua',
          uf: 'RJ',
          nomeNormalizado: 'santo antonio de padua',
        },
      ],
    })
    const todas = await buscarMunicipios(receita(), 'Santo An')
    expect(todas.map((m) => m.codigo).sort()).toEqual(['7201', '7202', '7203'])
    expect(await buscarMunicipios(receita(), 'santo andré / sp')).toEqual([
      { codigo: '7201', nome: 'Santo André', uf: 'SP' },
    ])
    expect(await buscarMunicipios(receita(), 'a')).toEqual([])
  })

  it('CEP: BrasilAPI, depois ViaCEP; sem nenhum, não encontrado; o CEP não vai para log', async () => {
    await semearReceita(receita(), {
      municipios: [
        { codigo: '7301', nome: 'São Gonçalo', uf: 'RJ', nomeNormalizado: 'sao goncalo' },
      ],
    })
    const avisos = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const urls: string[] = []
    const responder =
      (rotas: Record<string, () => Response>): typeof fetch =>
      async (url) => {
        urls.push(String(url))
        const chave = Object.keys(rotas).find((k) => String(url).includes(k))
        if (!chave) throw new Error('rede')
        return rotas[chave]!()
      }

    const pelaBrasilApi = responder({
      brasilapi: () => Response.json({ city: 'São Gonçalo', state: 'RJ' }),
    })
    expect(await cidadeDoCep({ receita: receita(), fetch: pelaBrasilApi }, '24400-000')).toEqual({
      codigo: '7301',
      nome: 'São Gonçalo',
      uf: 'RJ',
    })

    const peloViaCep = responder({
      brasilapi: () => new Response('{}', { status: 500 }),
      viacep: () => Response.json({ localidade: 'Sao Goncalo', uf: 'RJ' }),
    })
    expect(await cidadeDoCep({ receita: receita(), fetch: peloViaCep }, '24400000')).toMatchObject({
      codigo: '7301',
    })

    const nenhum = responder({ viacep: () => Response.json({ erro: true }) })
    expect(await cidadeDoCep({ receita: receita(), fetch: nenhum }, '24400000')).toBeNull()
    expect(await cidadeDoCep({ receita: receita(), fetch: nenhum }, '123')).toBeNull()
    expect(JSON.stringify(avisos.mock.calls)).not.toContain('24400')
  })

  it('última cidade: a da busca mais recente que guardou município, de qualquer fonte', async () => {
    const d1 = bancoDeTeste()
    await semearReceita(receita(), {
      municipios: [
        { codigo: '7401', nome: 'Antiga', uf: 'BA', nomeNormalizado: 'antiga' },
        { codigo: '7402', nome: 'Recente', uf: 'BA', nomeNormalizado: 'recente' },
      ],
    })
    const conta = await criarContaDeTeste(d1)
    expect(await cidadeDaUltimaBusca({ d1, receita: receita() }, conta)).toBeNull()
    await daConta(d1, conta).inserir(buscas, [
      {
        id: `${conta}-r`,
        nicho: 'a',
        cidade: 'Antiga',
        fonte: 'receita',
        filtros: {
          fonte: 'receita',
          cnaes: ['1'],
          municipio: '7401',
          janelaDias: 90,
          portes: ['mei'],
        },
        criadoEm: 1_000,
      },
      {
        id: `${conta}-g`,
        nicho: 'b',
        cidade: 'Recente, BA',
        filtros: { fonte: 'google', municipio: '7402' },
        criadoEm: 2_000,
      },
      // Busca antiga do Google, sem filtros, mais nova que todas: não conta.
      { id: `${conta}-velha`, nicho: 'c', cidade: 'Outra', criadoEm: 3_000 },
    ])
    expect(await cidadeDaUltimaBusca({ d1, receita: receita() }, conta)).toEqual({
      codigo: '7402',
      nome: 'Recente',
      uf: 'BA',
    })
    const outra = await criarContaDeTeste(d1)
    expect(await cidadeDaUltimaBusca({ d1, receita: receita() }, outra)).toBeNull()
  })
})
