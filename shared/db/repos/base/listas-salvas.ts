// Repositório das listas salvas da base (RF9, E3.1): filtros com nome, por conta. Implementa
// `RepositorioDeListasSalvas` (`shared/base/listas-salvas.ts`), onde ficam as regras (nome, limite,
// filtros válidos). Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { desc, eq } from 'drizzle-orm'
import type { ListaSalva, RepositorioDeListasSalvas } from '../../../base/listas-salvas'
import type { IdConta } from '../../../contratos/conta'
import { daConta, type Linha } from '../../dono'
import { listasSalvas } from '../../esquema'

function lista(linha: Linha<typeof listasSalvas>): ListaSalva {
  return {
    id: linha.id,
    nome: linha.nome,
    filtros: linha.filtros,
    criadaEm: linha.criadaEm,
    atualizadaEm: linha.atualizadaEm,
  }
}

export function repositorioDeListasSalvas(
  d1: D1Database,
  contaId: IdConta,
): RepositorioDeListasSalvas {
  const escopo = daConta(d1, contaId)
  return {
    async listar() {
      const linhas = await escopo
        .selecionar(listasSalvas)
        .orderBy(desc(listasSalvas.atualizadaEm), desc(listasSalvas.id))
      return linhas.map(lista)
    },

    async obter(id) {
      const linha = await escopo.primeiro(listasSalvas, eq(listasSalvas.id, id))
      return linha ? lista(linha) : null
    },

    async inserir(nova) {
      const [linha] = await escopo
        .inserir(listasSalvas, { id: crypto.randomUUID(), ...nova })
        .returning()
      return lista(linha!)
    },

    async alterar(id, campos) {
      const [linha] = (await escopo
        .atualizar(
          listasSalvas,
          {
            ...(campos.nome !== undefined ? { nome: campos.nome } : {}),
            ...(campos.filtros !== undefined ? { filtros: campos.filtros } : {}),
            atualizadaEm: campos.atualizadaEm,
          },
          eq(listasSalvas.id, id),
        )
        .returning()) as Linha<typeof listasSalvas>[]
      return linha ? lista(linha) : null
    },

    async apagar(id) {
      const apagadas = await escopo
        .apagar(listasSalvas, eq(listasSalvas.id, id))
        .returning({ id: listasSalvas.id })
      return apagadas.length > 0
    },
  }
}
