// Nome do vendedor nos avisos (decisões, seção 16): passagem, queda, banimento, proteção e
// comemoração dizem de qual vendedor é. Com um vendedor só na conta, o aviso fica como sempre foi
// (sem nome): quem tem um vendedor não precisa saber que existe mais de um.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import type { IdVendedor } from '../contratos/vendedor'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'

/** O nome do vendedor para o aviso, ou `null` quando a conta só tem ele (ou ele não existe). */
export async function nomeDoVendedorNoAviso(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
): Promise<string | null> {
  const vendedores = (await repositorioDeVendedores(d1, contaId).listar()).filter(
    (v) => v.apagadoEm === null,
  )
  if (vendedores.length < 2) return null
  return vendedores.find((v) => v.id === vendedorId)?.nome ?? null
}

/** Põe o nome do vendedor na frente do texto do aviso, quando há nome. */
export function comNomeDoVendedor(texto: string, nome: string | null): string {
  return nome ? `*${nome}*\n${texto}` : texto
}
