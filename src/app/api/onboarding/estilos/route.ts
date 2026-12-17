// PUT /api/onboarding/estilos: grava o preço "a partir de" e os estilos de abordagem.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { salvarEstilosEPreco } from '../_lib/tratadores'

export const PUT = comConta((requisicao, sessao) =>
  salvarEstilosEPreco(requisicao, dependenciasDaSessao(sessao)),
)
