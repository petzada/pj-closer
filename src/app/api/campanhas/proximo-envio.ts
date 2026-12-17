// Campanhas da tela com a próxima mensagem de cada uma (tema 6, item 3). As telas do servidor
// também podem chamar `campanhasComProximoEnvio` direto, como chamam `campanhasNaTela`. Leva também
// a origem de cada campanha (busca ou planilha importada, tema 7, item 2).
import type { D1Database } from '@cloudflare/workers-types'
import type { OrigemDaCampanha, ProximoEnvio } from '@shared/contratos/campanha'
import type { IdConta } from '@shared/contratos/conta'
import { idVendedor, type IdVendedor } from '@shared/contratos/vendedor'
import { vendedoresDaConta } from '@shared/db/repos/adicionais/vigor'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { proximosEnviosDasCampanhas } from '@shared/db/repos/campanhas/proximo-envio'
import { campanhaNaTela } from '../busca/servico'
import type { CampanhaNaTela } from '../busca/tipos'

/** Campanha da lista com a hora estimada da próxima mensagem e o motivo da espera. */
export interface CampanhaComProximoEnvio extends CampanhaNaTela {
  proximoEnvio: ProximoEnvio
  /**
   * De onde vieram as empresas (melhorias do feedback, tema 7, item 2): `planilha` vai para a aba
   * de listas importadas; `busca`, para a de sempre.
   */
  origem: OrigemDaCampanha
}

const SEM_PREVISAO: ProximoEnvio = { estimadoEm: null, motivo: null }

export async function campanhasComProximoEnvio(
  d1: D1Database,
  contaId: IdConta,
  vendedorId?: IdVendedor,
  agora = Date.now(),
): Promise<CampanhaComProximoEnvio[]> {
  const [campanhas, vendedores] = await Promise.all([
    repositorioDeCampanhas(d1, contaId).listar({ vendedorId }),
    vendedoresDaConta(d1, contaId),
  ])
  const lista = campanhas.map((campanha) => ({
    ...campanhaNaTela(campanha, vendedores),
    origem: campanha.origem,
  }))
  const estimativas = await proximosEnviosDasCampanhas(
    d1,
    contaId,
    lista.map((c) => ({
      id: c.id,
      vendedorId: idVendedor(c.vendedor.id),
      estado: c.estado,
      emFoco: c.emFoco,
      naFila: c.andamento.naFila,
    })),
    agora,
  )
  return lista.map((c) => ({ ...c, proximoEnvio: estimativas.get(c.id) ?? SEM_PREVISAO }))
}
