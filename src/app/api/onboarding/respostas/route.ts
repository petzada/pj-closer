// PUT /api/onboarding/respostas: grava uma ou mais respostas das perguntas fixas.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { salvarRespostas } from '../_lib/tratadores'

export const PUT = comConta((requisicao, sessao) =>
  salvarRespostas(requisicao, dependenciasDaSessao(sessao)),
)
