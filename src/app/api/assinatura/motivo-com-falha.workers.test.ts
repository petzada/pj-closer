// O motivo do cancelamento é um extra: se gravá-lo falhar, o cancelamento continua valendo.
import { describe, expect, it, vi } from 'vitest'
import type { ConfiguracaoDoPlano } from '@shared/assinatura'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { pedido } from '../onboarding/_lib/testes/apoio'
import { cancelarAssinatura } from './_lib/tratadores'

vi.mock('@shared/db/repos/motivos/motivos', () => ({
  repositorioDeMotivos: () => ({
    registrar: async () => {
      throw new Error('D1 fora do ar')
    },
  }),
}))

const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)
const PLANO: ConfiguracaoDoPlano = { conexoesContratadas: 1e6 }

describe('cancelamento com falha ao gravar o motivo', () => {
  it('cancela do mesmo jeito', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'motivo-falha')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora: AGORA })
    const idNoProvedor = `cobranca-falha-${crypto.randomUUID().slice(0, 8)}`
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor,
      agora: AGORA,
    })
    await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: aberta!.valorCentavos,
      pagoEm: AGORA,
      agora: AGORA,
    })
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})

    const resposta = await cancelarAssinatura(
      pedido({ confirmar: true, motivo: 'preco', comentario: 'caro' }),
      { d1, contaId, agora: AGORA + 1, plano: PLANO },
    )

    expect(resposta.status).toBe(200)
    expect((await repo.obter())?.canceladaEm).toBe(AGORA + 1)
    expect(erro).toHaveBeenCalledWith('cancelamento: motivo não gravado', {
      erro: 'D1 fora do ar',
    })
  })
})
