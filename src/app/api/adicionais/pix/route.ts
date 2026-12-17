// POST /api/adicionais/pix: compra de um vendedor adicional pelo Pix Automático. Ver `../_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { dependencias } from '../_lib/dependencias'
import { comprarNoPix } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) => comprarNoPix(requisicao, dependencias(sessao)))
