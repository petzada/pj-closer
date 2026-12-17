// POST /api/pagamento/pix/iniciar: reserva a vaga e cria a recorrência do Pix Automático na Woovi.
// Ver o contrato em `../_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { dependenciasDoPix } from '@shared/pagamento/woovi'
import { iniciar } from '../_lib/tratadores'

export const POST = comConta(async (requisicao, sessao) => {
  return iniciar(requisicao, {
    ...dependenciasDoPix(sessao.ambiente),
    contaId: sessao.contaId,
    usuario: { nome: sessao.usuario.nome, email: sessao.usuario.email },
    agora: Date.now(),
  })
})
