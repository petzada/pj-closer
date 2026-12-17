// GET /api/adicionais: modo de venda, se a conta pode comprar e as vagas. Ver `_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { dependencias } from './_lib/dependencias'
import { situacao } from './_lib/tratadores'

export const GET = comConta((_requisicao, sessao) => situacao(dependencias(sessao)))
