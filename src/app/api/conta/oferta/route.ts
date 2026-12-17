// PUT /api/conta/oferta: grava as respostas sobre a oferta e o texto do perfil, juntos.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { salvarOferta } from '../_lib/tratadores'

export const PUT = comContaPronta((requisicao, sessao) =>
  salvarOferta(requisicao, dependenciasDaSessao(sessao)),
)
