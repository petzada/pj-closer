// POST /api/assinatura/passo: passo da tela `/assinar`. Exige login. Ver `./tratador.ts`.
import { comConta } from '@/lib/sessao'
import { marcarPasso } from './tratador'

export const POST = comConta((requisicao, { ambiente, contaId }) =>
  marcarPasso(requisicao, { d1: ambiente.DB, contaId, agora: Date.now() }),
)
