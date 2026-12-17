// POST /api/conta/oferta/redigir: a IA escreve o texto do perfil com as respostas da tela.
// Não grava nada: o texto só vale depois que o usuário salva (PUT /api/conta/oferta).
import { comGestor } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../../onboarding/_lib/dependencias'
import { redigirOferta } from '../../_lib/tratadores'

export const POST = comGestor((requisicao, sessao) =>
  redigirOferta(requisicao, dependenciasDaSessao(sessao)),
)
