// Tratadores das rotas do checkout da fase A (RF7, RF52), a interface que o último quadro do
// onboarding (E2) chama. As rotas (`route.ts`) só ligam a sessão e o ambiente; a regra fica aqui
// para os testes chamarem direto.
//
//   GET  /api/pagamento/checkout          200 `{ situacao }` (`SituacaoDoCheckout`)
//   POST /api/pagamento/checkout          inicia (ou retoma) o pagamento. Corpo: `PedidoDeCheckout`
//                                         (`plano`, `meio`, `agentesAdicionais`,
//                                         `pacotesDeEmpresasExtras`). 200 `InicioDoCheckout`; 400
//                                         `{ erro }` com o pedido fora da tabela; 502 com a Woovi
//                                         fora ou sem o Pix para autorizar
//   POST /api/pagamento/checkout/cartao   cobra o cartão tokenizado. Corpo: `{ pagamentoId,
//                                         token }`. 200 `{ resultado }` (`paga`, `recusada`,
//                                         `confirmando`, `em_andamento`, `ja_paga`, `encerrado`,
//                                         `em_analise`); 400 com o token fora do formato
//
// Sem o checkout ligado (as portas no D1 são da issue serial #104), todas respondem 503
// `{ erro: 'checkout_indisponivel' }`. O `contaId` sai da sessão; valor e pagador, nunca do corpo.
import type { Checkout } from '@shared/contratos/checkout'
import { PedidoDeCheckoutInvalido } from '@shared/pagamento/checkout'
import {
  pagarCheckoutNoCartao,
  type DependenciasDoCartaoDoCheckout,
} from '@shared/pagamento/checkout-cartao'
import { PixSemCopiaECola } from '@shared/pagamento/checkout-woovi'
import { ErroDaWoovi } from '@shared/pagamento/woovi'

const INDISPONIVEL = Response.json(
  { erro: 'checkout_indisponivel', mensagem: 'O pagamento ainda não está disponível.' },
  { status: 503 },
)

async function corpoDe(requisicao: Request): Promise<unknown> {
  try {
    return await requisicao.json()
  } catch {
    return null
  }
}

export async function situacao(checkout: Checkout | null): Promise<Response> {
  if (!checkout) return INDISPONIVEL.clone()
  return Response.json({ situacao: await checkout.situacao() })
}

export async function iniciar(requisicao: Request, checkout: Checkout | null): Promise<Response> {
  if (!checkout) return INDISPONIVEL.clone()
  try {
    // O pedido é conferido em `iniciar` (`lerPedidoDeCheckout`): fora da tabela, nada abre.
    return Response.json(await checkout.iniciar((await corpoDe(requisicao)) as never))
  } catch (erro) {
    if (erro instanceof PedidoDeCheckoutInvalido) {
      return Response.json({ erro: erro.message }, { status: 400 })
    }
    if (erro instanceof PixSemCopiaECola || erro instanceof ErroDaWoovi) {
      console.error('checkout: Pix não abriu', { erro: erro.message })
      return Response.json(
        { erro: 'Não foi possível gerar o Pix agora. Tente de novo em instantes.' },
        { status: 502 },
      )
    }
    throw erro
  }
}

export async function pagarNoCartao(
  requisicao: Request,
  deps: DependenciasDoCartaoDoCheckout | null,
): Promise<Response> {
  if (!deps) return INDISPONIVEL.clone()
  const corpo = (await corpoDe(requisicao)) as { pagamentoId?: unknown; token?: unknown } | null
  const resultado = await pagarCheckoutNoCartao(deps, {
    pagamentoId: corpo?.pagamentoId,
    token: corpo?.token,
  })
  if (resultado.resultado === 'invalido') {
    return Response.json({ erro: 'Dados do cartão inválidos. Tente de novo.' }, { status: 400 })
  }
  // Pago mas sem cobrir a assinatura (valor divergente, em dobro): a pessoa não vê o detalhe; o
  // fundador foi avisado pelo aviso do provedor e devolve.
  if (resultado.resultado === 'conferir') return Response.json({ resultado: 'em_analise' })
  return Response.json({ resultado: resultado.resultado })
}
