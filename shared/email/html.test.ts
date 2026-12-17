// O modelo único dos e-mails a partir do texto (o HTML que a MillionSend mede e o cliente vê).
import { describe, expect, it } from 'vitest'
import { escaparHtml } from './html'
import { htmlDoTexto } from './modelo-html'

/** Só o miolo do cartão (selo, título, frases e botão). */
function miolo(html: string): string {
  return html.slice(html.indexOf('class="eb"'), html.indexOf('class="ef"'))
}

/** Só o rodapé. */
function rodape(html: string): string {
  return html.slice(html.indexOf('class="ef"'), html.lastIndexOf('</td></tr>'))
}

describe('HTML do e-mail', () => {
  it('escapa tudo: <, >, &, aspas', () => {
    expect(escaparHtml(`<b>"Zé" & 'Cia'</b>`)).toBe(
      '&lt;b&gt;&quot;Zé&quot; &amp; &#39;Cia&#39;&lt;/b&gt;',
    )
    const html = htmlDoTexto('Oi <script>alert(1)</script> & tchau', { titulo: '<i>x</i>' })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<i>x</i>')
    expect(html).toContain('Oi &lt;script&gt;alert(1)&lt;/script&gt; &amp; tchau')
  })

  it('parágrafo por linha em branco e <br> na quebra simples', () => {
    const html = miolo(htmlDoTexto('Linha 1\nLinha 2\n\n\nOutro parágrafo\r\nfim'))
    expect(html.match(/<p /g)).toHaveLength(2)
    expect(html).toContain('Linha 1<br>\nLinha 2</p>')
    expect(html).toContain('Outro parágrafo<br>\nfim</p>')
  })

  it('http e https viram link; pontuação de fim de frase fica fora; outros esquemas não', () => {
    const html = htmlDoTexto(
      'Entre em https://pjcloser.com/app?a=1&b=2. Ou (http://exemplo.invalid/x), javascript:alert(1) e pjcloser.com',
    )
    expect(html).toContain('<a href="https://pjcloser.com/app?a=1&amp;b=2" style="')
    expect(html).toContain('>https://pjcloser.com/app?a=1&amp;b=2</a>.')
    expect(html).toContain('(<a href="http://exemplo.invalid/x"')
    expect(html).toContain('</a>), javascript:alert(1) e pjcloser.com')
    expect(miolo(html).match(/<a /g)).toHaveLength(2)
  })

  it('link não fecha o atributo com aspas', () => {
    const html = htmlDoTexto('https://x.invalid/"onmouseover="alert(1)')
    expect(html).not.toContain('"onmouseover')
    expect(html).toContain('<a href="https://x.invalid/"')
  })

  it('o link do botão sai do texto: a chamada curta some, a longa vira frase', () => {
    const link = 'https://pjcloser.com/numero'
    const html = htmlDoTexto(
      [
        'Olá,',
        '',
        'O número caiu.',
        '',
        `Para conferir: ${link}`,
        '',
        `Pague até 12/12 para ter o vendedor de volta (com as conversas dele): ${link}`,
        '',
        // A alternativa ("Ou …") depende da chamada: ela fica, mesmo curta.
        `Responda pela plataforma: ${link}`,
        'Ou direto no WhatsApp, na conversa com a empresa.',
        '',
        'Continue de onde parou:',
        link,
        '',
        `Passo a passo: ${link}/ajuda`,
        '',
        'Dúvidas? Responda este e-mail ou fale com a gente pelo WhatsApp.',
        '',
        'Equipe PJ Closer',
        '--',
        'Você recebe este aviso porque tem uma conta no PJ Closer.',
      ].join('\n'),
      { titulo: 'Seu número caiu', botao: { texto: 'Conectar de novo', link } },
    )
    const corpo = miolo(html)
    expect(corpo).not.toMatch(/Olá|Para conferir|Continue de onde parou|Dúvidas|Equipe PJ Closer/)
    expect(corpo).toContain(
      'Pague até 12/12 para ter o vendedor de volta (com as conversas dele).</p>',
    )
    expect(corpo).toContain('Responda pela plataforma.<br>')
    // Outro link no texto continua link.
    expect(corpo).toContain(`<a href="${link}/ajuda"`)
    // Um botão só, no fim, com o link.
    expect(corpo.match(new RegExp(`href="${link}"`, 'g'))).toHaveLength(1)
    expect(corpo).toMatch(/Conectar de novo&nbsp;&nbsp;&rarr;<\/a>/)
    // O fecho sai do miolo, mas o WhatsApp do suporte que ele traz fica no rodapé.
    expect(rodape(html)).toContain(
      'Dúvidas? Responda este e-mail ou fale com a gente pelo WhatsApp.',
    )
    expect(rodape(html)).toContain('Você recebe este aviso porque tem uma conta no PJ Closer.')
  })

  it('aviso comum: assistente espiando e botão de ouro; algo parou: selo vermelho, assistente preocupada e botão escuro', () => {
    const botao = { texto: 'Abrir', link: 'https://pjcloser.com/x' }
    const comum = htmlDoTexto('Oi', { titulo: 'T', botao })
    expect(comum).toContain('https://pjcloser.com/ilustracao/email/espiando.png')
    expect(comum).toContain('bgcolor="#f3ba32" style="border-radius:999px;background:#f3ba32;"')
    expect(comum).not.toContain('#d9574a')

    const parou = htmlDoTexto('Oi', { titulo: 'T', botao, parou: 'Envios parados' })
    expect(parou).toContain('https://pjcloser.com/ilustracao/email/preocupada.png')
    expect(parou).toMatch(/background:#d9574a;[^>]*>Envios parados<\/span>/)
    expect(parou).toContain('bgcolor="#0c2226" style="border-radius:999px;background:#0c2226;"')
  })

  it('a saída dos e-mails do Marcio vira "Não quero mais receber" no rodapé', () => {
    const html = htmlDoTexto(
      'Oi.\n--\nVocê recebe este e-mail porque criou uma conta.\nNão quer receber ofertas? https://pjcloser.com/api/x?t=a&b',
    )
    expect(rodape(html)).toContain(
      'criou uma conta. <a href="https://pjcloser.com/api/x?t=a&amp;b" style="color:#5d6f70;text-decoration:underline;">Não quero mais receber</a>.',
    )
  })

  it('casca: pt-BR, cartão de 600 px com cantos de 28 px, faixa petróleo, fonte do sistema, ajuste de celular', () => {
    const html = htmlDoTexto('Oi')
    expect(html).toContain('<html lang="pt-BR">')
    expect(html).toContain('width:100%;max-width:600px;background:#ffffff;border-radius:28px;')
    expect(html).toContain('class="eh" bgcolor="#0c2226"')
    expect(html).toContain('>PJ Closer</td>')
    expect(html).toContain('-apple-system')
    expect(html).toContain('@media only screen and (max-width:480px)')
    expect(html).not.toMatch(/<link|url\(/)
  })
})
