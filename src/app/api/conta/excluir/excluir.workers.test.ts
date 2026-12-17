// Rota `/api/conta/excluir` contra o D1 em memória: a leitura para a tela e o pedido (recusas,
// sessões encerradas só no pedido aceito).
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { daConta } from '@shared/db/dono'
import { assinaturas } from '@shared/db/esquema'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { assinaturaDeTeste } from '@shared/db/repos/exclusao/testes/apoio'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  lerSituacaoDaExclusao,
  pedirExclusao,
  type SituacaoDaExclusaoNaTela,
} from './_lib/tratadores'

const AGORA = Date.UTC(2026, 11, 8, 15)

const pedido = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/conta/excluir', {
    method: 'POST',
    body: JSON.stringify(corpo),
  })

describe('/api/conta/excluir', () => {
  it('mostra o que falta, recusa sem encerrar sessão e, resolvido, aceita e encerra', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'rota')
    const { assinaturaId } = await assinaturaDeTeste(d1, contaId, AGORA)
    let sessoesEncerradas = 0
    const deps = {
      d1,
      contaId,
      agora: AGORA,
      encerrarSessoes: async () => {
        sessoesEncerradas += 1
      },
    }

    const leitura = await lerSituacaoDaExclusao(deps)
    expect(await leitura.json()).toEqual({
      podeExcluir: false,
      fundador: false,
      pendencias: [
        { motivo: 'assinatura', mensagem: expect.stringContaining('Cancele'), destino: '/conta' },
      ],
      exclusaoPedidaEm: null,
      confirmacao: 'EXCLUIR',
    } satisfies SituacaoDaExclusaoNaTela)

    expect((await pedirExclusao(pedido({ confirmacao: 'sim' }), deps)).status).toBe(422)
    const travada = await pedirExclusao(pedido({ confirmacao: 'EXCLUIR' }), deps)
    expect(travada.status).toBe(409)
    expect(await travada.json()).toMatchObject({ pendencias: [{ motivo: 'assinatura' }] })
    expect(sessoesEncerradas).toBe(0)

    // Cancelou a assinatura: libera na hora, sem esperar o fim do período pago.
    await daConta(d1, contaId).atualizar(
      assinaturas,
      { canceladaEm: AGORA },
      eq(assinaturas.id, assinaturaId),
    )
    const aceita = await pedirExclusao(pedido({ confirmacao: 'EXCLUIR' }), deps)
    expect(aceita.status).toBe(200)
    expect(await aceita.json()).toEqual({ ok: true, exclusaoPedidaEm: AGORA, destino: '/' })
    expect(sessoesEncerradas).toBe(1)
    expect((await repositorioDeContas(d1, contaId).obter())?.exclusaoPedidaEm).toBe(AGORA)
  })
})
