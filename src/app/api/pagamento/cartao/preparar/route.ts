// POST /api/pagamento/cartao/preparar: reserva a vaga e devolve o valor para o abacatepay.js.
// Exige login. Ver `../tratadores.ts`.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { clienteDoAmbiente } from '@shared/pagamento/woovi'
import { comConta } from '@/lib/sessao'
import { preparar } from '../tratadores'

export const POST = comConta(async (requisicao, { ambiente, contaId, usuario }) => {
  return preparar(requisicao, {
    d1: ambiente.DB,
    contaId,
    usuario: { nome: usuario.nome, email: usuario.email },
    agora: Date.now(),
    api: () => apiDoAmbiente(ambiente),
    woovi: clienteDoAmbiente(ambiente),
  })
})
