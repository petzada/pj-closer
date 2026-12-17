// Só para testes: dublê em memória do repositório de listas salvas, até a tabela chegar pela
// issue `serial` (ver `../listas-salvas.ts`). Guarda as listas por conta, como a tabela vai
// guardar: o repositório de uma conta nunca vê nem mexe nas listas de outra.
import type { IdConta } from '../../contratos/conta'
import type { ListaSalva, RepositorioDeListasSalvas } from '../listas-salvas'

export function listasSalvasEmMemoria(): (contaId: IdConta) => RepositorioDeListasSalvas {
  const porConta = new Map<IdConta, Map<string, ListaSalva>>()
  let proximo = 0
  return (contaId) => {
    const daConta = () => {
      let listas = porConta.get(contaId)
      if (!listas) porConta.set(contaId, (listas = new Map()))
      return listas
    }
    const copia = (lista: ListaSalva): ListaSalva => structuredClone(lista)
    return {
      async listar() {
        return [...daConta().values()]
          .sort((a, b) => b.atualizadaEm - a.atualizadaEm || b.id.localeCompare(a.id))
          .map(copia)
      },
      async obter(id) {
        const lista = daConta().get(id)
        return lista ? copia(lista) : null
      },
      async inserir(nova) {
        proximo += 1
        const lista = { ...nova, id: `lista-${String(proximo).padStart(4, '0')}` }
        daConta().set(lista.id, copia(lista))
        return copia(lista)
      },
      async alterar(id, campos) {
        const atual = daConta().get(id)
        if (!atual) return null
        const lista = { ...atual, ...campos }
        daConta().set(id, copia(lista))
        return copia(lista)
      },
      async apagar(id) {
        return daConta().delete(id)
      },
    }
  }
}
