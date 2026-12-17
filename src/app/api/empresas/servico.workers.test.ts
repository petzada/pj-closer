// POST /api/empresas/excluir pelo que a rota faz (`servico.ts`): banco em memória do ambiente de
// testes. A regra da exclusão em si é testada em `shared/db/repos/ocultos/ocultos.test.ts`.
import { describe, expect, it } from 'vitest'
import { criarLeads } from '@shared/db/repos/campanhas/testes/apoio'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { EMPRESA_INEXISTENTE, excluirEmpresaDaConta, PEDIDO_INVALIDO } from './servico'

describe('POST /api/empresas/excluir', () => {
  it('aceita leadId ou conversaId, recusa o resto e não acha empresa de outra conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'rota-excluir')
    const outra = await criarContaDeTeste(d1, 'rota-excluir-outra')
    const [lead] = await criarLeads(d1, contaId, 1)
    const deps = { d1, contaId, agora: Date.now() }

    for (const corpo of [undefined, {}, { leadId: lead.id, conversaId: 'x' }, { leadId: '' }])
      expect(await excluirEmpresaDaConta(deps, corpo)).toEqual({
        status: 400,
        corpo: { erro: PEDIDO_INVALIDO },
      })
    expect(await excluirEmpresaDaConta({ ...deps, contaId: outra }, { leadId: lead.id })).toEqual({
      status: 404,
      corpo: { erro: EMPRESA_INEXISTENTE },
    })
    expect(await excluirEmpresaDaConta(deps, { leadId: lead.id })).toEqual({
      status: 200,
      corpo: { ok: true, itensTirados: 0, conversasEncerradas: 0 },
    })
  })
})
