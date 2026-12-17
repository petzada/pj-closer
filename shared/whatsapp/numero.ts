// Telefones e identificadores do WhatsApp. Números trafegam sempre só com dígitos, com DDI
// (`5511999990000`); o WhatsApp identifica contatos por JID (`5511...@s.whatsapp.net`) ou por um
// código opaco sem telefone (`...@lid`).

/** Só os dígitos de um telefone ou de um identificador do WhatsApp (`5511...@s.whatsapp.net`). */
export function soDigitos(valor: string): string {
  const semDominio = valor.includes('@') ? valor.slice(0, valor.indexOf('@')) : valor
  // identificadores de aparelho vêm como "5511...:12@s.whatsapp.net"
  const semAparelho = semDominio.includes(':')
    ? semDominio.slice(0, semDominio.indexOf(':'))
    : semDominio
  return semAparelho.replace(/\D/g, '')
}

/** Número brasileiro no formato que o provedor espera: DDI 55 + DDD + número. */
export function paraEnvio(numero: string): string {
  const digitos = soDigitos(numero)
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`
  return digitos
}

/** Vale só número brasileiro completo: 55 + DDD + 8 ou 9 dígitos. */
export function numeroCompleto(numero: string): boolean {
  return /^55[1-9]\d(\d{8}|9\d{8})$/.test(numero)
}

/**
 * Compara dois números brasileiros ignorando DDI e o nono dígito (o WhatsApp devolve contas
 * antigas sem o 9): valem o DDD e os oito últimos dígitos.
 */
export function mesmoNumero(a: string, b: string): boolean {
  const chave = (valor: string) => {
    let digitos = soDigitos(valor)
    if (digitos.length > 11 && digitos.startsWith('55')) digitos = digitos.slice(2)
    if (digitos.length < 10) return null
    return `${digitos.slice(0, 2)}${digitos.slice(-8)}`
  }
  const chaveA = chave(a)
  return chaveA !== null && chaveA === chave(b)
}

/** Código opaco do WhatsApp, sem telefone. Nunca vira número. */
export function ehLid(jid: string): boolean {
  return jid.endsWith('@lid')
}

/** Conversas que o PJ Closer ignora: grupos, listas de transmissão, status e canais. */
export function ehConversaIgnorada(jid: string): boolean {
  return (
    jid.endsWith('@g.us') ||
    jid.endsWith('@broadcast') ||
    jid.endsWith('@newsletter') ||
    jid.endsWith('@call')
  )
}

/**
 * Telefone de um JID de pessoa (`5511...@s.whatsapp.net` ou só dígitos), ou `null` quando é um
 * código opaco (`@lid`) ou não tem dígitos suficientes.
 */
export function telefoneDoJid(jid: string | null | undefined): string | null {
  if (!jid || ehLid(jid) || ehConversaIgnorada(jid)) return null
  const digitos = soDigitos(jid)
  return digitos.length >= 10 && digitos.length <= 15 ? digitos : null
}
