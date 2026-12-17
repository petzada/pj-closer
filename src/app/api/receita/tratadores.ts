// O que cada rota de `/api/receita/**` faz, sem a sessão: recebe a conta e as dependências prontas.
// As rotas (`route.ts`) só ligam a sessão e o ambiente; os testes chamam estas funções direto.
//
// Todas respondem 404 com `{ erro: 'desligada' }` enquanto a chave `receita_ligada` estiver
// desligada (R7.9). Os erros seguem `RespostaDeErroDaReceita`: código do contrato e mensagem pronta.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import type { ModeloDeIA } from '@shared/contratos/ia'
import {
  MAXIMO_DE_CNAES_POR_BUSCA,
  PORTES_DA_RECEITA,
  type EmpresaDaReceita,
  type ErroDaReceita,
  type PedidoDeBuscaDaReceita,
  type PedidoDeContagem,
  type RespostaDaSugestao,
  type RespostaDeErroDaReceita,
  type RespostaDosCnaes,
} from '@shared/contratos/receita'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'
import { buscarCnaes, inicioDaJanela } from '@shared/db/repos/receita/base'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import {
  buscasAnterioresDaReceita,
  empresasDaBuscaDaReceita,
} from '@shared/receita/busca/anteriores'
import { buscarNaReceita } from '@shared/receita/busca/busca'
import { ErroDaBuscaDaReceita, MENSAGENS_DA_RECEITA } from '@shared/receita/busca/comum'
import { contarMercado } from '@shared/receita/busca/contagem'
import { sugerirAtividades } from '@shared/receita/busca/sugestao'
import { z } from 'zod'
import { donosNaTela, instanciaConectada } from '../busca/servico'

export interface ContextoDaReceita {
  /** Banco principal. */
  d1: D1Database
  /** Banco da Receita (`RECEITA`), só leitura. */
  receita: D1Database
  /** Sempre da sessão. */
  contaId: IdConta
}

const STATUS: Record<ErroDaReceita, number> = {
  desligada: 404,
  cota_esgotada: 429,
  trava_de_estoque: 409,
  filtros_invalidos: 400,
  busca_nao_encontrada: 404,
  sem_conexao: 409,
}

const SEM_CACHE = { 'Cache-Control': 'no-store' }

function erro(codigo: ErroDaReceita, mensagem: string): Response {
  const corpo: RespostaDeErroDaReceita = { erro: codigo, mensagem }
  return Response.json(corpo, { status: STATUS[codigo], headers: SEM_CACHE })
}

/**
 * Marca o vendedor dono de cada empresa que tem (seção 16): já abordada por ele, ou o mesmo CNPJ com
 * outro telefone. A tela mostra "Com o vendedor <nome>".
 */
async function comDono(
  d1: D1Database,
  contaId: IdConta,
  empresas: EmpresaDaReceita[],
): Promise<EmpresaDaReceita[]> {
  const donos = await donosNaTela(
    d1,
    contaId,
    empresas.map((empresa) => empresa.leadId),
  )
  return empresas.map((empresa) => ({ ...empresa, comVendedor: donos.get(empresa.leadId) ?? null }))
}

/** Roda a rota só com a chave ligada e transforma `ErroDaBuscaDaReceita` em resposta. */
async function comChave(d1: D1Database, rodar: () => Promise<Response>): Promise<Response> {
  if (!(await receitaLigada(d1))) return erro('desligada', MENSAGENS_DA_RECEITA.desligada)
  try {
    return await rodar()
  } catch (falha) {
    if (falha instanceof ErroDaBuscaDaReceita) return erro(falha.codigo, falha.message)
    throw falha
  }
}

async function lerJson(requisicao: Request): Promise<unknown> {
  try {
    return await requisicao.json()
  } catch {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
}

function objeto(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  return valor as Record<string, unknown>
}

/**
 * `POST /api/receita/sugestao`: até 6 CNAEs com empresas para o nicho. Sem IA ou com falha, lista
 * vazia.
 */
export function sugerir(
  requisicao: Request,
  { d1, receita }: ContextoDaReceita,
  dependencias: { modelo: () => ModeloDeIA | null },
): Promise<Response> {
  return comChave(d1, async () => {
    const corpo = objeto(await lerJson(requisicao))
    const nicho = typeof corpo.nicho === 'string' ? corpo.nicho : ''
    const resposta: RespostaDaSugestao = {
      atividades: await sugerirAtividades({ receita, d1, modelo: dependencias.modelo }, nicho),
    }
    return Response.json(resposta, { headers: SEM_CACHE })
  })
}

/**
 * `GET /api/receita/cnaes?q=<texto>`: até 20 atividades, para a escolha manual. Só as que têm
 * empresa aberta no último ano (uma atividade sem empresas daria uma busca vazia).
 */
export function listarCnaes(
  requisicao: Request,
  { d1, receita }: ContextoDaReceita,
): Promise<Response> {
  return comChave(d1, async () => {
    const q = (new URL(requisicao.url).searchParams.get('q') ?? '').slice(0, 80)
    const resposta: RespostaDosCnaes = {
      atividades: await buscarCnaes(receita, q, 20, {
        comEmpresasDesde: inicioDaJanela(Date.now(), 365),
      }),
    }
    return Response.json(resposta)
  })
}

/**
 * O formato do corpo da contagem, com teto de tamanho (CNAE e município têm até 7 dígitos); os
 * valores (CNAE, município, porte) `contarMercado` confere.
 */
const esquemaDaContagem = z.object({
  cnaes: z.array(z.string().max(7)).max(MAXIMO_DE_CNAES_POR_BUSCA),
  municipio: z.string().max(7).optional(),
  portes: z.array(z.enum(PORTES_DA_RECEITA)).max(PORTES_DA_RECEITA.length).optional(),
})

/** `POST /api/receita/contagem`: o tamanho do mercado nas etapas. Só leitura, sem cota. */
export function contar(requisicao: Request, { d1, receita }: ContextoDaReceita): Promise<Response> {
  return comChave(d1, async () => {
    const lido = esquemaDaContagem.safeParse(await lerJson(requisicao))
    if (!lido.success) {
      throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
    }
    const corpo: PedidoDeContagem = lido.data
    return Response.json(await contarMercado({ d1, receita }, corpo), { headers: SEM_CACHE })
  })
}

/** `POST /api/receita/busca`: a busca de verdade (gasta cota se achar ao menos uma empresa). */
export function buscar(
  requisicao: Request,
  { d1, receita, contaId }: ContextoDaReceita,
  dependencias: { provedor: Pick<ProvedorWhatsApp, 'verificarNumeros'> },
): Promise<Response> {
  return comChave(d1, async () => {
    const corpo = objeto(await lerJson(requisicao))
    const pedido = (
      'repetirDe' in corpo
        ? { repetirDe: corpo.repetirDe }
        : { nicho: corpo.nicho, filtros: corpo.filtros }
    ) as PedidoDeBuscaDaReceita
    // A busca aceita qualquer vendedor conectado (seção 16).
    const instancia = await instanciaConectada(d1, contaId)
    const resposta = await buscarNaReceita(
      { d1, receita, contaId, provedor: dependencias.provedor, instancia },
      pedido,
    )
    const empresas = await comDono(d1, contaId, resposta.empresas)
    return Response.json({ ...resposta, empresas }, { headers: SEM_CACHE })
  })
}

/** `GET /api/receita/buscas`: a cota e as buscas anteriores. */
export function listarBuscas({ d1, receita, contaId }: ContextoDaReceita): Promise<Response> {
  return comChave(d1, async () =>
    Response.json(await buscasAnterioresDaReceita({ d1, receita }, contaId), {
      headers: SEM_CACHE,
    }),
  )
}

/** `GET /api/receita/buscas/<id>`: as empresas livres de uma busca anterior da conta. */
export function empresasDaBusca(
  { d1, receita, contaId }: ContextoDaReceita,
  buscaId: string,
): Promise<Response> {
  return comChave(d1, async () => {
    const resposta = await empresasDaBuscaDaReceita({ d1, receita }, contaId, buscaId)
    if (!resposta) {
      return erro('busca_nao_encontrada', MENSAGENS_DA_RECEITA.busca_nao_encontrada)
    }
    const empresas = await comDono(d1, contaId, resposta.empresas)
    return Response.json({ ...resposta, empresas }, { headers: SEM_CACHE })
  })
}
