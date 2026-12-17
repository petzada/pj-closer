// Prévia do onboarding pela Receita: D1 principal e da Receita em memória. Nada de WhatsApp, IA ou
// serviço real: a prévia só lê a base e grava leads.
import type { D1Database } from '@cloudflare/workers-types'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../contratos/conta'
import { DIA_MS } from '../../contratos/tempo'
import { daConta } from '../../db/dono'
import { buscas, leads } from '../../db/esquema'
import { cacheDeVerificacao } from '../../db/repos/leads/verificacoes'
import { suprimirCnpj } from '../../db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../../db/repos/protecao/protecao'
import { todosOsCnpjsVistos } from '../../db/repos/receita/empresas-vistas'
import { semearReceita, type EmpresaSemeada } from '../../db/repos/receita/testes/semear'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../db/testes/isolamento'
import { ErroDaBuscaDaReceita } from './comum'
import { previaDaReceita } from './previa'

const receita = () => env.RECEITA
const AGORA = Date.parse('2026-11-20T15:00:00Z')
const CNAE = '9602502'

// Números e CNPJs próprios deste arquivo: o cache de verificação e as reservas são globais.
let serie = 40_000_000
function celular(): string {
  serie += 1
  return `55119${serie}`
}
function fixo(): string {
  serie += 1
  return `55113${String(serie).slice(1)}`
}
let cnpjs = 0
function cnpj(): string {
  cnpjs += 1
  return String(22_000_000_000_000 + cnpjs)
}
let municipios = 9500
async function municipio(): Promise<string> {
  municipios += 1
  const codigo = String(municipios)
  await semearReceita(receita(), {
    municipios: [
      { codigo, nome: `Cidade ${codigo}`, uf: 'SP', nomeNormalizado: `cidade ${codigo}` },
    ],
    cnaes: [{ codigo: CNAE, descricao: 'Atividades de estética e outros serviços de beleza' }],
  })
  return codigo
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

async function conta(): Promise<{ d1: D1Database; contaId: IdConta }> {
  const d1 = bancoDeTeste()
  return { d1, contaId: await criarContaDeTeste(d1, 'previa') }
}

const prever = (
  { d1, contaId }: { d1: D1Database; contaId: IdConta },
  codigo: string,
  limite = 6,
  cnaes = [CNAE],
) =>
  previaDaReceita(
    { d1, receita: receita(), contaId, agora: AGORA },
    { cnaes, municipio: codigo, limite },
  )

describe('prévia do onboarding pela Receita', () => {
  it('grava as empresas dos últimos 90 dias como leads da Receita "não confirmado", sem busca nem cota', async () => {
    const codigo = await municipio()
    const mei = empresa(codigo, 10, {
      razaoSocial: 'MARIA DA SILVA 12345678900',
      mei: true,
      porte: 'mei',
      primeiroNomeTitular: 'MARIA',
    })
    const comFantasia = empresa(codigo, 40, { nomeFantasia: 'STUDIO BELA', porte: 'micro' })
    const velha = empresa(codigo, 120)
    await semearReceita(receita(), { empresas: [mei, comFantasia, velha] })
    const c = await conta()

    const resultado = await prever(c, codigo)
    expect(resultado.cidade).toMatchObject({ codigo, uf: 'SP' })
    expect(resultado.atividades).toEqual([
      { cnae: CNAE, descricao: 'Atividades de estética e outros serviços de beleza' },
    ])
    expect(resultado.empresas.map((e) => e.cnpj)).toEqual([mei.cnpj, comFantasia.cnpj])
    expect(resultado.empresas.map((e) => e.nome)).toEqual(['Maria da Silva (MEI)', 'Studio Bela'])

    const gravados = await daConta(c.d1, c.contaId).selecionar(leads)
    expect(gravados).toHaveLength(2)
    expect(gravados.find((l) => l.cnpj === mei.cnpj)).toMatchObject({
      origem: 'receita',
      whatsapp: 'nao_confirmado',
      buscaId: null,
      lugarId: `receita:${mei.cnpj}`,
      nome: 'Maria da Silva (MEI)',
      telefone: mei.telefone1,
      categoria: 'Atividades de estética e outros serviços de beleza',
      cidade: `Cidade ${codigo}`,
      porte: 'mei',
      abertaEm: mei.abertaEm,
      primeiroNomeTitular: 'MARIA',
      abordadoEm: null,
    })
    // não gasta cota: nenhuma busca gravada
    expect(await daConta(c.d1, c.contaId).contar(buscas)).toBe(0)
    // a primeira busca de verdade não traz de novo as mesmas empresas
    expect((await todosOsCnpjsVistos(c.d1, c.contaId)).sort()).toEqual(
      [mei.cnpj, comFantasia.cnpj].sort(),
    )
  })

  it('para no limite e prefere o celular quando a empresa tem dois números', async () => {
    const codigo = await municipio()
    const doisNumeros = empresa(codigo, 5, { telefone1: fixo(), telefone2: celular() })
    const outras = Array.from({ length: 8 }, (_, i) => empresa(codigo, 20 + i))
    await semearReceita(receita(), { empresas: [doisNumeros, ...outras] })
    const c = await conta()

    const resultado = await prever(c, codigo, 3)
    expect(resultado.empresas).toHaveLength(3)
    expect(resultado.empresas[0]).toMatchObject({
      cnpj: doisNumeros.cnpj,
      telefone: doisNumeros.telefone2,
    })
    expect(await daConta(c.d1, c.contaId).contar(leads)).toBe(3)
  })

  it('tira CNPJ suprimido, telefone bloqueado, reservado por outra conta e sem WhatsApp no cache', async () => {
    const codigo = await municipio()
    const suprimida = empresa(codigo, 1)
    const bloqueada = empresa(codigo, 2)
    const reservada = empresa(codigo, 3)
    const semZap = empresa(codigo, 4)
    const boa = empresa(codigo, 5)
    await semearReceita(receita(), { empresas: [suprimida, bloqueada, reservada, semZap, boa] })
    const c = await conta()
    const outra = await criarContaDeTeste(c.d1, 'outra')
    await suprimirCnpj(c.d1, suprimida.cnpj, 'pedido_de_parar', AGORA)
    await repositorioDeBloqueios(c.d1).bloquear(bloqueada.telefone1!, 'pedido', outra, AGORA)
    await repositorioDeReservas(c.d1).reservar(reservada.telefone1!, outra, AGORA)
    await cacheDeVerificacao(c.d1).gravar(
      [{ telefone: semZap.telefone1!, temWhatsapp: false, jid: null }],
      AGORA,
    )

    const resultado = await prever(c, codigo)
    expect(resultado.empresas.map((e) => e.cnpj)).toEqual([boa.cnpj])
  })

  it('CNAE ou município que não existem são recusados sem gravar nada', async () => {
    const codigo = await municipio()
    const c = await conta()
    await expect(prever(c, '99999')).rejects.toBeInstanceOf(ErroDaBuscaDaReceita)
    await expect(prever(c, codigo, 6, ['1111111'])).rejects.toMatchObject({
      codigo: 'filtros_invalidos',
    })
    await expect(prever(c, codigo, 6, [])).rejects.toMatchObject({ codigo: 'filtros_invalidos' })
    expect(await daConta(c.d1, c.contaId).contar(leads)).toBe(0)
  })

  it('cidade sem empresas na janela: lista vazia', async () => {
    const codigo = await municipio()
    const c = await conta()
    expect(await prever(c, codigo)).toMatchObject({ empresas: [], paraAbordar: 0 })
  })

  it('telefone que já é lead da conta continua como estava', async () => {
    const codigo = await municipio()
    const nova = empresa(codigo, 3)
    await semearReceita(receita(), { empresas: [nova] })
    const c = await conta()
    await daConta(c.d1, c.contaId).inserir(leads, {
      id: 'lead-antigo',
      lugarId: 'google-1',
      nome: 'Do Google',
      telefone: nova.telefone1!,
      criadoEm: AGORA - DIA_MS,
    })
    const resultado = await prever(c, codigo)
    expect(resultado.empresas.map((e) => e.leadId)).toEqual(['lead-antigo'])
    expect(
      await daConta(c.d1, c.contaId).primeiro(leads, eq(leads.id, 'lead-antigo')),
    ).toMatchObject({ origem: 'google', cnpj: null })
  })
})

testarIsolamento<{ codigo: string }>('prévia do onboarding pela Receita', {
  async semear(d1, contaA) {
    const codigo = await municipio()
    await semearReceita(receita(), { empresas: [empresa(codigo, 2)] })
    await previaDaReceita(
      { d1, receita: receita(), contaId: contaA, agora: AGORA },
      { cnaes: [CNAE], municipio: codigo, limite: 6 },
    )
    return { codigo }
  },
  tentativas: {
    'ver os leads da prévia de A': async (d1, contaB) =>
      await daConta(d1, contaB).selecionar(leads),
    'ver as empresas que A já viu': (d1, contaB) => todosOsCnpjsVistos(d1, contaB),
  },
})
