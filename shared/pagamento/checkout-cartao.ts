// O cartão do checkout da fase A (RF52) pela AbacatePay. `iniciar` (`./checkout.ts`) só abre o
// pagamento com o valor da tabela; a tela tokeniza o cartão com a chave pública (`abacatepay.js`,
// o número nunca passa por nós) e manda o token com o `pagamentoId`. Aqui a cobrança sai:
//
// - O valor sai sempre do pagamento aberto (da tabela), nunca da tela.
// - Trava contra dois cliques: o pagamento passa de `aguardando` a `cobrando` antes de qualquer
//   chamada ao provedor (trava otimista do registro); só quem trocou cobra.
// - Quem paga é a empresa da conta (cobrança no CNPJ, RF52): `pagadorDaConta`, nunca da tela.
// - A cobrança leva a nossa chave (`checkout:<pagamentoId>`) no mesmo campo de metadados das
//   cobranças herdadas. O aviso da AbacatePay acha o pagamento por ela (`./checkout-avisos.ts`).
// - Resposta do provedor: paga (aprovada) confirma; recusa (4xx) recusa; sem resposta (queda,
//   5xx) fica `cobrando` e o aviso decide. A recusa deixa a pessoa tentar de novo: o próximo
//   `iniciar` abre outro pagamento.
import type { IdConta } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import {
  confirmarPagamentoDoCheckout,
  recusarPagamentoDoCheckout,
  type DependenciasDosMandatos,
  type ResultadoDaConfirmacao,
} from './checkout'
import { alertaDaConfirmacao, reais, type AlertaAoFundador } from './checkout-alertas'
import {
  CAMPO_DA_CHAVE,
  buscarCobrancasPorChave,
  enviarCobranca,
  type ApiDaAbacatePay,
  type CobrancaNoCartao,
  type DadosDoPagador,
} from './abacatepay'

const PREFIXO_DA_CHAVE = 'checkout:'

/** Chave do pagamento do checkout nos metadados da cobrança no cartão. */
export function chaveDoCheckoutNoCartao(pagamentoId: string): string {
  return `${PREFIXO_DA_CHAVE}${pagamentoId}`
}

/** O pagamento do checkout da cobrança, ou `null` se a cobrança não é do checkout. */
export function pagamentoDaCobrancaNoCartao(
  cobranca: Pick<CobrancaNoCartao, 'metadata'>,
): string | null {
  const chave = cobranca.metadata?.[CAMPO_DA_CHAVE]
  if (typeof chave !== 'string' || !chave.startsWith(PREFIXO_DA_CHAVE)) return null
  return chave.slice(PREFIXO_DA_CHAVE.length) || null
}

/** Token de uso único do `abacatepay.js`. */
const TOKEN_DO_CARTAO = /^ctok_[A-Za-z0-9_-]{1,190}$/

export interface DependenciasDoCartaoDoCheckout extends DependenciasDosMandatos {
  contaId: IdConta
  api: ApiDaAbacatePay
  /** A empresa da conta (nome, e-mail, CNPJ e celular). Nunca vem da tela. */
  pagadorDaConta: (contaId: IdConta) => Promise<DadosDoPagador>
  /** Aviso ao fundador (o mesmo do tratamento do aviso do provedor, com a mesma chave). */
  alertar: (alerta: AlertaAoFundador) => Promise<void>
}

export type ResultadoDoCartaoDoCheckout =
  /** Cobrado e confirmado (ou o aviso já tinha confirmado). */
  | { resultado: 'paga' }
  /** Recusado pelo provedor. A pessoa inicia de novo, com outro cartão. */
  | { resultado: 'recusada' }
  /** Enviado sem resposta, ou a cobrança está pendente: o aviso decide. A tela consulta a situação. */
  | { resultado: 'confirmando' }
  /** Outro clique já está cobrando este pagamento. */
  | { resultado: 'em_andamento' }
  /** A conta já tem um pagamento pago: nada foi cobrado. */
  | { resultado: 'ja_paga' }
  /** O pagamento não existe, não é do cartão ou não está mais aberto: a tela inicia de novo. */
  | { resultado: 'encerrado' }
  /**
   * Pago, mas não cobre a assinatura (valor divergente, em dobro): o fundador foi avisado e
   * devolve. A pessoa não vê o detalhe.
   */
  | { resultado: 'em_analise' }
  /** O token do cartão não veio no formato do `abacatepay.js`. Nada foi cobrado. */
  | { resultado: 'invalido' }

/**
 * Aplica o estado de uma cobrança no cartão já lida da AbacatePay ao pagamento do checkout. Usada
 * pela resposta da cobrança e pelo aviso. Aguenta repetição. `null` quando o estado não decide
 * nada (pendente, devolvida ou contestada: quem chama trata).
 */
export async function aplicarCobrancaDoCheckoutNoCartao(
  deps: DependenciasDosMandatos,
  pagamentoId: string,
  cobranca: CobrancaNoCartao,
): Promise<
  | { tipo: 'confirmacao'; confirmacao: ResultadoDaConfirmacao }
  | { tipo: 'recusa'; recusa: Awaited<ReturnType<typeof recusarPagamentoDoCheckout>> }
  | null
> {
  await deps.registro.registrarCobrancaNoCartao(pagamentoId, cobranca.id)
  switch (cobranca.status) {
    case 'APPROVED':
    case 'PAID':
      return {
        tipo: 'confirmacao',
        confirmacao: await confirmarPagamentoDoCheckout(deps, pagamentoId, cobranca.amount),
      }
    case 'FAILED':
    case 'CANCELLED':
    case 'EXPIRED':
      return { tipo: 'recusa', recusa: await recusarPagamentoDoCheckout(deps, pagamentoId) }
    default:
      return null
  }
}

/** Cobra no cartão o pagamento aberto do checkout. */
export async function pagarCheckoutNoCartao(
  deps: DependenciasDoCartaoDoCheckout,
  entrada: { pagamentoId: unknown; token: unknown },
): Promise<ResultadoDoCartaoDoCheckout> {
  const { registro } = deps
  const token = typeof entrada.token === 'string' ? entrada.token.trim() : ''
  const pagamentoId = typeof entrada.pagamentoId === 'string' ? entrada.pagamentoId : ''
  if (!TOKEN_DO_CARTAO.test(token) || !pagamentoId) return { resultado: 'invalido' }

  const pagamentos = await registro.listar()
  if (pagamentos.some((p) => p.estado === 'paga')) return { resultado: 'ja_paga' }
  const pagamento = pagamentos.find((p) => p.id === pagamentoId)
  if (!pagamento || pagamento.pedido.meio !== 'cartao' || pagamento.pix) {
    return { resultado: 'encerrado' }
  }
  if (pagamento.estado === 'cobrando') return { resultado: 'em_andamento' }
  if (pagamento.estado !== 'aguardando') return { resultado: 'encerrado' }
  if (deps.agora() - pagamento.criadoEm > VALIDADE_DO_CARTAO_ABERTO_MS) {
    return { resultado: 'encerrado' }
  }
  if (!(await registro.trocarEstado(pagamentoId, 'aguardando', 'cobrando'))) {
    return { resultado: 'em_andamento' }
  }

  let pagador: DadosDoPagador
  try {
    pagador = await deps.pagadorDaConta(deps.contaId)
  } catch (erro) {
    // Nada foi enviado ao provedor: devolve o pagamento para a pessoa tentar de novo.
    await registro.trocarEstado(pagamentoId, 'cobrando', 'aguardando')
    throw erro
  }

  const envio = await enviarCobranca(deps.api, {
    valorCentavos: pagamento.valorCentavos,
    token,
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chaveDoCheckoutNoCartao(pagamentoId) },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'confirmando' }
  if (envio.tipo === 'recusa') {
    await recusarPagamentoDoCheckout(deps, pagamentoId)
    return { resultado: 'recusada' }
  }

  const aplicado = await aplicarCobrancaDoCheckoutNoCartao(deps, pagamentoId, envio.cobranca)
  if (!aplicado) return { resultado: 'confirmando' }
  if (aplicado.tipo === 'recusa') return { resultado: 'recusada' }
  const { confirmacao } = aplicado
  const alerta = alertaDaConfirmacao(deps.contaId, pagamentoId, confirmacao)
  if (alerta) await deps.alertar(alerta)
  if (
    confirmacao.resultado === 'paga' ||
    confirmacao.resultado === 'paga_sem_mandato' ||
    confirmacao.resultado === 'ja_aplicada'
  ) {
    return { resultado: 'paga' }
  }
  return { resultado: 'em_analise' }
}

/**
 * Prazo para cobrar o cartão de um pagamento aberto, contado da abertura (`criadoEm`). Depois dele,
 * `pagarCheckoutNoCartao` devolve `encerrado` e a tela inicia de novo. Com ele, um `cobrando` só
 * pode ter começado até `JANELA_DO_COBRANDO_MS` depois da abertura.
 */
export const VALIDADE_DO_CARTAO_ABERTO_MS = 30 * 60_000

/** `cobrando` aberto há menos que isto ainda pode estar esperando a resposta da AbacatePay. */
export const JANELA_DO_COBRANDO_MS = VALIDADE_DO_CARTAO_ABERTO_MS + 5 * 60_000

/** `cobrando` aberto há mais que isto sem se resolver avisa o fundador (uma vez por pagamento). */
export const COBRANDO_PARADO_APOS_MS = DIA_MS

export interface DependenciasDaConferenciaDoCobrando extends DependenciasDosMandatos {
  contaId: IdConta
  /** `null` sem a AbacatePay configurada: o `cobrando` velho fica como está. */
  api: Pick<ApiDaAbacatePay, 'listarCobrancas'> | null
  alertar: (alerta: AlertaAoFundador) => Promise<void>
}

/**
 * Antes de abrir outro pagamento: um `cobrando` recente da conta ainda pode ser cobrado, e outro
 * pagamento agora cobraria duas vezes (`em_andamento`). O `cobrando` velho é conciliado como o
 * herdado faz (`resolverCobrancaPendente`): procura a cobrança `checkout:<id>` na listagem da
 * AbacatePay e aplica o estado dela; achada ainda pendente, também `em_andamento`. Parado há mais
 * de um dia, avisa o fundador. Não achada, ele fica como está (o aviso ainda pode chegar; se
 * as duas cobranças passarem, a segunda vira `paga_em_dobro` e o fundador é avisado). Nunca volta
 * um `cobrando` a `aguardando`: a cobrança pode existir sem aparecer.
 */
export async function conferirCobrandoDaConta(
  deps: DependenciasDaConferenciaDoCobrando,
): Promise<'em_andamento' | 'livre'> {
  const agora = deps.agora()
  const cobrando = (await deps.registro.listar()).filter((p) => p.estado === 'cobrando')
  if (cobrando.some((p) => agora - p.criadoEm < JANELA_DO_COBRANDO_MS)) return 'em_andamento'
  if (cobrando.length === 0) return 'livre'
  // Parado há mais de um dia sem resposta nem aviso: o fundador confere no painel do provedor.
  for (const p of cobrando) {
    if (agora - p.criadoEm > COBRANDO_PARADO_APOS_MS) {
      await deps.alertar({
        chave: `checkout-cobrando-parado:${p.id}`,
        texto:
          `Cartão do checkout em cobrança há mais de 24 horas sem resposta da AbacatePay (conta ` +
          `${deps.contaId}, pagamento ${p.id}, ${reais(p.valorCentavos)}). Confira a cobrança ` +
          `checkout:${p.id} no painel da AbacatePay.`,
      })
    }
  }
  if (!deps.api) return 'livre'
  let pendente = false
  try {
    const busca = await buscarCobrancasPorChave(
      deps.api,
      cobrando.map((p) => ({ chave: chaveDoCheckoutNoCartao(p.id), criadoEm: p.criadoEm })),
      {
        chaveDe: (c) =>
          pagamentoDaCobrancaNoCartao(c) ? (c.metadata?.[CAMPO_DA_CHAVE] ?? null) : null,
      },
    )
    for (const p of cobrando) {
      const cobranca = busca.encontradas.get(chaveDoCheckoutNoCartao(p.id))
      if (!cobranca) continue
      const aplicado = await aplicarCobrancaDoCheckoutNoCartao(deps, p.id, cobranca)
      // Achada e ainda pendente no provedor: pode ser cobrada a qualquer momento.
      if (!aplicado) pendente = true
      if (aplicado?.tipo === 'confirmacao') {
        const alerta = alertaDaConfirmacao(deps.contaId, p.id, aplicado.confirmacao)
        if (alerta) await deps.alertar(alerta)
      }
    }
  } catch (erro) {
    console.error('checkout: conciliação do cartão em cobrança falhou', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
  }
  return pendente ? 'em_andamento' : 'livre'
}
