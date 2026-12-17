// Rotas de /api/receita e /api/cidades, sem a sessão: D1 em memória, WhatsApp e fetch simulados.
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import type {
  RespostaDaBuscaDaReceita,
  RespostaDasBuscasDaReceita,
  RespostaDasCidades,
  RespostaDasEmpresasDaBusca,
  RespostaDeErroDaReceita,
  RespostaDoCep,
} from '@shared/contratos/receita'
import { DIA_MS } from '@shared/contratos/tempo'
import { contaPronta } from '@shared/db/repos/campanhas/testes/apoio'
import { mudarChaveDaReceita } from '@shared/db/repos/receita/chave'
import { semearReceita } from '@shared/db/repos/receita/testes/semear'
import { modeloSimulado } from '@shared/agente/testes/modelo-simulado'
import { listarCidades, traduzirCep, ultimaCidade } from '../cidades/tratadores'
import { buscar, contar, empresasDaBusca, listarBuscas, listarCnaes, sugerir } from './tratadores'

const receita = () => env.RECEITA

function post(caminho: string, corpo: unknown): Request {
  return new Request(`https://pj-closer.teste${caminho}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}
const get = (caminho: string) => new Request(`https://pj-closer.teste${caminho}`)

const provedor = {
  verificarNumeros: async (_instancia: string, numeros: string[]) =>
    numeros.map((numero) => ({ numero, temWhatsApp: true, jid: `${numero}@s` })),
}

async function preparar() {
  const conta = await contaPronta()
  await semearReceita(receita(), {
    municipios: [{ codigo: '6601', nome: 'Maricá', uf: 'RJ', nomeNormalizado: 'marica' }],
    cnaes: [{ codigo: '5611201', descricao: 'Restaurantes e similares' }],
    empresas: [
      {
        cnpj: '33000000000001',
        cnae: '5611201',
        municipio: '6601',
        abertaEm: Date.now() - 10 * DIA_MS,
        telefone1: '5521988880001',
        nomeFantasia: 'Sabor da Praia',
        bairro: 'Centro',
      },
    ],
  })
  return { ...conta, contexto: { d1: conta.d1, receita: receita(), contaId: conta.contaId } }
}

const FILTROS = {
  fonte: 'receita',
  cnaes: ['5611201'],
  municipio: '6601',
  janelaDias: 90,
  portes: ['mei', 'micro', 'pequena', 'demais'],
}

describe('rotas da Receita', () => {
  it('com a chave desligada, todas respondem 404 { erro: desligada }', async () => {
    const { d1, contexto } = await preparar()
    await mudarChaveDaReceita(d1, false, 'fundador', Date.now())
    const respostas = await Promise.all([
      sugerir(post('/api/receita/sugestao', { nicho: 'restaurante' }), contexto, {
        modelo: () => null,
      }),
      listarCnaes(get('/api/receita/cnaes?q=rest'), contexto),
      contar(post('/api/receita/contagem', { cnaes: ['5611201'] }), contexto),
      buscar(post('/api/receita/busca', { nicho: 'restaurante', filtros: FILTROS }), contexto, {
        provedor,
      }),
      listarBuscas(contexto),
      empresasDaBusca(contexto, 'qualquer'),
    ])
    for (const resposta of respostas) {
      expect(resposta.status).toBe(404)
      expect(((await resposta.json()) as RespostaDeErroDaReceita).erro).toBe('desligada')
    }
  })

  it('com a chave ligada: sugere, conta, busca, lista e reabre', async () => {
    const { d1, contexto } = await preparar()
    await mudarChaveDaReceita(d1, true, 'fundador', Date.now())

    const sugestao = await sugerir(
      post('/api/receita/sugestao', { nicho: 'restaurante' }),
      contexto,
      {
        modelo: () => modeloSimulado([{ json: { cnaes: ['5611201'] } }]),
      },
    )
    expect(await sugestao.json()).toEqual({
      atividades: [{ cnae: '5611201', descricao: 'Restaurantes e similares' }],
    })
    const cnaes = await listarCnaes(get('/api/receita/cnaes?q=restaurantes'), contexto)
    expect(((await cnaes.json()) as { atividades: unknown[] }).atividades).toHaveLength(1)

    const contagem = await contar(
      post('/api/receita/contagem', { cnaes: ['5611201'], municipio: '6601' }),
      contexto,
    )
    expect(await contagem.json()).toMatchObject({ brasil: 1, municipio: 1 })
    const contagemInvalida = await contar(
      post('/api/receita/contagem', { cnaes: ['5611201'], portes: 'mei' }),
      contexto,
    )
    expect(contagemInvalida.status).toBe(400)

    const invalida = await buscar(
      post('/api/receita/busca', { nicho: 'restaurante', filtros: { ...FILTROS, janelaDias: 7 } }),
      contexto,
      { provedor },
    )
    expect(invalida.status).toBe(400)
    expect(((await invalida.json()) as RespostaDeErroDaReceita).erro).toBe('filtros_invalidos')

    const resposta = await buscar(
      post('/api/receita/busca', { nicho: 'restaurante', filtros: FILTROS }),
      contexto,
      { provedor },
    )
    expect(resposta.status).toBe(200)
    const busca = (await resposta.json()) as RespostaDaBuscaDaReceita
    expect(busca.empresas).toEqual([
      expect.objectContaining({
        cnpj: '33000000000001',
        nome: 'Sabor da Praia',
        bairro: 'Centro',
        telefone: '5521988880001',
        whatsapp: 'confirmado',
        jaEraLead: false,
      }),
    ])

    const anteriores = (await (await listarBuscas(contexto)).json()) as RespostaDasBuscasDaReceita
    expect(anteriores.buscas).toEqual([
      expect.objectContaining({
        id: busca.buscaId,
        empresas: 1,
        cidade: { codigo: '6601', nome: 'Maricá', uf: 'RJ' },
      }),
    ])
    const reaberta = (await (
      await empresasDaBusca(contexto, busca.buscaId)
    ).json()) as RespostaDasEmpresasDaBusca
    expect(reaberta.empresas).toEqual([
      expect.objectContaining({ cnpj: '33000000000001', bairro: 'Centro' }),
    ])
    expect((await empresasDaBusca(contexto, 'nao-existe')).status).toBe(404)

    const ultima = await ultimaCidade(contexto)
    expect(await ultima.json()).toEqual({ cidade: { codigo: '6601', nome: 'Maricá', uf: 'RJ' } })
  })
})

describe('rotas de cidades (não olham a chave)', () => {
  it('autocompletar e CEP respondem com a chave desligada', async () => {
    const { d1, contexto } = await preparar()
    await mudarChaveDaReceita(d1, false, 'fundador', Date.now())
    const cidades = (await (
      await listarCidades(get('/api/cidades?q=mari'), contexto)
    ).json()) as RespostaDasCidades
    expect(cidades.cidades).toContainEqual({ codigo: '6601', nome: 'Maricá', uf: 'RJ' })

    const fetchSimulado = (async () =>
      Response.json({ city: 'Maricá', state: 'RJ' })) as unknown as typeof fetch
    const cep = (await (
      await traduzirCep(get('/api/cidades/cep?cep=24900-000'), contexto, { fetch: fetchSimulado })
    ).json()) as RespostaDoCep
    expect(cep).toEqual({ encontrado: true, cidade: { codigo: '6601', nome: 'Maricá', uf: 'RJ' } })
  })
})
