import { describe, expect, it } from 'vitest'
import { daConta } from '../../dono'
import { passosDoPagamento } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { detalheLimpo, ehPassoDoPagamento, repositorioDePassos } from './passos'

describe('passos do pagamento', () => {
  it('cria na primeira vez, soma nas seguintes e guarda o último detalhe', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'passos')
    const passos = repositorioDePassos(d1, conta)
    await passos.marcar('visitou', 1_000)
    await passos.marcar('pix_campos_invalidos', 2_000, 'cep')
    await passos.marcar('pix_campos_invalidos', 3_000, 'cep, uf')
    await passos.marcar('pix_campos_invalidos', 4_000)
    await passos.marcar('visitou', 5_000)

    const lista = await passos.listar()
    expect(lista.map((p) => [p.passo, p.vezes, p.detalhe, p.primeiraEm, p.ultimaEm])).toEqual([
      ['visitou', 2, null, 1_000, 5_000],
      ['pix_campos_invalidos', 3, 'cep, uf', 2_000, 4_000],
    ])
  })

  it('só aceita os passos conhecidos e limpa o detalhe', () => {
    expect(ehPassoDoPagamento('pix_codigo')).toBe(true)
    expect(ehPassoDoPagamento('qualquer')).toBe(false)
    expect(ehPassoDoPagamento(1)).toBe(false)
    expect(detalheLimpo('  ')).toBeNull()
    expect(detalheLimpo(3)).toBeNull()
    expect(detalheLimpo('erro para ana@x.com.br no 11 91234-5678')).toBe(
      'erro para [email] no [telefone]',
    )
    expect(detalheLimpo('x'.repeat(500))).toHaveLength(120)
  })
})

testarIsolamento('passos do pagamento', {
  async semear(d1, contaA) {
    await repositorioDePassos(d1, contaA).marcar('pix_codigo', 1_000, 'detalhe de A')
    return null
  },
  tentativas: {
    'listar os passos de A': (d1, contaB) => repositorioDePassos(d1, contaB).listar(),
    'somar num passo de A': async (d1, contaB) => {
      await repositorioDePassos(d1, contaB).marcar('pix_codigo', 2_000, 'detalhe de B')
      return null
    },
    'ler a tabela pelo escopo de B': async (d1, contaB) =>
      daConta(d1, contaB).selecionar(passosDoPagamento),
  },
})
