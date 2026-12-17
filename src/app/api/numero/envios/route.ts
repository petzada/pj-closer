// POST /api/numero/envios: pausa manual dos envios e a volta dela.
// O vendedor sai de `?vendedor=` (ou do cookie do seletor), conferido contra a conta da sessão.
import { comPagante } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { pausarOuRetomarEnvios } from '../_lib/tratadores'

export const POST = comPagante(async (requisicao, sessao) =>
  pausarOuRetomarEnvios(requisicao, await dependenciasDoVendedor(requisicao, sessao)),
)
