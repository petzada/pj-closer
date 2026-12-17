// O que o perfil de oferta vende: decide se a falta de site do lead pode ser citada como motivo do
// contato. Com a trilha `marketing` ou `outra` gravada (G2), a trilha manda: o perfil não vende
// site, diga o texto o que disser. Com a trilha `sites` ou sem trilha, vale a leitura do texto da G1
// (`vendeSiteOuPresencaOnline`), que conta como vendedor de site todo perfil que usa o vocabulário de
// site. Por que `sites` não vira "vende site" direto: `paraOAgente()` entrega `trilha: 'sites'` a
// toda conta sem trilha gravada (as criadas antes das trilhas), e elas não podem mudar de
// comportamento. Quando o repositório passar a trilha crua (`undefined` para conta antiga), `sites`
// pode passar a valer `true` aqui, numa linha.
import type { LeadParaOAgente, PerfilParaOAgente } from '../contratos/agente'
import type { ClassificacaoDeSite } from '../contratos/busca'
import type { TrilhaDeOferta } from '../contratos/oferta'
import { falaDoSiteDaEmpresa, leadDaPlanilha, leadDaReceita, siteDesconhecido } from './receita'
import { mencionaFaltaDeSite } from './regras'

/** Classificação que vale para o lead: a da busca, ou a dedução por `temSite`. */
export function classificacaoEfetiva(lead: LeadParaOAgente): ClassificacaoDeSite {
  return lead.classificacaoDeSite ?? (lead.temSite ? 'com_site' : 'sem_site')
}

/** Verbos e substantivos de quem cria, vende ou entrega algo ("cria", "construímos", "criação de"). */
const CRIACAO =
  '(?:cri(?:a|o|am|amos|ar)|fa(?:z|ço|co|zem|zemos|zer)|desenvolv[a-zà-ú]*|constr[óo]i|constru[a-zà-ú]*|mont(?:a|o|am|amos|ar)|produz[a-zà-ú]*|projet[a-zà-ú]*|elabor[a-zà-ú]*|ofere[çc](?:e|o|em|emos|er)|vend(?:e|o|em|emos|er)|entreg(?:a|o|am|amos|ar)|trabalh(?:a|o|am|amos)|cria[çc][ãa]o|desenvolvimento|constru[çc][ãa]o|produ[çc][ãa]o)'

/** Palavras curtas que podem ficar entre o verbo e o site ("cria e mantém o site", "criação de sites"). */
const LIGACAO =
  '(?:e|de|do|da|dos|das|com|o|os|a|as|um|uma|seu|sua|seus|suas|novos?|novas?|mant[ée]m|mantenho|hospeda|hospedo)'

/**
 * O que conta como site ou presença online: site, landing page, loja virtual e página na internet.
 * Rede social e "presença online" sozinhas não contam (social media não vende site).
 */
const SITE =
  '(?:sites?|landing pages?|lojas? virtua(?:l|is)|e-?commerces?|p[áa]ginas? (?:web|na internet|institucion[a-zà-ú]+))'

/** Verbo seguido do site, com palavras de ligação, outros verbos e vírgulas entre eles. */
const SEPARADOR = '(?:\\s*,\\s*|\\s+)'
const CRIA_SITE = new RegExp(
  `\\b${CRIACAO}(?:${SEPARADOR}(?:${LIGACAO}|${CRIACAO}))*${SEPARADOR}${SITE}(?![\\wà-ú])`,
  'i',
)
/** "sites institucionais", "sites e sistemas": só aparece em perfil de quem vende site. */
const TIPO_DE_SITE =
  /\bsites?\s+(?:institucion\w+|responsiv\w+|personalizad\w+|profission\w+|sob medida|e (?:sistemas|lojas? virtua(?:l|is)|landing pages?))(?![\wà-ú])/i

/**
 * Vocabulário de quem vende site ou presença online: site, website, landing page, loja virtual,
 * e-commerce, desenvolvimento web, presença digital ou online e "soluções digitais" (termo que a
 * redação antiga do perfil usava no lugar de "sites").
 */
const FALA_EM_SITE =
  /(?<![\wà-ú])(?:(?:web)?sites?|landing pages?|lojas? virtua(?:l|is)|e-?commerces?|desenvolvimento web|web ?designers?|web ?design|presen[çc]a (?:digital|online|na internet)|solu[çc][õo]es digitais)(?![\wà-ú])/i

/**
 * O perfil vende site ou presença online. Vale o padrão de antes da oferta livre: todo perfil que
 * usa o vocabulário de site conta como vendedor de site, mesmo numa menção de passagem ("os
 * anúncios levam ao seu site"). Até a G2 gravar a trilha na conta, a base inteira é de quem vende
 * site, e errar para o outro lado tiraria dela o motivo do contato. Só o perfil que não fala em
 * site segue a oferta livre.
 */
export function vendeSiteOuPresencaOnline(perfil: Pick<PerfilParaOAgente, 'texto'>): boolean {
  const texto = perfil.texto
  return CRIA_SITE.test(texto) || TIPO_DE_SITE.test(texto) || FALA_EM_SITE.test(texto)
}

/** A trilha gravada diz que a oferta não é de sites (`marketing` ou `outra`). */
export function trilhaSemSite(trilha: TrilhaDeOferta | undefined): boolean {
  return trilha === 'marketing' || trilha === 'outra'
}

/**
 * O perfil vende site: a falta de site do lead pode ser o motivo do contato. É esta a função que o
 * agente usa (abertura, retomada, decisão, textos de reserva e verificações). `marketing` e `outra`:
 * nunca. `sites` ou sem trilha: a leitura do texto, exatamente como antes das trilhas.
 */
export function perfilVendeSite(perfil: Pick<PerfilParaOAgente, 'texto' | 'trilha'>): boolean {
  if (trilhaSemSite(perfil.trilha)) return false
  return vendeSiteOuPresencaOnline(perfil)
}

/** Itens de site que, citados no perfil, contam como parte da oferta mesmo sem verbo de criação. */
const ITEM_DE_SITE_NA_OFERTA =
  /(?<![\wà-ú])(?:landing pages?|lojas? virtua(?:l|is)|e-?commerces?)(?![\wà-ú])/i

/**
 * O texto do perfil diz que ele cria site ou landing page ("cria landing pages para os anúncios",
 * "tráfego pago e landing pages"). "Site" solto ("o site do cliente") não conta.
 */
export function perfilDizQueCriaSite(perfil: Pick<PerfilParaOAgente, 'texto'>): boolean {
  return (
    CRIA_SITE.test(perfil.texto) ||
    TIPO_DE_SITE.test(perfil.texto) ||
    ITEM_DE_SITE_NA_OFERTA.test(perfil.texto)
  )
}

/**
 * Oferecer site ao lead é oferecer o que o perfil não inclui. Sem trilha (ou `sites`): só quando o
 * perfil nem fala em site, como antes das trilhas. Com `marketing` ou `outra`: sempre que o texto do
 * perfil não diz que ele cria site ou landing page, mesmo que cite "o site do cliente" de passagem.
 */
export function oferecerSiteEstaFora(perfil: Pick<PerfilParaOAgente, 'texto' | 'trilha'>): boolean {
  if (trilhaSemSite(perfil.trilha)) return !perfilDizQueCriaSite(perfil)
  return !vendeSiteOuPresencaOnline(perfil) && perfilNaoFalaEmSite(perfil)
}

/** O perfil nem fala em site: oferecer site seria oferecer o que ele não inclui. */
export function perfilNaoFalaEmSite(perfil: Pick<PerfilParaOAgente, 'texto'>): boolean {
  return !FALA_EM_SITE.test(perfil.texto)
}

/**
 * O texto diz que a empresa não tem site, com a palavra "site". Mais estreita que
 * `mencionaFaltaDeSite` (que também pega "página" e "presença online"): vale para o lead sem site
 * quando o perfil não vende site, onde "não postam na página do Instagram" é texto legítimo.
 */
function dizQueNaoTemSite(texto: string): boolean {
  return /\b(?:n[ãa]o|sem)\b[^.!?\n]{0,40}\bsites?\b/i.test(texto)
}

/**
 * O texto oferece site ao lead ("criar um site", "ter um site próprio", "um site para a empresa").
 * Só é verificado quando o perfil não vende site e nem fala em site (`perfilNaoFalaEmSite`).
 */
export function ofereceSite(texto: string): boolean {
  return /\b(?:cri\w*|fa(?:z|zer|ço|co)|desenvolv\w*|mont\w*|ter|tenha|terem|constru\w*)\s+(?:(?:um|uma|o|seu|sua|novo|nova)\s+)?(?:sites?|landing pages?|lojas? virtua(?:l|is))(?![\wà-ú])|\bsites?\s+(?:pr[óo]pri\w*|profission\w+|institucion\w+)(?![\wà-ú])/i.test(
    texto,
  )
}

/**
 * Problemas de site, comuns à primeira mensagem e à retomada. Falar em falta de site: nunca para
 * quem tem site ou só rede social; para o lead sem site, só quando o perfil vende site
 * (`perfilVendeSite`). Oferecer site: barrado conforme `oferecerSiteEstaFora`.
 */
export function problemasDeSite(
  texto: string,
  perfil: PerfilParaOAgente,
  lead: LeadParaOAgente,
): string[] {
  const problemas: string[] = []
  // Lead da Receita ou de planilha: sem classificação de site (a coluna traz o padrão `sem_site`,
  // que não vale) e o bot nunca fala do site da empresa (R4.6; tema 7).
  if (siteDesconhecido(lead)) {
    if (mencionaFaltaDeSite(texto))
      problemas.push(
        leadDaReceita(lead)
          ? 'fala em falta de site para um lead da Receita'
          : 'fala em falta de site para um lead de planilha',
      )
    // No da Receita, quem confere é `problemasDoTextoParaLeadDaReceita`.
    if (leadDaPlanilha(lead) && falaDoSiteDaEmpresa(texto) && !mencionaFaltaDeSite(texto))
      problemas.push('fala do site da empresa')
    if (oferecerSiteEstaFora(perfil) && ofereceSite(texto)) {
      problemas.push('oferece site, que o perfil não inclui')
    }
    return problemas
  }
  const classificacao = classificacaoEfetiva(lead)
  if (mencionaFaltaDeSite(texto)) {
    if (classificacao === 'com_site')
      problemas.push('fala em falta de site para um lead que tem site')
    else if (classificacao === 'so_rede_social')
      problemas.push('fala em falta de site para um lead que está em rede social')
  }
  if (classificacao === 'sem_site' && !perfilVendeSite(perfil) && dizQueNaoTemSite(texto)) {
    problemas.push('fala em falta de site, mas o perfil não vende site')
  }
  if (oferecerSiteEstaFora(perfil) && ofereceSite(texto)) {
    problemas.push('oferece site, que o perfil não inclui')
  }
  return problemas
}
