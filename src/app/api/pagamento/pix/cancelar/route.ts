// POST /api/pagamento/pix/cancelar: encerra a recorrência na Woovi e registra o cancelamento. O
// acesso segue até o fim do período pago.
import { comConta } from '@/lib/sessao'
import { dependenciasDoPix } from '@shared/pagamento/woovi'
import { cancelar } from '../_lib/tratadores'

export const POST = comConta((_requisicao, sessao) =>
  cancelar({ ...dependenciasDoPix(sessao.ambiente), contaId: sessao.contaId, agora: Date.now() }),
)
