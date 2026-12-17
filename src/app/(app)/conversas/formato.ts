// Textos de tempo, de dinheiro e da ficha da empresa das telas de conversas. Funções puras.
import { formatarNota, type FichaDaEmpresa } from '@shared/aviso-de-interessado/ficha'

const MINUTO = 60_000
const HORA = 60 * MINUTO
const DIA = 24 * HORA

/** Há quanto tempo, em poucas letras: "agora", "5 min", "2 h", "ontem", "3 dias", "12/10". */
export function haQuantoTempo(horario: number, agora: number): string {
  const passou = Math.max(0, agora - horario)
  if (passou < MINUTO) return 'agora'
  if (passou < HORA) return `${Math.floor(passou / MINUTO)} min`
  if (passou < DIA) return `${Math.floor(passou / HORA)} h`
  const dias = Math.floor(passou / DIA)
  if (dias === 1) return 'ontem'
  if (dias < 7) return `${dias} dias`
  return new Date(horario).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Sao_Paulo',
  })
}

/** Hora de uma mensagem no horário de Brasília: "14:05". */
export function horaDaMensagem(horario: number): string {
  return new Date(horario).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  })
}

/**
 * Quando acaba a pausa do bot, em Brasília: "hoje, 14:32", "amanhã, 14:32" ou "18/11, 14:32".
 */
export function fimDaPausa(horario: number, agora: number): string {
  const hora = horaDaMensagem(horario)
  const dia = diaDaMensagem(horario)
  if (dia === diaDaMensagem(agora)) return `hoje, ${hora}`
  if (dia === diaDaMensagem(agora + DIA)) return `amanhã, ${hora}`
  const data = new Date(horario).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Sao_Paulo',
  })
  return `${data}, ${hora}`
}

/** Chave do dia em Brasília (para separar as mensagens por dia). */
export function diaDaMensagem(horario: number): string {
  return new Date(horario).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

/** Dia e mês em Brasília: "20/12". */
export function diaEMes(horario: number): string {
  return new Date(horario).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Sao_Paulo',
  })
}

/** Rótulo do separador de dia: "Hoje", "Ontem" ou "12 de outubro". */
export function rotuloDoDia(horario: number, agora: number): string {
  const dia = diaDaMensagem(horario)
  if (dia === diaDaMensagem(agora)) return 'Hoje'
  if (dia === diaDaMensagem(agora - DIA)) return 'Ontem'
  return new Date(horario).toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'long',
    timeZone: 'America/Sao_Paulo',
  })
}

export function formatarReais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** Maior valor de venda aceito: R$ 10 milhões. */
export const MAIOR_VALOR_CENTAVOS = 1_000_000_000

/**
 * Lê um valor em reais como o usuário digita ("1500", "1.500", "1.500,50", "R$ 1500,5") e devolve
 * em centavos. Vazio devolve `null` (o valor é opcional). Texto que não é um valor devolve `'invalido'`.
 */
export function reaisParaCentavos(texto: string): number | null | 'invalido' {
  const limpo = texto.replace(/r\$/i, '').replace(/\s/g, '')
  if (!limpo) return null
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(limpo)) return 'invalido'
  // Com vírgula, ponto é separador de milhar. Sem vírgula, "1.500" é milhar e "1500.5" é decimal.
  const normalizado = limpo.includes(',')
    ? limpo.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(\.\d{3})+$/.test(limpo)
      ? limpo.replace(/\./g, '')
      : limpo
  const centavos = Math.round(Number(normalizado) * 100)
  if (!Number.isFinite(centavos) || centavos < 0 || centavos > MAIOR_VALOR_CENTAVOS)
    return 'invalido'
  return centavos
}

/** Telefone com DDI do Brasil em formato de leitura: "(11) 98765-4321". Outros ficam como estão. */
export function formatarTelefone(telefone: string): string {
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(telefone)
  return br ? `(${br[1]}) ${br[2]}-${br[3]}` : `+${telefone}`
}

/** As iniciais da empresa para a bolinha da lista: "Barbearia do Vítor" vira "BV". */
export function iniciais(nome: string): string {
  const palavras = nome
    .split(/\s+/)
    .filter((palavra) => /^\p{L}/u.test(palavra) && palavra.length > 2)
    .slice(0, 2)
  const letras = palavras.map((palavra) => palavra[0]).join('')
  return (letras || nome.trim()[0] || '#').toLocaleUpperCase('pt-BR')
}

/** O endereço do site como se lê: sem "https://", sem "www." e sem a barra do fim. */
export function siteParaLer(url: string): string {
  return url
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '')
}

const avaliacoesEmTexto = (avaliacoes: number) =>
  avaliacoes === 1 ? '1 avaliação' : `${avaliacoes} avaliações`

/** A nota na folha de detalhes: "Nota 4,8 no Google · 132 avaliações". `null` sem nota. */
export function notaDaFicha(ficha: Pick<FichaDaEmpresa, 'nota' | 'avaliacoes'>): string | null {
  if (ficha.nota === null) return null
  const nota = `Nota ${formatarNota(ficha.nota)} no Google`
  return ficha.avaliacoes > 0 ? `${nota} · ${avaliacoesEmTexto(ficha.avaliacoes)}` : nota
}

/**
 * A ficha numa linha, para o cartão do funil: "Barbearia · nota 4,8 (132) · barbeariadoze.exemplo.com.br".
 * Só o que houver; `null` sem nada para dizer (ficha só com o link do Maps, que mora no menu).
 */
export function fichaEmUmaLinha(ficha: FichaDaEmpresa | null | undefined): string | null {
  if (!ficha) return null
  const partes = [
    ficha.ramo,
    ficha.nota === null
      ? null
      : `nota ${formatarNota(ficha.nota)}${ficha.avaliacoes > 0 ? ` (${ficha.avaliacoes})` : ''}`,
    ficha.siteUrl ? siteParaLer(ficha.siteUrl) : null,
  ].filter((parte): parte is string => !!parte)
  return partes.length ? partes.join(' · ') : null
}
