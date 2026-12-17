// O que `GET /api/exportacao` faz, sem saber de sessão nem de HTTP: valida o filtro, confere o
// vendedor contra a conta e monta o `.csv` (tema 7, item 9). Assim o teste roda com o banco em
// memória.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import { FUSO_DO_PRODUTO, type IdConta } from '@shared/contratos/conta'
import { ESTAGIOS_DO_FUNIL } from '@shared/contratos/funil'
import { vendedoresDaConta } from '@shared/db/repos/adicionais/vigor'
import { montarCsv } from '@shared/db/repos/exportacao/csv'
import { repositorioDeExportacao } from '@shared/db/repos/exportacao/exportacao'

const filtroDoPedido = z.object({
  estagio: z.enum(ESTAGIOS_DO_FUNIL).optional(),
  precisa: z.enum(['1']).optional(),
  /** Só as conversas deste vendedor (conferido contra a conta). Ausente: todos. */
  vendedor: z.string().min(1).max(64).optional(),
})

export type ResultadoDaExportacao =
  | { status: 200; arquivo: string; nome: string; linhas: number; cortada: boolean }
  | { status: 400; erro: string }

const DIA = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_DO_PRODUTO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export async function exportarFunilEConversas(
  d1: D1Database,
  contaId: IdConta,
  parametros: Record<string, string | undefined>,
  agora: number,
): Promise<ResultadoDaExportacao> {
  const filtro = filtroDoPedido.safeParse(parametros)
  if (!filtro.success)
    return { status: 400, erro: 'Não entendemos o pedido. Atualize a página e tente de novo.' }
  const { estagio, precisa, vendedor } = filtro.data

  // O vendedor vem do endereço: só vale se for desta conta. Desconhecido: sem filtro, como na
  // caixa de entrada.
  const doFiltro = vendedor
    ? (await vendedoresDaConta(d1, contaId)).find((v) => v.id === vendedor)
    : undefined

  const { linhas, cortada } = await repositorioDeExportacao(d1, contaId).linhas({
    estagio,
    precisaDoUsuario: precisa ? true : undefined,
    vendedorId: doFiltro?.id,
  })
  return {
    status: 200,
    arquivo: montarCsv(linhas),
    nome: `pj-closer-conversas-${DIA.format(new Date(agora))}.csv`,
    linhas: linhas.length,
    cortada,
  }
}
