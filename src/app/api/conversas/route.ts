// GET /api/conversas: caixa de entrada. Parâmetros: `aba` (abordadas | outras), `estagio`,
// `precisa=1`, `antesDe` e `depoisDe` (paginação: horário e id da última conversa da página
// anterior) e `limite`.
import { rotaDeLeitura } from './rota'
import { listarConversas } from './servico'

export const GET = rotaDeLeitura((deps, requisicao) =>
  listarConversas(deps, Object.fromEntries(new URL(requisicao.url).searchParams)),
)
