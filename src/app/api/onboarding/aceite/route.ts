// POST /api/onboarding/aceite: grava o aceite do aviso de risco de banimento.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { aceitarRisco } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  aceitarRisco(requisicao, dependenciasDaSessao(sessao)),
)
