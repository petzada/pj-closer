// Ficha da empresa (melhorias do feedback, tema 8, itens 1, 2 e 5): ramo (categoria do Google),
// nota, número de avaliações, endereço do site e link do Google Maps, o que houver. Endereço e
// horário não entram. Lead da Receita (e, no futuro, de planilha) não tem dado do Maps: a ficha
// mostra o que tiver, e fica vazia (`null`) sem nada. Funções puras: quem lê o lead é o repositório
// de passagens (`fichaEResumo`, `fichasEResumos`) e o motor (aviso de interessado).

/** A ficha pronta para as telas e para o aviso. Campos ausentes vêm `null`. */
export interface FichaDaEmpresa {
  /** Categoria do Google ("Barbearia"). */
  ramo: string | null
  /** Nota média no Google (0 a 5). `null` sem nota. */
  nota: number | null
  /** Número de avaliações no Google. `0` sem avaliações conhecidas. */
  avaliacoes: number
  /** Endereço do site como o Google Maps informa. */
  siteUrl: string | null
  /** Link do lugar no Google Maps (botão "Ver no Google Maps"). */
  mapsUrl: string | null
}

/** Os campos do lead que a ficha lê (as colunas de `leads`). */
export interface LeadDaFicha {
  categoria: string | null
  nota: number | null
  avaliacoes: number
  siteUrl: string | null
  mapsUrl: string | null
}

function textoOuNulo(valor: string | null | undefined): string | null {
  const limpo = (valor ?? '').replace(/\s+/g, ' ').trim()
  return limpo || null
}

/** Só endereço `http(s)` vai para a ficha (o aviso e a tela viram link). */
function enderecoOuNulo(valor: string | null | undefined): string | null {
  const limpo = textoOuNulo(valor)
  return limpo && /^https?:\/\/\S+$/i.test(limpo) ? limpo : null
}

/** Ficha do lead, ou `null` se não há nada a mostrar (lead sem dado do Maps ou sem lead). */
export function fichaDoLead(lead: LeadDaFicha | null | undefined): FichaDaEmpresa | null {
  if (!lead) return null
  const nota = typeof lead.nota === 'number' && lead.nota > 0 && lead.nota <= 5 ? lead.nota : null
  const ficha: FichaDaEmpresa = {
    ramo: textoOuNulo(lead.categoria),
    nota,
    avaliacoes: Math.max(0, Math.trunc(lead.avaliacoes || 0)),
    siteUrl: enderecoOuNulo(lead.siteUrl),
    mapsUrl: enderecoOuNulo(lead.mapsUrl),
  }
  const vazia = !ficha.ramo && ficha.nota === null && !ficha.siteUrl && !ficha.mapsUrl
  return vazia ? null : ficha
}

/** `4.8` vira `4,8`; `5` vira `5,0`. */
export function formatarNota(nota: number): string {
  return nota.toFixed(1).replace('.', ',')
}

/** `1 avaliação`, `132 avaliações`. */
function avaliacoesEmTexto(avaliacoes: number): string {
  return avaliacoes === 1 ? '1 avaliação' : `${avaliacoes} avaliações`
}

/**
 * A ficha em até duas linhas, para o aviso (WhatsApp e e-mail): ramo e nota na primeira, site e
 * Maps na segunda. Linha sem dado não sai; ficha vazia devolve lista vazia.
 */
export function linhasDaFicha(ficha: FichaDaEmpresa | null | undefined): string[] {
  if (!ficha) return []
  const primeira = [
    ficha.ramo,
    ficha.nota !== null
      ? `nota ${formatarNota(ficha.nota)}${ficha.avaliacoes > 0 ? ` (${avaliacoesEmTexto(ficha.avaliacoes)})` : ''}`
      : null,
  ].filter((parte): parte is string => !!parte)
  const segunda = [
    ficha.siteUrl ? `Site: ${ficha.siteUrl}` : null,
    ficha.mapsUrl ? `Maps: ${ficha.mapsUrl}` : null,
  ].filter((parte): parte is string => !!parte)
  return [primeira.join(' · '), segunda.join(' · ')].filter(Boolean)
}
