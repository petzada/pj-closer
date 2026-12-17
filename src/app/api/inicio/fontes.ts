// De onde a tela inicial lê: os repositórios da conta, só nas consultas que ela usa. Separado de
// `dados.ts` para os testes trocarem as fontes por simuladas.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '@shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import {
  repositorioDeConversas,
  type RepositorioDeConversas,
} from '@shared/db/repos/conversas/conversas'
import {
  repositorioDePassagens,
  type RepositorioDePassagens,
} from '@shared/db/repos/passagens/passagens'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { repositorioDeReabastecimento } from '@shared/db/repos/reabastecimento/reabastecimento'
import { vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'
import type { Instante } from '@shared/contratos/tempo'
import { estoqueParaOAviso, type EstoqueParaOAviso } from '@shared/cotas/uso'

export interface FontesDoInicio {
  conversas: Pick<RepositorioDeConversas, 'contarMarcos'>
  passagens: Pick<RepositorioDePassagens, 'listarPendentes'>
  campanhas: Pick<ReturnType<typeof repositorioDeCampanhas>, 'listar'>
  envio: Pick<ReturnType<typeof repositorioDeEnvio>, 'obterEstado'>
  conexoes: Pick<ReturnType<typeof repositorioDeConexoes>, 'obterAtiva'>
  vendedores: Pick<ReturnType<typeof repositorioDeVendedores>, 'principal'>
  /** Situação da busca automática (#675). Opcional: só é lida com a fila curta. */
  reabastecimento?: Pick<ReturnType<typeof repositorioDeReabastecimento>, 'situacoes'>
  /** A trava de estoque para o aviso de fila acabando (#675). Também só com a fila curta. */
  estoque?: (agora: Instante) => Promise<EstoqueParaOAviso>
}

/**
 * As fontes do Início de um vendedor da conta (seção 16): os números, as campanhas, o ritmo e o
 * número são dele; quem espera você é da conta inteira (o ouro soma todos). Sem `vendedorId`, o
 * principal, com tudo da conta, como sempre foi na conta de um vendedor só.
 */
export function fontesDaConta(
  d1: D1Database,
  contaId: IdConta,
  vendedorId?: IdVendedor,
): FontesDoInicio {
  const vendedor = vendedorId ?? vendedorPrincipalDa(contaId)
  const conversas = repositorioDeConversas(d1, contaId)
  const campanhas = repositorioDeCampanhas(d1, contaId)
  const vendedores = repositorioDeVendedores(d1, contaId)
  return {
    conversas: { contarMarcos: (desde) => conversas.contarMarcos(desde, vendedorId) },
    passagens: repositorioDePassagens(d1, contaId),
    campanhas: { listar: (opcoes) => campanhas.listar({ ...opcoes, vendedorId }) },
    envio: repositorioDeEnvio(d1, contaId, vendedor),
    conexoes: repositorioDeConexoes(d1, contaId, vendedor),
    // A janela de envio é a do vendedor da tela.
    vendedores: { principal: () => vendedores.obter(vendedor) },
    reabastecimento: repositorioDeReabastecimento(d1, contaId),
    estoque: (agora) => estoqueParaOAviso(d1, contaId, agora),
  }
}
