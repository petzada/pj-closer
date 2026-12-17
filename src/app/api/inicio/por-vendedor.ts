// O Início do vendedor atual (seção 16). Na conta de um vendedor só, é o Início de sempre, com tudo
// da conta. Com mais de um, os números, as campanhas, o ritmo e o número são do vendedor da pílula,
// e o ouro continua somando quem espera em todos.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import type { Vendedor } from '@shared/db/repos/vendedores/vendedores'
import type { Periodo } from '@/app/(app)/inicio/regras'
import { variosVendedores, vendedoresDaTela } from '@/lib/vendedores-da-tela'
import { carregarInicio, type DadosDoInicio } from './dados'
import { fontesDaConta, type FontesDoInicio } from './fontes'

export async function carregarInicioDoVendedor(
  d1: D1Database,
  contaId: IdConta,
  /** Já conferido contra a conta da sessão (`vendedor-atual`). */
  vendedor: Pick<Vendedor, 'id' | 'nome'>,
  periodo: Periodo,
): Promise<{ dados: DadosDoInicio; fontes: FontesDoInicio; varios: boolean }> {
  const vendedores = await vendedoresDaTela(d1, contaId)
  if (!variosVendedores(vendedores)) {
    const fontes = fontesDaConta(d1, contaId)
    return { dados: await carregarInicio(fontes, periodo), fontes, varios: false }
  }
  const fontes = fontesDaConta(d1, contaId, vendedor.id)
  const dados = await carregarInicio(fontes, periodo, Date.now(), {
    vendedor: { id: vendedor.id, nome: vendedor.nome },
    nomes: new Map(vendedores.map((v) => [v.id, v.nome])),
  })
  return { dados, fontes, varios: true }
}
