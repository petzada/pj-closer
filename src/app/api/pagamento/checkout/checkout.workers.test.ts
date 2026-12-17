// Rotas do checkout da fase A (o que o onboarding chama): sem o checkout ligado (#104) respondem
// 503; com ele, o pedido fora da tabela é recusado e o cartão é cobrado pelo pagamento aberto.
// Registro em memória e AbacatePay simulada: nada real é cobrado.
import { describe, expect, it } from 'vitest'
import { idConta } from '@shared/contratos/conta'
import { AbacatePaySimulada, TOKEN_DE_TESTE } from '@shared/pagamento/abacatepay/testes/simulada'
import { criarCheckout } from '@shared/pagamento/checkout'
import {
  pixSimulado,
  registroDoCheckoutEmMemoria,
} from '@shared/pagamento/testes/checkout-simulado'
import { iniciar, pagarNoCartao, situacao } from './_lib/tratadores'

const CONTA = idConta('conta-exemplo')

function pedido(corpo: unknown) {
  return new Request('https://exemplo.invalid/api/pagamento/checkout', {
    method: 'POST',
    body: JSON.stringify(corpo),
  })
}

function montar() {
  const registro = registroDoCheckoutEmMemoria()
  const pix = pixSimulado()
  const agora = () => Date.UTC(2026, 11, 17, 15)
  const checkout = criarCheckout({ contaId: CONTA, registro, pix, agora })
  const api = new AbacatePaySimulada()
  const cartao = {
    contaId: CONTA,
    registro,
    pix,
    agora,
    api,
    pagadorDaConta: async () => ({
      name: 'Contábil Exemplo Ltda',
      email: 'financeiro@exemplo.com.br',
      taxId: '11222333000181',
      cellphone: '5511900000000',
    }),
    alertar: async () => {},
  }
  return { checkout, cartao, api }
}

describe('rotas do checkout', () => {
  it('sem o checkout ligado, respondem 503 e nada abre', async () => {
    expect((await situacao(null)).status).toBe(503)
    expect((await iniciar(pedido({}), null)).status).toBe(503)
    expect((await pagarNoCartao(pedido({}), null)).status).toBe(503)
  })

  it('recusa o pedido fora da tabela e abre o do cartão com o valor da tabela', async () => {
    const m = montar()
    const invalido = await iniciar(pedido({ plano: 'ouro', meio: 'cartao' }), m.checkout)
    expect(invalido.status).toBe(400)

    const resposta = await iniciar(
      pedido({
        plano: 'inicial',
        meio: 'cartao',
        agentesAdicionais: 0,
        pacotesDeEmpresasExtras: 1,
      }),
      m.checkout,
    )
    const inicio = (await resposta.json()) as {
      tipo: string
      pagamentoId: string
      valorCentavos: number
    }
    expect(inicio).toMatchObject({ tipo: 'cartao', valorCentavos: 39_400 })

    const semToken = await pagarNoCartao(pedido({ pagamentoId: inicio.pagamentoId }), m.cartao)
    expect(semToken.status).toBe(400)
    const paga = await pagarNoCartao(
      pedido({ pagamentoId: inicio.pagamentoId, token: TOKEN_DE_TESTE }),
      m.cartao,
    )
    expect(await paga.json()).toEqual({ resultado: 'paga' })
    expect(await (await situacao(m.checkout)).json()).toEqual({ situacao: 'paga' })
    expect(m.api.pedidosDeCobranca).toHaveLength(1)
  })
})
