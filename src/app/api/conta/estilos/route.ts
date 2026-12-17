// PUT /api/conta/estilos: troca os estilos de abordagem da conta.
import { comGestor } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { salvarEstilos } from '../_lib/tratadores'

export const PUT = comGestor((requisicao, sessao) =>
  salvarEstilos(requisicao, dependenciasDaSessao(sessao)),
)
