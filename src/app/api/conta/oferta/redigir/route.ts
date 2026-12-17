// POST /api/conta/oferta/redigir: a IA escreve o texto do perfil com as respostas da tela.
// Não grava nada: o texto só vale depois que o usuário salva (PUT /api/conta/oferta).
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../../onboarding/_lib/dependencias'
import { redigirOferta } from '../../_lib/tratadores'

export const POST = comContaPronta((requisicao, sessao) =>
  redigirOferta(requisicao, dependenciasDaSessao(sessao)),
)
