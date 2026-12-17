// Rotas dos clientes atuais, sem a sessão: banco em memória.
import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  importarOsClientesAtuais,
  listarClientesAtuais,
  removerOClienteAtual,
  type ListaDeClientesAtuais,
  type ResultadoDosClientesAtuais,
} from './tratadores'

const URL_DA_ROTA = 'https://pj-closer.teste/api/importacao/clientes-atuais'

function pedido(metodo: 'POST' | 'DELETE', corpo: unknown): Request {
  return new Request(URL_DA_ROTA, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}

async function lista(ctx: Parameters<typeof listarClientesAtuais>[1], busca = '') {
  const resposta = await listarClientesAtuais(
    new Request(`${URL_DA_ROTA}?busca=${encodeURIComponent(busca)}`),
    ctx,
  )
  return (await resposta.json()) as ListaDeClientesAtuais
}

describe('/api/importacao/clientes-atuais', () => {
  it('importa conferindo de novo, lista, busca e remove', async () => {
    const d1 = bancoDeTeste()
    const ctx = { d1, contaId: await criarContaDeTeste(d1) }

    const criada = await importarOsClientesAtuais(
      pedido('POST', {
        linhas: [
          { linha: 2, nome: 'Padaria Fictícia', cnpj: '11.222.333/0001-81' },
          { linha: 3, nome: 'Clínica Modelo', telefone: '(11) 90000-0003' },
          { linha: 4, nome: 'Mercado Modelo', cnpj: '11.222.333/0001-00' },
          { linha: 5, nome: 'Padaria de novo', cnpj: '11222333000181' },
        ],
      }),
      ctx,
    )
    expect(criada.status).toBe(201)
    expect((await criada.json()) as ResultadoDosClientesAtuais).toEqual({
      aceitos: 2,
      novos: 2,
      jaNaLista: 0,
      deFora: [
        { linha: 4, motivo: 'cnpj_invalido' },
        { linha: 5, motivo: 'repetido' },
      ],
    })

    // A prévia da mesma planilha: nada gravado, os dois já estão na lista.
    const previa = await importarOsClientesAtuais(
      pedido('POST', {
        conferir: true,
        linhas: [
          { linha: 2, nome: 'Padaria Fictícia', cnpj: '11.222.333/0001-81' },
          { linha: 3, nome: 'Loja Nova', telefone: '(11) 90000-0009' },
        ],
      }),
      ctx,
    )
    expect(previa.status).toBe(200)
    expect((await previa.json()) as ResultadoDosClientesAtuais).toMatchObject({
      aceitos: 2,
      novos: 1,
      jaNaLista: 1,
    })

    const todos = await lista(ctx)
    expect(todos).toMatchObject({ total: 2, achados: 2, temMais: false })
    const padaria = await lista(ctx, 'padaria')
    expect(padaria.clientes.map((c) => c.nome)).toEqual(['Padaria Fictícia'])

    const removida = await removerOClienteAtual(
      pedido('DELETE', { id: padaria.clientes[0]!.id }),
      ctx,
    )
    expect(removida.status).toBe(200)
    const outraVez = await removerOClienteAtual(
      pedido('DELETE', { id: padaria.clientes[0]!.id }),
      ctx,
    )
    expect(outraVez.status).toBe(404)
    expect((await lista(ctx)).total).toBe(1)
  })

  it('recusa planilha sem nenhum cliente e pedido acima de 500 linhas', async () => {
    const d1 = bancoDeTeste()
    const ctx = { d1, contaId: await criarContaDeTeste(d1) }
    const semChave = await importarOsClientesAtuais(
      pedido('POST', { linhas: [{ linha: 2, nome: 'Oficina Teste' }] }),
      ctx,
    )
    expect(semChave.status).toBe(400)
    const grande = await importarOsClientesAtuais(
      pedido('POST', {
        linhas: Array.from({ length: 501 }, (_, i) => ({
          linha: i + 2,
          telefone: '11900000001',
        })),
      }),
      ctx,
    )
    expect(grande.status).toBe(400)
    expect((await lista(ctx)).total).toBe(0)
  })
})
