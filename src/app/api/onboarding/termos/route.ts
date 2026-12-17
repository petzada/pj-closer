// POST /api/onboarding/termos: grava o aceite dos termos de uso e da política de privacidade em
// vigor. Serve ao primeiro passo do onboarding e ao novo aceite quando a versão dos textos muda.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { aceitarTermos } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  aceitarTermos(requisicao, dependenciasDaSessao(sessao)),
)
