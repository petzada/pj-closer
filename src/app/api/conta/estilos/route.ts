// PUT /api/conta/estilos: troca os estilos de abordagem da conta.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { salvarEstilos } from '../_lib/tratadores'

export const PUT = comContaPronta((requisicao, sessao) =>
  salvarEstilos(requisicao, dependenciasDaSessao(sessao)),
)
