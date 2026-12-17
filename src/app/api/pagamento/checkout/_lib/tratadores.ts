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
// Travas antes de abrir ou cobrar qualquer coisa:
// - Produção: as três respondem 503 até o fundador liberar o checkout (chaves da AbacatePay e da
//   Woovi do PJ Closer, D25.2, e a revisão final dos termos). Só o dev e os testes passam.
// - Aceites: sem os termos, a política e o aviso de risco em vigor aceitos e sem
//   `aceitouOsTermos: true` no corpo, 400 `FALTAM_OS_ACEITES` (como no /assinar herdado).
// - Assinatura herdada em dia (ativa, em tentativa ou isenta): `iniciar` devolve `ja_paga` e o
//   cartão responde `{ resultado: 'ja_paga' }`, sem cobrar.
// - Cartão em cobrança recente na conta: `iniciar` responde 409 (outro pagamento agora cobraria
//   duas vezes); o velho é conciliado na listagem da AbacatePay (`conferirCobrandoDaConta`).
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
import { FALTAM_OS_ACEITES } from '../../_lib/aceites'
import { esquemaDoPagador } from '../../pix/_lib/tratadores'
import { DadosDoPagadorIncompletos } from './checkout-da-conta'

/** O que as rotas usam, já preso à conta da sessão. Os testes montam com simulações. */
export interface ContextoDaRota {
  /** Produção: o checkout ainda não foi liberado pelo fundador. */
  bloqueado: boolean
  /** `garantirAceitesDoPagamento` da conta. */
  garantirAceites(aceitouOsTermos: unknown): Promise<boolean>
  /** A assinatura herdada está paga (ativa, em tentativa ou isenta). */
  assinaturaEmDia(): Promise<boolean>
  /** `conferirCobrandoDaConta`; `interativa` na consulta da tela. */
  conferirCobrando(opcoes?: { interativa?: boolean }): Promise<'em_andamento' | 'livre'>
  checkout(endereco: EnderecoDoPagador | null): Checkout
  /** `null` sem a AbacatePay configurada. */
  cartao(celularDaTela: string | null): DependenciasDoCartaoDoCheckout | null
}

function json(corpo: unknown, status = 200): Response {
  return Response.json(corpo, { status, headers: { 'cache-control': 'no-store' } })
}

function indisponivel(mensagem: string): Response {
  return json({ erro: 'checkout_indisponivel', mensagem }, 503)
}

const BLOQUEADO = 'O pagamento ainda não está disponível.'

async function corpoDe(requisicao: Request): Promise<Record<string, unknown>> {
  try {
    const corpo: unknown = await requisicao.json()
    return corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export async function situacao(contexto: ContextoDaRota): Promise<Response> {
  if (contexto.bloqueado) return indisponivel(BLOQUEADO)
  // A tela consulta a situação enquanto espera: concilia o cartão parado sem depender de iniciar
  // (no máximo uma busca por pagamento a cada 2 minutos). Uma falha não derruba a consulta.
  try {
    await contexto.conferirCobrando({ interativa: true })
  } catch (erro) {
    console.error('checkout: conferência do cartão na consulta falhou', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
  }
  return json({ situacao: await contexto.checkout(null).situacao() })
}

export async function iniciar(requisicao: Request, contexto: ContextoDaRota): Promise<Response> {
  if (contexto.bloqueado) return indisponivel(BLOQUEADO)
  const corpo = await corpoDe(requisicao)
  if (!(await contexto.garantirAceites(corpo.aceitouOsTermos))) {
    return json({ erro: FALTAM_OS_ACEITES }, 400)
  }
  if (await contexto.assinaturaEmDia()) return json({ tipo: 'ja_paga' })
  if ((await contexto.conferirCobrando()) === 'em_andamento') {
    return json(
      { erro: 'Já existe um pagamento no cartão em processamento. Aguarde alguns instantes.' },
      409,
    )
  }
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
  delete pedido.aceitouOsTermos
  try {
    // O pedido é conferido em `iniciar` (`lerPedidoDeCheckout`): fora da tabela, nada abre.
    return json(await contexto.checkout(endereco).iniciar(pedido as never))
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
  contexto: ContextoDaRota,
): Promise<Response> {
  if (contexto.bloqueado) return indisponivel(BLOQUEADO)
  const corpo = await corpoDe(requisicao)
  const deps = contexto.cartao(typeof corpo.celular === 'string' ? corpo.celular : null)
  if (!deps) return indisponivel('O pagamento no cartão ainda não está disponível.')
  if (!(await contexto.garantirAceites(corpo.aceitouOsTermos))) {
    return json({ erro: FALTAM_OS_ACEITES }, 400)
  }
  if (await contexto.assinaturaEmDia()) return json({ resultado: 'ja_paga' })
  try {
    const { resultado } = await pagarCheckoutNoCartao(deps, {
      pagamentoId: corpo.pagamentoId,
      token: corpo.token,
    })
    if (resultado === 'invalido') {
      return json({ erro: 'Dados do cartão inválidos. Tente de novo.' }, 400)
    }
    return json({ resultado })
  } catch (erro) {
    if (erro instanceof DadosDoPagadorIncompletos) return json({ erro: erro.message }, 400)
    throw erro
  }
}
