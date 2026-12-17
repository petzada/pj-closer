// Cota de busca na rota (T43): esgotada, a busca é recusada antes de chamar o Google.
import type { D1Database } from '@cloudflare/workers-types'
import { env } from 'cloudflare:workers'
import { sql } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import {
  CHAMADAS_POR_MES,
  CHAMADAS_POR_MES_ANTIGAS,
  CORTE_DA_COTA_ANTIGA,
  mesDaCota,
} from '@shared/cotas/busca'
import { DIAS_DE_ESTOQUE } from '@shared/cotas/estoque'
import { daConta } from '@shared/db/dono'
import { assinaturas, buscas, contas, pagamentos } from '@shared/db/esquema'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { assinar, contaPronta, criarLeads } from '@shared/db/repos/campanhas/testes/apoio'
import { semearReceita } from '@shared/db/repos/receita/testes/semear'
import { fetchSimulado, provedorSimulado, respostaDoMaps } from '@shared/places/testes/dubles'
import { fazerBusca, listarBuscasAnteriores } from './tratadores'
import type { BuscaNaTela, BuscasAnterioresNaTela, ErroDaApi } from './tipos'

// Município próprio deste arquivo, no banco da Receita em memória.
const MUNICIPIO = '72001'
beforeAll(async () => {
  await semearReceita(env.RECEITA, {
    municipios: [
      { codigo: MUNICIPIO, nome: 'Santo André', uf: 'SP', nomeNormalizado: 'santo andre' },
    ],
  })
})

function pedido(): Request {
  return new Request('https://pj-closer.teste/api/busca', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nicho: 'barbearia', municipio: MUNICIPIO }),
  })
}

function simulados() {
  const maps = fetchSimulado(respostaDoMaps([{ id: 'c-1', nome: 'Barbearia' }]))
  const whatsapp = provedorSimulado(new Set())
  return {
    maps,
    deps: {
      provedor: whatsapp.provedor,
      receita: env.RECEITA,
      chaveDoMaps: 'chave-de-teste',
      fetch: maps.fetch,
    },
  }
}

async function gastar(d1: D1Database, contaId: IdConta, chamadas: number) {
  await daConta(d1, contaId).inserir(buscas, {
    id: crypto.randomUUID(),
    nicho: 'padaria',
    cidade: 'Mauá',
    chamadasAoMaps: chamadas,
    criadoEm: Date.now(),
  })
}

describe('cota de busca na rota', () => {
  it('conta só as chamadas ao Google: as buscas da Receita (0 chamadas) não gastam esta cota', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await gastar(d1, contaId, CHAMADAS_POR_MES - 1)
    for (let i = 0; i < 20; i += 1) {
      await daConta(d1, contaId).inserir(buscas, {
        id: crypto.randomUUID(),
        nicho: 'estética',
        cidade: 'Mauá',
        fonte: 'receita',
        chamadasAoMaps: 0,
        criadoEm: Date.now(),
      })
    }
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(maps.chamadas).toHaveLength(1)
    const corpo = (await resposta.json()) as BuscaNaTela
    expect(corpo.cota).toMatchObject({ usadas: CHAMADAS_POR_MES, nivel: 'esgotada' })
  })

  it('esgotada: recusa sem chamar o Google, dizendo quando renova', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await gastar(d1, contaId, CHAMADAS_POR_MES)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(429)
    const corpo = (await resposta.json()) as ErroDaApi
    expect(corpo.codigo).toBe('cota_esgotada')
    expect(corpo.erro).toContain('A cota renova em 1º de')
    expect(corpo.erro).toContain('continuam disponíveis')
    expect(maps.chamadas).toHaveLength(0)
  })

  it('com cota, busca e devolve o uso do mês atualizado', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await gastar(d1, contaId, CHAMADAS_POR_MES * 0.8)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    const corpo = (await resposta.json()) as BuscaNaTela
    expect(maps.chamadas).toHaveLength(1)
    expect(corpo.cota).toMatchObject({
      nivel: 'aviso',
      usadas: CHAMADAS_POR_MES * 0.8 + 1,
      podeBuscar: true,
    })
  })

  it('pedidos simultâneos não passam do teto: só um chega ao Google', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await gastar(d1, contaId, CHAMADAS_POR_MES - 1)
    const chamadas: string[] = []
    const lento = (async (url: RequestInfo | URL) => {
      chamadas.push(String(url))
      // Segura a resposta: a janela entre a conferência da cota e o registro fica aberta.
      await new Promise((resolver) => setTimeout(resolver, 30))
      return Response.json(respostaDoMaps([{ id: 'c-1', nome: 'Barbearia' }]))
    }) as typeof fetch
    const deps = {
      provedor: provedorSimulado(new Set()).provedor,
      receita: env.RECEITA,
      chaveDoMaps: 'chave-de-teste',
      fetch: lento,
    }

    const respostas = await Promise.all(
      Array.from({ length: 5 }, () => fazerBusca(pedido(), { d1, contaId }, deps)),
    )
    const status = respostas.map((r) => r.status).sort()
    expect(status).toEqual([200, 429, 429, 429, 429])
    expect(chamadas).toHaveLength(1)
    const [uso] = await daConta(d1, contaId).selecionarCampos(
      { total: sql<number>`coalesce(sum(${buscas.chamadasAoMaps}), 0)` },
      buscas,
    )
    expect(Number(uso.total)).toBe(CHAMADAS_POR_MES)
  })

  it('o Google falhou: a reserva volta para a cota', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await gastar(d1, contaId, 10)
    const maps = fetchSimulado({ error: { status: 'INTERNAL' } }, 500)
    const deps = {
      provedor: provedorSimulado(new Set()).provedor,
      receita: env.RECEITA,
      chaveDoMaps: 'chave-de-teste',
      fetch: maps.fetch,
    }

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(502)
    expect(await daConta(d1, contaId).contar(buscas)).toBe(1)
  })

  it('a conta do fundador não tem cota', async () => {
    const { d1, contaId } = await contaPronta()
    await daConta(d1, contaId).atualizar(contas, { papel: 'fundador' })
    await gastar(d1, contaId, CHAMADAS_POR_MES * 2)
    const { deps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(((await resposta.json()) as BuscaNaTela).cota?.nivel).toBe('ilimitada')
  })
})

const DIA = 24 * 60 * 60 * 1000

/** Assinatura com um pagamento confirmado antes de a cota baixar, com o período até `periodoAte`. */
async function assinarAntesDoCorte(d1: D1Database, contaId: IdConta, periodoAte: number) {
  await assinar(d1, contaId)
  const escopo = daConta(d1, contaId)
  const assinatura = await escopo.primeiro(assinaturas)
  const pagoEm = CORTE_DA_COTA_ANTIGA - DIA
  await escopo.inserir(pagamentos, {
    id: crypto.randomUUID(),
    assinaturaId: assinatura!.id,
    provedor: 'abacatepay',
    meio: 'cartao',
    idNoProvedor: crypto.randomUUID(),
    valorCentavos: 14_700,
    estado: 'pago',
    periodoDe: pagoEm,
    periodoAte,
    pagoEm,
    criadoEm: pagoEm,
    atualizadoEm: pagoEm,
  })
}

describe('cota antiga de quem já era assinante', () => {
  it('período pago em curso: com 300 chamadas usadas a busca passa, na conferência e na reserva', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await assinarAntesDoCorte(d1, contaId, Date.now() + 10 * DIA)
    await gastar(d1, contaId, CHAMADAS_POR_MES)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(maps.chamadas).toHaveLength(1)
    expect(((await resposta.json()) as BuscaNaTela).cota).toMatchObject({
      nivel: 'livre',
      usadas: CHAMADAS_POR_MES + 1,
      limite: CHAMADAS_POR_MES_ANTIGAS,
      podeBuscar: true,
    })
  })

  it('período pago em curso: a reserva segura no teto antigo', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await assinarAntesDoCorte(d1, contaId, Date.now() + 10 * DIA)
    await gastar(d1, contaId, CHAMADAS_POR_MES_ANTIGAS)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(429)
    expect(maps.chamadas).toHaveLength(0)
  })

  it('período pago que acabou neste mês: a cota antiga segue até o dia 1º, na conferência e na reserva', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    // Um milissegundo depois do início do mês: já acabou, mas alcançou o mês da cota.
    await assinarAntesDoCorte(d1, contaId, mesDaCota(Date.now()).inicio + 1)
    await gastar(d1, contaId, 400)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(maps.chamadas).toHaveLength(1)
    expect(((await resposta.json()) as BuscaNaTela).cota).toMatchObject({
      usadas: 401,
      limite: CHAMADAS_POR_MES_ANTIGAS,
      podeBuscar: true,
    })
  })

  it('período pago que acabou antes deste mês: volta para 300 e a busca é recusada', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await assinarAntesDoCorte(d1, contaId, mesDaCota(Date.now()).inicio)
    await gastar(d1, contaId, CHAMADAS_POR_MES)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(429)
    expect(((await resposta.json()) as ErroDaApi).codigo).toBe('cota_esgotada')
    expect(maps.chamadas).toHaveLength(0)
  })

  it('pagamento reembolsado não dá a cota antiga', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await assinarAntesDoCorte(d1, contaId, Date.now() + 10 * DIA)
    await daConta(d1, contaId).atualizar(pagamentos, { estado: 'reembolsado' })
    await gastar(d1, contaId, CHAMADAS_POR_MES)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(429)
    expect(maps.chamadas).toHaveLength(0)
  })
})

/** Põe `quantos` leads na fila de abordagem de uma campanha ativa. */
// Fase 1 da rampa: a busca trava com três dias de envio na fila.
const RITMO = 30
const LIMITE_DO_ESTOQUE = RITMO * DIAS_DE_ESTOQUE

async function encherFila(d1: D1Database, contaId: IdConta, quantos: number) {
  const leads = await criarLeads(d1, contaId, quantos)
  await repositorioDeCampanhas(d1, contaId).criar(
    { nome: 'Salões em Campinas', estilo: 'consultivo', leadIds: leads.map((l) => l.id) },
    Date.now(),
  )
}

describe('estoque de leads na rota', () => {
  it('fila com três dias de envio: recusa sem chamar o Google e explica', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await encherFila(d1, contaId, LIMITE_DO_ESTOQUE)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(409)
    const corpo = (await resposta.json()) as ErroDaApi
    expect(corpo.codigo).toBe('estoque_cheio')
    expect(corpo.erro).toContain(`${LIMITE_DO_ESTOQUE} empresas esperando a vez`)
    expect(maps.chamadas).toHaveLength(0)
    expect(await daConta(d1, contaId).contar(buscas)).toBe(1)
  })

  it('abaixo de três dias de envio, a busca segue', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await encherFila(d1, contaId, LIMITE_DO_ESTOQUE - 1)
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(maps.chamadas).toHaveLength(1)
  })

  it('a lista de buscas anteriores traz o estoque para a tela', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await encherFila(d1, contaId, LIMITE_DO_ESTOQUE + 1)

    const corpo = (await (
      await listarBuscasAnteriores({ d1, contaId })
    ).json()) as BuscasAnterioresNaTela
    expect(corpo.estoque).toEqual({
      travada: true,
      naFila: LIMITE_DO_ESTOQUE + 1,
      emBuscas: 0,
      total: LIMITE_DO_ESTOQUE + 1,
      ritmo: RITMO,
      dias: Math.ceil((LIMITE_DO_ESTOQUE + 1) / RITMO),
      limite: LIMITE_DO_ESTOQUE,
    })
  })

  it('buscar sem pôr em campanha também trava: as empresas livres das buscas contam', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await encherFila(d1, contaId, RITMO)
    await criarLeads(d1, contaId, LIMITE_DO_ESTOQUE - RITMO, { prefixo: 'Barbearia' })
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(409)
    expect(((await resposta.json()) as ErroDaApi).erro).toContain(
      `${LIMITE_DO_ESTOQUE} empresas esperando a vez: ${RITMO} nas campanhas e ${LIMITE_DO_ESTOQUE - RITMO} em buscas`,
    )
    expect(maps.chamadas).toHaveLength(0)
  })

  it('arquivar a campanha abre a busca, e as empresas seguem nas buscas anteriores', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await encherFila(d1, contaId, LIMITE_DO_ESTOQUE)
    const campanhas = repositorioDeCampanhas(d1, contaId)
    const [campanha] = await campanhas.listar()
    await campanhas.arquivar(campanha.id, Date.now())

    // As empresas reaparecem nas buscas anteriores, para o usuário pôr em outra campanha.
    const lista = await listarBuscasAnteriores({ d1, contaId })
    const anteriores = (await lista.json()) as BuscasAnterioresNaTela
    expect(anteriores.estoque).toMatchObject({ travada: false, naFila: 0, emBuscas: 0 })
    expect(anteriores.buscas).toHaveLength(1)

    const { deps, maps } = simulados()
    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(maps.chamadas).toHaveLength(1)
  })

  it('buscas de mais de 7 dias não entram no estoque', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente' })
    await criarLeads(d1, contaId, LIMITE_DO_ESTOQUE)
    await daConta(d1, contaId).atualizar(buscas, { criadoEm: Date.now() - 8 * 24 * 60 * 60 * 1000 })
    const { deps, maps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
    expect(maps.chamadas).toHaveLength(1)
  })

  it('a conta do fundador não trava pelo estoque', async () => {
    const { d1, contaId } = await contaPronta()
    await encherFila(d1, contaId, LIMITE_DO_ESTOQUE + 10)
    const { deps } = simulados()

    const resposta = await fazerBusca(pedido(), { d1, contaId }, deps)
    expect(resposta.status).toBe(200)
  })
})
