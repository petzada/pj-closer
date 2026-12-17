// POST /api/onboarding/concluir: marca o onboarding como concluído, se nenhum passo ficou para trás.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { concluirOnboarding } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  concluirOnboarding(requisicao, dependenciasDaSessao(sessao)),
)
