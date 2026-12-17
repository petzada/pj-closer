// Identidade da conta. A conta do PJ Closer é o usuário do login (tabela "user" do Better Auth):
// `contas.id` é o mesmo valor de `user.id`.
import { QUADROS_DO_ONBOARDING } from './onboarding'

/** Identificador de conta. É um texto com marca, para não ser confundido com outro identificador. */
export type IdConta = string & { readonly __marca: 'IdConta' }

/** Marca um texto como identificador de conta. Use só com valor vindo da sessão ou do banco. */
export function idConta(valor: string): IdConta {
  if (!valor) throw new Error('Identificador de conta vazio.')
  return valor as IdConta
}

export const PAPEIS_DA_CONTA = ['cliente', 'fundador'] as const
/** `fundador` opera o painel administrativo e não é cobrado. */
export type PapelDaConta = (typeof PAPEIS_DA_CONTA)[number]

export const ETAPAS_DO_ONBOARDING = [
  'aceite',
  'entrevista',
  'conexao',
  'busca',
  ...QUADROS_DO_ONBOARDING,
  'concluido',
] as const
/**
 * Etapa gravada em `contas.onboarding_etapa`. As quatro primeiras são do onboarding herdado (aceite
 * de risco, entrevista, conexão do número, primeira busca); os 7 quadros da fase A
 * (`QUADROS_DO_ONBOARDING`, E2) vêm depois delas e antes de `concluido`, porque a etapa só avança.
 * O E2 deixa de gravar as herdadas; elas saem da lista numa issue serial depois disso.
 */
export type EtapaDoOnboarding = (typeof ETAPAS_DO_ONBOARDING)[number]

/** Janela de envio da conta. Vale só para mensagens que o bot inicia. */
export interface JanelaDeEnvio {
  /** Dias da semana permitidos: 1 = segunda ... 6 = sábado. Domingo (0) nunca entra. */
  dias: number[]
  /** Minutos desde a meia-noite em Brasília. Limites: 480 (8h) a 1200 (20h). */
  inicioMinutos: number
  fimMinutos: number
}

/** Padrão: segunda a sexta, 9h às 18h. */
export const JANELA_PADRAO: JanelaDeEnvio = {
  dias: [1, 2, 3, 4, 5],
  inicioMinutos: 540,
  fimMinutos: 1080,
}

export const FUSO_DO_PRODUTO = 'America/Sao_Paulo'

/**
 * De onde veio a primeira visita de quem criou a conta: os parâmetros UTM do endereço de chegada
 * e a página de onde a pessoa veio. Gravada uma única vez, quando a conta nasce; contas criadas
 * sem UTM (ou antes desta medida) não têm origem.
 */
export interface OrigemDaConta {
  /**
   * `utm_source`: de onde veio (por exemplo `meta`, `ig`). `fbclid` quando o link não tinha UTM mas
   * veio do Facebook ou do Instagram (que marcam os links com `fbclid`, pagos ou não).
   */
  fonte: string | null
  /** `utm_medium`: o tipo de canal (por exemplo `paid_social`, `social`). */
  meio: string | null
  /** `utm_campaign`. */
  campanha: string | null
  /** `utm_content`: o anúncio ou o link (por exemplo `link_in_bio`). */
  conteudo: string | null
  /** `utm_term`. */
  termo: string | null
  /**
   * `utm_id`: o identificador do anúncio na Meta (`{{ad.id}}`). Não muda quando a campanha ou o
   * anúncio é renomeado. Ausente nas origens gravadas antes de 01/12/2026.
   */
  anuncio?: string | null
  /** Página de onde a pessoa veio (`document.referrer`), sem os parâmetros. */
  referencia: string | null
  /**
   * Página de entrada: só o caminho do endereço da primeira visita (por exemplo `/` ou
   * `/assinar`), sem parâmetros nem fragmento. Ausente nas origens gravadas antes de 30/11/2026.
   */
  paginaDeEntrada?: string | null
  /** Quando foi a primeira visita, em milissegundos. */
  visitaEm: number
}
