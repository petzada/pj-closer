import { describe, expect, it } from 'vitest'
import { MOTIVOS_DA_ESPERA, MOTIVOS_DE_PAUSA } from '@shared/contratos/campanha'
import { quandoSai, textoDoProximoEnvio } from './proximo-envio'

/** Horário de Brasília (UTC-3) de dezembro de 2026. */
const em = (dia: number, hora: number, minuto = 0) => Date.UTC(2026, 11, dia, hora + 3, minuto)
// Terça, 08/12/2026, 14:00.
const AGORA = em(8, 14)

describe('texto do próximo envio', () => {
  it('com hora e sem motivo, diz a hora como estimativa', () => {
    expect(textoDoProximoEnvio({ estimadoEm: em(8, 14, 32), motivo: null }, AGORA)).toEqual({
      linha: 'Próxima mensagem deste número por volta das 14:32',
      detalhe: null,
      saida: null,
      temHora: true,
    })
  })

  it('hora que já passou vira "em instantes"; sem hora e sem motivo, não há o que dizer', () => {
    expect(textoDoProximoEnvio({ estimadoEm: em(8, 13, 59), motivo: null }, AGORA)?.linha).toBe(
      'Próxima mensagem deste número em instantes',
    )
    expect(textoDoProximoEnvio({ estimadoEm: null, motivo: null }, AGORA)).toBeNull()
    expect(textoDoProximoEnvio(undefined, AGORA)).toBeNull()
  })

  it('a virada de dia segue o horário de Brasília, não o UTC', () => {
    // 22:30 de terça em Brasília já é quarta no UTC: continua sendo "hoje".
    expect(quandoSai(em(8, 22, 30), AGORA)).toBe('por volta das 22:30')
    // Perto da meia-noite, o dia seguinte é "amanhã" mesmo a minutos de distância.
    expect(quandoSai(em(9, 0, 5), em(8, 23, 50))).toBe('amanhã, por volta das 00:05')
    expect(quandoSai(em(9, 9), AGORA)).toBe('amanhã, por volta das 09:00')
    expect(quandoSai(em(11, 9), AGORA)).toBe('na sexta, por volta das 09:00')
    expect(quandoSai(em(12, 13), AGORA)).toBe('no sábado, por volta das 13:00')
    expect(quandoSai(em(15, 9), AGORA)).toBe('em 15/12, por volta das 09:00')
  })

  it('espera com hora: a linha é a hora e o detalhe diz por que só então', () => {
    const amanha = em(9, 9)
    const de = (motivo: 'fora_do_horario' | 'limite_do_dia' | 'aquecimento', estimadoEm = amanha) =>
      textoDoProximoEnvio({ estimadoEm, motivo }, AGORA)
    expect(de('fora_do_horario')).toMatchObject({
      linha: 'Próxima mensagem deste número amanhã, por volta das 09:00',
      detalhe: 'Agora está fora do seu horário de envio.',
      saida: null,
    })
    expect(de('limite_do_dia')?.detalhe).toMatch(/limite de mensagens de hoje/)
    expect(de('aquecimento', em(8, 14, 40))).toMatchObject({
      linha: 'Próxima mensagem deste número por volta das 14:40',
      detalhe: expect.stringMatching(/acabou de conectar/),
    })
  })

  it('espera sem previsão: um texto por motivo, com a saída quando há o que fazer', () => {
    const de = (motivo: (typeof MOTIVOS_DA_ESPERA)[number]) =>
      textoDoProximoEnvio({ estimadoEm: null, motivo }, AGORA)
    expect(de('campanha_pausada')).toMatchObject({ linha: 'Campanha pausada', saida: 'retomar' })
    expect(de('sem_fila')).toMatchObject({ saida: null, detalhe: null })
    expect(de('fora_de_foco')).toMatchObject({ linha: 'Esperando vaga', saida: 'por_em_foco' })
    expect(de('sem_numero')).toMatchObject({
      linha: 'Você ainda não conectou um número',
      saida: 'numero',
    })
    expect(de('desconectado')).toMatchObject({
      linha: 'Seu número está desconectado',
      saida: 'numero',
    })
    expect(de('envios_pausados')).toMatchObject({
      linha: 'Os envios estão pausados',
      saida: 'numero',
    })
    // Nenhum motivo fica sem frase, nem promete hora que o servidor não mandou.
    for (const motivo of MOTIVOS_DA_ESPERA) {
      const texto = de(motivo)
      expect(texto?.linha, motivo).toBeTruthy()
      expect(texto?.temHora, motivo).toBe(false)
      expect(texto?.linha, motivo).not.toMatch(/por volta/)
    }
  })

  it('envios pausados: a frase e a saída dependem do motivo da pausa', () => {
    const de = (motivoDaPausa: (typeof MOTIVOS_DE_PAUSA)[number]) =>
      textoDoProximoEnvio({ estimadoEm: null, motivo: 'envios_pausados', motivoDaPausa }, AGORA)
    expect(de('assinatura')?.saida).toBe('assinatura')
    expect(de('administracao')?.saida).toBe('suporte')
    expect(de('restricao_do_whatsapp')?.saida).toBeNull()
    expect(de('conexao_caiu')?.linha).toBe('Seu número está desconectado')
    for (const motivo of MOTIVOS_DE_PAUSA) expect(de(motivo)?.detalhe, motivo).toBeTruthy()
  })
})
