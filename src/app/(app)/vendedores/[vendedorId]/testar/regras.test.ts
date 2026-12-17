import { describe, expect, it } from 'vitest'

import {
  contagemDaMensagem,
  empresaDoPedido,
  historicoDoPedido,
  itensDaResposta,
  type ItemDoTeste,
} from './regras'

describe('historicoDoPedido', () => {
  it('manda só as falas que valeram: sem a que falhou, sem a que espera e sem os marcos', () => {
    const itens: ItemDoTeste[] = [
      { tipo: 'fala', id: 1, autor: 'vendedor', texto: 'Oi, tudo bem?', estado: 'ok' },
      { tipo: 'fala', id: 2, autor: 'lead', texto: 'Quanto custa?', estado: 'falhou' },
      { tipo: 'fala', id: 3, autor: 'lead', texto: 'Tem interesse', estado: 'ok' },
      { tipo: 'passagem', id: 4, motivo: 'interesse', resumo: 'Quer fechar.' },
      { tipo: 'fala', id: 5, autor: 'lead', texto: 'E aí?', estado: 'enviando' },
    ]
    expect(historicoDoPedido(itens)).toEqual([
      { autor: 'vendedor', texto: 'Oi, tudo bem?' },
      { autor: 'lead', texto: 'Tem interesse' },
    ])
  })
})

describe('itensDaResposta', () => {
  it('na passagem, a fala que a empresa receberia vem antes do marco', () => {
    const itens = itensDaResposta(
      { tipo: 'passaria', motivo: 'interesse', resumo: 'Quer fechar.', fala: 'Já te chamo.' },
      10,
    )
    expect(itens.map((item) => item.tipo)).toEqual(['fala', 'passagem'])
    expect(itens[0]).toMatchObject({ autor: 'vendedor', texto: 'Já te chamo.', estado: 'ok' })
  })

  it('sem fala nem despedida, só o marco entra na conversa', () => {
    expect(
      itensDaResposta(
        { tipo: 'passaria', motivo: 'imagem', resumo: 'Mandou uma foto.', fala: null },
        1,
      ).map((item) => item.tipo),
    ).toEqual(['passagem'])
    expect(
      itensDaResposta({ tipo: 'encerraria', despedida: null }, 1).map((item) => item.tipo),
    ).toEqual(['encerramento'])
    expect(
      itensDaResposta({ tipo: 'aguardaria', motivo: 'automática' }, 1).map((item) => item.tipo),
    ).toEqual(['espera'])
  })
})

describe('empresaDoPedido', () => {
  it('manda só o que foi preenchido e nada quando tudo ficou em branco', () => {
    expect(empresaDoPedido({ nome: ' Barbearia do Zé ', nicho: '', cidade: '  ' })).toEqual({
      nome: 'Barbearia do Zé',
    })
    expect(empresaDoPedido({ nome: '', nicho: ' ', cidade: '' })).toBeNull()
  })
})

describe('contagemDaMensagem', () => {
  it('só aparece perto do limite', () => {
    expect(contagemDaMensagem('a'.repeat(899))).toBeNull()
    expect(contagemDaMensagem('a'.repeat(900))).toBe('900 de 1000')
  })
})
