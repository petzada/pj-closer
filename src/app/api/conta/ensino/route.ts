// GET e PUT /api/conta/ensino: o que o usuário ensina ao vendedor ("Como eu falo", garantia,
// condições, material para enviar e perguntas frequentes) e o medidor. Vendedor: `?vendedor=` ou o
// cookie do seletor, conferido contra a conta da sessão; sem ele, o principal.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { lerEnsino, salvarEnsino } from '../_lib/ensino'

export const GET = comContaPronta(async (requisicao, sessao) =>
  lerEnsino(await dependenciasDoVendedor(requisicao, sessao)),
)

export const PUT = comContaPronta(async (requisicao, sessao) =>
  salvarEnsino(requisicao, await dependenciasDoVendedor(requisicao, sessao)),
)
