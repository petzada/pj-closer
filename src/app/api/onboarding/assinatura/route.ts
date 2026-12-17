// GET /api/onboarding/assinatura: a oferta do passo de assinatura.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { ofertaNoOnboarding } from '../_lib/tratadores'

export const GET = comConta((_requisicao, sessao) =>
  ofertaNoOnboarding(dependenciasDaSessao(sessao)),
)
