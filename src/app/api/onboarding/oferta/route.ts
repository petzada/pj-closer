// PUT /api/onboarding/oferta: "o que você vende", no começo em conversa. Grava a oferta e o resto
// do perfil com os padrões (trilha, nome, texto, estilo), para a conta poder concluir.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { salvarOfertaDoComeco } from '../_lib/tratadores'

export const PUT = comConta((requisicao, sessao) =>
  salvarOfertaDoComeco(requisicao, dependenciasDaSessao(sessao)),
)
