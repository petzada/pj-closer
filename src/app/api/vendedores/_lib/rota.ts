// Monta a rota de um vendedor (`/api/vendedores/<vendedorId>/...`): confere a sessão com a guarda
// pedida, confere o vendedor da URL contra a conta da sessão (`vendedorDaRota`, 404 se não é dela)
// e entrega ao tratador as dependências já com o vendedor.
import type { Vendedor } from '@shared/db/repos/vendedores/vendedores'
import type { comContaPronta, Sessao } from '@/lib/sessao'
import { dependenciasDaSessao, type Dependencias } from '../../onboarding/_lib/dependencias'
import { vendedorDaRota } from './tratadores'

export type RotaDoVendedor = { params: Promise<{ vendedorId: string }> }

type Guarda = typeof comContaPronta

export function doVendedor(
  guarda: Guarda,
  tratar: (requisicao: Request, deps: Dependencias, vendedor: Vendedor) => Promise<Response>,
) {
  return guarda<RotaDoVendedor>(async (requisicao: Request, sessao: Sessao, { params }) => {
    const deps = dependenciasDaSessao(sessao)
    const achado = await vendedorDaRota(deps, (await params).vendedorId)
    if (!achado.ok) return achado.resposta
    return tratar(requisicao, { ...deps, vendedorId: achado.vendedor.id }, achado.vendedor)
  })
}
