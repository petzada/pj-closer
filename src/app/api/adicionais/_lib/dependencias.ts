// Dependências das rotas do vendedor adicional a partir da sessão e do ambiente.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { clienteDoAmbiente } from '@shared/pagamento/woovi'
import type { Sessao } from '@/lib/sessao'
import type { DependenciasDosAdicionais } from './tratadores'

export type Rota = { params: Promise<{ id: string }> }

export function dependencias(sessao: Sessao): DependenciasDosAdicionais {
  return {
    d1: sessao.ambiente.DB,
    contaId: sessao.contaId,
    usuario: { nome: sessao.usuario.nome, email: sessao.usuario.email },
    agora: Date.now(),
    abacatepay: () => apiDoAmbiente(sessao.ambiente),
    woovi: clienteDoAmbiente(sessao.ambiente),
  }
}
