import { describe, expect, it } from 'vitest'
import { idConta } from '../contratos/conta'
import { icpPadrao } from './filtros'
import {
  alterarLista,
  apagarLista,
  MAXIMO_DE_LISTAS_SALVAS,
  salvarLista,
  type ResultadoDaListaSalva,
} from './listas-salvas'
import { listasSalvasEmMemoria } from './testes/listas-em-memoria'

const CONTA_A = idConta('conta-de-teste-a')
const CONTA_B = idConta('conta-de-teste-b')
const filtros = icpPadrao(['6920601'])

function lista(resultado: ResultadoDaListaSalva) {
  if (!resultado.ok) throw new Error(resultado.mensagem)
  return resultado.lista
}

describe('listas salvas', () => {
  it('salva com o nome limpo e os filtros validados', async () => {
    const repo = listasSalvasEmMemoria()(CONTA_A)
    const salva = lista(await salvarLista(repo, { nome: '  Contadores   RJ ', filtros }, 1_000))
    expect(salva).toMatchObject({ nome: 'Contadores RJ', filtros, criadaEm: 1_000 })
    expect(await repo.listar()).toEqual([salva])
  })

  it('recusa nome curto, filtros inválidos e nome repetido sem acento nem caixa', async () => {
    const repo = listasSalvasEmMemoria()(CONTA_A)
    await salvarLista(repo, { nome: 'Clínicas SP', filtros }, 1_000)
    expect(await salvarLista(repo, { nome: 'x', filtros }, 2_000)).toMatchObject({
      erro: 'nome_invalido',
    })
    expect(
      await salvarLista(repo, { nome: 'Outra', filtros: { ...filtros, cnaes: [] } }, 2_000),
    ).toMatchObject({ erro: 'filtros_invalidos' })
    expect(await salvarLista(repo, { nome: 'clinicas sp', filtros }, 2_000)).toMatchObject({
      erro: 'nome_repetido',
    })
  })

  it(`para em ${MAXIMO_DE_LISTAS_SALVAS} listas por conta`, async () => {
    const repo = listasSalvasEmMemoria()(CONTA_A)
    for (let i = 0; i < MAXIMO_DE_LISTAS_SALVAS; i += 1) {
      lista(await salvarLista(repo, { nome: `Lista ${i}`, filtros }, i))
    }
    expect(await salvarLista(repo, { nome: 'Mais uma', filtros }, 99)).toMatchObject({
      erro: 'limite_de_listas',
    })
  })

  it('altera nome e filtros, sem pegar o nome de outra lista', async () => {
    const repo = listasSalvasEmMemoria()(CONTA_A)
    const primeira = lista(await salvarLista(repo, { nome: 'Primeira', filtros }, 1_000))
    await salvarLista(repo, { nome: 'Segunda', filtros }, 1_000)
    expect(await alterarLista(repo, primeira.id, { nome: 'segunda' }, 2_000)).toMatchObject({
      erro: 'nome_repetido',
    })
    // O mesmo nome com outra caixa, na própria lista, pode.
    const alterada = lista(
      await alterarLista(
        repo,
        primeira.id,
        { nome: 'PRIMEIRA', filtros: { ...filtros, portes: ['mei'] } },
        2_000,
      ),
    )
    expect(alterada).toMatchObject({ nome: 'PRIMEIRA', atualizadaEm: 2_000, criadaEm: 1_000 })
    expect(alterada.filtros.portes).toEqual(['mei'])
  })

  it('isola as listas entre contas', async () => {
    const repositorio = listasSalvasEmMemoria()
    const daA = repositorio(CONTA_A)
    const daB = repositorio(CONTA_B)
    const deA = lista(await salvarLista(daA, { nome: 'Da conta A', filtros }, 1_000))
    // O mesmo nome noutra conta não é repetido.
    lista(await salvarLista(daB, { nome: 'Da conta A', filtros }, 1_000))

    expect(await daB.obter(deA.id)).toBeNull()
    expect(await alterarLista(daB, deA.id, { nome: 'Tomada' }, 2_000)).toMatchObject({
      erro: 'lista_nao_encontrada',
    })
    expect(await apagarLista(daB, deA.id)).toMatchObject({ erro: 'lista_nao_encontrada' })
    expect(await daA.obter(deA.id)).toEqual(deA)
    expect((await daB.listar()).map((l) => l.id)).not.toContain(deA.id)
  })

  it('apagar duas vezes é seguro', async () => {
    const repo = listasSalvasEmMemoria()(CONTA_A)
    const salva = lista(await salvarLista(repo, { nome: 'Some', filtros }, 1_000))
    expect(await apagarLista(repo, salva.id)).toEqual({ ok: true })
    expect(await apagarLista(repo, salva.id)).toMatchObject({ erro: 'lista_nao_encontrada' })
    expect(await repo.listar()).toEqual([])
  })
})
