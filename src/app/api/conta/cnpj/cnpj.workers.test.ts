// `/api/conta/cnpj` contra o D1 em memória, com o `fetch` simulado (nunca a Receita de verdade).
import { describe, expect, it, vi } from 'vitest'
import { cnpjDeTeste } from '@shared/conta/testes/cnpj-de-teste'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { corpoDe, pedido } from '../../onboarding/_lib/testes/apoio'
import { gravarCnpjDaConta, lerCnpjDaConta, type CnpjNaTela } from './_lib/tratadores'

const ativa = vi.fn(async () =>
  Response.json({
    razao_social: 'CONTABIL EXEMPLO LTDA',
    descricao_situacao_cadastral: 'ATIVA',
    municipio: 'CAMPINAS',
    uf: 'SP',
  }),
) as unknown as typeof fetch

async function deps() {
  return { d1: bancoDeTeste(), contaId: await criarContaDeTeste(), agora: 1_000, fetch: ativa }
}

describe('/api/conta/cnpj', () => {
  it('GET sem CNPJ, PUT grava, GET devolve o gravado', async () => {
    const dependencias = await deps()
    expect(await corpoDe(await lerCnpjDaConta(dependencias))).toEqual({
      cnpj: null,
      cnpjFormatado: null,
      razaoSocial: null,
      conferido: false,
    })

    const cnpj = cnpjDeTeste()
    const resposta = await gravarCnpjDaConta(pedido({ cnpj }, 'PUT'), dependencias)
    expect(resposta.status).toBe(200)
    expect(await corpoDe<CnpjNaTela>(resposta)).toMatchObject({
      cnpj,
      razaoSocial: 'CONTABIL EXEMPLO LTDA',
      conferido: true,
      empresa: { municipio: 'CAMPINAS', uf: 'SP' },
    })
    expect(await corpoDe<CnpjNaTela>(await lerCnpjDaConta(dependencias))).toMatchObject({
      cnpj,
      razaoSocial: 'CONTABIL EXEMPLO LTDA',
    })
  })

  it('422 para CNPJ inválido ou vazio, 409 para CNPJ que já tem conta, com o código da recusa', async () => {
    const dependencias = await deps()
    const invalido = await gravarCnpjDaConta(
      pedido({ cnpj: '11.222.333/0001-80' }, 'PUT'),
      dependencias,
    )
    expect(invalido.status).toBe(422)
    expect(await corpoDe(invalido)).toMatchObject({ codigo: 'invalido' })
    expect((await gravarCnpjDaConta(pedido({ cnpj: ' ' }, 'PUT'), dependencias)).status).toBe(422)

    const cnpj = cnpjDeTeste()
    await gravarCnpjDaConta(pedido({ cnpj }, 'PUT'), dependencias)
    const outra = await deps()
    const repetido = await gravarCnpjDaConta(pedido({ cnpj }, 'PUT'), outra)
    expect(repetido.status).toBe(409)
    expect(await corpoDe(repetido)).toMatchObject({ codigo: 'em_outra_conta' })
  })
})
