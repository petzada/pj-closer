// Texto do aviso ao usuário quando uma conversa passa para ele (entrega 4.4, 26/11/2026): o mesmo
// no WhatsApp e no e-mail. Três avisos no total (na hora, 2 horas depois e no dia seguinte), com a
// empresa, a cidade, a última mensagem do lead (mascarada), o resumo, um link curto que abre a
// conversa e o número do aviso. Funções puras.
// Desde o tema 4 das melhorias do feedback, há também o reforço: mensagem nova do lead enquanto a
// conversa espera o usuário, fora da contagem dos três avisos.
// Desde o tema 8, o aviso leva também a ficha da empresa em até duas linhas (ramo, nota, site e
// link do Maps, o que houver) e o resumo que a IA escreveu na passagem (`passagens.resumo_do_lead`),
// que toma o lugar do motivo curto da decisão quando existe. Sem esse resumo, o aviso leva até três
// fatos que o lead contou (tema 5, item 3), curtos.
import { mascararDadosSensiveis } from '../agente/mascarar'
import type { MotivoDaPassagem } from '../contratos/funil'
import { linhasDaFicha, type FichaDaEmpresa } from './ficha'

export { fichaDoLead, linhasDaFicha, type FichaDaEmpresa, type LeadDaFicha } from './ficha'

/** Avisos de uma passagem: o primeiro e os dois lembretes. */
export const TOTAL_DE_AVISOS = 3

/** Fatos do lead no aviso sem resumo da IA (tema 5, item 3) e o tamanho de cada um. */
const FATOS_NO_AVISO = 3
const TAMANHO_DO_FATO_NO_AVISO = 80

/** Tamanho máximo da última mensagem do lead citada no aviso. */
const TAMANHO_DA_CITACAO = 200

export const MOTIVO_PARA_O_USUARIO: Record<MotivoDaPassagem, string> = {
  interesse: 'demonstrou interesse',
  pergunta_fora_do_perfil: 'fez uma pergunta que só você sabe responder',
  imagem: 'mandou uma imagem',
  teto_de_mensagens: 'a conversa chegou ao limite de mensagens do seu vendedor',
  fora_do_criterio: 'ficou fora do critério da qualificação; você decide se segue',
  sem_resposta_do_assistente: 'seu vendedor não conseguiu responder',
  possivel_mensagem_automatica:
    'mandou algo que parece mensagem automática; confira se é uma pessoa',
  outro_canal: 'indicou outro número ou canal para falar com a empresa',
  numero_de_outro_vendedor: 'escreveu no número de outro vendedor seu; responda pelo número dele',
}

export interface DadosDoAvisoDeInteressado {
  /**
   * 1 = na hora; 2 = lembrete de 2 horas; 3 = lembrete do dia seguinte; `reforco` = o lead mandou
   * mensagem nova enquanto a conversa espera (fora da contagem).
   */
  numero: 1 | 2 | 3 | 'reforco'
  esperandoHaMs: number
  empresa: string
  cidade: string | null
  /** Última mensagem do lead, sem máscara (a máscara é aplicada aqui). */
  ultimaMensagem: string | null
  resumo: string
  motivo: MotivoDaPassagem
  /** Endereço que abre a conversa (`linkDaConversa`). */
  link: string
  /** Ficha da empresa (tema 8). Ausente ou `null`: o aviso sai sem ela. */
  ficha?: FichaDaEmpresa | null
  /** Resumo que a IA escreveu na passagem (tema 8, item 3). Ausente: vale `resumo`. */
  resumoDoLead?: string | null
  /** Fatos que o lead contou (tema 5, item 3): entram só quando não há `resumoDoLead`. */
  fatosDoLead?: string[] | null
}

/**
 * O que o e-mail de passagem leva além de `DadosDoEmail` (ficha e resumo, tema 8). Gravado junto
 * dos dados do e-mail na fila (JSON); e-mails antigos não têm e saem sem.
 */
export interface ExtraDoEmailDePassagem {
  ficha?: FichaDaEmpresa | null
  resumoDoLead?: string | null
  fatosDoLead?: string[] | null
}

/** Código curto da conversa no link do aviso: os 10 primeiros caracteres do id, sem hífen. */
export function codigoCurtoDaConversa(conversaId: string): string {
  return conversaId.replace(/-/g, '').slice(0, 10).toLowerCase()
}

/** Link curto que abre a conversa: `pjcloser.com/c/<código>`. */
export function linkDaConversa(siteUrl: string, conversaId: string): string {
  const site = (siteUrl || 'https://pjcloser.com').replace(/\/+$/, '')
  return `${site}/c/${codigoCurtoDaConversa(conversaId)}`
}

/** `5 min`, `2 h`, `1 dia`. */
export function descreverEspera(ms: number): string {
  const minutos = Math.max(0, Math.floor(ms / 60_000))
  if (minutos < 60) return minutos <= 1 ? '1 min' : `${minutos} min`
  const horas = Math.floor(minutos / 60)
  if (horas < 24) return `${horas} h`
  const dias = Math.floor(horas / 24)
  return dias === 1 ? '1 dia' : `${dias} dias`
}

/** Linha de citação, numa linha só, mascarada e curta. `null` sem mensagem. */
function citacao(texto: string | null): string | null {
  const limpo = mascararDadosSensiveis((texto ?? '').replace(/\s+/g, ' ').trim())
  if (!limpo) return null
  const curto =
    limpo.length > TAMANHO_DA_CITACAO ? `${limpo.slice(0, TAMANHO_DA_CITACAO - 1)}…` : limpo
  return `“${curto}”`
}

/** Até três fatos do lead, numa linha cada, mascarados e curtos. */
function fatosCurtos(fatos: string[] | null | undefined): string[] {
  return (fatos ?? [])
    .map((fato) => mascararDadosSensiveis(fato.replace(/\s+/g, ' ').trim()))
    .filter(Boolean)
    .slice(0, FATOS_NO_AVISO)
    .map((fato) =>
      fato.length > TAMANHO_DO_FATO_NO_AVISO
        ? `${fato.slice(0, TAMANHO_DO_FATO_NO_AVISO - 1).trimEnd()}…`
        : fato,
    )
}

/** Título do aviso: o primeiro chama, os lembretes dizem há quanto tempo a empresa espera. */
export function tituloDoAviso(dados: DadosDoAvisoDeInteressado): string {
  if (dados.numero === 'reforco') {
    const quem = dados.motivo === 'interesse' ? '🔥 Interessado' : '💬 Empresa'
    return `${quem} mandou mensagem nova (esperando há ${descreverEspera(dados.esperandoHaMs)})`
  }
  const quem = dados.motivo === 'interesse' ? '🔥 Interessado esperando' : '💬 Conversa esperando'
  return dados.numero === 1
    ? `${quem} sua resposta`
    : `${quem} há ${descreverEspera(dados.esperandoHaMs)}`
}

/** Corpo do aviso, linha a linha (sem o título). */
export function linhasDoAviso(dados: DadosDoAvisoDeInteressado): string[] {
  const empresa = dados.cidade ? `${dados.empresa} (${dados.cidade})` : dados.empresa
  const fala = citacao(dados.ultimaMensagem)
  const resumoDoLead = (dados.resumoDoLead ?? '')
    .split('\n')
    .map((linha) => linha.trim())
    .filter(Boolean)
  const fatos = resumoDoLead.length ? [] : fatosCurtos(dados.fatosDoLead)
  return [
    empresa,
    ...linhasDaFicha(dados.ficha),
    ...(fala ? [fala] : []),
    '',
    ...(dados.motivo === 'interesse' ? [] : [`Motivo: ${MOTIVO_PARA_O_USUARIO[dados.motivo]}.`]),
    ...(resumoDoLead.length
      ? ['Resumo:', ...resumoDoLead]
      : [`Resumo: ${dados.resumo.trim() || 'sem resumo.'}`]),
    ...(fatos.length ? ['O que a empresa contou:', ...fatos.map((fato) => `- ${fato}`)] : []),
    `Responder: ${dados.link}`,
    ...(dados.numero === 'reforco' ? [] : [`(lembrete ${dados.numero} de ${TOTAL_DE_AVISOS})`]),
  ]
}

/** O aviso pronto para o WhatsApp: título em negrito e o corpo. */
export function avisoNoWhatsapp(dados: DadosDoAvisoDeInteressado): string {
  return [`*${tituloDoAviso(dados)}*`, ...linhasDoAviso(dados)].join('\n')
}
