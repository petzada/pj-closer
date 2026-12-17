// Os vendedores da conta como as telas de Buscar, Campanhas, Conversas e Início os mostram (seção
// 16): o nome, se está em vigor, se foi removido e como está o número dele. Lido só do banco, pela
// conta da sessão. Com um vendedor só, as telas ficam como sempre foram: quem decide é
// `variosVendedores`. Só no servidor (as rotas de conversas o usam nos testes do runtime dos Workers,
// por isso sem `server-only`).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { vendedoresDaConta } from '@shared/db/repos/adicionais/vigor'
import { repositorioDeEnvio } from '@shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { estadoNaTela } from '@/app/api/numero/_lib/situacao'
import type { EstadoDoNumero } from '@/components/base/indicador-do-numero'

export interface VendedorDaTela {
  id: string
  nome: string
  principal: boolean
  /** Ativo e, no adicional, com a vaga em vigor: recebe empresas e envia. */
  emVigor: boolean
  /** Quando foi removido (as conversas dele ficam só para leitura). `null`: não foi. */
  removidoEm: number | null
  /** O número dele, como na pílula. `null`: ainda sem número. */
  numero: EstadoDoNumero | null
}

/** Todos os vendedores da conta, o principal primeiro, inclusive os removidos. */
export async function vendedoresDaTela(
  d1: D1Database,
  contaId: IdConta,
): Promise<VendedorDaTela[]> {
  const [vendedores, conexoes] = await Promise.all([
    vendedoresDaConta(d1, contaId),
    repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).vivasDaConta(),
  ])
  return Promise.all(
    vendedores.map(async (vendedor) => {
      const conexao = conexoes.find((c) => c.vendedorId === vendedor.id) ?? null
      const estado = estadoNaTela(conexao)
      let numero: EstadoDoNumero | null = null
      if (estado === 'banido') numero = 'bloqueado'
      else if (estado === 'desconectado') numero = 'desconectado'
      else if (estado === 'aguardando_qr') numero = 'conectando'
      else if (estado === 'conectado') {
        const envio = await repositorioDeEnvio(d1, contaId, vendedor.id).obterEstado()
        numero = envio?.pausado ? 'pausado' : 'conectado'
      }
      return {
        id: vendedor.id,
        nome: vendedor.nome,
        principal: vendedor.papel === 'principal',
        emVigor: vendedor.emVigor,
        removidoEm: vendedor.apagadoEm,
        numero,
      }
    }),
  )
}

/** Os vendedores que a conta tem hoje (os removidos ficam só no histórico das conversas). */
export function vendedoresAtuais(vendedores: readonly VendedorDaTela[]): VendedorDaTela[] {
  return vendedores.filter((vendedor) => vendedor.removidoEm === null)
}

/** A conta tem mais de um vendedor hoje: as telas passam a dizer de quem é cada coisa. */
export function variosVendedores(vendedores: readonly VendedorDaTela[]): boolean {
  return vendedoresAtuais(vendedores).length > 1
}
