// Classificação do site de um lugar pelo campo `websiteUri` do Google Maps.
//
// Muita empresa local preenche o campo de site com o Instagram, o Facebook, um link de bio, o
// link do WhatsApp ou a página de um app de delivery ou cardápio digital (iFood, anota.ai). Para o
// PJ Closer isso não é site próprio: é o segundo alvo da busca ("site fraco"). A abertura do bot para esses leads não pode dizer que a empresa "não tem site".
import type { ClassificacaoDeSite } from '../contratos/busca'

/**
 * Domínios de rede social, link de bio, WhatsApp, delivery e cardápio digital. Vale o domínio e
 * qualquer subdomínio dele (`m.facebook.com`, `api.whatsapp.com`, `pizzaria.anota.ai`). Site
 * próprio, loja virtual e construtor de sites (Google Sites, business.site) ficam de fora: contam
 * como `com_site`.
 */
export const DOMINIOS_DE_REDE_SOCIAL = [
  // redes sociais
  'instagram.com',
  'instagr.am',
  'facebook.com',
  'fb.com',
  'fb.me',
  'tiktok.com',
  'x.com',
  'twitter.com',
  'threads.net',
  'youtube.com',
  'youtu.be',
  'linkedin.com',
  'pinterest.com',
  'kwai.com',
  // WhatsApp
  'wa.me',
  'whatsapp.com',
  'wa.link',
  // links de bio
  'linktr.ee',
  'linktree.com',
  'bio.site',
  'bio.link',
  'beacons.ai',
  'beacons.page',
  'linkin.bio',
  'lnk.bio',
  'taplink.cc',
  'taplink.at',
  'campsite.bio',
  'solo.to',
  'msha.ke',
  'allmylinks.com',
  'linkbio.co',
  // delivery e cardápio digital (decisão do fundador, PR #407): a página no app não é site próprio
  'ifood.com.br',
  'anota.ai',
  'goomer.app',
  'cardapioweb.com',
  'aiqfome.com',
  'deliverydireto.com.br',
  'menudino.com',
  'deliverymuch.com.br',
  'rappi.com.br',
] as const

function dominio(endereco: string): string | null {
  const bruto = endereco.trim()
  if (!bruto) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(bruto) ? bruto : `https://${bruto}`)
    return url.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '')
  } catch {
    return null
  }
}

/** O endereço aponta só para rede social, link de bio, WhatsApp, delivery ou cardápio digital. */
export function ehRedeSocial(endereco: string): boolean {
  const host = dominio(endereco)
  if (!host) return false
  return DOMINIOS_DE_REDE_SOCIAL.some((d) => host === d || host.endsWith(`.${d}`))
}

/**
 * Classifica o campo de site do Google Maps. Vazio: `sem_site`. Rede social, link de bio, delivery
 * ou cardápio digital: `so_rede_social`. Qualquer outro endereço, inclusive um que não dá para ler: `com_site` (na
 * dúvida, nunca se diz que a empresa não tem site).
 */
export function classificarSite(websiteUri: string | null | undefined): ClassificacaoDeSite {
  if (!websiteUri || !websiteUri.trim()) return 'sem_site'
  return ehRedeSocial(websiteUri) ? 'so_rede_social' : 'com_site'
}
