// GET /api/numero: estado da conexão, rampa de envios e pausa.
// O vendedor sai de `?vendedor=` (ou do cookie do seletor), conferido contra a conta da sessão.
import { comPagante } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../onboarding/_lib/dependencias'
import { obterSituacao } from './_lib/tratadores'

export const GET = comPagante(async (requisicao, sessao) =>
  obterSituacao(requisicao, await dependenciasDoVendedor(requisicao, sessao)),
)
