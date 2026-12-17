// PUT /api/conta/oferta: grava as respostas sobre a oferta e o texto do perfil, juntos.
import { comGestor } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { salvarOferta } from '../_lib/tratadores'

export const PUT = comGestor((requisicao, sessao) =>
  salvarOferta(requisicao, dependenciasDaSessao(sessao)),
)
