// Cancelamento da assinatura por Pix Automático a pedido do usuário: encerra a recorrência na Woovi
// (nenhuma parcela nova é cobrada) e só então registra o cancelamento na assinatura (o acesso segue
// até o fim do período pago). A tela é da T42.
import type { SituacaoDaAssinatura } from '../../assinatura'
import type { IdConta } from '../../contratos/conta'
import { repositorioDeCobrancaDosAdicionais } from '../../db/repos/adicionais/cobranca'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { cancelarRecorrenciaDoAdicional } from './adicional'
import { ErroDaWoovi } from './cliente'
import { exigirWoovi, type DependenciasDoPix } from './dependencias'

export type ResultadoDoCancelamento =
  | { resultado: 'cancelada'; situacao: SituacaoDaAssinatura | 'isenta' | 'sem_assinatura' }
  | { resultado: 'sem_assinatura' }
  /** A assinatura não é por Pix Automático. */
  | { resultado: 'outro_meio' }

export async function cancelarPixAutomatico(
  deps: DependenciasDoPix & { contaId: IdConta; agora: number },
): Promise<ResultadoDoCancelamento> {
  const repo = repositorioDeAssinaturas(deps.d1, deps.contaId)
  const assinatura = await repo.obter()
  if (!assinatura) return { resultado: 'sem_assinatura' }
  if (assinatura.meio !== 'pix_automatico') return { resultado: 'outro_meio' }

  if (assinatura.provedor === 'woovi' && assinatura.idNoProvedor) {
    const woovi = exigirWoovi(deps)
    try {
      await woovi.cancelarRecorrencia(assinatura.idNoProvedor)
    } catch (erro) {
      // Recusa definitiva pode ser "já cancelada": confere antes de desistir. O 429 (limite de
      // pedidos da Woovi) não é recusa: nada mudou lá, e a consulta levaria outro 429.
      if (!(erro instanceof ErroDaWoovi) || erro.incerto || erro.status === 429) throw erro
      const recorrencia = await woovi.obterRecorrencia(assinatura.idNoProvedor)
      const encerrada =
        !recorrencia ||
        recorrencia.status !== 'ACTIVE' ||
        recorrencia.autorizacao === 'CANCELED' ||
        recorrencia.autorizacao === 'REJECTED'
      if (!encerrada) throw erro
    }
  }

  const fato = await repo.registrarCancelamento({ agora: deps.agora, pedidoPeloUsuario: true })
  if (fato.resultado === 'sem_assinatura') return { resultado: 'sem_assinatura' }
  // Os vendedores adicionais são cancelados no mesmo pedido (seção 16).
  const recorrencias = await repositorioDeCobrancaDosAdicionais(
    deps.d1,
    deps.contaId,
  ).cancelarTodosEmCascata(deps.agora)
  for (const id of recorrencias) await cancelarRecorrenciaDoAdicional(deps.woovi, id)
  return { resultado: 'cancelada', situacao: (await repo.resumo(deps.agora)).situacao }
}
