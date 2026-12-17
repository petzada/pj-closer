import { describe, expect, it } from 'vitest'
import { icpPadrao } from '../../../base/filtros'
import { alterarLista, apagarLista, salvarLista } from '../../../base/listas-salvas'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeListasSalvas } from './listas-salvas'

const filtros = icpPadrao(['4781400'])

describe('listas salvas no D1', () => {
  it('salva, lista da mais recente para a mais antiga, altera e apaga', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeListasSalvas(d1, await criarContaDeTeste(d1))
    const primeira = await salvarLista(repo, { nome: 'Clínicas SP', filtros }, 1_000)
    const segunda = await salvarLista(repo, { nome: 'Lojas RJ', filtros }, 2_000)
    if (!primeira.ok || !segunda.ok) throw new Error('não salvou')
    expect(primeira.lista.filtros).toEqual(filtros)
    expect((await repo.listar()).map((l) => l.nome)).toEqual(['Lojas RJ', 'Clínicas SP'])
    expect(await salvarLista(repo, { nome: 'clinicas sp', filtros }, 3_000)).toMatchObject({
      ok: false,
      erro: 'nome_repetido',
    })

    const alterada = await alterarLista(repo, primeira.lista.id, { nome: 'Clínicas ABC' }, 4_000)
    expect(alterada).toMatchObject({
      ok: true,
      lista: { nome: 'Clínicas ABC', filtros, criadaEm: 1_000, atualizadaEm: 4_000 },
    })
    expect((await repo.listar())[0]?.id).toBe(primeira.lista.id)

    expect(await apagarLista(repo, segunda.lista.id)).toEqual({ ok: true })
    expect(await apagarLista(repo, segunda.lista.id)).toMatchObject({ ok: false })
    expect(await repo.obter(segunda.lista.id)).toBeNull()
  })
})

testarIsolamento('listas salvas', {
  async semear(d1, contaA) {
    const lista = await repositorioDeListasSalvas(d1, contaA).inserir({
      nome: 'Lista de A',
      filtros,
      criadaEm: 1,
      atualizadaEm: 1,
    })
    return { id: lista.id }
  },
  tentativas: {
    'listar as listas de A': (d1, contaB) => repositorioDeListasSalvas(d1, contaB).listar(),
    'ler a lista de A': (d1, contaB, { id }) => repositorioDeListasSalvas(d1, contaB).obter(id),
    'alterar a lista de A': (d1, contaB, { id }) =>
      repositorioDeListasSalvas(d1, contaB).alterar(id, { nome: 'Intrusa', atualizadaEm: 2 }),
    'apagar a lista de A': (d1, contaB, { id }) => repositorioDeListasSalvas(d1, contaB).apagar(id),
  },
})
