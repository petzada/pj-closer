// GET /api/conta/medidor: o medidor "O que seu vendedor sabe" (itens preenchidos de um total e o
// próximo a completar), para o painel e a Conta. Vendedor: `?vendedor=` ou o cookie do seletor,
// conferido contra a conta da sessão.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { lerMedidor } from '../_lib/ensino'

export const GET = comGestor(async (requisicao, sessao) =>
  lerMedidor(await dependenciasDoVendedor(requisicao, sessao)),
)
