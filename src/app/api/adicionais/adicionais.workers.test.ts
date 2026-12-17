// GET /api/adicionais contra o banco em memória: com a chave de lançamento desligada, a rota não
// expõe vagas nem cobrança (seção 16, "Lançamento").
import { describe, expect, it } from 'vitest'
import { mudarModoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { criarAdicional } from '@shared/db/repos/adicionais/testes/apoio'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { situacao, type DependenciasDosAdicionais } from './_lib/tratadores'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)

function deps(contaId: Awaited<ReturnType<typeof criarContaDeTeste>>): DependenciasDosAdicionais {
  return {
    d1: bancoDeTeste(),
    contaId,
    usuario: { nome: 'Teste', email: 'teste@exemplo.com' },
    agora: AGORA,
    abacatepay: () => {
      throw new Error('este teste não devia chamar a AbacatePay')
    },
    woovi: null,
  }
}

describe('GET /api/adicionais', () => {
  it('com a chave desligada, a lista vem vazia e nada pode ser comprado; ligada, as vagas aparecem', async () => {
    const contaId = await criarContaDeTeste()
    await criarAdicional(bancoDeTeste(), contaId, { origem: 'liberada', criadoEm: AGORA })

    await mudarModoDosVendedoresAdicionais(bancoDeTeste(), 'desligado', contaId, AGORA)
    expect(await (await situacao(deps(contaId))).json()).toEqual({
      venda: { cartao: false, pix: false },
      podeComprar: false,
      motivo: null,
      temCartaoSalvo: false,
      adicionais: [],
    })

    await mudarModoDosVendedoresAdicionais(bancoDeTeste(), 'cartao', contaId, AGORA + 1)
    const ligada = (await (await situacao(deps(contaId))).json()) as { adicionais: unknown[] }
    expect(ligada.adicionais).toHaveLength(1)
  })
})
