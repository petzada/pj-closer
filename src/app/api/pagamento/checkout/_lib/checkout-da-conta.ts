// Monta o checkout da fase A preso à conta da sessão, com os provedores do ambiente (Woovi e
// AbacatePay) e os avisos ao fundador.
//
// TODO(#104): `portasDoCheckout` devolve `null` até a issue serial #104 trazer o registro dos
// pagamentos no D1 (com o teste de isolamento) e o pagador da conta (a empresa: CNPJ e razão social
// da conta, endereço pela Receita, e-mail e celular de quem assina). Até lá, as rotas respondem
// 503 e nada é aberto nem cobrado.
import type { Ambiente } from '@/lib/ambiente'
import type { Checkout } from '@shared/contratos/checkout'
import type { IdConta } from '@shared/contratos/conta'
import { avisarFundador } from '@shared/db/repos/fundador/avisos'
import { apiDoAmbiente, type DadosDoPagador } from '@shared/pagamento/abacatepay'
import {
  criarCheckout,
  type CobrancaNoPix,
  type RegistroDoCheckout,
} from '@shared/pagamento/checkout'
import type { DependenciasDoCartaoDoCheckout } from '@shared/pagamento/checkout-cartao'
import { cobrancaNoPixDaWoovi } from '@shared/pagamento/checkout-woovi'
import { WooviNaoConfigurada, clienteDoAmbiente } from '@shared/pagamento/woovi'
import type { Pagador } from '@shared/pagamento/woovi/cliente'

/** O que o checkout precisa do banco na interface (porta da #104). */
export interface PortasDoCheckoutNaInterface {
  registroDaConta(contaId: IdConta): RegistroDoCheckout
  /** A empresa da conta como pagadora no Pix (com o endereço que a Woovi exige). */
  pagadorNoPix(contaId: IdConta): Promise<Pagador>
  /** A empresa da conta como pagadora no cartão. */
  pagadorNoCartao(contaId: IdConta): Promise<DadosDoPagador>
}

export const portasDoCheckout: (ambiente: Ambiente) => PortasDoCheckoutNaInterface | null = () =>
  null

function pixDoAmbiente(
  ambiente: Ambiente,
  portas: PortasDoCheckoutNaInterface,
  agora: () => number,
): CobrancaNoPix {
  const woovi = clienteDoAmbiente(ambiente)
  if (woovi) return cobrancaNoPixDaWoovi({ woovi, agora, pagadorDaConta: portas.pagadorNoPix })
  const falhar = async (): Promise<never> => {
    throw new WooviNaoConfigurada()
  }
  return { abrir: falhar, consultar: falhar, cancelar: falhar }
}

export function checkoutDaConta(ambiente: Ambiente, contaId: IdConta): Checkout | null {
  const portas = portasDoCheckout(ambiente)
  if (!portas) return null
  const agora = () => Date.now()
  return criarCheckout({
    contaId,
    registro: portas.registroDaConta(contaId),
    pix: pixDoAmbiente(ambiente, portas, agora),
    agora,
  })
}

export function cartaoDoCheckoutDaConta(
  ambiente: Ambiente,
  contaId: IdConta,
): DependenciasDoCartaoDoCheckout | null {
  const portas = portasDoCheckout(ambiente)
  if (!portas || !ambiente.ABACATEPAY_API_KEY?.trim()) return null
  const agora = () => Date.now()
  return {
    contaId,
    registro: portas.registroDaConta(contaId),
    pix: pixDoAmbiente(ambiente, portas, agora),
    agora,
    api: apiDoAmbiente(ambiente),
    pagadorDaConta: portas.pagadorNoCartao,
    alertar: async (alerta) => {
      await avisarFundador(ambiente.DB, alerta, agora())
    },
  }
}
