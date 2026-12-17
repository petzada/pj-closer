import { describe, expect, it } from 'vitest'

import { textosDoChat } from './textos'

const BASE = {
  estado: 'com_atendente',
  pessoaCuidando: false,
  noHorarioComercial: true,
  caso: null,
} as const

describe('textos do chat de suporte', () => {
  it('com o PJ Closer, promete resposta na hora e não mostra recado', () => {
    expect(textosDoChat(null)).toEqual({ subtitulo: 'O PJ Closer responde na hora.', recado: null })
    // Fora do horário o PJ Closer continua respondendo na hora.
    expect(textosDoChat({ ...BASE, noHorarioComercial: false }).recado).toBeNull()
  })

  it('com uma pessoa cuidando no horário comercial, promete até 4 horas úteis', () => {
    const textos = textosDoChat({
      ...BASE,
      estado: 'com_fundador',
      pessoaCuidando: true,
      caso: 'G-AB12',
    })
    expect(textos.subtitulo).toBe('Uma pessoa responde em até 4 horas úteis.')
    expect(textos.recado?.titulo).toBe('Uma pessoa cuida do seu caso (G-AB12)')
    expect(textos.recado?.texto).toContain('até 4 horas úteis (segunda a sexta, das 9h às 18h)')
    expect(textos.recado?.texto).toContain('a resposta fica guardada aqui')
  })

  it('com uma pessoa cuidando fora do horário (inclusive o fundador no comando), promete o próximo dia útil', () => {
    const textos = textosDoChat({ ...BASE, pessoaCuidando: true, noHorarioComercial: false })
    expect(textos.subtitulo).toBe('Uma pessoa responde no próximo dia útil.')
    expect(textos.recado?.titulo).toBe('Uma pessoa cuida do seu caso')
    expect(textos.recado?.texto).toContain('no próximo dia útil')
    expect(textos.recado?.texto).not.toContain('4 horas')
  })

  it('nunca promete resposta na hora, o Marcio nem aviso fora do chat quando há pessoa cuidando', () => {
    for (const noHorarioComercial of [true, false]) {
      const { subtitulo, recado } = textosDoChat({
        ...BASE,
        pessoaCuidando: true,
        noHorarioComercial,
      })
      const tudo = `${subtitulo} ${recado?.titulo} ${recado?.texto}`
      expect(tudo).not.toMatch(/na hora|Marcio|e-mail|WhatsApp/i)
    }
  })

  it('encerrada: só diz que o chat acabou', () => {
    expect(textosDoChat({ ...BASE, estado: 'encerrada' })).toEqual({
      subtitulo: 'Chat encerrado.',
      recado: null,
    })
  })
})
