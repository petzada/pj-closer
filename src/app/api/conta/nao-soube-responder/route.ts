// GET /api/conta/nao-soube-responder: as perguntas que o vendedor passou por não saber responder,
// abertas, da mais nova para a mais antiga. Vendedor: `?vendedor=` ou o cookie do seletor,
// conferido contra a conta da sessão.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { listarNaoSoubeResponder } from '../_lib/ensino'

export const GET = comContaPronta(async (requisicao, sessao) =>
  listarNaoSoubeResponder(await dependenciasDoVendedor(requisicao, sessao)),
)
