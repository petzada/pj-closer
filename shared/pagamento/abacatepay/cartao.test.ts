// Teto de tentativas no cartão sob pedidos simultâneos: a reserva da tentativa é atômica no D1 e
// acontece antes de qualquer chamada à AbacatePay (simulada; nenhuma API real é chamada).
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../assinatura'
import type { IdConta } from '../../contratos/conta'
import { MINUTO_MS } from '../../contratos/tempo'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import {
  JANELA_DE_COBRANCA_EM_ANDAMENTO_MS,
  TETO_DE_TENTATIVAS_NO_CARTAO,
  assinarNoCartao,
  type ApiDaAbacatePay,
} from './index'
import { lerPlanoDoPedido } from './cartao'
import { ApiRealDaAbacatePay, ErroDaAbacatePay } from './cliente'
import { AbacatePaySimulada, CELULAR_DE_TESTE, CPF_DE_TESTE } from './testes/simulada'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

/** AbacatePay simulada que demora para responder e mede quantas cobranças ficam no ar juntas. */
class AbacatePayLenta extends AbacatePaySimulada {
  noAr = 0
  maximoNoAr = 0
  async cobrarCartao(...args: Parameters<AbacatePaySimulada['cobrarCartao']>) {
    this.noAr++
    this.maximoNoAr = Math.max(this.maximoNoAr, this.noAr)
    try {
      await new Promise((r) => setTimeout(r, 20))
      return await super.cobrarCartao(...args)
    } finally {
      this.noAr--
    }
  }
}

function pedido(contaId: IdConta, agora: number, i: number) {
  return {
    contaId,
    usuario: { nome: 'Pessoa de Teste', email: `${contaId}@teste.invalid` },
    // Um token diferente por pedido, como num teste de cartões em lote.
    token: `ctok_teste_${i}`,
    cpf: CPF_DE_TESTE,
    celular: CELULAR_DE_TESTE,
    consentimento: true,
    agora,
  }
}

function emLote(api: ApiDaAbacatePay, d1: D1Database, contaId: IdConta, agora: number, n = 30) {
  return Promise.all(
    Array.from({ length: n }, (_, i) =>
      assinarNoCartao({ d1, api, plano: FOLGADO }, pedido(contaId, agora + (i % 3), i)),
    ),
  )
}

describe('teto de tentativas no cartão com pedidos simultâneos', () => {
  it('30 pedidos ao mesmo tempo: uma cobrança só vai ao provedor; as outras ouvem "em processamento"', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePayLenta()
    api.padrao = { tipo: 'recusar' }
    const contaId = await criarContaDeTeste(d1, 'cartao-lote')
    const agora = Date.now()

    const respostas = await emLote(api, d1, contaId, agora)

    expect(api.pedidosDeCobranca).toHaveLength(1)
    expect(api.maximoNoAr).toBe(1)
    expect(respostas.filter((r) => r.resultado === 'recusado')).toHaveLength(1)
    for (const r of respostas.filter((r) => r.resultado !== 'recusado')) {
      expect(r.resultado).toBe('em_andamento')
    }
    // Só a tentativa que foi ao provedor ficou gravada.
    expect(await repositorioDeAssinaturas(d1, contaId).historico()).toHaveLength(1)
  })

  it('rajadas seguidas nunca passam do teto nem põem duas cobranças no ar', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePayLenta()
    api.padrao = { tipo: 'recusar' }
    const contaId = await criarContaDeTeste(d1, 'cartao-rajadas')
    const agora = Date.now()

    for (let rajada = 0; rajada < TETO_DE_TENTATIVAS_NO_CARTAO + 3; rajada++) {
      const respostas = await emLote(api, d1, contaId, agora + rajada * MINUTO_MS, 10)
      expect(api.maximoNoAr).toBe(1)
      if (rajada >= TETO_DE_TENTATIVAS_NO_CARTAO) {
        expect(respostas.every((r) => r.resultado === 'limite')).toBe(true)
      }
    }
    expect(api.pedidosDeCobranca).toHaveLength(TETO_DE_TENTATIVAS_NO_CARTAO)
    expect(await repositorioDeAssinaturas(d1, contaId).historico()).toHaveLength(
      TETO_DE_TENTATIVAS_NO_CARTAO,
    )
    // Muitas rajadas seguidas no D1 do teste: no runner da VPS passa dos 5 s padrão.
  }, 20_000)

  it('a reserva no banco é atômica: chamadas simultâneas com o limite gravam uma cobrança só', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'cartao-reserva')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const agora = Date.now()
    await repo.reservarVaga({ meio: 'cartao', agora })
    const assinatura = (await repo.obter())!
    const limite = {
      teto: TETO_DE_TENTATIVAS_NO_CARTAO,
      janelaMs: 24 * 60 * MINUTO_MS,
      padraoDasTentativas: 'cartao:%:adesao:%',
      janelaDaPendenteMs: JANELA_DE_COBRANCA_EM_ANDAMENTO_MS,
    }

    const abertas = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        repo.registrarCobrancaCriada(
          {
            provedor: 'abacatepay',
            idNoProvedor: `cartao:${assinatura.id}:adesao:${i}`,
            agora,
          },
          limite,
        ),
      ),
    )
    expect(abertas.filter(Boolean)).toHaveLength(1)
    expect(await repo.historico()).toHaveLength(1)
  })

  it('falha antes de cobrar (cadastro do cliente) desfaz a reserva: nada fica preso nem conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'cartao-cliente')
    const agora = Date.now()

    class ClienteRecusado extends AbacatePaySimulada {
      async criarCliente(): Promise<never> {
        throw new ErroDaAbacatePay('CPF inválido', 400)
      }
    }
    const recusa = new ClienteRecusado()
    for (let i = 0; i < TETO_DE_TENTATIVAS_NO_CARTAO + 1; i++) {
      expect(
        (await assinarNoCartao({ d1, api: recusa, plano: FOLGADO }, pedido(contaId, agora + i, i)))
          .resultado,
      ).toBe('invalido')
    }

    class ForaDoAr extends AbacatePaySimulada {
      async criarCliente(): Promise<never> {
        throw new TypeError('fetch failed')
      }
    }
    await expect(
      assinarNoCartao({ d1, api: new ForaDoAr(), plano: FOLGADO }, pedido(contaId, agora + 10, 10)),
    ).rejects.toThrow('fetch failed')
    expect(await repositorioDeAssinaturas(d1, contaId).historico()).toHaveLength(0)

    // Na hora seguinte, sem esperar a conciliação, o cartão bom passa.
    const api = new AbacatePaySimulada()
    expect(
      await assinarNoCartao({ d1, api, plano: FOLGADO }, pedido(contaId, agora + 20, 20)),
    ).toEqual({ resultado: 'pago' })
    expect(api.pedidosDeCobranca).toHaveLength(1)
  })
})

describe('parcelas no cliente real (anual, seção 17)', () => {
  function clienteQueGuardaOCorpo() {
    const corpos: Record<string, unknown>[] = []
    const buscar = (async (_url: URL, init?: RequestInit) => {
      corpos.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      const data = { id: 'card_1', amount: 1, status: 'PAID', devMode: true }
      return new Response(JSON.stringify({ data, error: null }), { status: 200 })
    }) as unknown as typeof fetch
    return { api: new ApiRealDaAbacatePay('abc_dev_teste', 'https://api.teste/v2', buscar), corpos }
  }
  const pagador = {
    name: 'Ana',
    email: 'ana@teste.invalid',
    taxId: '52998224725',
    cellphone: '11999990000',
  }

  it('parcelado manda o total em amount e installmentCount, sem repassar a taxa; à vista não manda', async () => {
    const { api, corpos } = clienteQueGuardaOCorpo()
    await api.cobrarCartao({
      valorCentavos: 35_125,
      parcelas: 3,
      token: 'ctok_1',
      pagador,
      metadata: {},
    })
    await api.cobrarCartao({
      valorCentavos: 34_200,
      parcelas: 1,
      token: 'ctok_2',
      pagador,
      metadata: {},
    })
    const [tres, uma] = corpos.map((c) => c.data as Record<string, unknown>)
    expect(tres).toMatchObject({ amount: 35_125, installmentCount: 3 })
    expect(uma).toMatchObject({ amount: 34_200 })
    expect(uma).not.toHaveProperty('installmentCount')
    expect(JSON.stringify(corpos)).not.toContain('passFeesToCustomer')
  })
})

describe('plano do pedido', () => {
  it('aceita os nomes herdados e os traduz; recusa o Escala na troca herdada', () => {
    expect(lerPlanoDoPedido(undefined)).toBeUndefined()
    expect(lerPlanoDoPedido('essencial')).toBe('inicial')
    expect(lerPlanoDoPedido('completo')).toBe('crescimento')
    expect(lerPlanoDoPedido('crescimento')).toBe('crescimento')
    expect(lerPlanoDoPedido('escala')).toBeNull()
    expect(lerPlanoDoPedido('outro')).toBeNull()
  })
})
