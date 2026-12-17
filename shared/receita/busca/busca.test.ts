// Busca da Receita: D1 principal e da Receita em memória, provedor de WhatsApp simulado. Nenhum
// teste chama a Receita, o WhatsMiau ou a IA.
import type { D1Database } from '@cloudflare/workers-types'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../contratos/conta'
import { COTA_MENSAL_DA_RECEITA, type FiltrosDaReceita } from '../../contratos/receita'
import { DIA_MS } from '../../contratos/tempo'
import { daConta } from '../../db/dono'
import { buscas, leads } from '../../db/esquema'
import { contaPronta } from '../../db/repos/campanhas/testes/apoio'
import { cacheDeVerificacao } from '../../db/repos/leads/verificacoes'
import { suprimirCnpj } from '../../db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../../db/repos/protecao/protecao'
import { todosOsCnpjsVistos } from '../../db/repos/receita/empresas-vistas'
import { semearReceita, type EmpresaSemeada } from '../../db/repos/receita/testes/semear'
import { criarContaDeTeste } from '../../db/testes/isolamento'
import { provedorSimulado } from '../../places/testes/dubles'
import { buscarNaReceita } from './busca'
import { ErroDaBuscaDaReceita, nomeExibido } from './comum'

const receita = () => env.RECEITA
const AGORA = Date.parse('2026-11-20T15:00:00Z')
const CNAE = '9602501'

// Números e CNPJs próprios deste arquivo: o cache de verificação e as reservas são globais.
let serie = 30_000_000
function celular(): string {
  serie += 1
  return `55219${serie}`
}
function fixo(): string {
  serie += 1
  return `55213${String(serie).slice(1)}`
}
let cnpjs = 0
function cnpj(): string {
  cnpjs += 1
  return String(11_000_000_000_000 + cnpjs)
}
let municipios = 9000
async function municipio(): Promise<string> {
  municipios += 1
  const codigo = String(municipios)
  await semearReceita(receita(), {
    municipios: [
      { codigo, nome: `Cidade ${codigo}`, uf: 'RJ', nomeNormalizado: `cidade ${codigo}` },
    ],
    cnaes: [{ codigo: CNAE, descricao: 'Cabeleireiros, manicure e pedicure' }],
  })
  return codigo
}

function filtros(codigo: string, outros: Partial<FiltrosDaReceita> = {}): FiltrosDaReceita {
  return {
    fonte: 'receita',
    cnaes: [CNAE],
    municipio: codigo,
    janelaDias: 90,
    portes: ['mei', 'micro', 'pequena', 'demais'],
    ...outros,
  }
}

function empresa(
  codigo: string,
  diasAtras: number,
  extra: Partial<EmpresaSemeada> = {},
): EmpresaSemeada {
  return {
    cnpj: cnpj(),
    cnae: CNAE,
    municipio: codigo,
    abertaEm: AGORA - diasAtras * DIA_MS,
    telefone1: celular(),
    ...extra,
  }
}

async function buscar(
  conta: { d1: D1Database; contaId: IdConta; instancia: string },
  pedido: Parameters<typeof buscarNaReceita>[1],
  comWhatsapp: Set<string> | 'todos',
  opcoes: { falhar?: boolean } = {},
) {
  const simulado = provedorSimulado(comWhatsapp === 'todos' ? new Set() : comWhatsapp)
  const provedor = {
    verificarNumeros: async (instancia: string, numeros: string[]) => {
      if (opcoes.falhar) throw new Error('provedor fora')
      if (comWhatsapp === 'todos') {
        return numeros.map((numero) => ({ numero, temWhatsApp: true, jid: `${numero}@s` }))
      }
      return simulado.provedor.verificarNumeros(instancia, numeros)
    },
  }
  const chamadas: string[][] = []
  const resultado = await buscarNaReceita(
    {
      d1: conta.d1,
      receita: receita(),
      contaId: conta.contaId,
      instancia: conta.instancia,
      provedor: {
        verificarNumeros: (instancia, numeros) => {
          chamadas.push([...numeros])
          return provedor.verificarNumeros(instancia, numeros)
        },
      },
      agora: () => AGORA,
    },
    pedido,
  )
  return { resultado, chamadas }
}

/** Grava 100 buscas da Receita que contam na cota, neste mês. */
async function encherCota(d1: D1Database, contaId: IdConta): Promise<void> {
  for (let i = 0; i < COTA_MENSAL_DA_RECEITA; i += 5) {
    await daConta(d1, contaId).inserir(
      buscas,
      Array.from({ length: 5 }, (_, j) => ({
        id: `cota-${contaId}-${i + j}`,
        nicho: 'salão',
        cidade: 'Cidade',
        fonte: 'receita' as const,
        chamadasAoMaps: 0,
        resultadosAproveitaveis: 1,
        criadoEm: AGORA - 1_000 - i - j,
      })),
    )
  }
}

describe('busca da Receita', () => {
  it('ordena com celular primeiro e, dentro disso, da mais recente para a mais antiga', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    const fixoNovo = empresa(codigo, 2, { telefone1: fixo(), temCelular: false })
    const celularVelho = empresa(codigo, 60)
    const celularNovo = empresa(codigo, 5)
    const foraDaJanela = empresa(codigo, 120)
    const outroRamo = empresa(codigo, 1, { cnae: '4781400' })
    await semearReceita(receita(), {
      empresas: [fixoNovo, celularVelho, celularNovo, foraDaJanela, outroRamo],
    })
    const { resultado } = await buscar(
      conta,
      { nicho: 'salão de beleza', filtros: filtros(codigo) },
      'todos',
    )
    expect(resultado.empresas.map((e) => e.cnpj)).toEqual([
      celularNovo.cnpj,
      celularVelho.cnpj,
      fixoNovo.cnpj,
    ])
    expect(resultado.lidas).toBe(3)
    expect(resultado.cidade).toEqual({ codigo, nome: `Cidade ${codigo}`, uf: 'RJ' })
    // A ordem fica gravada: o lead mais prioritário é o primeiro da busca.
    const gravados = await daConta(conta.d1, conta.contaId).selecionar(
      leads,
      eq(leads.buscaId, resultado.buscaId),
    )
    const porPrioridade = [...gravados].sort((a, b) => b.prioridade - a.prioridade)
    expect(porPrioridade.map((l) => l.cnpj)).toEqual(resultado.empresas.map((e) => e.cnpj))
    expect(porPrioridade[0]).toMatchObject({
      origem: 'receita',
      lugarId: `receita:${celularNovo.cnpj}`,
      categoria: 'Cabeleireiros, manicure e pedicure',
      cidade: `Cidade ${codigo}`,
      porte: 'micro',
    })
    const busca = await daConta(conta.d1, conta.contaId).primeiro(
      buscas,
      eq(buscas.id, resultado.buscaId),
    )
    expect(busca).toMatchObject({
      fonte: 'receita',
      filtros: filtros(codigo),
      nicho: 'salão de beleza',
      cidade: `Cidade ${codigo}`,
      chamadasAoMaps: 0,
      resultadosBrutos: 3,
      resultadosAproveitaveis: 3,
      verificacao: 'ok',
    })
  })

  it('pula as empresas já vistas: a busca repetida traz as 60 seguintes', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    const todas = Array.from({ length: 130 }, (_, i) => empresa(codigo, 1 + i * 0.5))
    await semearReceita(receita(), { empresas: todas })
    const ordem = todas.map((e) => e.cnpj)

    const primeira = await buscar(conta, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    expect(primeira.resultado.empresas.map((e) => e.cnpj)).toEqual(ordem.slice(0, 60))
    const segunda = await buscar(conta, { repetirDe: primeira.resultado.buscaId }, 'todos')
    expect(segunda.resultado.nicho).toBe('salão')
    expect(segunda.resultado.empresas.map((e) => e.cnpj)).toEqual(ordem.slice(60, 120))
    const terceira = await buscar(conta, { repetirDe: segunda.resultado.buscaId }, 'todos')
    expect(terceira.resultado.empresas.map((e) => e.cnpj)).toEqual(ordem.slice(120))
    expect((await todosOsCnpjsVistos(conta.d1, conta.contaId)).length).toBe(130)
  })

  it('tira os CNPJs suprimidos', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    const [a, b] = [empresa(codigo, 3), empresa(codigo, 4)]
    await semearReceita(receita(), { empresas: [a, b] })
    await suprimirCnpj(conta.d1, a.cnpj, 'pedido_de_parar', AGORA)
    const { resultado } = await buscar(conta, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    expect(resultado.empresas.map((e) => e.cnpj)).toEqual([b.cnpj])
    expect(resultado.lidas).toBe(1)
  })

  it('descarta a empresa sem WhatsApp e, com dois números, fica o que tem (o celular, se os dois)', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    const semNenhum = empresa(codigo, 1, { telefone2: fixo() })
    const soFixo = empresa(codigo, 2, { telefone2: fixo() })
    const osDois = empresa(codigo, 3, { telefone1: fixo(), telefone2: celular() })
    await semearReceita(receita(), { empresas: [semNenhum, soFixo, osDois] })
    const comWhatsapp = new Set([soFixo.telefone2!, osDois.telefone1!, osDois.telefone2!])
    const { resultado, chamadas } = await buscar(
      conta,
      { nicho: 'salão', filtros: filtros(codigo) },
      comWhatsapp,
    )
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0]).toHaveLength(6)
    expect(resultado.lidas).toBe(3)
    expect(resultado.descartadasSemWhatsapp).toBe(1)
    expect(resultado.empresas.map((e) => [e.cnpj, e.telefone, e.whatsapp])).toEqual([
      [soFixo.cnpj, soFixo.telefone2, 'confirmado'],
      [osDois.cnpj, osDois.telefone2, 'confirmado'],
    ])
    // A descartada não vira lead, mas fica como vista (não volta na próxima busca).
    expect(
      await daConta(conta.d1, conta.contaId).selecionar(leads, eq(leads.cnpj, semNenhum.cnpj)),
    ).toEqual([])
    expect(await todosOsCnpjsVistos(conta.d1, conta.contaId)).toContain(semNenhum.cnpj)
  })

  it('tira bloqueados, reservados por outra conta e números sem WhatsApp no cache, sem consultar', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const outra = await criarContaDeTeste(conta.d1)
    const codigo = await municipio()
    const [bloqueada, reservada, semNoCache, livre] = [1, 2, 3, 4].map((d) => empresa(codigo, d))
    await semearReceita(receita(), { empresas: [bloqueada!, reservada!, semNoCache!, livre!] })
    await repositorioDeBloqueios(conta.d1).bloquear(bloqueada!.telefone1!, 'pedido', null, AGORA)
    await repositorioDeReservas(conta.d1).reservar(reservada!.telefone1!, outra, AGORA)
    await cacheDeVerificacao(conta.d1).gravar(
      [{ telefone: semNoCache!.telefone1!, temWhatsapp: false, jid: null }],
      AGORA,
    )
    const { resultado, chamadas } = await buscar(
      conta,
      { nicho: 'salão', filtros: filtros(codigo) },
      'todos',
    )
    expect(resultado.empresas.map((e) => e.cnpj)).toEqual([livre!.cnpj])
    expect(chamadas).toEqual([[livre!.telefone1]])
  })

  it('a verificação que falha deixa as empresas como não confirmadas', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    await semearReceita(receita(), { empresas: [empresa(codigo, 1), empresa(codigo, 2)] })
    const { resultado } = await buscar(
      conta,
      { nicho: 'salão', filtros: filtros(codigo) },
      'todos',
      { falhar: true },
    )
    expect(resultado.verificacao).toBe('falhou')
    expect(resultado.empresas.map((e) => e.whatsapp)).toEqual(['nao_confirmado', 'nao_confirmado'])
    expect(resultado.contouNaCota).toBe(true)
  })

  it('dez números ou mais e nenhum com WhatsApp é anomalia: nada vai ao cache', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    const todas = Array.from({ length: 10 }, (_, i) => empresa(codigo, i + 1))
    await semearReceita(receita(), { empresas: todas })
    const { resultado } = await buscar(
      conta,
      { nicho: 'salão', filtros: filtros(codigo) },
      new Set(),
    )
    expect(resultado.verificacao).toBe('anomalia')
    expect(resultado.empresas).toHaveLength(10)
    expect(resultado.empresas.every((e) => e.whatsapp === 'nao_confirmado')).toBe(true)
    const guardadas = await cacheDeVerificacao(conta.d1).validas(
      todas.map((e) => e.telefone1!),
      AGORA,
    )
    expect(guardadas.size).toBe(0)
  })

  it('telefone que já é lead da conta: enriquece o lead do Google em vez de duplicar', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    const nova = empresa(codigo, 7, {
      porte: 'mei',
      mei: true,
      razaoSocial: 'JOANA LIMA 12345678900',
    })
    await semearReceita(receita(), { empresas: [nova] })
    await daConta(conta.d1, conta.contaId).inserir(leads, {
      id: 'lead-google',
      lugarId: 'lugar-google',
      nome: 'Studio Joana',
      telefone: nova.telefone1!,
      categoria: 'Salão de beleza',
      whatsapp: 'nao_confirmado',
      criadoEm: AGORA - DIA_MS,
    })
    const { resultado } = await buscar(conta, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    expect(resultado.empresas).toEqual([
      expect.objectContaining({
        leadId: 'lead-google',
        cnpj: nova.cnpj,
        nome: 'Joana Lima (MEI)',
        jaEraLead: true,
        whatsapp: 'confirmado',
      }),
    ])
    const daConta2 = await daConta(conta.d1, conta.contaId).selecionar(
      leads,
      eq(leads.telefone, nova.telefone1!),
    )
    expect(daConta2).toHaveLength(1)
    expect(daConta2[0]).toMatchObject({
      origem: 'google',
      lugarId: 'lugar-google',
      nome: 'Studio Joana',
      categoria: 'Salão de beleza',
      cnpj: nova.cnpj,
      porte: 'mei',
      abertaEm: nova.abertaEm,
      whatsapp: 'confirmado',
    })
  })

  it('cota: a busca vazia não conta; a cheia conta; o limite recusa; o fundador não tem trava', async () => {
    const cliente = await contaPronta({ agora: AGORA, papel: 'cliente' })
    const codigo = await municipio()
    const vazia = await buscar(cliente, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    expect(vazia.resultado).toMatchObject({ empresas: [], lidas: 0, contouNaCota: false })
    expect(vazia.resultado.cota).toEqual({
      usadas: 0,
      limite: COTA_MENSAL_DA_RECEITA,
      ilimitada: false,
    })
    expect(vazia.chamadas).toEqual([])

    await semearReceita(receita(), { empresas: [empresa(codigo, 1)] })
    const cheia = await buscar(cliente, { repetirDe: vazia.resultado.buscaId }, 'todos')
    expect(cheia.resultado.contouNaCota).toBe(true)
    expect(cheia.resultado.cota.usadas).toBe(1)

    // Uma busca que só descarta (sem WhatsApp) também não conta.
    await semearReceita(receita(), { empresas: [empresa(codigo, 2)] })
    const descartada = await buscar(cliente, { repetirDe: vazia.resultado.buscaId }, new Set())
    expect(descartada.resultado).toMatchObject({
      lidas: 1,
      descartadasSemWhatsapp: 1,
      contouNaCota: false,
    })
    expect(descartada.resultado.cota.usadas).toBe(1)

    await encherCota(cliente.d1, cliente.contaId)
    await expect(
      buscar(cliente, { repetirDe: vazia.resultado.buscaId }, 'todos'),
    ).rejects.toMatchObject({ codigo: 'cota_esgotada' })

    const fundador = await contaPronta({ agora: AGORA, papel: 'fundador' })
    await encherCota(fundador.d1, fundador.contaId)
    await semearReceita(receita(), { empresas: [empresa(codigo, 3)] })
    const semTrava = await buscar(fundador, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    expect(semTrava.resultado.cota).toMatchObject({
      ilimitada: true,
      usadas: COTA_MENSAL_DA_RECEITA + 1,
    })
  })

  it('a busca da Receita não mexe na cota do Google (chamadas ao Maps)', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    await semearReceita(receita(), { empresas: [empresa(codigo, 1)] })
    const { resultado } = await buscar(conta, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    const busca = await daConta(conta.d1, conta.contaId).primeiro(
      buscas,
      eq(buscas.id, resultado.buscaId),
    )
    expect(busca?.chamadasAoMaps).toBe(0)
  })

  it('recusa filtros inválidos, busca de outra conta e conta sem conexão', async () => {
    const conta = await contaPronta({ agora: AGORA })
    const codigo = await municipio()
    await expect(
      buscar(
        conta,
        {
          nicho: 'salão',
          filtros: filtros(codigo, { cnaes: ['1', '2', '3', '4', '5', '6', '7'] }),
        },
        'todos',
      ),
    ).rejects.toMatchObject({ codigo: 'filtros_invalidos' })
    await expect(
      buscar(conta, { nicho: 'salão', filtros: filtros(codigo, { portes: [] }) }, 'todos'),
    ).rejects.toMatchObject({ codigo: 'filtros_invalidos' })
    await expect(
      buscar(conta, { nicho: 'salão', filtros: filtros(codigo, { cnaes: ['1234567'] }) }, 'todos'),
    ).rejects.toMatchObject({ codigo: 'filtros_invalidos' })
    await expect(
      buscar(conta, { nicho: 'salão', filtros: filtros('99999') }, 'todos'),
    ).rejects.toMatchObject({ codigo: 'filtros_invalidos' })

    const outra = await contaPronta({ agora: AGORA })
    const { resultado } = await buscar(outra, { nicho: 'salão', filtros: filtros(codigo) }, 'todos')
    await expect(buscar(conta, { repetirDe: resultado.buscaId }, 'todos')).rejects.toBeInstanceOf(
      ErroDaBuscaDaReceita,
    )
    await expect(
      buscar(
        { ...conta, instancia: null as unknown as string },
        { nicho: 'salão', filtros: filtros(codigo) },
        'todos',
      ),
    ).rejects.toMatchObject({ codigo: 'sem_conexao' })
  })
})

describe('nome exibido', () => {
  it('fantasia; sem ela, a razão social limpa; MEI sem fantasia com a marca', () => {
    expect(nomeExibido({ nomeFantasia: 'BELEZA PURA', razaoSocial: 'X', mei: false })).toBe(
      'Beleza Pura',
    )
    expect(
      nomeExibido({ nomeFantasia: null, razaoSocial: 'MARIA DA SILVA 123.456.789-00', mei: true }),
    ).toBe('Maria da Silva (MEI)')
    expect(
      nomeExibido({
        nomeFantasia: '  ',
        razaoSocial: '12.345.678 JOAO DOS SANTOS LTDA',
        mei: false,
      }),
    ).toBe('Joao dos Santos LTDA')
  })
})
