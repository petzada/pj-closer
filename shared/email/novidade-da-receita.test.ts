import { describe, expect, it } from 'vitest'
import { linkDoWhatsapp, montarEmailDaNovidade } from './novidade-da-receita'

const DADOS = {
  primeiroNome: 'Ana',
  site: 'https://pjcloser.com',
  linkDeDescadastro: 'https://pjcloser.com/api/email/descadastro?t=abc',
}

describe('e-mail da novidade da Receita', () => {
  it('quem não assinou vai direto para o /assinar, sem WhatsApp e sem desconto', () => {
    const { assunto, texto, html } = montarEmailDaNovidade('nao_assinou', DADOS)
    expect(assunto).toBe('Agora o PJ Closer acha as empresas que acabaram de abrir')
    expect(texto).toContain('Oi, Ana. Aqui é o Marcio, do PJ Closer.')
    expect(texto).toContain('https://pjcloser.com/assinar')
    expect(html).toContain('href="https://pjcloser.com/assinar"')
    for (const corpo of [texto, html ?? '']) {
      expect(corpo).not.toContain('wa.me')
      expect(corpo).not.toMatch(/desconto/i)
    }
    // No HTML há larguras em %; a conferência de percentual de desconto é no texto.
    expect(texto).not.toMatch(/\d+%/)
  })

  it('quem saiu é convidado ao WhatsApp de suporte, com a mensagem já escrita', () => {
    const { assunto, texto, html } = montarEmailDaNovidade('saiu', DADOS)
    expect(assunto).toBe('O PJ Closer mudou desde que você saiu')
    expect(texto).toContain(linkDoWhatsapp())
    expect(html).toContain('https://wa.me/5511999990000?text=Oi%2C%20Marcio!')
    expect(texto).toContain('(11) 99999-0000')
    expect(texto).not.toMatch(/desconto|\d+%/i)
  })

  it('o HTML tem a marca, a prévia escondida e o descadastro no rodapé; tudo escapado', () => {
    const { html } = montarEmailDaNovidade('nao_assinou', {
      ...DADOS,
      primeiroNome: '<b>Ana</b>',
    })
    // Modelo único (10/12/2026): a assistente na faixa, em nome do Marcio, e o botão de ouro.
    expect(html).toContain('https://pjcloser.com/ilustracao/email/curiosa.png')
    expect(html).toContain('bgcolor="#f3ba32" style="border-radius:999px;background:#f3ba32;"')
    expect(html).not.toMatch(/Bricolage|Figtree/)
    expect(html).toContain('display:none')
    expect(html).toContain('href="https://pjcloser.com/api/email/descadastro?t=abc"')
    expect(html).not.toContain('<b>Ana</b>')
    expect(html).toContain('&lt;b&gt;Ana&lt;/b&gt;')
  })

  it('sem nome nem segredo do descadastro, a saudação e o rodapé continuam certos', () => {
    const { texto } = montarEmailDaNovidade('saiu', {
      ...DADOS,
      primeiroNome: '',
      linkDeDescadastro: null,
    })
    expect(texto.startsWith('Oi. Aqui é o Marcio')).toBe(true)
    expect(texto).toContain('Responda este e-mail pedindo para parar.')
  })
})
