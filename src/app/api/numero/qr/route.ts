// GET /api/numero/qr: o QR code da vez para conectar o número.
// O vendedor sai de `?vendedor=` (ou do cookie do seletor), conferido contra a conta da sessão.
import { comPagante } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { obterQr } from '../_lib/tratadores'

export const GET = comPagante(async (requisicao, sessao) =>
  obterQr(requisicao, await dependenciasDoVendedor(requisicao, sessao)),
)
