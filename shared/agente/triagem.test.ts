import { describe, expect, it, vi } from 'vitest'
import type { ModeloDeIA } from '../contratos/ia'
import { LIMITE_DO_MOTIVO_DA_TRIAGEM } from '../contratos/busca'
import { lerRespostaDaTriagem, triarEmpresas, type PedidoDeTriagem } from './triagem'

const PEDIDO: PedidoDeTriagem = {
  nicho: 'quadra de areia',
  empresas: [
    { id: 'a', nome: 'ARENA BEACH - Quadras de Areia | Campinas', categoria: 'Centro esportivo' },
    { id: 'b', nome: 'Espaço Bella Festa', categoria: 'Salão de eventos' },
  ],
}

function modelo(resposta: () => unknown): ModeloDeIA {
  return {
    id: 'haiku',
    gerar: vi.fn(async () => ({
      texto: '',
      json: resposta(),
      uso: { tokensEntrada: 10, tokensSaida: 10 },
      modeloExato: 'teste',
      motivoDeParada: 'fim' as const,
    })),
  }
}

describe('lerRespostaDaTriagem', () => {
  it('marca pelo número da lista, corta o motivo e só aceita nome com palavras do original', () => {
    const resultado = lerRespostaDaTriagem(
      {
        empresas: [
          { n: 1, ramo: 'sim', motivo: 'Quadras de areia', nome: 'Arena Beach', genero: 'a' },
          {
            n: 2,
            ramo: 'nao',
            motivo: 'x'.repeat(LIMITE_DO_MOTIVO_DA_TRIAGEM + 30),
            // Palavra que não está no nome do Google: a IA inventou, vale a regra.
            nome: 'Buffet Bella Festa',
            genero: 'o',
          },
          { n: 9, ramo: 'nao', motivo: 'fora da lista', nome: 'X', genero: '?' },
        ],
      },
      PEDIDO,
    )
    expect(resultado.get('a')).toEqual({
      triagem: 'do_ramo',
      motivo: 'Quadras de areia',
      nomeNaConversa: 'Arena Beach',
      generoDoNome: 'a',
    })
    const b = resultado.get('b')!
    expect(b).toMatchObject({ triagem: 'fora_do_ramo', nomeNaConversa: null, generoDoNome: null })
    expect(b.motivo).toHaveLength(LIMITE_DO_MOTIVO_DA_TRIAGEM)
    expect(resultado.size).toBe(2)
  })

  it('sem nicho, só trata nome e gênero', () => {
    const resultado = lerRespostaDaTriagem(
      { empresas: [{ n: 2, nome: 'Espaço Bella Festa', genero: 'o' }] },
      { ...PEDIDO, nicho: null },
    )
    expect(resultado.get('b')).toEqual({
      triagem: null,
      motivo: null,
      nomeNaConversa: 'Espaço Bella Festa',
      generoDoNome: 'o',
    })
  })
})

describe('triarEmpresas', () => {
  it('falha da IA não lança: devolve null', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const quebrado = modelo(() => {
      throw new Error('fora do ar')
    })
    expect(await triarEmpresas(quebrado, PEDIDO)).toBeNull()
    // Resposta sem nenhuma empresa conhecida também conta como falha.
    expect(
      await triarEmpresas(
        modelo(() => ({ empresas: [] })),
        PEDIDO,
      ),
    ).toBeNull()
    expect(erro).toHaveBeenCalled()
    erro.mockRestore()
  })
})
