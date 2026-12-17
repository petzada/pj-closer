import { describe, expect, it } from 'vitest'
import { montarEmailDeProgresso, type MomentoDoProgresso, type ProgressoNoEmail } from './progresso'

const base: ProgressoNoEmail = {
  numero: 1,
  momento: 'sem_resposta',
  abordadas: 8,
  responderam: 0,
  interessados: 0,
  primeiroNome: 'Ana',
  site: 'https://pj-closer.teste',
  linkDeDescadastro: 'https://pj-closer.teste/api/email/descadastro?t=abc',
}

const MOMENTOS: MomentoDoProgresso[] = [
  'sem_numero',
  'numero_caiu',
  'sem_abordagem',
  'sem_resposta',
  'com_resposta',
]

describe('texto do e-mail de progresso', () => {
  it.each(MOMENTOS)(
    '%s: primeira pessoa, próximo passo com link, saída e sem promessa',
    (momento) => {
      const { assunto, texto } = montarEmailDeProgresso({ ...base, momento, responderam: 1 })
      expect(assunto.length).toBeGreaterThan(10)
      expect(texto).toMatch(/^Oi, Ana\. Aqui é o Marcio, do PJ Closer\./)
      expect(texto).toContain('Faz 3 dias que você assinou')
      expect(texto).toMatch(/https:\/\/pj-closer\.teste\/(comecar|numero|buscar|conversas)/)
      expect(texto).toContain(
        'Não quero mais receber estes e-mails: https://pj-closer.teste/api/email/descadastro?t=abc',
      )
      expect(texto).not.toMatch(/garant|com certeza|vai vender/i)
    },
  )

  it('o próximo passo de cada momento', () => {
    const link = (momento: MomentoDoProgresso) =>
      montarEmailDeProgresso({ ...base, momento }).texto.match(
        /https:\/\/pj-closer\.teste\/\w+/,
      )?.[0]
    expect(link('sem_numero')).toBe('https://pj-closer.teste/comecar')
    expect(link('numero_caiu')).toBe('https://pj-closer.teste/numero')
    expect(link('sem_abordagem')).toBe('https://pj-closer.teste/buscar')
    expect(link('sem_resposta')).toBe('https://pj-closer.teste/conversas')
    expect(link('com_resposta')).toBe('https://pj-closer.teste/conversas')
  })

  it('singular, plural e o segundo e-mail', () => {
    const um = montarEmailDeProgresso({
      ...base,
      numero: 2,
      momento: 'com_resposta',
      abordadas: 1,
      responderam: 1,
      interessados: 0,
      primeiroNome: '',
    })
    expect(um.assunto).toBe('1 empresa já respondeu ao seu vendedor')
    expect(um.texto).toMatch(/^Oi\. Aqui é o Marcio/)
    expect(um.texto).toContain('Faz 6 dias que você assinou')
    expect(um.texto).toContain('abordou 1 empresa, e 1 respondeu')
    expect(um.texto).toContain('Nenhuma demonstrou interesse ainda')

    const varios = montarEmailDeProgresso({
      ...base,
      momento: 'com_resposta',
      abordadas: 30,
      responderam: 4,
      interessados: 2,
    })
    expect(varios.texto).toContain(
      '2 demonstraram interesse, e as conversas estão esperando por você.',
    )
  })
})
