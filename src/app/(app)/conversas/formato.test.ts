import { describe, expect, it } from 'vitest'
import {
  fichaEmUmaLinha,
  formatarTelefone,
  haQuantoTempo,
  notaDaFicha,
  reaisParaCentavos,
  rotuloDoDia,
  siteParaLer,
} from './formato'

const MIN = 60_000
const HORA = 60 * MIN
const DIA = 24 * HORA
// 11/11/2026, 15h em Brasília.
const AGORA = Date.UTC(2026, 10, 11, 18, 0, 0)

describe('haQuantoTempo', () => {
  it('fala em minutos, horas e dias', () => {
    expect(haQuantoTempo(AGORA - 20_000, AGORA)).toBe('agora')
    expect(haQuantoTempo(AGORA - 5 * MIN, AGORA)).toBe('5 min')
    expect(haQuantoTempo(AGORA - 3 * HORA, AGORA)).toBe('3 h')
    expect(haQuantoTempo(AGORA - DIA - HORA, AGORA)).toBe('ontem')
    expect(haQuantoTempo(AGORA - 4 * DIA, AGORA)).toBe('4 dias')
    expect(haQuantoTempo(AGORA - 30 * DIA, AGORA)).toBe('12/10')
  })

  it('não quebra com horário no futuro (relógios diferentes)', () => {
    expect(haQuantoTempo(AGORA + 5 * MIN, AGORA)).toBe('agora')
  })
})

describe('rotuloDoDia', () => {
  it('usa o dia de Brasília', () => {
    expect(rotuloDoDia(AGORA - HORA, AGORA)).toBe('Hoje')
    expect(rotuloDoDia(AGORA - DIA, AGORA)).toBe('Ontem')
    expect(rotuloDoDia(AGORA - 30 * DIA, AGORA)).toBe('12 de outubro')
    // 1h da manhã UTC do dia 11 ainda é dia 10 em Brasília.
    expect(rotuloDoDia(Date.UTC(2026, 10, 11, 1, 0, 0), AGORA)).toBe('Ontem')
  })
})

describe('reaisParaCentavos', () => {
  it('aceita os jeitos comuns de escrever um valor', () => {
    expect(reaisParaCentavos('1500')).toBe(150_000)
    expect(reaisParaCentavos('1.500')).toBe(150_000)
    expect(reaisParaCentavos('1.500,50')).toBe(150_050)
    expect(reaisParaCentavos('R$ 1500,5')).toBe(150_050)
    expect(reaisParaCentavos('1500.50')).toBe(150_050)
    expect(reaisParaCentavos('0')).toBe(0)
    expect(reaisParaCentavos('1.234.567,89')).toBe(123_456_789)
  })

  it('vazio quer dizer sem valor', () => {
    expect(reaisParaCentavos('')).toBeNull()
    expect(reaisParaCentavos('  R$ ')).toBeNull()
  })

  it('recusa o que não é valor', () => {
    for (const texto of ['abc', '-10', '1,5,0', '1.50.0', '10,999', '99999999999'])
      expect(reaisParaCentavos(texto), texto).toBe('invalido')
  })
})

describe('formatarTelefone', () => {
  it('formata celular e fixo do Brasil e deixa os outros com o DDI', () => {
    expect(formatarTelefone('5511987654321')).toBe('(11) 98765-4321')
    expect(formatarTelefone('551133334444')).toBe('(11) 3333-4444')
    expect(formatarTelefone('14155550100')).toBe('+14155550100')
  })
})

describe('ficha da empresa', () => {
  const completa = {
    ramo: 'Barbearia',
    nota: 5,
    avaliacoes: 1,
    siteUrl: 'https://www.barbeariadoze.exemplo.com.br/',
    mapsUrl: 'https://maps.google.com/?cid=1',
  }

  it('mostra só o que existe, com a nota em uma casa e o site sem protocolo', () => {
    expect(siteParaLer('HTTP://WWW.exemplo.com/contato/')).toBe('exemplo.com/contato')
    expect(notaDaFicha(completa)).toBe('Nota 5,0 no Google · 1 avaliação')
    expect(notaDaFicha({ nota: 4.75, avaliacoes: 132 })).toBe('Nota 4,8 no Google · 132 avaliações')
    expect(notaDaFicha({ nota: 4.2, avaliacoes: 0 })).toBe('Nota 4,2 no Google')
    expect(notaDaFicha({ nota: null, avaliacoes: 40 })).toBeNull()
    expect(fichaEmUmaLinha(completa)).toBe(
      'Barbearia · nota 5,0 (1) · barbeariadoze.exemplo.com.br',
    )
    // Empresa de planilha ou recém-aberta: só o tipo de empresa.
    expect(fichaEmUmaLinha({ ...completa, nota: null, siteUrl: null, mapsUrl: null })).toBe(
      'Barbearia',
    )
  })

  it('sem nada para dizer no cartão, não há linha', () => {
    expect(fichaEmUmaLinha(null)).toBeNull()
    // Só o link do Maps: ele mora no menu do cartão, não na linha.
    expect(fichaEmUmaLinha({ ...completa, ramo: null, nota: null, siteUrl: null })).toBeNull()
  })
})
