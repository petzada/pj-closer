// POST /api/onboarding/previa: busca curta no Google e primeira mensagem, antes do pagamento.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { fazerPrevia } from '../_lib/previa-servidor'

export const POST = comConta((requisicao, sessao) =>
  fazerPrevia(requisicao, dependenciasDaSessao(sessao)),
)
