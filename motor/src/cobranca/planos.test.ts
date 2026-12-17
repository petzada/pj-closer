// Adesão direta ao Completo no cartão (seção 20) com a AbacatePay simulada: resposta perdida que a
// conciliação completa, aviso repetido e a reserva vencida (sem vaga) que não vira Essencial.
// Nenhuma API real é chamada.
import { afterEach, describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../../shared/assinatura'
import { DIA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { mudarChaveDosPlanos } from '../../../shared/db/repos/assinaturas/planos'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  aplicarCobranca,
  assinarNoCartao,
} from '../../../shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../../../shared/pagamento/abacatepay/testes/simulada'
import { conciliarPendentes } from './conciliacao'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }
const d1 = bancoDeTeste()

afterEach(async () => {
  await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', Date.now())
})

async function contaComAChave(agora: number) {
  await mudarChaveDosPlanos(d1, 'ligado', 'fundador-teste', agora - 1)
  const contaId = await criarContaDeTeste(d1, 'crescimento')
  return { contaId, repo: repositorioDeAssinaturas(d1, contaId) }
}

function pedido(contaId: string, agora: number) {
  return {
    contaId,
    usuario: { nome: 'Pessoa de Teste', email: `${contaId}@teste.invalid` },
    token: TOKEN_DE_TESTE,
    cpf: CPF_DE_TESTE,
    celular: CELULAR_DE_TESTE,
    consentimento: true,
    plano: 'crescimento',
    agora,
  } as Parameters<typeof assinarNoCartao>[1]
}

describe('adesão direta ao Completo no cartão', () => {
  it('resposta perdida: a conciliação completa uma vez; o aviso repetido não muda nada', async () => {
    const agora = Date.now()
    const { contaId, repo } = await contaComAChave(agora)
    const api = new AbacatePaySimulada()
    api.proximas.push({ tipo: 'perder_resposta' })
    expect(await assinarNoCartao({ d1, api, plano: FOLGADO }, pedido(contaId, agora))).toEqual({
      resultado: 'processando',
    })
    expect((await repo.obter())!.iniciadaEm).toBeNull()

    await conciliarPendentes({ d1, api }, agora + 11 * MINUTO_MS)
    const paga = (await repo.obter())!
    expect(paga).toMatchObject({ plano: 'crescimento', precoCentavos: 9_700, estado: 'ativa' })
    expect((await repo.historico(1))[0]).toMatchObject({ plano: 'crescimento', estado: 'pago' })

    // A conciliação repetida e o aviso da mesma cobrança não mudam nada.
    await conciliarPendentes({ d1, api }, agora + 12 * MINUTO_MS)
    const [cobranca] = [...api.cobrancas.values()]
    const chave = cobranca!.metadata![CAMPO_DA_CHAVE]!
    expect(await aplicarCobranca(d1, contaId, chave, cobranca!, agora + 13 * MINUTO_MS)).toBe(
      'repetido',
    )
    expect(await repo.obter()).toEqual(paga)
    expect(api.pedidosDeCobranca).toHaveLength(1)
  })

  it('reserva vencida antes do pagamento (sem vaga): reserva de novo no Completo, não no Essencial', async () => {
    const agora = Date.now()
    const { repo } = await contaComAChave(agora)
    await repo.reservarVaga({ meio: 'cartao', agora, plano: 'crescimento' })
    const fato = { provedor: 'abacatepay' as const, idNoProvedor: `semvaga-${agora}`, agora }
    expect((await repo.registrarCobrancaCriada(fato))?.valorCentavos).toBe(9_700)
    // Confirmada dois dias depois: a reserva já venceu.
    const depois = agora + 2 * DIA_MS
    const r = await repo.registrarPagamentoConfirmado({
      ...fato,
      agora: depois,
      valorCentavos: 9_700,
      pagoEm: depois,
    })
    expect(r.resultado).toBe('aplicado')
    expect(await repo.obter()).toMatchObject({
      plano: 'crescimento',
      precoCentavos: 9_700,
      estado: 'ativa',
    })
  })
})
