// Quais vendedores da conta estão em vigor agora (seção 16): o principal, enquanto existir, e cada
// adicional ativo com a vaga em vigor (`adicionalEmVigor`). Lê só a conta pedida, pelos
// repositórios (que falam com o banco por `daConta`). A busca, a trava de estoque e as campanhas
// usam esta leitura; quem decide se o vendedor envia é o motor.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import { repositorioDeVendedores, type Vendedor } from '../vendedores/vendedores'
import { adicionalEmVigor, repositorioDeAdicionais, type Adicional } from './adicionais'

/** O vendedor com a vaga dele (o principal não tem). */
export interface VendedorDaConta extends Vendedor {
  adicional: Adicional | null
  /** Ativo e, no adicional, com a vaga em vigor: pode receber empresas e enviar. */
  emVigor: boolean
}

/** O vendedor está em vigor: ativo, não apagado e, se adicional, com a vaga em vigor. */
export function vendedorEmVigor(
  vendedor: Pick<Vendedor, 'papel' | 'estado' | 'apagadoEm'>,
  adicional: Pick<Adicional, 'estado'> | null,
): boolean {
  if (vendedor.estado !== 'ativo' || vendedor.apagadoEm !== null) return false
  if (vendedor.papel === 'principal') return true
  return adicional !== null && adicionalEmVigor(adicional)
}

/** Todos os vendedores da conta (o principal primeiro), com a vaga e se estão em vigor. */
export async function vendedoresDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<VendedorDaConta[]> {
  const [lista, vagas] = await Promise.all([
    repositorioDeVendedores(d1, contaId).listar(),
    repositorioDeAdicionais(d1, contaId).listar(),
  ])
  const porVendedor = new Map<IdVendedor, Adicional>(vagas.map((v) => [v.vendedorId, v]))
  return lista.map((vendedor) => {
    const adicional = porVendedor.get(vendedor.id) ?? null
    return { ...vendedor, adicional, emVigor: vendedorEmVigor(vendedor, adicional) }
  })
}
