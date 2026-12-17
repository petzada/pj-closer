// Tratadores das rotas do checkout da fase A (RF7, RF52), a interface que o último quadro do
// onboarding (E2) chama. As rotas (`route.ts`) só ligam a sessão e o ambiente; a regra fica aqui
// para os testes chamarem direto.
//
//   GET  /api/pagamento/checkout          200 `{ situacao }` (`SituacaoDoCheckout`)
//   POST /api/pagamento/checkout          inicia (ou retoma) o pagamento. Corpo: `PedidoDeCheckout`
//                                         (`plano`, `meio`, `agentesAdicionais`,
//                                         `pacotesDeEmpresasExtras`) e, no Pix, `endereco` da
//                                         empresa (`cep`, `rua`, `numero`, `bairro`, `cidade`,
//                                         `uf`, `complemento?`), que a Woovi exige. 200
//                                         `InicioDoCheckout`; 400 `{ erro }` com o pedido fora da
//                                         tabela ou faltando dado de quem paga (CNPJ, endereço);
//                                         502 com a Woovi fora ou sem o Pix para autorizar; 503
//                                         sem a Woovi configurada
//   POST /api/pagamento/checkout/cartao   cobra o cartão tokenizado. Corpo: `{ pagamentoId,
//                                         token, celular? }` (o celular só vale se a conta não
//                                         tiver o WhatsApp pessoal). 200 `{ resultado }` (`paga`,
//                                         `recusada`, `confirmando`, `em_andamento`, `ja_paga`,
//                                         `encerrado`, `em_analise`); 400 com o token fora do
//                                         formato ou faltando dado de quem paga; 503 sem a
//                                         AbacatePay configurada
//
// O `contaId` sai da sessão; o valor, da tabela; CNPJ e razão social, da conta. Nunca do corpo.
import type { Checkout } from '@shared/contratos/checkout'
import { PedidoDeCheckoutInvalido } from '@shared/pagamento/checkout'
import {
  pagarCheckoutNoCartao,
  type DependenciasDoCartaoDoCheckout,
} from '@shared/pagamento/checkout-cartao'
import { PixSemCopiaECola } from '@shared/pagamento/checkout-woovi'
import { ErroDaWoovi, WooviNaoConfigurada } from '@shared/pagamento/woovi'
import type { EnderecoDoPagador } from '@shared/pagamento/woovi/cliente'
import { esquemaDoPagador } from '../../pix/_lib/tratadores'
import { DadosDoPagadorIncompletos } from './checkout-da-conta'

function json(corpo: unknown, status = 200): Response {
  return Response.json(corpo, { status, headers: { 'cache-control': 'no-store' } })
}

function indisponivel(mensagem: string): Response {
  return json({ erro: 'checkout_indisponivel', mensagem }, 503)
}

async function corpoDe(requisicao: Request): Promise<Record<string, unknown>> {
  try {
    const corpo: unknown = await requisicao.json()
    return corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export async function situacao(checkout: Checkout): Promise<Response> {
  return json({ situacao: await checkout.situacao() })
}

export async function iniciar(
  requisicao: Request,
  montar: (endereco: EnderecoDoPagador | null) => Checkout,
): Promise<Response> {
  const corpo = await corpoDe(requisicao)
  let endereco: EnderecoDoPagador | null = null
  if (corpo.meio === 'pix') {
    const lido = esquemaDoPagador.shape.endereco.safeParse(corpo.endereco)
    if (!lido.success) {
      return json({ erro: lido.error.issues[0]?.message ?? 'Confira o endereço.' }, 400)
    }
    endereco = lido.data
  }
  const pedido = { ...corpo }
  delete pedido.endereco
  try {
    // O pedido é conferido em `iniciar` (`lerPedidoDeCheckout`): fora da tabela, nada abre.
    return json(await montar(endereco).iniciar(pedido as never))
  } catch (erro) {
    if (erro instanceof PedidoDeCheckoutInvalido || erro instanceof DadosDoPagadorIncompletos) {
      return json({ erro: erro.message }, 400)
    }
    if (erro instanceof WooviNaoConfigurada) {
      return indisponivel('O Pix ainda não está disponível. Pague no cartão.')
    }
    if (erro instanceof PixSemCopiaECola || erro instanceof ErroDaWoovi) {
      console.error('checkout: Pix não abriu', { erro: erro.message })
      return json({ erro: 'Não foi possível gerar o Pix agora. Tente de novo em instantes.' }, 502)
    }
    throw erro
  }
}

export async function pagarNoCartao(
  requisicao: Request,
  montar: (celularDaTela: string | null) => DependenciasDoCartaoDoCheckout | null,
): Promise<Response> {
  const corpo = await corpoDe(requisicao)
  const deps = montar(typeof corpo.celular === 'string' ? corpo.celular : null)
  if (!deps) return indisponivel('O pagamento no cartão ainda não está disponível.')
  let resultado
  try {
    resultado = await pagarCheckoutNoCartao(deps, {
      pagamentoId: corpo.pagamentoId,
      token: corpo.token,
    })
  } catch (erro) {
    if (erro instanceof DadosDoPagadorIncompletos) return json({ erro: erro.message }, 400)
    throw erro
  }
  if (resultado.resultado === 'invalido') {
    return json({ erro: 'Dados do cartão inválidos. Tente de novo.' }, 400)
  }
  // Pago mas sem cobrir a assinatura (valor divergente, em dobro): a pessoa não vê o detalhe; o
  // fundador já foi avisado e devolve.
  if (resultado.resultado === 'conferir') return json({ resultado: 'em_analise' })
  return json({ resultado: resultado.resultado })
}
