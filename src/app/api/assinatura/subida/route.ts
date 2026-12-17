// GET e POST /api/assinatura/subida: subir para o plano Completo no meio do ciclo, no cartão
// guardado (decisões, seção 20). Exige login. Ver `./tratador.ts`.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { comConta } from '@/lib/sessao'
import { lerSubida, subir } from './tratador'

export const GET = comConta((_requisicao, { ambiente, contaId }) =>
  lerSubida({ d1: ambiente.DB, contaId, agora: Date.now() }),
)

export const POST = comConta((requisicao, { ambiente, contaId }) =>
  subir(requisicao, {
    d1: ambiente.DB,
    contaId,
    agora: Date.now(),
    api: () => apiDoAmbiente(ambiente),
  }),
)
