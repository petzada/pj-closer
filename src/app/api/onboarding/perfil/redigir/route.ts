// POST /api/onboarding/perfil/redigir: a IA escreve o perfil de oferta a partir das respostas.
// Não grava nada: o texto só vale depois que o usuário revisa e confirma (PUT /perfil).
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../_lib/dependencias'
import { redigirTextoDoPerfil } from '../../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  redigirTextoDoPerfil(requisicao, dependenciasDaSessao(sessao)),
)
