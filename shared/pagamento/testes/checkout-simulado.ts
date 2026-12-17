// Pagamento simulado do checkout, só para os testes: o registro em memória (com as mesmas travas
// que o do D1 terá) e um Pix de mentira. Nenhum teste chama a AbacatePay nem a Woovi de verdade.
import type {
  CobrancaNoPix,
  EstadoDoPagamentoDoCheckout,
  PagamentoDoCheckout,
  RegistroDoCheckout,
} from '../checkout'

export interface RegistroEmMemoria extends RegistroDoCheckout {
  pagamentos: PagamentoDoCheckout[]
}

export function registroDoCheckoutEmMemoria(): RegistroEmMemoria {
  const pagamentos: PagamentoDoCheckout[] = []
  return {
    pagamentos,
    async listar() {
      return pagamentos.map((p) => ({ ...p }))
    },
    async abrir(novo, anteriorId) {
      const ultimo = pagamentos.at(-1) ?? null
      if ((ultimo?.id ?? null) !== anteriorId) return false
      if (ultimo?.estado === 'aguardando') ultimo.estado = 'substituida'
      pagamentos.push({ ...novo })
      return true
    },
    async trocarEstado(id, de: EstadoDoPagamentoDoCheckout, para: EstadoDoPagamentoDoCheckout) {
      const pagamento = pagamentos.find((p) => p.id === id)
      if (!pagamento || pagamento.estado !== de) return false
      if (para === 'paga' && pagamentos.some((p) => p.id !== id && p.estado === 'paga'))
        return false
      pagamento.estado = para
      return true
    },
  }
}

export interface PixSimulado extends CobrancaNoPix {
  abertos: { identificador: string; valorCentavos: number; descricao: string }[]
  cancelados: string[]
}

export function pixSimulado(validadeMs = 30 * 60_000, agora: () => number = () => 0): PixSimulado {
  const abertos: PixSimulado['abertos'] = []
  const cancelados: string[] = []
  return {
    abertos,
    cancelados,
    async abrir({ identificador, valorCentavos, descricao }) {
      abertos.push({ identificador, valorCentavos, descricao })
      return {
        idNoProvedor: `rec-${identificador}`,
        copiaECola: `pix-simulado-${identificador}`,
        expiraEm: agora() + validadeMs,
      }
    },
    async cancelar(idNoProvedor) {
      cancelados.push(idNoProvedor)
    },
  }
}
