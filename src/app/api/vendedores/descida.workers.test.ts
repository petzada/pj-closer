// Rota da escolha dos agentes na descida de plano contra o D1 em memória. A descida marcada e a
// gravação são dublês (E9.1 e #124); nenhum provedor é chamado.
import { describe, expect, it } from 'vitest'
import { repositorioDeAgentes } from '@shared/agentes/agentes'
import { gravacaoDaEscolhaIndisponivel } from '@shared/agentes/descida'
import type { IdConta } from '@shared/contratos/conta'
import type { IdVendedor } from '@shared/contratos/vendedor'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { corpoDe, pedido } from '../onboarding/_lib/testes/apoio'
import { escolherNaDescida, verDescida, type DependenciasDaRotaDaDescida } from './_lib/descida'

const AGORA = Date.UTC(2026, 11, 17, 13, 0, 0)
const DESCIDA = Date.UTC(2027, 0, 5, 3, 0, 0)

async function cenario(vagas: number) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'descida-agentes')
  const ids: IdVendedor[] = []
  for (const nome of ['Bruno', 'Clara', 'Diego', 'Elisa']) {
    const criado = await repositorioDeAgentes(d1, contaId).criar({
      nome,
      vagas: 10,
      agora: AGORA - 1000 + ids.length,
    })
    if (criado.resultado !== 'criado') throw new Error('o agente devia caber')
    await repositorioDeVendedores(d1, contaId).ativar(criado.agente.id, AGORA)
    ids.push(criado.agente.id)
  }
  const salvas = new Map<IdConta, readonly IdVendedor[]>()
  const deps: DependenciasDaRotaDaDescida = {
    d1,
    contaId,
    agora: AGORA,
    descidaMarcada: async () => ({ em: DESCIDA, vagas }),
    escolhaDaDescida: async (_d1, conta) => salvas.get(conta) ?? null,
    gravarEscolha: async (_d1, conta, escolhidos) => {
      salvas.set(conta, escolhidos)
    },
  }
  return { deps, ids, salvas }
}

describe('rota da escolha na descida de plano', () => {
  it('passou das vagas: 409 com a frase da tela e nada gravado', async () => {
    const { deps, ids, salvas } = await cenario(3)
    await repositorioDeVendedores(deps.d1, deps.contaId).renomear(
      (await repositorioDeAgentes(deps.d1, deps.contaId).doPlano())[0].id,
      'Marina',
      AGORA,
    )

    const resposta = await escolherNaDescida(pedido({ ficam: ids.slice(0, 3) }, 'PUT'), deps)
    expect(resposta.status).toBe(409)
    expect(await corpoDe(resposta)).toEqual({
      codigo: 'passa_das_vagas',
      erro:
        'Você marcou 3 agentes e sobram 2 vagas. Marina, que é o principal, ocupa uma das 3. ' +
        'Desmarque 1 para continuar.',
    })
    expect(salvas.size).toBe(0)
  })

  it('escolha dentro das vagas: 200 com quem fica', async () => {
    const { deps, ids } = await cenario(3)

    const resposta = await escolherNaDescida(pedido({ ficam: [ids[3], ids[0]] }, 'PUT'), deps)
    expect(resposta.status).toBe(200)
    const visao = await corpoDe<{ escolheu: boolean; agentes: { id: string; fica: boolean }[] }>(
      resposta,
    )
    expect(visao.escolheu).toBe(true)
    expect(visao.agentes.filter((a) => a.fica).map((a) => a.id)).toHaveLength(3)
    expect(visao.agentes.find((a) => a.id === ids[3])?.fica).toBe(true)
    expect(visao.agentes.find((a) => a.id === ids[1])?.fica).toBe(false)
  })

  it('sem descida marcada: 404; gravação ainda indisponível: 503 com a frase', async () => {
    const { deps, ids } = await cenario(3)

    expect((await verDescida({ ...deps, descidaMarcada: async () => null })).status).toBe(404)
    const resposta = await escolherNaDescida(pedido({ ficam: [ids[0]] }, 'PUT'), {
      ...deps,
      gravarEscolha: gravacaoDaEscolhaIndisponivel,
    })
    expect(resposta.status).toBe(503)
    expect((await corpoDe(resposta)).erro).toMatch('ainda não pode ser salva')
  })
})
