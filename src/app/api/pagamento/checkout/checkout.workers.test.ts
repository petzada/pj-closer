// Rotas do checkout da fase A (o que o onboarding chama), com o registro real no D1 descartável e o
// pagador lido da conta. AbacatePay e Woovi simuladas: nada real é cobrado.
import { describe, expect, it } from 'vitest'
import type { Ambiente } from '@/lib/ambiente'
import { registroDoCheckout } from '@shared/db/repos/checkout/checkout'
import { repositorioDoCnpjDaConta } from '@shared/db/repos/conta/cnpj'
import { avisosPendentes } from '@shared/db/repos/fundador/avisos'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { CAMPO_DA_CHAVE } from '@shared/pagamento/abacatepay'
import { AbacatePaySimulada, TOKEN_DE_TESTE } from '@shared/pagamento/abacatepay/testes/simulada'
import { WooviSimulada } from '@shared/pagamento/woovi/testes/woovi-simulada'
import {
  cartaoDoCheckoutDaConta,
  checkoutDaConta,
  type Provedores,
  type QuemAssina,
} from './_lib/checkout-da-conta'
import { iniciar, pagarNoCartao, situacao } from './_lib/tratadores'

/** CNPJ fictício por conta: o CNPJ é único entre as contas do banco de teste. */
let proximoCnpj = 11_222_333_000_100
function cnpjFicticio(): string {
  return String(proximoCnpj++)
}
const INICIAL_NO_CARTAO = {
  plano: 'inicial',
  meio: 'cartao',
  agentesAdicionais: 0,
  pacotesDeEmpresasExtras: 1,
}
const ENDERECO = {
  cep: '00000-000',
  rua: 'Rua Exemplo',
  numero: '1',
  bairro: 'Centro',
  cidade: 'Cidade Exemplo',
  uf: 'sp',
}

function pedido(corpo: unknown) {
  return new Request('https://exemplo.invalid/api/pagamento/checkout', {
    method: 'POST',
    body: JSON.stringify(corpo),
  })
}

async function montar(opcoes: { comCnpj?: boolean; woovi?: WooviSimulada | null } = {}) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'checkout')
  const CNPJ = cnpjFicticio()
  if (opcoes.comCnpj !== false) {
    await repositorioDoCnpjDaConta(d1, contaId).gravar(
      { cnpj: CNPJ, razaoSocial: 'Contábil Exemplo Ltda' },
      Date.now(),
    )
  }
  const ambiente = { DB: d1 } as unknown as Ambiente
  const quem: QuemAssina = {
    contaId,
    usuario: { nome: 'Pessoa Exemplo', email: 'financeiro@exemplo.com.br' },
  }
  const api = new AbacatePaySimulada()
  const woovi = opcoes.woovi === undefined ? new WooviSimulada() : opcoes.woovi
  const provedores: Provedores = { abacatepay: api, woovi }
  return {
    d1,
    cnpj: CNPJ,
    contaId,
    api,
    woovi,
    ambiente,
    iniciar: (corpo: unknown) =>
      iniciar(pedido(corpo), (endereco) => checkoutDaConta(ambiente, quem, endereco, provedores)),
    pagar: (corpo: unknown) =>
      pagarNoCartao(pedido(corpo), (celular) =>
        cartaoDoCheckoutDaConta(ambiente, quem, celular, provedores),
      ),
    situacao: async () =>
      (await (await situacao(checkoutDaConta(ambiente, quem, null, provedores))).json()) as {
        situacao: string
      },
  }
}

describe('rotas do checkout', () => {
  it('cartão: abre com o valor da tabela, cobra no CNPJ da conta e confirma', async () => {
    const m = await montar()
    expect((await m.iniciar({ plano: 'ouro', meio: 'cartao' })).status).toBe(400)

    const inicio = (await (await m.iniciar(INICIAL_NO_CARTAO)).json()) as {
      tipo: string
      pagamentoId: string
      valorCentavos: number
    }
    expect(inicio).toMatchObject({ tipo: 'cartao', valorCentavos: 39_400 })

    expect((await m.pagar({ pagamentoId: inicio.pagamentoId })).status).toBe(400)
    const paga = await m.pagar({
      pagamentoId: inicio.pagamentoId,
      token: TOKEN_DE_TESTE,
      celular: '(11) 90000-0000',
    })
    expect(await paga.json()).toEqual({ resultado: 'paga' })
    expect(await m.situacao()).toEqual({ situacao: 'paga' })

    const [cobranca] = m.api.pedidosDeCobranca
    expect(cobranca!.valorCentavos).toBe(39_400)
    expect(cobranca!.pagador).toMatchObject({ taxId: m.cnpj, name: 'Contábil Exemplo Ltda' })
    expect(cobranca!.metadata[CAMPO_DA_CHAVE]).toBe(`checkout:${inicio.pagamentoId}`)
    const [gravado] = await registroDoCheckout(m.d1, m.contaId).listar()
    expect(gravado).toMatchObject({
      estado: 'paga',
      cobrancaNoCartao: expect.stringMatching(/^card_/),
    })
    const avisos = await avisosPendentes(m.d1, Date.now())
    expect(avisos.map((a) => a.chave)).toEqual([`checkout-pago:${inicio.pagamentoId}`])

    // Depois de pago, iniciar não abre outro.
    expect(await (await m.iniciar(INICIAL_NO_CARTAO)).json()).toEqual({ tipo: 'ja_paga' })
  })

  it('cartão sem CNPJ ou sem celular: 400, nada cobrado, e o pagamento continua aberto', async () => {
    const m = await montar({ comCnpj: false })
    const { pagamentoId } = (await (await m.iniciar(INICIAL_NO_CARTAO)).json()) as {
      pagamentoId: string
    }
    const semCnpj = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE, celular: '11900000000' })
    expect(semCnpj.status).toBe(400)
    expect(await semCnpj.json()).toEqual({ erro: 'Informe o CNPJ da empresa antes de pagar.' })

    await repositorioDoCnpjDaConta(m.d1, m.contaId).gravar(
      { cnpj: m.cnpj, razaoSocial: null },
      Date.now(),
    )
    const semCelular = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE })
    expect(semCelular.status).toBe(400)
    expect(m.api.pedidosDeCobranca).toHaveLength(0)
    expect(await m.situacao()).toEqual({ situacao: 'aguardando' })

    const paga = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE, celular: '11900000000' })
    expect(await paga.json()).toEqual({ resultado: 'paga' })
  })

  it('Pix: exige o endereço e abre o mandato no CNPJ da conta', async () => {
    const m = await montar()
    const pix = { ...INICIAL_NO_CARTAO, meio: 'pix' }
    const semEndereco = await m.iniciar(pix)
    expect(semEndereco.status).toBe(400)
    expect(m.woovi!.criadas).toBe(0)

    const resposta = await m.iniciar({ ...pix, endereco: ENDERECO })
    const inicio = (await resposta.json()) as { tipo: string; copiaECola: string }
    expect(inicio.tipo).toBe('pix')
    expect(inicio.copiaECola).toBeTruthy()
    const [recorrencia] = [...m.woovi!.recorrencias.values()]
    expect(recorrencia!.pagador).toMatchObject({ documento: m.cnpj })
    expect(recorrencia!.identificador).toMatch(/^pjc-checkout-/)
  })

  it('Pix sem a Woovi configurada responde 503 e nada abre', async () => {
    const m = await montar({ woovi: null })
    const resposta = await m.iniciar({ ...INICIAL_NO_CARTAO, meio: 'pix', endereco: ENDERECO })
    expect(resposta.status).toBe(503)
    expect(await m.situacao()).toEqual({ situacao: 'sem_pedido' })
  })

  it('cartão sem a AbacatePay configurada responde 503', async () => {
    const m = await montar()
    const quem: QuemAssina = {
      contaId: m.contaId,
      usuario: { nome: 'P', email: 'p@exemplo.invalid' },
    }
    const resposta = await pagarNoCartao(pedido({}), (celular) =>
      cartaoDoCheckoutDaConta(m.ambiente, quem, celular),
    )
    expect(resposta.status).toBe(503)
  })
})
