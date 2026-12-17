// GET e PUT /api/vendedores/descida: a escolha dos agentes que ficam na descida de plano. Só o
// gestor (guarda padrão). A descida marcada e a gravação são dublês até o E9.1 e a #124.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { escolherNaDescida, verDescida } from '../_lib/descida'

export const GET = comContaPronta((_requisicao, sessao) => verDescida(dependenciasDaSessao(sessao)))

export const PUT = comContaPronta((requisicao, sessao) =>
  escolherNaDescida(requisicao, dependenciasDaSessao(sessao)),
)
