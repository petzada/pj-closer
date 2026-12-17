// POST /api/pagamento/cartao/aviso: avisos (webhooks) da AbacatePay. Sem login: a autenticidade é
// conferida pelo segredo do aviso e pela assinatura HMAC (ver `../tratadores.ts`).
// URL a cadastrar no painel da AbacatePay: https://pjcloser.com/api/pagamento/cartao/aviso
import { ambiente } from '@/lib/ambiente'
import { relatarErro } from '@/lib/erros'
import { receberAviso } from '../tratadores'

export function POST(requisicao: Request): Promise<Response> {
  const env = ambiente()
  return receberAviso(requisicao, {
    d1: env.DB,
    fila: env.FILA_AVISOS,
    segredo: env.ABACATEPAY_WEBHOOK_SECRET,
    agora: Date.now(),
    relatar: relatarErro,
  })
}
