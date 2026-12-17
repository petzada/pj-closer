// GET /api/agenda/retorno: volta do consentimento do Google (cadastrada no cliente OAuth).
import { comConta } from '@/lib/sessao'
import { retorno } from '../_lib/tratadores'

export const dynamic = 'force-dynamic'

export const GET = comConta(retorno, { papeis: ['gestor', 'responsavel'] })
