// POST /api/numero/ritmo: o ritmo de envio escolhido pelo usuário (decisão do fundador, 08/12/2026).
// O vendedor sai de `?vendedor=` (ou do cookie do seletor), conferido contra a conta da sessão.
import { comPagante } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { definirRitmoDeEnvio } from '../_lib/tratadores'

export const POST = comPagante(async (requisicao, sessao) =>
  definirRitmoDeEnvio(requisicao, await dependenciasDoVendedor(requisicao, sessao)),
)
