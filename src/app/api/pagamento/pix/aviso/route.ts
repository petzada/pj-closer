// POST /api/pagamento/pix/aviso: avisos (webhooks) da Woovi. Sem login: a autenticidade vem da
// assinatura `x-webhook-signature`, conferida com `WOOVI_WEBHOOK_PUBLIC_KEY` (sem a chave, recusa)
// e, se ela não validar, com a lista de chaves que a Woovi publica (troca de chave).
// Grava o aviso e publica `cobranca.aviso` na fila; o motor trata.
import { ambiente } from '@/lib/ambiente'
import { receberAvisoDaWoovi } from '@shared/pagamento/woovi'

export function POST(requisicao: Request): Promise<Response> {
  const env = ambiente()
  return receberAvisoDaWoovi(requisicao, {
    d1: env.DB,
    fila: env.FILA_AVISOS,
    chavePublica: env.WOOVI_WEBHOOK_PUBLIC_KEY,
    listaDeChaves: { urlBase: env.WOOVI_API_URL },
    agora: Date.now(),
  })
}
