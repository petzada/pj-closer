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
  PAGINAS_NA_BUSCA_INTERATIVA,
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
  | {
      tipo: 'confirmacao'
      confirmacao: ResultadoDaConfirmacao
      /** O pagamento estava `recusada` sem cobrança gravada: dado como não enviado. */
      dadoComoNaoEnviado: boolean
    }
  | { tipo: 'recusa'; recusa: Awaited<ReturnType<typeof recusarPagamentoDoCheckout>> }
  | null
> {
  // Lido antes de gravar a cobrança: `recusada` sem cobrança é o que a conferência deu como não
  // enviado (ausência provada na listagem) e agora chega pago.
  const antes = (await deps.registro.listar()).find((p) => p.id === pagamentoId)
  const dadoComoNaoEnviado = antes?.estado === 'recusada' && antes.cobrancaNoCartao === null
  await deps.registro.registrarCobrancaNoCartao(pagamentoId, cobranca.id)
  switch (cobranca.status) {
    case 'APPROVED':
    case 'PAID':
      return {
        tipo: 'confirmacao',
        confirmacao: await confirmarPagamentoDoCheckout(deps, pagamentoId, cobranca.amount),
        dadoComoNaoEnviado,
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

/** Conferência interativa (consulta da tela): no máximo uma por pagamento neste intervalo. */
export const INTERVALO_DA_CONFERENCIA_INTERATIVA_MS = 2 * 60_000

/**
 * Última conferência interativa de cada pagamento, só na memória do Worker (sem coluna nova): a
 * tela consulta a situação a cada poucos segundos e não pode varrer a AbacatePay a cada consulta.
 * Uma instância nova esquece e confere de novo, o que só custa uma busca a mais.
 */
const conferidoEm = new Map<string, number>()

/** Para os testes: esquece as conferências interativas. */
export function esquecerConferenciasInterativas(): void {
  conferidoEm.clear()
}

/**
 * Antes de abrir outro pagamento: um `cobrando` da conta que ainda pode ser cobrado faria outro
 * pagamento agora cobrar duas vezes (`em_andamento`). O recente (`JANELA_DO_COBRANDO_MS`) espera.
 * O velho é conciliado como o herdado faz (`resolverCobrancaPendente`): procura a cobrança
 * `checkout:<id>` na listagem da AbacatePay e aplica o estado dela. Só libera (`livre`) quando cada
 * `cobrando` se resolveu (paga, recusada, devolvida ou contestada) ou a ausência dele no provedor
 * foi provada (`naoSaiu`; o pagamento passa a `recusada`, estado final). Pendente no provedor, listagem incompleta, erro na busca ou AbacatePay
 * não configurada: `em_andamento`. Nunca volta um `cobrando` a `aguardando`.
 *
 * Depois da conciliação, o que continuar em cobrança há mais de um dia avisa o fundador (uma vez
 * por pagamento). `interativa` (a consulta da tela): menos páginas e no máximo uma busca por
 * pagamento a cada `INTERVALO_DA_CONFERENCIA_INTERATIVA_MS`.
 */
export async function conferirCobrandoDaConta(
  deps: DependenciasDaConferenciaDoCobrando,
  opcoes: { interativa?: boolean } = {},
): Promise<'em_andamento' | 'livre'> {
  const agora = deps.agora()
  const cobrando = (await deps.registro.listar()).filter((p) => p.estado === 'cobrando')
  if (cobrando.length === 0) return 'livre'
  if (cobrando.some((p) => agora - p.criadoEm < JANELA_DO_COBRANDO_MS)) return 'em_andamento'

  const aConferir = opcoes.interativa
    ? cobrando.filter(
        (p) =>
          agora - (conferidoEm.get(p.id) ?? -Infinity) >= INTERVALO_DA_CONFERENCIA_INTERATIVA_MS,
      )
    : cobrando
  if (!deps.api || aConferir.length === 0) return 'em_andamento'
  if (opcoes.interativa) for (const p of aConferir) conferidoEm.set(p.id, agora)

  /** Resolvidos no provedor (pago, recusado, devolvido, contestado). */
  const resolvidos = new Set<string>()
  /** Que não seguram mais a conta: os resolvidos e os de ausência provada. */
  const liberados = new Set<string>()
  try {
    const busca = await buscarCobrancasPorChave(
      deps.api,
      aConferir.map((p) => ({ chave: chaveDoCheckoutNoCartao(p.id), criadoEm: p.criadoEm })),
      {
        ...(opcoes.interativa ? { paginas: PAGINAS_NA_BUSCA_INTERATIVA } : {}),
        chaveDe: (c) =>
          pagamentoDaCobrancaNoCartao(c) ? (c.metadata?.[CAMPO_DA_CHAVE] ?? null) : null,
      },
    )
    for (const p of aConferir) {
      const chave = chaveDoCheckoutNoCartao(p.id)
      const cobranca = busca.encontradas.get(chave)
      if (!cobranca) {
        // Só a ausência provada libera; listagem incompleta ainda pode esconder a cobrança. Provada
        // (e já fora da janela), a cobrança nunca saiu: o pagamento fica `recusada`, um estado
        // final, para a conta não depender de provar a ausência de novo a cada conferência (a
        // listagem fica mais longa com o tempo). Um aviso atrasado ainda confirma um `recusada`.
        if (busca.naoSaiu(chave)) {
          if ((await recusarPagamentoDoCheckout(deps, p.id)) === 'recusada') {
            await deps.alertar({
              chave: `checkout-cobrando-ausente:${p.id}`,
              texto:
                `Cartão do checkout em cobrança não achado na AbacatePay (conta ${deps.contaId}, ` +
                `pagamento ${p.id}, ${reais(p.valorCentavos)}): dado como não enviado e marcado ` +
                'como recusado. A conta foi liberada para um novo pagamento; se a cobrança ' +
                `checkout:${p.id} aparecer paga no painel, confira.`,
            })
          }
          resolvidos.add(p.id)
          liberados.add(p.id)
        }
        continue
      }
      if (cobranca.status === 'PENDING') continue
      // `REDEEMED` (sem significado documentado na AbacatePay) segue para `aplicar...`, que o trata
      // como sem desfecho: a conta fica `em_andamento` e, passado um dia, o fundador é avisado.
      if (cobranca.status === 'REFUNDED' || cobranca.status === 'UNDER_DISPUTE') {
        await deps.registro.registrarCobrancaNoCartao(p.id, cobranca.id)
        await deps.alertar({
          chave: `checkout-cobrando-${cobranca.status.toLowerCase()}:${cobranca.id}`,
          texto:
            `Cartão do checkout em cobrança achado como ${cobranca.status} na AbacatePay (conta ` +
            `${deps.contaId}, pagamento ${p.id}, ${reais(cobranca.amount)}). ` +
            (cobranca.status === 'REFUNDED'
              ? 'A cobrança foi devolvida; a conta foi liberada para um novo pagamento.'
              : 'A conta foi liberada para um novo pagamento; se ganhar a contestação, devolva ' +
                'um dos dois.'),
        })
        resolvidos.add(p.id)
        liberados.add(p.id)
        continue
      }
      const aplicado = await aplicarCobrancaDoCheckoutNoCartao(deps, p.id, cobranca)
      if (!aplicado) continue
      resolvidos.add(p.id)
      liberados.add(p.id)
      if (aplicado.tipo === 'confirmacao') {
        const alerta = alertaDaConfirmacao(deps.contaId, p.id, aplicado.confirmacao, {
          dadoComoNaoEnviado: aplicado.dadoComoNaoEnviado,
        })
        if (alerta) await deps.alertar(alerta)
      }
    }
  } catch (erro) {
    console.error('checkout: conciliação do cartão em cobrança falhou', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
  }

  // Parado há mais de um dia, depois da conciliação (pendente ou não achado): o fundador confere
  // no painel do provedor.
  for (const p of aConferir) {
    if (resolvidos.has(p.id) || agora - p.criadoEm <= COBRANDO_PARADO_APOS_MS) continue
    await deps.alertar({
      chave: `checkout-cobrando-parado:${p.id}`,
      texto:
        `Cartão do checkout em cobrança há mais de 24 horas sem resposta da AbacatePay (conta ` +
        `${deps.contaId}, pagamento ${p.id}, ${reais(p.valorCentavos)}). Confira a cobrança ` +
        `checkout:${p.id} no painel da AbacatePay.`,
    })
  }
  return cobrando.every((p) => liberados.has(p.id)) ? 'livre' : 'em_andamento'
}
