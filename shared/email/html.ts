// Peças pequenas do HTML dos e-mails: escapar texto e transformar os endereços `http(s)://` de uma
// linha em link. O modelo único dos e-mails fica em `./modelo-html.ts`.

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escaparHtml(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => ESCAPES[c])
}

/** Endereço `http(s)://` até o primeiro espaço ou caractere que não pode estar num link. */
const URL = /https?:\/\/[^\s<>"']+/g
/** Pontuação no fim que é da frase, não do link ("veja https://x.co." ou "(https://x.co)"). */
const PONTUACAO_FINAL = /[.,;:!?)\]}]+$/

/** Uma linha do texto, escapada, com os endereços `http(s)://` virando link. */
export function linhaEmHtml(linha: string, estiloDoLink: string): string {
  let saida = ''
  let inicio = 0
  for (const achado of linha.matchAll(URL)) {
    const posicao = achado.index ?? 0
    const endereco = achado[0].replace(PONTUACAO_FINAL, '')
    // Só o protocolo, sem domínio: não é link.
    if (!/^https?:\/\/[^/?#]+/.test(endereco)) continue
    saida += escaparHtml(linha.slice(inicio, posicao))
    const seguro = escaparHtml(endereco)
    saida += `<a href="${seguro}" style="${estiloDoLink}">${seguro}</a>`
    inicio = posicao + endereco.length
  }
  return saida + escaparHtml(linha.slice(inicio))
}
