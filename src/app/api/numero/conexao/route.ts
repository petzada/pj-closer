// POST /api/numero/conexao: cria a conexão, prepara a reconexão ou troca de número.
// O vendedor sai de `?vendedor=` (ou do cookie do seletor), conferido contra a conta da sessão.
import { comPagante } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../onboarding/_lib/dependencias'
import { prepararConexao } from '../_lib/tratadores'

export const POST = comPagante(async (requisicao, sessao) =>
  prepararConexao(requisicao, await dependenciasDoVendedor(requisicao, sessao)),
)
