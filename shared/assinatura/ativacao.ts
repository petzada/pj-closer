// Ativação do pagante (decisão do fundador, 25/11/2026). Ativação é a primeira resposta de uma
// empresa abordada pelo bot em até 7 dias depois do primeiro pagamento confirmado. É o que o painel
// mede (`shared/db/repos/admin/ativacao.ts`) e o que os e-mails de progresso da primeira semana
// tentam proteger (`shared/email/progresso.ts`).
//
// E-mails de progresso: até 2, no dia 3 e no dia 6 contados do primeiro pagamento, para quem não
// entra no PJ Closer há 48 h. Cada um confere a condição de novo na hora do envio. Funções puras.
import { DIA_MS, HORA_MS, type Instante } from '../contratos/tempo'
import type { EstadoDaConexao } from '../contratos/whatsapp'

/** A janela da ativação: 7 dias desde o primeiro pagamento confirmado. */
export const JANELA_DA_ATIVACAO_MS = 7 * DIA_MS

/** Dia (contado do primeiro pagamento) em que cada e-mail de progresso pode sair. */
export const DIAS_DOS_EMAILS_DE_PROGRESSO = [3, 6] as const

export type NumeroDoEmailDeProgresso = 1 | 2

/** Tempo sem entrar no PJ Closer para o e-mail de progresso sair. */
export const SEM_ACESSO_PARA_PROGRESSO_MS = 48 * HORA_MS

/**
 * Folga depois da data da segunda cobrança antes de contar a conta como "não renovou": as novas
 * tentativas do cartão vão até 5 dias depois da primeira recusa (`ESPERAS_DO_CARTAO_MS`), e o
 * aviso do provedor pode chegar com atraso.
 */
export const FOLGA_DA_RENOVACAO_MS = 6 * DIA_MS

/** Sem o fim do período no primeiro pagamento, a segunda cobrança é 30 dias depois dele. */
export const PERIODO_PADRAO_MS = 30 * DIA_MS

/** Chave do e-mail na fila: um por número, por conta (o pagamento da primeira semana é um só). */
export function chaveDoEmailDeProgresso(numero: NumeroDoEmailDeProgresso): string {
  return `progresso:${numero}`
}

/** Ativou: a primeira resposta veio em até 7 dias depois do primeiro pagamento. */
export function ativou(primeiroPagoEm: Instante, primeiraRespostaEm: Instante | null): boolean {
  return (
    primeiraRespostaEm !== null &&
    primeiraRespostaEm >= primeiroPagoEm &&
    primeiraRespostaEm - primeiroPagoEm <= JANELA_DA_ATIVACAO_MS
  )
}

/**
 * Qual e-mail de progresso vale agora: o 1 do dia 3 até o dia 6, o 2 do dia 6 até o fim da
 * primeira semana. `null` antes do dia 3 ou depois dos 7 dias. Um e-mail 1 atrasado (motor parado)
 * não sai depois que o dia do 2 chegou.
 */
export function emailDeProgressoDaVez(
  primeiroPagoEm: Instante,
  agora: Instante,
): NumeroDoEmailDeProgresso | null {
  const passado = agora - primeiroPagoEm
  const [dia1, dia2] = DIAS_DOS_EMAILS_DE_PROGRESSO
  if (passado < dia1 * DIA_MS || passado >= JANELA_DA_ATIVACAO_MS) return null
  return passado < dia2 * DIA_MS ? 1 : 2
}

/**
 * A pessoa está há 48 h ou mais sem entrar no PJ Closer. O primeiro pagamento serve de piso (ela
 * estava no PJ Closer quando pagou), para a conta sem último acesso gravado.
 */
export function semAcessoPara(
  ultimoAcessoEm: Instante | null,
  primeiroPagoEm: Instante,
  agora: Instante,
): boolean {
  const ultimo = Math.max(ultimoAcessoEm ?? 0, primeiroPagoEm)
  return agora - ultimo >= SEM_ACESSO_PARA_PROGRESSO_MS
}

// ---------------------------------------------------------------------------------------------
// Métrica do painel
// ---------------------------------------------------------------------------------------------

/** Um pagante, como o painel lê para medir a ativação. */
export interface PaganteNaAtivacao {
  /** Primeiro pagamento confirmado (pago ou reembolsado depois). */
  primeiroPagoEm: Instante
  /** Fim do período coberto pelo primeiro pagamento: a data da segunda cobrança. */
  fimDoPrimeiroPeriodo: Instante | null
  /** Primeira resposta de empresa abordada pelo bot a partir do primeiro pagamento. */
  primeiraRespostaEm: Instante | null
  /** O segundo pagamento, pela ordem de confirmação: `pago` é renovação; reembolsado não conta. */
  segundoPagamento: 'pago' | 'reembolsado' | null
}

export interface RenovacaoDoGrupo {
  /** Contas que já passaram da data da segunda cobrança (com a folga). */
  contas: number
  renovaram: number
  taxa: number | null
}

export interface AtivacaoDosPagantes {
  /** Contas que pagaram ao menos uma vez. */
  pagantes: number
  /** Pagaram há 7 dias ou mais: a janela da ativação já fechou. */
  avaliados: number
  /** Dos avaliados, quantos ativaram. */
  ativados: number
  /** `ativados / avaliados`; `null` sem avaliados. */
  taxaDeAtivacao: number | null
  /** Ainda dentro dos 7 dias, e quantos desses já ativaram. */
  naPrimeiraSemana: number
  ativadosNaPrimeiraSemana: number
  /** Do primeiro pagamento à primeira resposta, entre quem já teve resposta (a qualquer tempo). */
  medianaAtePrimeiraRespostaMs: number | null
  comResposta: number
  /** Renovação (segundo pagamento confirmado, sem reembolso) de quem ativou e de quem não ativou. */
  renovacao: { ativaram: RenovacaoDoGrupo; naoAtivaram: RenovacaoDoGrupo; todos: RenovacaoDoGrupo }
}

function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null
  const ordenados = [...valores].sort((a, b) => a - b)
  const meio = Math.floor(ordenados.length / 2)
  return ordenados.length % 2 ? ordenados[meio] : (ordenados[meio - 1] + ordenados[meio]) / 2
}

function grupo(contas: number, renovaram: number): RenovacaoDoGrupo {
  return { contas, renovaram, taxa: contas > 0 ? renovaram / contas : null }
}

/** A segunda cobrança da conta já passou (com a folga): dá para dizer se renovou. */
export function chegouASegundaCobranca(pagante: PaganteNaAtivacao, agora: Instante): boolean {
  const segunda = pagante.fimDoPrimeiroPeriodo ?? pagante.primeiroPagoEm + PERIODO_PADRAO_MS
  return agora >= segunda + FOLGA_DA_RENOVACAO_MS
}

/** Os números da ativação a partir dos pagantes. Função pura. */
export function resumirAtivacao(
  pagantes: readonly PaganteNaAtivacao[],
  agora: Instante,
): AtivacaoDosPagantes {
  let avaliados = 0
  let ativados = 0
  let naPrimeiraSemana = 0
  let ativadosNaPrimeiraSemana = 0
  const tempos: number[] = []
  const renovacao = {
    ativaram: { contas: 0, renovaram: 0 },
    naoAtivaram: { contas: 0, renovaram: 0 },
  }
  for (const p of pagantes) {
    const ativouEm7 = ativou(p.primeiroPagoEm, p.primeiraRespostaEm)
    if (agora - p.primeiroPagoEm >= JANELA_DA_ATIVACAO_MS) {
      avaliados += 1
      if (ativouEm7) ativados += 1
    } else {
      naPrimeiraSemana += 1
      if (ativouEm7) ativadosNaPrimeiraSemana += 1
    }
    if (p.primeiraRespostaEm !== null && p.primeiraRespostaEm >= p.primeiroPagoEm) {
      tempos.push(p.primeiraRespostaEm - p.primeiroPagoEm)
    }
    if (chegouASegundaCobranca(p, agora)) {
      const alvo = ativouEm7 ? renovacao.ativaram : renovacao.naoAtivaram
      alvo.contas += 1
      if (p.segundoPagamento === 'pago') alvo.renovaram += 1
    }
  }
  const { ativaram, naoAtivaram } = renovacao
  return {
    pagantes: pagantes.length,
    avaliados,
    ativados,
    taxaDeAtivacao: avaliados > 0 ? ativados / avaliados : null,
    naPrimeiraSemana,
    ativadosNaPrimeiraSemana,
    medianaAtePrimeiraRespostaMs: mediana(tempos),
    comResposta: tempos.length,
    renovacao: {
      ativaram: grupo(ativaram.contas, ativaram.renovaram),
      naoAtivaram: grupo(naoAtivaram.contas, naoAtivaram.renovaram),
      todos: grupo(
        ativaram.contas + naoAtivaram.contas,
        ativaram.renovaram + naoAtivaram.renovaram,
      ),
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Ativação de quem pagou (entrega 4.5, 26/11/2026)
// ---------------------------------------------------------------------------------------------

/** Por que um pagante não está enviando, do primeiro passo que falta ao último. */
export type MotivoSemEnvio =
  /** Nunca conectou um número. */
  | 'sem_numero'
  /** Começou a conectar e o QR code ainda não foi lido. */
  | 'aguardando_qr'
  /** Já conectou, e o número está desconectado agora. */
  | 'numero_caiu'
  /** Os envios estão pausados (pela pessoa ou pela proteção do número). */
  | 'pausado'
  /** Nenhuma campanha ativa. */
  | 'sem_campanha'
  /** Há campanha ativa, mas sem empresa na fila. */
  | 'campanha_vazia'
  /** Tudo pronto e nada saiu nas últimas 24 horas. */
  | 'parado'

export const NOME_DO_MOTIVO_SEM_ENVIO: Record<MotivoSemEnvio, string> = {
  sem_numero: 'sem número',
  aguardando_qr: 'aguardando QR',
  numero_caiu: 'número caiu',
  pausado: 'pausado',
  sem_campanha: 'sem campanha',
  campanha_vazia: 'campanha vazia',
  parado: 'parado há 24 h',
}

export interface SituacaoDoPagante {
  primeiroPagoEm: Instante
  /** Estado da conexão viva; `null` sem conexão. */
  conexao: EstadoDaConexao | null
  /** Primeira vez que algum número da conta conectou. `null` = nunca. */
  conectouEm: Instante | null
  pausado: boolean
  campanhasAtivas: number
  /** Abordagens pendentes nas campanhas ativas. */
  naFila: number
  /** Última mensagem iniciada pelo bot. */
  ultimoEnvioEm: Instante | null
}

/** Tempo sem envio para o pagante contar como parado. */
export const SEM_ENVIO_PARA_ALERTA_MS = 24 * HORA_MS

/** Por que o pagante não está enviando agora, ou `null` se está (ou enviou nas últimas 24 h). */
export function motivoSemEnvio(s: SituacaoDoPagante, agora: Instante): MotivoSemEnvio | null {
  if (s.conexao !== 'conectada') {
    if (s.conectouEm === null) return s.conexao === 'aguardando_qr' ? 'aguardando_qr' : 'sem_numero'
    return 'numero_caiu'
  }
  if (s.ultimoEnvioEm !== null && agora - s.ultimoEnvioEm < SEM_ENVIO_PARA_ALERTA_MS) return null
  if (s.pausado) return 'pausado'
  if (s.campanhasAtivas === 0) return 'sem_campanha'
  if (s.naFila === 0) return 'campanha_vazia'
  // Conectou há pouco: a carência e a janela do dia ainda podem segurar o primeiro envio.
  const desde = Math.max(s.conectouEm ?? s.primeiroPagoEm, s.ultimoEnvioEm ?? 0)
  return agora - desde >= SEM_ENVIO_PARA_ALERTA_MS ? 'parado' : null
}

/** E-mails de ativação: sem número em 2 h e em 24 h; sem envio 24 h depois de conectar. */
export type EmailDeAtivacao = 'sem_numero_2h' | 'sem_numero_24h' | 'sem_envio_24h'

export function chaveDoEmailDeAtivacao(email: EmailDeAtivacao): string {
  return `ativacao:${email}`
}

/**
 * Qual e-mail de ativação vale agora, dentro da primeira semana depois do pagamento. Quem nunca
 * conectou recebe o de 2 horas e o de 24 horas; quem conectou e ficou 24 horas sem envio por um
 * motivo que a pessoa resolve (pausa ou falta de campanha) recebe um. Para quando o número conecta
 * ou o envio começa: a condição é conferida de novo na hora do envio.
 *
 * Campanha sem empresas na fila não entra mais aqui (decisão do fundador, 15/12/2026, #675): quem
 * cuida é o aviso de fila acabando, a qualquer tempo da assinatura e só quando o reabastecimento
 * automático não resolve (`shared/cotas/reabastecimento.ts`). Assim a pessoa não recebe os dois.
 */
export function emailDeAtivacaoDaVez(
  s: SituacaoDoPagante,
  agora: Instante,
): EmailDeAtivacao | null {
  const passado = agora - s.primeiroPagoEm
  if (passado < 2 * HORA_MS || passado >= JANELA_DA_ATIVACAO_MS) return null
  if (s.conectouEm === null && s.conexao !== 'conectada') {
    return passado >= 24 * HORA_MS ? 'sem_numero_24h' : 'sem_numero_2h'
  }
  const motivo = motivoSemEnvio(s, agora)
  if (motivo === 'pausado' || motivo === 'sem_campanha') {
    const desde = Math.max(s.conectouEm ?? s.primeiroPagoEm, s.primeiroPagoEm)
    return agora - desde >= SEM_ENVIO_PARA_ALERTA_MS ? 'sem_envio_24h' : null
  }
  return null
}
