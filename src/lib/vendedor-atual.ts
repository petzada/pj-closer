// Vendedor atual das telas (decisões, seção 16). O vendedor escolhido vem da URL (`?vendedor=`, ou
// o segmento `[vendedorId]` das rotas de `api/vendedores`) ou do cookie `pj_closer_vendedor` (o
// último escolhido no seletor). É dado do pedido, então NUNCA vale sem conferência: o id é sempre
// conferido contra a conta da sessão, pela porta `daConta` (`repositorioDeVendedores`). Id de outra
// conta, apagado ou inválido vira o principal, sem erro (o seletor só mostra os da conta).
//
// O `contaId` continua saindo só da sessão; o vendedor só escolhe DENTRO dela.
import 'server-only'
import { cookies } from 'next/headers'
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import { idVendedor } from '@shared/contratos/vendedor'
import { repositorioDeVendedores, type Vendedor } from '@shared/db/repos/vendedores/vendedores'

/** Cookie com o último vendedor escolhido no seletor. Não é segredo: é conferido a cada pedido. */
export const COOKIE_DO_VENDEDOR = 'pj_closer_vendedor'

/** Parâmetro da URL com o vendedor escolhido. */
export const PARAMETRO_DO_VENDEDOR = 'vendedor'

/** Formato aceito de um id vindo do pedido (o mesmo dos ids gerados pelo PJ Closer e pelo login). */
const FORMATO_DO_ID = /^[A-Za-z0-9_-]{1,64}$/

/**
 * O vendedor da conta com este id, conferido contra a conta da sessão, ou `null`: id ausente, mal
 * formado, de outra conta ou de vendedor já apagado.
 */
export async function vendedorDaConta(
  d1: D1Database,
  contaId: IdConta,
  escolhido: string | null | undefined,
): Promise<Vendedor | null> {
  if (!escolhido || !FORMATO_DO_ID.test(escolhido)) return null
  const vendedor = await repositorioDeVendedores(d1, contaId).obter(idVendedor(escolhido))
  if (!vendedor || vendedor.apagadoEm !== null) return null
  return vendedor
}

/**
 * O vendedor atual: o escolhido, se for desta conta; senão o principal. Lança só se a conta não tem
 * nem o principal (a conta é criada com ele: é dado quebrado, não escolha do usuário).
 */
export async function vendedorAtual(
  d1: D1Database,
  contaId: IdConta,
  escolhido: string | null | undefined,
): Promise<Vendedor> {
  const vendedor = await vendedorDaConta(d1, contaId, escolhido)
  if (vendedor) return vendedor
  const principal = await repositorioDeVendedores(d1, contaId).principal()
  if (!principal) throw new Error('A conta não tem o vendedor principal.')
  return principal
}

/** O id escolhido no pedido de API: `?vendedor=` primeiro, depois o cookie. */
export function vendedorEscolhidoNoPedido(requisicao: Request): string | null {
  const daUrl = new URL(requisicao.url).searchParams.get(PARAMETRO_DO_VENDEDOR)
  if (daUrl) return daUrl
  const cookie = requisicao.headers.get('cookie') ?? ''
  for (const parte of cookie.split(';')) {
    const [nome, ...valor] = parte.trim().split('=')
    if (nome === COOKIE_DO_VENDEDOR) return decodeURIComponent(valor.join('='))
  }
  return null
}

/** O vendedor atual de uma rota de API (URL ou cookie), conferido contra a conta da sessão. */
export function vendedorDoPedido(
  requisicao: Request,
  d1: D1Database,
  contaId: IdConta,
): Promise<Vendedor> {
  return vendedorAtual(d1, contaId, vendedorEscolhidoNoPedido(requisicao))
}

/**
 * O vendedor atual de uma página (o `?vendedor=` que a página recebeu, ou o cookie), conferido
 * contra a conta da sessão.
 */
export async function vendedorDaPagina(
  d1: D1Database,
  contaId: IdConta,
  daUrl?: string | string[] | null,
): Promise<Vendedor> {
  const escolhido =
    (Array.isArray(daUrl) ? daUrl[0] : daUrl) ||
    (await cookies()).get(COOKIE_DO_VENDEDOR)?.value ||
    null
  return vendedorAtual(d1, contaId, escolhido)
}

/** O cookie do seletor vale por um ano; a cada pedido o id é conferido de novo contra a conta. */
const VALIDADE_DO_COOKIE_S = 60 * 60 * 24 * 365

/**
 * Grava o vendedor escolhido no seletor. Só recebe vendedor JÁ conferido contra a conta da sessão
 * (`vendedorDaConta`); só funciona em rota de API ou ação de servidor.
 */
export async function gravarVendedorEscolhido(vendedor: Pick<Vendedor, 'id'>): Promise<void> {
  ;(await cookies()).set(COOKIE_DO_VENDEDOR, vendedor.id, {
    path: '/',
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: VALIDADE_DO_COOKIE_S,
  })
}
