// O cartão do checkout na AbacatePay e os avisos dos provedores ligados a confirmar e recusar, com
// os avisos ao fundador. Registro em memória, AbacatePay e Woovi simuladas: nenhuma API real.
import { describe, expect, it } from 'vitest'
import type { InicioDoCheckout, PedidoDeCheckout } from '../contratos/checkout'
import { idConta, type IdConta } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import { CAMPO_DA_CHAVE } from './abacatepay'
import { AbacatePaySimulada, TOKEN_DE_TESTE } from './abacatepay/testes/simulada'
import { criarCheckout } from './checkout'
import type { AlertaAoFundador } from './checkout-alertas'
import {
  ProvedorAindaSemResposta,
  conciliarMandatosDoCheckout,
  tratarAvisoDaWooviNoCheckout,
  tratarCobrancaDoCheckoutNoCartao,
  type DependenciasDosAvisosDoCheckout,
} from './checkout-avisos'
import { VALIDADE_DO_CARTAO_ABERTO_MS, pagarCheckoutNoCartao } from './checkout-cartao'
import { cobrancaNoPixDaWoovi } from './checkout-woovi'
import { registroDoCheckoutEmMemoria } from './testes/checkout-simulado'
import { lerAviso, type ResumoDoAviso } from './woovi/aviso'
import { WooviSimulada } from './woovi/testes/woovi-simulada'

const CONTA = idConta('conta-exemplo')
const AGORA = Date.UTC(2026, 11, 17, 15)

const NO_CARTAO: PedidoDeCheckout = {
  plano: 'crescimento',
  meio: 'cartao',
  agentesAdicionais: 1,
  pacotesDeEmpresasExtras: 0,
}
const NO_PIX: PedidoDeCheckout = {
  ...NO_CARTAO,
  plano: 'inicial',
  agentesAdicionais: 0,
  meio: 'pix',
}
/** Crescimento (R$ 697) + um agente adicional (R$ 197). */
const VALOR_NO_CARTAO = 89_400

const PAGADOR_NO_CARTAO = {
  name: 'Contábil Exemplo Ltda',
  email: 'financeiro@exemplo.invalid',
  taxId: '11222333000181',
  cellphone: '5511900000000',
}
const PAGADOR_NO_PIX = {
  nome: 'Contábil Exemplo Ltda',
  email: 'financeiro@exemplo.invalid',
  documento: '11222333000181',
  endereco: {
    cep: '00000000',
    rua: 'Rua Exemplo',
    numero: '1',
    bairro: 'Centro',
    cidade: 'Cidade Exemplo',
    uf: 'SP',
  },
}

function idDe(inicio: InicioDoCheckout): string {
  if (inicio.tipo === 'ja_paga') throw new Error('esperava um pagamento aberto')
  return inicio.pagamentoId
}

function montar(opcoes: { agora?: () => number } = {}) {
  let instante = AGORA
  const agora = opcoes.agora ?? (() => instante)
  const registro = registroDoCheckoutEmMemoria()
  const woovi = new WooviSimulada()
  const pix = cobrancaNoPixDaWoovi({ woovi, agora, pagadorDaConta: async () => PAGADOR_NO_PIX })
  const api = new AbacatePaySimulada()
  const alertas: AlertaAoFundador[] = []
  const alertar = async (alerta: AlertaAoFundador) => {
    if (!alertas.some((a) => a.chave === alerta.chave)) alertas.push(alerta)
  }
  let numero = 0
  const checkout = criarCheckout({
    contaId: CONTA,
    registro,
    pix,
    agora,
    novoId: () => `pagamento-${++numero}`,
  })
  const cartao = {
    contaId: CONTA,
    registro,
    pix,
    agora,
    api,
    pagadorDaConta: async () => PAGADOR_NO_CARTAO,
    alertar,
  }
  const contas = new Map<string, IdConta>()
  const avisos: DependenciasDosAvisosDoCheckout = {
    portas: {
      async contaDoPagamento(pagamentoId) {
        return registro.pagamentos.some((p) => p.id === pagamentoId)
          ? CONTA
          : (contas.get(pagamentoId) ?? null)
      },
      registroDaConta: () => registro,
      mandatosPendentes: { contasComMandatoVivo: async () => [CONTA] },
    },
    pix,
    agora,
    alertar,
  }
  return {
    registro,
    woovi,
    api,
    alertas,
    checkout,
    cartao,
    avisos,
    passar: (ms: number) => (instante += ms),
  }
}

function resumoDe(corpo: Record<string, unknown>): ResumoDoAviso {
  const leitura = lerAviso(corpo)
  if (leitura.acao !== 'processar') throw new Error('aviso de teste inválido')
  return leitura.resumo
}

describe('cartão do checkout na AbacatePay', () => {
  it('cobra o valor da tabela no CNPJ da conta, com a chave do pagamento, e confirma', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    expect(await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })).toEqual({
      resultado: 'paga',
    })
    const [pedido] = m.api.pedidosDeCobranca
    expect(pedido!.valorCentavos).toBe(VALOR_NO_CARTAO)
    expect(pedido!.pagador.taxId).toBe(PAGADOR_NO_CARTAO.taxId)
    expect(pedido!.metadata[CAMPO_DA_CHAVE]).toBe(`checkout:${pagamentoId}`)
    expect(await m.checkout.situacao()).toBe('paga')
    expect(m.registro.pagamentos[0]!.cobrancaNoCartao).toMatch(/^card_/)
    expect(m.alertas.map((a) => a.chave)).toEqual([`checkout-pago:${pagamentoId}`])
  })

  it('dois cliques ao mesmo tempo cobram uma vez só', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    const [a, b] = await Promise.all([
      pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE }),
      pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE }),
    ])
    expect([a.resultado, b.resultado].sort()).toEqual(['em_andamento', 'paga'])
    expect(m.api.pedidosDeCobranca).toHaveLength(1)
  })

  it('recusa do cartão: o pagamento fica recusado e o próximo iniciar abre outro', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    m.api.proximas.push({ tipo: 'recusar' })
    expect(await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })).toEqual({
      resultado: 'recusada',
    })
    expect(await m.checkout.situacao()).toBe('recusada')
    expect(idDe(await m.checkout.iniciar(NO_CARTAO))).not.toBe(pagamentoId)
  })

  it('sem resposta do provedor: fica cobrando e o aviso da AbacatePay confirma depois', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    m.api.proximas.push({ tipo: 'perder_resposta' })
    expect(await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })).toEqual({
      resultado: 'confirmando',
    })
    expect(m.registro.pagamentos[0]!.estado).toBe('cobrando')
    expect(await m.checkout.situacao()).toBe('aguardando')
    // Outro clique não cobra de novo.
    expect(await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })).toEqual({
      resultado: 'em_andamento',
    })

    const [cobranca] = [...m.api.cobrancas.values()]
    expect(await tratarCobrancaDoCheckoutNoCartao(m.avisos, cobranca!)).toEqual({ ok: true })
    expect(await m.checkout.situacao()).toBe('paga')
    // O aviso repetido não muda nada nem avisa de novo.
    expect(await tratarCobrancaDoCheckoutNoCartao(m.avisos, cobranca!)).toEqual({ ok: true })
    expect(m.alertas).toHaveLength(1)
  })

  it('confirmação tardia de um cartão dado como não enviado avisa o fundador disso', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    m.api.proximas.push({ tipo: 'perder_resposta' })
    await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })
    // A conferência não achou a cobrança e deu o pagamento como não enviado.
    await m.registro.trocarEstado(pagamentoId, 'cobrando', 'recusada')

    const [cobranca] = [...m.api.cobrancas.values()]
    expect(await tratarCobrancaDoCheckoutNoCartao(m.avisos, cobranca!)).toEqual({ ok: true })
    expect(await m.checkout.situacao()).toBe('paga')
    const aviso = m.alertas.find((a) => a.chave === `checkout-pago:${pagamentoId}`)
    expect(aviso?.texto).toContain('dado como não enviado')
  })

  it('não cobra token fora do formato, pagamento do Pix nem conta já paga', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    expect(
      await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: '4111111111111111' }),
    ).toEqual({ resultado: 'invalido' })
    const doPix = idDe(await m.checkout.iniciar(NO_PIX))
    expect(
      await pagarCheckoutNoCartao(m.cartao, { pagamentoId: doPix, token: TOKEN_DE_TESTE }),
    ).toEqual({ resultado: 'encerrado' })
    expect(m.api.pedidosDeCobranca).toHaveLength(0)
  })

  it('pagamento aberto há mais de 30 minutos não é cobrado: a tela inicia de novo', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    m.passar(VALIDADE_DO_CARTAO_ABERTO_MS + 1)
    expect(await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })).toEqual({
      resultado: 'encerrado',
    })
    expect(m.api.pedidosDeCobranca).toHaveLength(0)
  })

  it('aviso de uma cobrança que não é do checkout segue para o herdado', async () => {
    const m = montar()
    const cobranca = await m.api.cobrarCartao({
      valorCentavos: 100,
      token: TOKEN_DE_TESTE,
      pagador: PAGADOR_NO_CARTAO,
      metadata: { [CAMPO_DA_CHAVE]: 'cartao:assinatura-exemplo' },
    })
    expect(await tratarCobrancaDoCheckoutNoCartao(m.avisos, cobranca)).toBeNull()
  })

  it('estorno no cartão do checkout avisa o fundador sem mudar o pagamento', async () => {
    const m = montar()
    const pagamentoId = idDe(await m.checkout.iniciar(NO_CARTAO))
    await pagarCheckoutNoCartao(m.cartao, { pagamentoId, token: TOKEN_DE_TESTE })
    const [cobranca] = [...m.api.cobrancas.values()]
    expect(
      await tratarCobrancaDoCheckoutNoCartao(m.avisos, { ...cobranca!, status: 'REFUNDED' }),
    ).toEqual({ ok: true })
    expect(m.alertas.map((a) => a.chave)).toContain(`checkout-cartao-refunded:${cobranca!.id}`)
    expect(await m.checkout.situacao()).toBe('paga')
  })
})

describe('avisos da Woovi do checkout', () => {
  async function pixAberto(m: ReturnType<typeof montar>) {
    const inicio = await m.checkout.iniciar(NO_PIX)
    const pagamentoId = idDe(inicio)
    const idRecorrencia = m.registro.pagamentos.find((p) => p.id === pagamentoId)!.pix!.idNoProvedor
    return { pagamentoId, idRecorrencia }
  }

  it('parcela paga confirma o pagamento, avisa o fundador e aguenta repetição', async () => {
    const m = montar()
    const { pagamentoId, idRecorrencia } = await pixAberto(m)
    const resumo = resumoDe(m.woovi.parcela(idRecorrencia, { pago: true }))
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).toEqual({ ok: true })
    expect(await m.checkout.situacao()).toBe('paga')
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).toEqual({ ok: true })
    expect(m.alertas.map((a) => a.chave)).toEqual([`checkout-pago:${pagamentoId}`])
    // O mandato do pago segue vivo: é ele que cobra as próximas mensalidades.
    expect(m.woovi.canceladas).toEqual([])
  })

  it('parcela paga com outro valor não libera nada e avisa o fundador', async () => {
    const m = montar()
    const { pagamentoId, idRecorrencia } = await pixAberto(m)
    const resumo = resumoDe(m.woovi.parcela(idRecorrencia, { pago: true, valorCentavos: 100 }))
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).toEqual({
      ok: false,
      motivo: 'reembolso manual: checkout valor_divergente',
    })
    expect(await m.checkout.situacao()).toBe('recusada')
    expect(m.alertas.map((a) => a.chave)).toEqual([`checkout-valor-divergente:${pagamentoId}`])
    // O mandato do valor divergente não cobre nada: é cancelado.
    expect(m.woovi.canceladas).toEqual([idRecorrencia])
  })

  it('parcela ainda não paga na Woovi lança para a fila entregar de novo', async () => {
    const m = montar()
    const { idRecorrencia } = await pixAberto(m)
    const resumo = resumoDe(m.woovi.parcela(idRecorrencia, { pago: true }))
    const parcela = m.woovi.parcelas.get(resumo.idParcela!)!
    parcela.status = 'ACTIVE'
    parcela.statusDaCobranca = 'ACTIVE'
    await expect(tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).rejects.toBeInstanceOf(
      ProvedorAindaSemResposta,
    )
  })

  it('parcela recusada recusa o pagamento e cancela o mandato', async () => {
    const m = montar()
    const { idRecorrencia } = await pixAberto(m)
    const resumo = resumoDe(m.woovi.parcela(idRecorrencia, { pago: false }))
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).toEqual({ ok: true })
    expect(await m.checkout.situacao()).toBe('recusada')
    expect(m.woovi.canceladas).toEqual([idRecorrencia])
  })

  it('mandato do pagamento pago revogado pela pessoa avisa o fundador', async () => {
    const m = montar()
    const { pagamentoId, idRecorrencia } = await pixAberto(m)
    await tratarAvisoDaWooviNoCheckout(
      m.avisos,
      m.woovi,
      resumoDe(m.woovi.parcela(idRecorrencia, { pago: true })),
    )
    const revogacao = lerAviso(m.woovi.revogar(idRecorrencia))
    if (revogacao.acao !== 'processar') throw new Error('revogação de teste inválida')
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, revogacao.resumo)).toEqual({
      ok: true,
    })
    expect(await m.checkout.situacao()).toBe('paga')
    expect(m.alertas.map((a) => a.chave)).toContain(`checkout-mandato-revogado:${pagamentoId}`)
  })

  it('recorrência que não é do checkout segue para o herdado', async () => {
    const m = montar()
    const recorrencia = await m.woovi.criarRecorrencia({
      valorCentavos: 29_700,
      identificador: 'assinatura-exemplo',
      comentario: 'Assinatura PJ Closer',
      diaDaCobranca: 17,
      pagador: PAGADOR_NO_PIX,
    })
    const resumo = resumoDe(m.woovi.parcela(recorrencia.id, { pago: true }))
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).toBeNull()
  })

  it('pagamento do checkout sem conta dona avisa o fundador e não aplica nada', async () => {
    const m = montar()
    const recorrencia = await m.woovi.criarRecorrencia({
      valorCentavos: 29_700,
      identificador: 'pjc-checkout-pagamento-sem-conta',
      comentario: 'PJ Closer plano Inicial',
      diaDaCobranca: 17,
      pagador: PAGADOR_NO_PIX,
    })
    const resumo = resumoDe(m.woovi.parcela(recorrencia.id, { pago: true }))
    expect(await tratarAvisoDaWooviNoCheckout(m.avisos, m.woovi, resumo)).toEqual({
      ok: false,
      motivo: 'conferir à mão: pagamento do checkout sem conta',
    })
    expect(m.alertas.map((a) => a.chave)).toEqual(['checkout-sem-conta:pagamento-sem-conta'])
  })
})

describe('conciliação dos mandatos do checkout', () => {
  it('cancela o mandato substituído e avisa do autorizado sem confirmação há mais de 48 horas', async () => {
    const m = montar()
    const primeiro = idDe(await m.checkout.iniciar(NO_PIX))
    const idDoPrimeiro = m.registro.pagamentos[0]!.pix!.idNoProvedor
    // A pessoa autoriza o primeiro, mas a confirmação não chega; depois troca o pedido.
    m.woovi.recorrencias.get(idDoPrimeiro)!.autorizacao = 'APPROVED'
    await m.checkout.iniciar({ ...NO_PIX, plano: 'escala' })
    expect(m.woovi.canceladas).toEqual([])

    m.passar(2 * DIA_MS + 1)
    const resumo = await conciliarMandatosDoCheckout(m.avisos)
    expect(resumo.alertas).toBe(1)
    expect(m.alertas.map((a) => a.chave)).toEqual([
      `checkout-autorizado-sem-confirmacao:${primeiro}`,
    ])
    // O autorizado não é cancelado: a confirmação decide.
    expect(m.woovi.canceladas).not.toContain(idDoPrimeiro)
    // Rodar de novo não avisa duas vezes.
    await conciliarMandatosDoCheckout(m.avisos)
    expect(m.alertas).toHaveLength(1)
  })
})
