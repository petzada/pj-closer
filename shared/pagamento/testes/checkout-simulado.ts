// Pagamento simulado do checkout, só para os testes: o registro em memória (com as mesmas travas
// que o do D1, `shared/db/repos/checkout/`) e um Pix de mentira. Nenhum teste chama a AbacatePay nem a Woovi
// de verdade.
import type { CobrancaNoPix, PagamentoDoCheckout, RegistroDoCheckout } from '../checkout'

export interface RegistroEmMemoria extends RegistroDoCheckout {
  pagamentos: PagamentoDoCheckout[]
}

export function registroDoCheckoutEmMemoria(): RegistroEmMemoria {
  const pagamentos: PagamentoDoCheckout[] = []
  const copia = (p: PagamentoDoCheckout) => ({ ...p, pix: p.pix ? { ...p.pix } : null })
  return {
    pagamentos,
    async listar() {
      return pagamentos.map(copia)
    },
    async abrir(novo, anteriorId) {
      if (pagamentos.some((p) => p.estado === 'paga')) return false
      const ultimo = pagamentos.filter((p) => p.estado !== 'descartada').at(-1) ?? null
      if ((ultimo?.id ?? null) !== anteriorId) return false
      if (ultimo?.estado === 'aguardando') ultimo.estado = 'substituida'
      pagamentos.push(copia(novo))
      return true
    },
    async descartar(pagamento) {
      if (pagamentos.some((p) => p.id === pagamento.id)) return
      pagamentos.push({ ...copia(pagamento), estado: 'descartada' })
    },
    async trocarEstado(id, de, para) {
      const pagamento = pagamentos.find((p) => p.id === id)
      if (!pagamento || pagamento.estado !== de) return false
      if (para === 'paga' && pagamentos.some((p) => p.id !== id && p.estado === 'paga')) {
        return false
      }
      pagamento.estado = para
      return true
    },
    async registrarCobrancaNoCartao(id, idNoProvedor) {
      const pagamento = pagamentos.find((p) => p.id === id)
      if (pagamento && pagamento.cobrancaNoCartao === null) {
        pagamento.cobrancaNoCartao = idNoProvedor
      }
    },
    async marcarMandatoCancelado(id, em) {
      const pix = pagamentos.find((p) => p.id === id)?.pix
      if (pix && pix.mandatoCanceladoEm === null) pix.mandatoCanceladoEm = em
    },
  }
}

export interface PixSimulado extends CobrancaNoPix {
  abertos: { identificador: string; valorCentavos: number; descricao: string }[]
  cancelados: string[]
  /** Mandatos que a pessoa autorizou. */
  autorizados: Set<string>
}

export function pixSimulado(validadeMs = 30 * 60_000, agora: () => number = () => 0): PixSimulado {
  const abertos: PixSimulado['abertos'] = []
  const cancelados: string[] = []
  const autorizados = new Set<string>()
  return {
    abertos,
    cancelados,
    autorizados,
    async consultar(idNoProvedor) {
      return {
        vivo: !cancelados.includes(idNoProvedor),
        autorizado: autorizados.has(idNoProvedor),
      }
    },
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
