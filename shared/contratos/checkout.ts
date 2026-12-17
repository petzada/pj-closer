// Planos da fase A e checkout do fim do onboarding (RF7, RF50, RF52). Dono: E9 (Comercial, E9.1).
//
// Interface E9 → E2: `Checkout` inicia o pagamento do plano escolhido no último quadro do
// onboarding e diz quando ele foi pago (o pagamento libera o primeiro envio). Dublê para teste:
// `checkoutDeTeste` em `./dubles`.
//
// Os planos da fase A são os planos da assinatura (`PLANOS_DA_ASSINATURA`, `./assinatura`,
// gravados em `assinaturas.plano` e `pagamentos.plano`) desde a S1 (#104).
import type { IdConta } from './conta'
import type { Instante } from './tempo'

/** Planos da fase A (RF50, D22.1), na ordem da página de preço. */
export const PLANOS_DA_FASE_A = ['inicial', 'crescimento', 'escala'] as const
export type PlanoDaFaseA = (typeof PLANOS_DA_FASE_A)[number]

/** Meios do checkout da fase A (RF52): cartão (AbacatePay) e Pix (Woovi). */
export const MEIOS_DO_CHECKOUT = ['cartao', 'pix'] as const
export type MeioDoCheckout = (typeof MEIOS_DO_CHECKOUT)[number]

/**
 * Teto técnico de agentes adicionais da fase A (`assinaturas.agentes_adicionais`, RF50) num pedido:
 * o PRD não põe teto; este só barra número absurdo (o mesmo do `TETO_DE_EXTRAS_POR_PEDIDO` de
 * `shared/assinatura/planos-da-fase-a.ts`). Não confundir com `MAXIMO_DE_ADICIONAIS`
 * (`./vendedor`), o vendedor adicional herdado de R$ 29,90.
 */
export const MAXIMO_DE_AGENTES_ADICIONAIS = 50

export interface PedidoDeCheckout {
  plano: PlanoDaFaseA
  meio: MeioDoCheckout
  /** Agentes além dos do plano (R$ 197/mês cada), até `MAXIMO_DE_AGENTES_ADICIONAIS`. */
  agentesAdicionais: number
  /** Pacotes de +500 empresas abordadas (R$ 97/mês cada). */
  pacotesDeEmpresasExtras: number
}

/** O que a tela faz depois de iniciar. */
export type InicioDoCheckout =
  /** A tela tokeniza o cartão com a chave pública e confirma pelo `pagamentoId`. */
  | { tipo: 'cartao'; pagamentoId: string; valorCentavos: number }
  /** A tela mostra o QR e o copia e cola até `expiraEm`. */
  | {
      tipo: 'pix'
      pagamentoId: string
      valorCentavos: number
      copiaECola: string
      expiraEm: Instante
    }
  /** A conta já tem a assinatura paga: segue sem cobrar de novo. */
  | { tipo: 'ja_paga' }

export const SITUACOES_DO_CHECKOUT = ['sem_pedido', 'aguardando', 'paga', 'recusada'] as const
export type SituacaoDoCheckout = (typeof SITUACOES_DO_CHECKOUT)[number]

/** Interface E9 → E2 (RF7). A implementação nasce presa a uma conta. */
export interface Checkout {
  /**
   * Inicia (ou retoma) o pagamento. Repetir com o mesmo pedido devolve o mesmo pagamento enquanto
   * ele estiver aberto: dois cliques não cobram duas vezes.
   */
  iniciar(pedido: PedidoDeCheckout): Promise<InicioDoCheckout>
  situacao(): Promise<SituacaoDoCheckout>
}

/**
 * Estados de um pagamento do checkout:
 * - `aguardando`: aberto, esperando o provedor;
 * - `cobrando`: só no cartão, a cobrança foi enviada à AbacatePay e a resposta ainda não chegou
 *   (trava contra dois cliques: um só cobra). A resposta ou o aviso decidem;
 * - `paga`: confirmado pelo provedor. No máximo um por conta;
 * - `recusada`: o provedor recusou (cartão negado, Pix expirado);
 * - `valor_divergente`: o provedor confirmou outro valor. Não cobre nada: o fundador confere e
 *   devolve;
 * - `substituida`: a pessoa mudou o pedido (outro plano, meio ou extras) ou o Pix venceu antes de
 *   pagar;
 * - `paga_em_dobro`: confirmado depois de outro já pago (um Pix antigo pago depois do novo). Não
 *   cobre nada: o fundador devolve (devolução manual);
 * - `descartada`: o Pix aberto por um clique que perdeu a gravação para outro (dois cliques, ou a
 *   confirmação chegando no meio). Fica registrado só para o mandato dele ser cancelado.
 */
export const ESTADOS_DO_PAGAMENTO_DO_CHECKOUT = [
  'aguardando',
  'cobrando',
  'paga',
  'recusada',
  'valor_divergente',
  'substituida',
  'paga_em_dobro',
  'descartada',
] as const
export type EstadoDoPagamentoDoCheckout = (typeof ESTADOS_DO_PAGAMENTO_DO_CHECKOUT)[number]

export interface MandatoDoPix {
  /** A recorrência no provedor (o `globalID` da Woovi). */
  idNoProvedor: string
  copiaECola: string
  /** Até quando a pessoa pode autorizar. */
  expiraEm: Instante
  /** Quando o mandato foi cancelado no provedor. `null` enquanto pode cobrar. */
  mandatoCanceladoEm: Instante | null
}

export interface PagamentoDoCheckout {
  id: string
  pedido: PedidoDeCheckout
  /** A mensalidade do pedido na hora em que foi aberto, em centavos. */
  valorCentavos: number
  estado: EstadoDoPagamentoDoCheckout
  criadoEm: Instante
  /** Só no Pix: o mandato do Pix Automático. */
  pix: MandatoDoPix | null
  /**
   * Só no cartão: a cobrança na AbacatePay (`card_...`), gravada quando a resposta chega. A
   * renovação (E9.2) tira dela o token permanente do cartão (`obterCobranca`).
   */
  cobrancaNoCartao: string | null
}

/**
 * Onde o checkout guarda os pagamentos de uma conta. A implementação nasce presa à conta. Os
 * `descartada` não contam como "o mais novo" em nada daqui.
 *
 * Implementação no D1: `registroDoCheckout` (`shared/db/repos/checkout/`). Como ela cumpre isto:
 * - a ordem de `listar` e o "mais novo" de `abrir` vêm de uma sequência própria da conta (inteiro
 *   crescente gravado na inserção), não só de `criadoEm`: dois cliques no mesmo milissegundo
 *   empatam no relógio;
 * - "no máximo um `paga` por conta" é um índice único parcial (`conta_id` onde `estado = 'paga'`),
 *   que faz `trocarEstado(..., 'paga')` e `abrir` falharem por construção, sem depender de leitura;
 * - `mandatoCanceladoEm` é coluna anulável; `abrir` e `trocarEstado` são escritas condicionais
 *   (trava otimista), numa transação só (`batch`).
 */
export interface RegistroDoCheckout {
  /** Os pagamentos da conta, do mais antigo ao mais novo. */
  listar(): Promise<PagamentoDoCheckout[]>
  /**
   * Grava `novo` como o pagamento mais novo da conta, de uma vez, só se nenhum pagamento da conta
   * estiver `paga` e o mais novo (sem os `descartada`) ainda for `anteriorId` (`null`: a conta não
   * tinha nenhum). Na mesma escrita, o anterior passa a `substituida` só se ainda estiver
   * `aguardando` (um pago ou recusado fica como está). Devolve `false`, sem gravar, se não puder.
   */
  abrir(novo: PagamentoDoCheckout, anteriorId: string | null): Promise<boolean>
  /** Grava o pagamento de um clique que perdeu a gravação, em `descartada`. Idempotente pelo id. */
  descartar(pagamento: PagamentoDoCheckout): Promise<void>
  /**
   * Troca o estado só se ainda for `de` (trava otimista). Para `paga`, só troca se nenhum outro
   * pagamento da conta estiver `paga`. Devolve se trocou.
   */
  trocarEstado(
    id: string,
    de: EstadoDoPagamentoDoCheckout,
    para: EstadoDoPagamentoDoCheckout,
  ): Promise<boolean>
  /** Marca o mandato do pagamento como cancelado em `em`, se ainda não estava. */
  marcarMandatoCancelado(id: string, em: Instante): Promise<void>
  /** Grava a cobrança do cartão do pagamento, se ainda não tinha. Idempotente. */
  registrarCobrancaNoCartao(id: string, idNoProvedor: string): Promise<void>
}

/**
 * Porta entre contas da conciliação (a rotina do motor que repassa os mandatos pendentes de todas
 * as contas). Implementação: `mandatosPendentesEntreContas` (`shared/db/repos/checkout/`), por
 * `entreContas`, com o índice parcial dos mandatos não cancelados.
 */
export interface MandatosPendentesEntreContas {
  /**
   * As contas com algum pagamento no Pix com o mandato ainda não cancelado e que não seja o pago
   * vigente (`estado <> 'paga'`). Sem esse filtro, toda conta paga no Pix voltaria em toda rodada.
   */
  contasComMandatoVivo(): Promise<IdConta[]>
}
