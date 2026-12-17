// POST /api/pagamento/cartao: primeira cobrança no cartão (ou volta depois de vencer). Exige login.
// Corpo: { token: 'ctok_...', cpf, celular, consentimento: true }. Ver `tratadores.ts`.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { clienteDoAmbiente } from '@shared/pagamento/woovi'
import { comConta } from '@/lib/sessao'
import { assinar } from './tratadores'

export const POST = comConta(async (requisicao, { ambiente, contaId, usuario }) => {
  return assinar(requisicao, {
    d1: ambiente.DB,
    contaId,
    usuario: { nome: usuario.nome, email: usuario.email },
    agora: Date.now(),
    api: () => apiDoAmbiente(ambiente),
    woovi: clienteDoAmbiente(ambiente),
  })
})
