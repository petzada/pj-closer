// A oferta do /assinar (`lerOferta`) com a chave `planos` desligada, contra o repositório real:
// com cobrança sem resposta (preço gravado na reserva), o desconto continua aparecendo como antes; e a matriz de preços por plano não sai do servidor.
import { afterEach, describe, expect, it } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { mudarChaveDosPlanos } from '@shared/db/repos/assinaturas/planos'
import { repositorioDeRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { lerOferta } from './_lib/tratadores'

const d1 = bancoDeTeste()
const AGORA = Date.UTC(2026, 11, 9, 15, 0, 0)

afterEach(async () => {
  await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', AGORA)
})

/** Reserva no cartão com a cobrança enviada e sem resposta. */
async function comCobrancaPendente(contaId: IdConta) {
  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora: AGORA })
  await repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor: `pendente-${crypto.randomUUID().slice(0, 8)}`,
    agora: AGORA,
  })
}

const ler = (contaId: IdConta) => lerOferta({ d1, contaId, agora: AGORA + 1 })

describe('lerOferta com a chave desligada e cobrança sem resposta', () => {
  it('recuperação vigente: o desconto com o prazo, sem "voltou ao preço normal"', async () => {
    const contaId = await criarContaDeTeste(d1, 'recuperacao')
    await repositorioDeRecuperacao(d1, contaId).criar(1, AGORA - 1)
    await comCobrancaPendente(contaId)
    const lida = await ler(contaId)
    expect(lida).toMatchObject({
      precoCentavos: 8_730,
      desconto: { percentual: 10, validoAte: expect.any(Number), precoSemDescontoCentavos: 9_700 },
      descontoVencido: false,
    })
    // A chave desligada não manda a matriz nem a origem do preço.
    expect(lida).not.toHaveProperty('precosPorPlano')
  })

  it('com a chave ligada, a matriz de preços por plano vai junto', async () => {
    await mudarChaveDosPlanos(d1, 'ligado', 'fundador-teste', AGORA)
    const contaId = await criarContaDeTeste(d1, 'ligada')
    expect(await ler(contaId)).toHaveProperty('precosPorPlano')
  })
})
