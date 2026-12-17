import { describe, expect, it } from 'vitest'
import {
  avisoNoWhatsapp,
  codigoCurtoDaConversa,
  linkDaConversa,
  tituloDoAviso,
  type DadosDoAvisoDeInteressado,
} from './aviso-de-interessado'
import { fichaDoLead, linhasDaFicha } from './ficha'

const base: DadosDoAvisoDeInteressado = {
  numero: 2,
  esperandoHaMs: 2 * 60 * 60 * 1000,
  empresa: 'Clínica Bella Pele',
  cidade: 'Santo André',
  ultimaMensagem: 'Quanto fica um site com agenda?',
  resumo: 'quer site com agendamento, pediu preço.',
  motivo: 'interesse',
  link: 'https://pjcloser.com/c/1a2b3c4d5e',
}

describe('aviso de interessado', () => {
  it('monta o texto aprovado: título, empresa e cidade, citação, resumo, link e número', () => {
    expect(avisoNoWhatsapp(base)).toBe(
      [
        '*🔥 Interessado esperando há 2 h*',
        'Clínica Bella Pele (Santo André)',
        '“Quanto fica um site com agenda?”',
        '',
        'Resumo: quer site com agendamento, pediu preço.',
        'Responder: https://pjcloser.com/c/1a2b3c4d5e',
        '(lembrete 2 de 3)',
      ].join('\n'),
    )
  })

  it('o primeiro aviso chama na hora; outro motivo diz o motivo', () => {
    expect(tituloDoAviso({ ...base, numero: 1 })).toBe('🔥 Interessado esperando sua resposta')
    const imagem = avisoNoWhatsapp({ ...base, motivo: 'imagem', numero: 3 })
    expect(imagem).toContain('*💬 Conversa esperando há 2 h*')
    expect(imagem).toContain('Motivo: mandou uma imagem.')
    expect(imagem).toContain('(lembrete 3 de 3)')
    // Reforço por mensagem nova do lead (tema 4): fora da contagem dos três avisos.
    const reforco = avisoNoWhatsapp({ ...base, numero: 'reforco' })
    expect(reforco).toContain('*🔥 Interessado mandou mensagem nova (esperando há 2 h)*')
    expect(reforco).not.toContain('lembrete')
  })

  it('mascara dados sensíveis da citação e encurta mensagem longa', () => {
    const texto = avisoNoWhatsapp({
      ...base,
      ultimaMensagem: `Meu CPF é 123.456.789-09 ${'e mais '.repeat(60)}`,
    })
    expect(texto).not.toContain('123.456.789-09')
    expect(texto).toMatch(/…”/)
  })

  it('sem cidade nem mensagem, só a empresa', () => {
    const texto = avisoNoWhatsapp({ ...base, cidade: null, ultimaMensagem: null })
    expect(texto.split('\n').slice(1, 3)).toEqual(['Clínica Bella Pele', ''])
  })

  it('leva a ficha em até duas linhas e o resumo da IA no lugar do motivo curto', () => {
    const ficha = fichaDoLead({
      categoria: 'Clínica de estética',
      nota: 4.8,
      avaliacoes: 132,
      siteUrl: 'https://bellapele.exemplo.com.br',
      mapsUrl: 'https://maps.google.com/?cid=9',
    })
    const texto = avisoNoWhatsapp({
      ...base,
      ficha,
      resumoDoLead: 'Clínica de estética em Santo André.\nQuer agenda online.\nMande o portfólio.',
    })
    expect(texto.split('\n').slice(1, 4)).toEqual([
      'Clínica Bella Pele (Santo André)',
      'Clínica de estética · nota 4,8 (132 avaliações)',
      'Site: https://bellapele.exemplo.com.br · Maps: https://maps.google.com/?cid=9',
    ])
    expect(texto).toContain(
      'Resumo:\nClínica de estética em Santo André.\nQuer agenda online.\nMande o portfólio.',
    )
    expect(texto).not.toContain(base.resumo)
  })

  it('sem resumo da IA, leva até três fatos do lead, curtos; com o resumo, não', () => {
    const fatosDoLead = [
      'Atende só com hora marcada',
      'Quem decide é a sócia',
      `Já teve site e ${'não gostou '.repeat(10)}`,
      'Quer começar em janeiro',
    ]
    const texto = avisoNoWhatsapp({ ...base, fatosDoLead })
    const linhas = texto.split('\n')
    const inicio = linhas.indexOf('O que a empresa contou:')
    expect(linhas[inicio - 1]).toBe('Resumo: quer site com agendamento, pediu preço.')
    expect(linhas.slice(inicio + 1, inicio + 4)).toEqual([
      '- Atende só com hora marcada',
      '- Quem decide é a sócia',
      expect.stringMatching(/^- Já teve site e .{40,}…$/),
    ])
    expect(linhas[inicio + 3].length).toBeLessThanOrEqual(82)
    expect(texto).not.toContain('janeiro')
    expect(
      avisoNoWhatsapp({ ...base, fatosDoLead, resumoDoLead: 'Linha 1.\nLinha 2.' }),
    ).not.toContain('O que a empresa contou')
  })

  it('lead sem dado do Maps (Receita) mostra só o que tem', () => {
    expect(
      fichaDoLead({ categoria: null, nota: null, avaliacoes: 0, siteUrl: null, mapsUrl: null }),
    ).toBeNull()
    expect(
      linhasDaFicha(
        fichaDoLead({
          categoria: 'Padaria',
          nota: null,
          avaliacoes: 0,
          siteUrl: null,
          mapsUrl: null,
        }),
      ),
    ).toEqual(['Padaria'])
  })

  it('link curto com os 10 primeiros caracteres do id', () => {
    const id = '1A2B3C4D-5E6F-7a8b-9c0d-112233445566'
    expect(codigoCurtoDaConversa(id)).toBe('1a2b3c4d5e')
    expect(linkDaConversa('https://pjcloser.com/', id)).toBe('https://pjcloser.com/c/1a2b3c4d5e')
  })
})
