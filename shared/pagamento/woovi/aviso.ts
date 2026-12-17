// Leitura dos avisos (webhooks) da Woovi que importam para a assinatura por Pix Automático.
// https://developers.woovi.com/docs/pix-automatic/webhooks/pix-automatic-webhooks
// https://developers.woovi.com/en/docs/webhook/webhook-events-type
//
// - `PIX_AUTOMATIC_APPROVED` / `PIX_AUTOMATIC_REJECTED`: o corpo é a RECORRÊNCIA (`globalID`).
//   REJECTED vale para a autorização recusada e para a revogada depois pelo cliente no banco.
// - `PIX_AUTOMATIC_COBR_*`: o corpo é a PARCELA (`globalID` da parcela e
//   `paymentSubscriptionGlobalID` da recorrência). COMPLETED = paga; REJECTED = falhou depois de
//   todas as tentativas (chega uma vez só).
// - Devolução: `PIX_TRANSACTION_REFUND_SENT_CONFIRMED` (atual; o corpo traz `refundTransaction` e
//   `originalTransaction`) e `OPENPIX:TRANSACTION_REFUND_RECEIVED` (antigo, ainda enviado; traz
//   `charge` e `pix`). A devolução nunca muda a assinatura sozinha: vira alerta ao fundador
//   (`processar.ts`).
// - Devolução que não foi concluída: `PIX_TRANSACTION_REFUND_SENT_REJECTED` (mesmo corpo da
//   confirmada, mais `error` com o motivo). O dinheiro não voltou para o cliente.
// - Contestação (MED): `OPENPIX:DISPUTE_CREATED`, `_ACCEPTED`, `_REJECTED` e `_CANCELED`. O corpo
//   traz `dispute` com `endToEndId` (o Pix contestado), `status`, `value` e `disputeReason`, além
//   de nome, e-mail e telefone de quem contestou, que não são gravados. Só a contestação de MED
//   traz `sentOrReceived`: `SENT` é a que a nossa conta abriu, e não é de pagamento recebido.
//   Exemplos: https://developers.woovi.com/docs/webhook/examples/webhook-created-payload e
//   https://developers.woovi.com/docs/webhook/examples/webhook-refund-sent-rejected
// - Os outros eventos da lista da documentação (cobranças avulsas, TED, boleto, cadastro de conta,
//   devolução recebida, etapas intermediárias do Pix Automático) não mexem na assinatura: 200 e
//   nada gravado. Evento fora da lista também recebe 200, e o nome dele vai para o log.
//
// O corpo da Woovi traz CPF, e-mail, telefone e endereço do pagador. Só o resumo abaixo é gravado.
import { centavos, comoRegistro, texto } from './cliente'

export const EVENTOS_DA_WOOVI = {
  autorizada: 'PIX_AUTOMATIC_APPROVED',
  autorizacaoRecusada: 'PIX_AUTOMATIC_REJECTED',
  parcelaPaga: 'PIX_AUTOMATIC_COBR_COMPLETED',
  parcelaRecusada: 'PIX_AUTOMATIC_COBR_REJECTED',
  devolucao: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
  devolucaoAntiga: 'OPENPIX:TRANSACTION_REFUND_RECEIVED',
  devolucaoRejeitada: 'PIX_TRANSACTION_REFUND_SENT_REJECTED',
  contestacaoAberta: 'OPENPIX:DISPUTE_CREATED',
  contestacaoAceita: 'OPENPIX:DISPUTE_ACCEPTED',
  contestacaoRejeitada: 'OPENPIX:DISPUTE_REJECTED',
  contestacaoCancelada: 'OPENPIX:DISPUTE_CANCELED',
} as const

/**
 * Eventos da documentação que não pedem nada da assinatura. Servem só para separar o evento
 * conhecido do desconhecido (que vai para o log): a lista é a de
 * https://developers.woovi.com/docs/webhook/webhook-events-type, conferida em 18/11/2026.
 */
const EVENTOS_SEM_ACAO: ReadonlySet<string> = new Set([
  EVENTOS_DA_WOOVI.autorizada,
  'PIX_AUTOMATIC_COBR_CREATED',
  'PIX_AUTOMATIC_COBR_APPROVED',
  'PIX_AUTOMATIC_COBR_TRY_REQUESTED',
  'PIX_AUTOMATIC_COBR_TRY_REJECTED',
  'OPENPIX:CHARGE_COMPLETED',
  'OPENPIX:CHARGE_EXPIRED',
  'OPENPIX:CHARGE_CREATED',
  'OPENPIX:CHARGE_COMPLETED_NOT_SAME_CUSTOMER_PAYER',
  'OPENPIX:TRANSACTION_RECEIVED',
  'PIX_TRANSACTION_REFUND_RECEIVED_CONFIRMED',
  'PIX_TRANSACTION_REFUND_RECEIVED_REJECTED',
  'OPENPIX:MOVEMENT_CONFIRMED',
  'OPENPIX:MOVEMENT_FAILED',
  'OPENPIX:MOVEMENT_REMOVED',
  'BOLETO_SETTLED',
  'TED_OUT_CONFIRMED',
  'TED_OUT_REJECTED',
  'TED_IN_CONFIRMED',
  'TED_IN_REJECTED',
  'TED_REFUND_SENT_CONFIRMED',
  'TED_REFUND_RECEIVED_CONFIRMED',
  'ACCOUNT_REGISTER_APPROVED',
  'ACCOUNT_REGISTER_REJECTED',
  'ACCOUNT_REGISTER_PENDING',
  'ACCOUNT_REGISTER_STEP_UPDATED',
  'ACCOUNT_REGISTER_IN_REVIEW',
  'ACCOUNT_REGISTER_DOCUMENTS_REQUESTED',
  'ACCOUNT_REGISTER_RFI_RESOLVED',
])

const TIPOS_DO_AVISO = [
  'pagamento',
  'falha',
  'cancelamento',
  'devolucao',
  'devolucao_rejeitada',
  'contestacao',
] as const

export type TipoDoAviso = (typeof TIPOS_DO_AVISO)[number]

/** Em que pé está a contestação, pelo evento. */
export type FaseDaContestacaoDoPix = 'aberta' | 'aceita' | 'rejeitada' | 'cancelada'

const FASE_DA_CONTESTACAO: Record<string, FaseDaContestacaoDoPix> = {
  [EVENTOS_DA_WOOVI.contestacaoAberta]: 'aberta',
  [EVENTOS_DA_WOOVI.contestacaoAceita]: 'aceita',
  [EVENTOS_DA_WOOVI.contestacaoRejeitada]: 'rejeitada',
  [EVENTOS_DA_WOOVI.contestacaoCancelada]: 'cancelada',
}

export function faseDaContestacao(evento: string): FaseDaContestacaoDoPix | null {
  return FASE_DA_CONTESTACAO[evento] ?? null
}

/** O que fica gravado em `avisos_recebidos.corpo` (sem dado pessoal do pagador). */
export interface ResumoDoAviso {
  tipo: TipoDoAviso
  evento: string
  /** `globalID` da recorrência na Woovi. */
  idRecorrencia: string | null
  /** `globalID` da parcela (cobranças). É o `idNoProvedor` do pagamento. */
  idParcela: string | null
  valorCentavos: number | null
  /**
   * Motivo, quando há: da recusa (`cobr.rejectCode`), da devolução que não saiu (`error`) ou da
   * contestação (`dispute.disputeReason`). Texto do provedor, sem dado do pagador.
   */
  motivo: string | null
  /**
   * Identificadores do pagamento devolvido ou contestado que o aviso trouxe (para achar a conta).
   * No formato atual é o `endToEndId` do Pix original, que se compara com o da parcela na Woovi.
   */
  idsDaDevolucao: string[]
  /** Devolução: o `endToEndId` do Pix de devolução. Contestação: o do Pix contestado. */
  referencia: string | null
}

export type LeituraDoAviso =
  /** Aviso a gravar e processar. `chave` é única por fato (idempotência na entrada). */
  | { acao: 'processar'; chave: string; resumo: ResumoDoAviso }
  /**
   * Aviso válido que não pede nada (autorização aprovada, tentativa intermediária, outros).
   * `conhecido: false` quando o evento não está na documentação da Woovi.
   */
  | { acao: 'ignorar'; evento: string; conhecido: boolean }
  /** Assinado, mas sem os campos que o evento exige. */
  | { acao: 'invalido'; evento: string }

/**
 * Ping que a Woovi manda ao cadastrar o endereço no painel (sem assinatura válida): corpo vazio,
 * JSON inválido ou `{ evento: 'teste_webhook' }`. Responde-se 200 sem processar nada.
 */
export function pingDeCadastro(corpoBruto: string): boolean {
  if (!corpoBruto.trim()) return true
  let corpo: unknown
  try {
    corpo = JSON.parse(corpoBruto)
  } catch {
    return false
  }
  const registro = comoRegistro(corpo)
  return registro?.evento === 'teste_webhook' && texto(registro.event) === null
}

function idsDaDevolucao(corpo: Record<string, unknown>): string[] {
  const ids = new Set<string>()
  const adicionar = (valor: unknown) => {
    const id = texto(valor)
    if (id) ids.add(id)
  }
  // `originalTransaction` é o pagamento devolvido no formato atual (`PIX_TRANSACTION_REFUND_*`); as
  // outras chaves são do formato antigo.
  for (const chave of [
    'originalTransaction',
    'charge',
    'transaction',
    'pix',
    'refund',
    'installment',
  ]) {
    const parte = comoRegistro(corpo[chave])
    if (!parte) continue
    if (chave === 'originalTransaction') adicionar(parte.endToEndId)
    adicionar(parte.globalID)
    adicionar(parte.identifier)
    adicionar(parte.installmentId)
    adicionar(parte.paymentSubscriptionInstallmentGlobalID)
  }
  adicionar(corpo.installmentGlobalID)
  return [...ids]
}

/** Nome do evento numa linha só e curto: vem do corpo do aviso e vai para o log. */
function nomeDoEvento(valor: unknown): string {
  const nome = texto(valor)
    ?.replace(/[^\w:.-]+/g, ' ')
    .trim()
    .slice(0, 80)
  return nome || 'desconhecido'
}

/** Texto curto do provedor (motivo), numa linha. */
function textoCurto(valor: unknown): string | null {
  const lido = texto(valor)?.replace(/\s+/g, ' ').trim().slice(0, 160)
  return lido || null
}

/** Classifica o aviso já autenticado. Puro, para teste. */
export function lerAviso(corpo: unknown): LeituraDoAviso {
  const registro = comoRegistro(corpo)
  const evento = nomeDoEvento(registro?.event)
  if (!registro) return { acao: 'invalido', evento }

  const vazio = {
    idRecorrencia: null,
    idParcela: null,
    valorCentavos: null,
    motivo: null,
    referencia: null,
  }
  switch (evento) {
    case EVENTOS_DA_WOOVI.parcelaPaga:
    case EVENTOS_DA_WOOVI.parcelaRecusada: {
      const idParcela = texto(registro.globalID)
      const idRecorrencia = texto(registro.paymentSubscriptionGlobalID)
      if (!idParcela || !idRecorrencia) return { acao: 'invalido', evento }
      const tipo: TipoDoAviso = evento === EVENTOS_DA_WOOVI.parcelaPaga ? 'pagamento' : 'falha'
      return {
        acao: 'processar',
        chave: `${evento}:${idParcela}`,
        resumo: {
          tipo,
          evento,
          idRecorrencia,
          idParcela,
          valorCentavos: centavos(registro.value),
          motivo: texto(comoRegistro(registro.cobr)?.rejectCode),
          idsDaDevolucao: [],
          referencia: null,
        },
      }
    }
    case EVENTOS_DA_WOOVI.autorizacaoRecusada: {
      const idRecorrencia = texto(registro.globalID)
      if (!idRecorrencia) return { acao: 'invalido', evento }
      return {
        acao: 'processar',
        chave: `${evento}:${idRecorrencia}`,
        resumo: { tipo: 'cancelamento', evento, ...vazio, idRecorrencia, idsDaDevolucao: [] },
      }
    }
    case EVENTOS_DA_WOOVI.devolucao:
    case EVENTOS_DA_WOOVI.devolucaoRejeitada:
    case EVENTOS_DA_WOOVI.devolucaoAntiga: {
      const ids = idsDaDevolucao(registro)
      const pix =
        comoRegistro(registro.refundTransaction) ??
        comoRegistro(registro.pix) ??
        comoRegistro(registro.refund)
      // Devoluções parciais do mesmo pagamento são fatos diferentes: o Pix devolvido distingue.
      const referencia =
        texto(pix?.endToEndId) ?? texto(pix?.returnIdentification) ?? texto(pix?.correlationID)
      if (ids.length === 0 || !referencia) return { acao: 'invalido', evento }
      return {
        acao: 'processar',
        chave: `${evento}:${referencia}`,
        resumo: {
          tipo:
            evento === EVENTOS_DA_WOOVI.devolucaoRejeitada ? 'devolucao_rejeitada' : 'devolucao',
          evento,
          ...vazio,
          valorCentavos: centavos(pix?.value),
          motivo:
            evento === EVENTOS_DA_WOOVI.devolucaoRejeitada ? textoCurto(registro.error) : null,
          idsDaDevolucao: ids,
          referencia,
        },
      }
    }
    case EVENTOS_DA_WOOVI.contestacaoAberta:
    case EVENTOS_DA_WOOVI.contestacaoAceita:
    case EVENTOS_DA_WOOVI.contestacaoRejeitada:
    case EVENTOS_DA_WOOVI.contestacaoCancelada: {
      const contestacao = comoRegistro(registro.dispute)
      // Contestação que a nossa conta abriu contra um Pix que ela enviou: não é de assinatura.
      const sentido = texto(contestacao?.sentOrReceived) ?? texto(registro.sentOrReceived)
      if (sentido === 'SENT') return { acao: 'ignorar', evento, conhecido: true }
      const pixContestado = texto(contestacao?.endToEndId)
      if (!pixContestado) return { acao: 'invalido', evento }
      return {
        acao: 'processar',
        // Um fato por Pix e por fase: aberta, aceita, rejeitada e cancelada são avisos diferentes.
        chave: `${evento}:${pixContestado}`,
        resumo: {
          tipo: 'contestacao',
          evento,
          ...vazio,
          // O valor da contestação não é gravado: a documentação não diz a unidade. O valor que vai
          // para o fundador é o do pagamento registrado no PJ Closer.
          motivo: textoCurto(contestacao?.disputeReason),
          idsDaDevolucao: [pixContestado],
          referencia: pixContestado,
        },
      }
    }
    default:
      return { acao: 'ignorar', evento, conhecido: EVENTOS_SEM_ACAO.has(evento) }
  }
}

/** Lê o resumo gravado em `avisos_recebidos.corpo`. */
export function resumoGravado(corpo: unknown): ResumoDoAviso | null {
  const r = comoRegistro(corpo)
  const tipo = texto(r?.tipo)
  if (!r || !tipo || !(TIPOS_DO_AVISO as readonly string[]).includes(tipo)) return null
  return {
    tipo: tipo as TipoDoAviso,
    evento: texto(r.evento) ?? 'desconhecido',
    idRecorrencia: texto(r.idRecorrencia),
    idParcela: texto(r.idParcela),
    valorCentavos: centavos(r.valorCentavos),
    motivo: texto(r.motivo),
    idsDaDevolucao: Array.isArray(r.idsDaDevolucao)
      ? r.idsDaDevolucao.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [],
    referencia: texto(r.referencia),
  }
}
