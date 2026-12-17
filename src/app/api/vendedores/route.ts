// GET /api/vendedores: os vendedores da conta, com o número e o estado da vaga de cada um.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../onboarding/_lib/dependencias'
import { listarVendedores } from './_lib/tratadores'

export const GET = comContaPronta((_requisicao, sessao) =>
  listarVendedores(dependenciasDaSessao(sessao)),
)
