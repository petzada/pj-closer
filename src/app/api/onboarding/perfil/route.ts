// PUT /api/onboarding/perfil: grava o perfil de oferta revisado pelo usuário.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { salvarPerfil } from '../_lib/tratadores'

export const PUT = comConta((requisicao, sessao) =>
  salvarPerfil(requisicao, dependenciasDaSessao(sessao)),
)
