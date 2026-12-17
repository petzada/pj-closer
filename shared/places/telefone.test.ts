import { describe, expect, it } from 'vitest'
import { telefoneDeComparacao } from '../db/repos/protecao/protecao'
import { casarRespostas, escolherNumero } from './busca'
import { extrairTelefones, formatarTelefone, normalizarTelefone, tipoDoTelefone } from './telefone'

describe('normalizarTelefone', () => {
  it('aceita celular e fixo brasileiros, com ou sem DDI, pontuação e zero de discagem', () => {
    expect(normalizarTelefone('+55 11 98765-4321')).toBe('5511987654321')
    expect(normalizarTelefone('(11) 98765-4321')).toBe('5511987654321')
    expect(normalizarTelefone('+55 11 3456-7890')).toBe('551134567890')
    expect(normalizarTelefone('(11) 3456-7890')).toBe('551134567890')
    expect(normalizarTelefone('011 3456-7890')).toBe('551134567890')
    expect(normalizarTelefone('551134567890')).toBe('551134567890')
    // DDD 55 (Santa Maria, RS) não se confunde com o DDI
    expect(normalizarTelefone('(55) 3333-0000')).toBe('555533330000')
    expect(normalizarTelefone('+55 55 3333-0000')).toBe('555533330000')
  })

  it('celular escrito sem o nono dígito ganha o 9', () => {
    expect(normalizarTelefone('+55 11 8765-4321')).toBe('5511987654321')
  })

  it('recusa número de outro país, sem DDD, com DDD inexistente ou incompleto', () => {
    expect(normalizarTelefone('+1 11 3456-7890')).toBeNull()
    expect(normalizarTelefone('+351 21 345 6789')).toBeNull()
    expect(normalizarTelefone('3456-7890')).toBeNull()
    expect(normalizarTelefone('(10) 3456-7890')).toBeNull()
    expect(normalizarTelefone('(11) 1456-7890')).toBeNull()
    expect(normalizarTelefone('0800 123 4567')).toBeNull()
    expect(normalizarTelefone('')).toBeNull()
  })

  it('diz o tipo e formata para a tela', () => {
    expect(tipoDoTelefone('5511987654321')).toBe('celular')
    expect(tipoDoTelefone('551134567890')).toBe('fixo')
    expect(formatarTelefone('5511987654321')).toBe('(11) 98765-4321')
    expect(formatarTelefone('551134567890')).toBe('(11) 3456-7890')
  })
})

describe('extrairTelefones', () => {
  it('um número só', () => {
    expect(extrairTelefones('+55 11 3456-7890')).toEqual(['551134567890'])
    expect(extrairTelefones(null)).toEqual([])
    expect(extrairTelefones('sem telefone')).toEqual([])
  })

  it('dois números juntos no mesmo campo, com vários separadores', () => {
    const esperado = ['551134567890', '5511987654321']
    expect(extrairTelefones('+55 11 3456-7890 / +55 11 98765-4321')).toEqual(esperado)
    expect(extrairTelefones('(11) 3456-7890; (11) 98765-4321')).toEqual(esperado)
    expect(extrairTelefones('(11) 3456-7890 ou (11) 98765-4321')).toEqual(esperado)
    expect(extrairTelefones('+55 11 3456-7890 +55 11 98765-4321')).toEqual(esperado)
    expect(extrairTelefones('(11) 3456-7890 | (11) 98765-4321')).toEqual(esperado)
  })

  it('o segundo número sem DDD herda o DDD do primeiro', () => {
    expect(extrairTelefones('+55 19 3456-7890 / 98765-4321')).toEqual([
      '551934567890',
      '5519987654321',
    ])
  })

  it('não repete o mesmo número e ignora o trecho que não é telefone brasileiro', () => {
    expect(extrairTelefones('(11) 3456-7890 / +55 11 3456-7890 / +1 212 555 0100')).toEqual([
      '551134567890',
    ])
  })
})

describe('escolherNumero', () => {
  const fixo = '551134567890'
  const celular = '5511987654321'

  it('fica com o que tem WhatsApp; se os dois tiverem, o celular', () => {
    expect(escolherNumero([fixo, celular], new Map([[fixo, 'confirmado']]))).toEqual({
      telefone: fixo,
      whatsapp: 'confirmado',
    })
    expect(
      escolherNumero(
        [fixo, celular],
        new Map([
          [fixo, 'confirmado'],
          [celular, 'confirmado'],
        ]),
      ),
    ).toEqual({ telefone: celular, whatsapp: 'confirmado' })
  })

  it('sem confirmado, fica o que está por confirmar; sem nenhum, a empresa não tem WhatsApp', () => {
    expect(escolherNumero([fixo, celular], new Map([[fixo, 'sem_whatsapp']]))).toEqual({
      telefone: celular,
      whatsapp: 'nao_confirmado',
    })
    expect(
      escolherNumero(
        [fixo, celular],
        new Map([
          [fixo, 'sem_whatsapp'],
          [celular, 'sem_whatsapp'],
        ]),
      ),
    ).toEqual({ telefone: fixo, whatsapp: 'sem_whatsapp' })
  })
})

describe('casarRespostas', () => {
  it('casa pelo número exato e, no que sobrar, sem o nono dígito, sem confundir fixo e celular', () => {
    const fixo = '551133334444'
    const celular = '5511933334444'
    const casadas = casarRespostas(
      [fixo, celular],
      [
        { numero: '551133334444', temWhatsApp: false, jid: null },
        { numero: '551133334444', temWhatsApp: true, jid: '551133334444@s.whatsapp.net' },
      ],
    )
    expect(casadas.get(fixo)?.temWhatsApp).toBe(false)
    expect(casadas.get(celular)?.temWhatsApp).toBe(true)
  })

  it('número sem resposta fica de fora', () => {
    expect(casarRespostas(['5511987654321'], []).size).toBe(0)
  })
})

describe('telefoneDeComparacao com fixo', () => {
  it('fixo e celular saem no mesmo formato do lead, venham como vierem', () => {
    for (const entrada of ['+55 11 3456-7890', '(11) 3456-7890', '551134567890', '1134567890']) {
      expect(telefoneDeComparacao(entrada)).toBe('551134567890')
    }
    expect(telefoneDeComparacao('551134567890@s.whatsapp.net')).toBe('551134567890')
    expect(telefoneDeComparacao('+55 11 98765-4321')).toBe('5511987654321')
    // celular sem o nono dígito, como o WhatsApp devolve
    expect(telefoneDeComparacao('551187654321')).toBe('5511987654321')
  })
})
