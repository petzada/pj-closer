import { describe, expect, it } from 'vitest'
import type { PedidoDeCheckout } from '../contratos/checkout'
import { idConta } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import {
  confirmarPagamentoDoCheckout,
  criarCheckout,
  PedidoDeCheckoutInvalido,
  recusarPagamentoDoCheckout,
  type RegistroDoCheckout,
} from './checkout'
import { cobrancaNoPixDaWoovi, pagamentoDoIdentificador } from './checkout-woovi'
import { pixSimulado, registroDoCheckoutEmMemoria } from './testes/checkout-simulado'
import { WooviSimulada } from './woovi/testes/woovi-simulada'

const CONTA = idConta('conta-exemplo')
const AGORA = Date.UTC(2026, 11, 17, 15)

const INICIAL_NO_CARTAO: PedidoDeCheckout = {
  plano: 'inicial',
  meio: 'cartao',
  agentesAdicionais: 0,
  pacotesDeEmpresasExtras: 0,
}

function montar(agora = () => AGORA) {
  const registro = registroDoCheckoutEmMemoria()
  const pix = pixSimulado(30 * 60_000, agora)
  let numero = 0
  const checkout = criarCheckout({
    contaId: CONTA,
    registro,
    pix,
    agora,
    novoId: () => `pagamento-${++numero}`,
  })
  return { registro, pix, checkout }
}

describe('checkout da fase A com o pagamento simulado', () => {
  it('cobra a mensalidade da tabela, com os extras, e não o que vier da tela', async () => {
    const { checkout } = montar()
    const inicio = await checkout.iniciar({
      ...INICIAL_NO_CARTAO,
      plano: 'crescimento',
      agentesAdicionais: 1,
      pacotesDeEmpresasExtras: 2,
      valorCentavos: 1,
    } as PedidoDeCheckout)
    // 697 + 197 + 2 × 97
    expect(inicio).toEqual({ tipo: 'cartao', pagamentoId: 'pagamento-1', valorCentavos: 108_800 })
  })

  it('Pix abre a cobrança no provedor e devolve o copia e cola', async () => {
    const { checkout, pix } = montar()
    const inicio = await checkout.iniciar({ ...INICIAL_NO_CARTAO, meio: 'pix', plano: 'escala' })
    expect(inicio).toMatchObject({
      tipo: 'pix',
      valorCentavos: 149_700,
      copiaECola: 'pix-simulado-pagamento-1',
      expiraEm: AGORA + 30 * 60_000,
    })
    expect(pix.abertos).toEqual([
      { identificador: 'pagamento-1', valorCentavos: 149_700, descricao: 'PJ Closer plano Escala' },
    ])
  })

  it('pedido inválido não abre nada', async () => {
    const { checkout, registro, pix } = montar()
    await expect(
      checkout.iniciar({ ...INICIAL_NO_CARTAO, plano: 'essencial' } as unknown as PedidoDeCheckout),
    ).rejects.toBeInstanceOf(PedidoDeCheckoutInvalido)
    expect(registro.pagamentos).toEqual([])
    expect(pix.abertos).toEqual([])
    expect(await checkout.situacao()).toBe('sem_pedido')
  })

  it('dois cliques no mesmo pedido devolvem o mesmo pagamento, sem abrir outro Pix', async () => {
    const { checkout, pix } = montar()
    const pedido = { ...INICIAL_NO_CARTAO, meio: 'pix' as const }
    const primeiro = await checkout.iniciar(pedido)
    expect(await checkout.iniciar(pedido)).toEqual(primeiro)
    expect(pix.abertos).toHaveLength(1)
    expect(await checkout.situacao()).toBe('aguardando')
  })

  it('Pix vencido abre outro; pedido trocado substitui o aberto', async () => {
    let agora = AGORA
    const { checkout, registro, pix } = montar(() => agora)
    const pedido = { ...INICIAL_NO_CARTAO, meio: 'pix' as const }
    await checkout.iniciar(pedido)
    agora += 31 * 60_000
    const segundo = await checkout.iniciar(pedido)
    expect(segundo).toMatchObject({ pagamentoId: 'pagamento-2' })
    await checkout.iniciar({ ...pedido, plano: 'escala' })
    expect(pix.abertos).toHaveLength(3)
    expect(registro.pagamentos.map((p) => p.estado)).toEqual([
      'substituida',
      'substituida',
      'aguardando',
    ])
  })

  it('confirmado, a situação é paga e não cobra de novo; o aviso repetido não muda nada', async () => {
    const { checkout, registro } = montar()
    const inicio = await checkout.iniciar(INICIAL_NO_CARTAO)
    if (inicio.tipo !== 'cartao') throw new Error('esperava cartão')

    const confirmacao = await confirmarPagamentoDoCheckout(registro, inicio.pagamentoId, 29_700)
    expect(confirmacao).toMatchObject({ resultado: 'paga', pagamento: { estado: 'paga' } })
    expect(await confirmarPagamentoDoCheckout(registro, inicio.pagamentoId, 29_700)).toEqual({
      resultado: 'ja_aplicada',
    })
    expect(await checkout.situacao()).toBe('paga')
    expect(await checkout.iniciar({ ...INICIAL_NO_CARTAO, plano: 'escala' })).toEqual({
      tipo: 'ja_paga',
    })
    // A recusa que chega depois da confirmação não desfaz o pagamento.
    expect(await recusarPagamentoDoCheckout(registro, inicio.pagamentoId)).toBe('ignorada')
    expect(await checkout.situacao()).toBe('paga')
  })

  it('valor diferente do pedido não libera nada', async () => {
    const { checkout, registro } = montar()
    const inicio = await checkout.iniciar(INICIAL_NO_CARTAO)
    if (inicio.tipo !== 'cartao') throw new Error('esperava cartão')
    expect(await confirmarPagamentoDoCheckout(registro, inicio.pagamentoId, 29_699)).toEqual({
      resultado: 'valor_divergente',
      esperadoCentavos: 29_700,
      pagoCentavos: 29_699,
    })
    expect(await checkout.situacao()).toBe('aguardando')
  })

  it('Pix antigo pago depois do novo fica em dobro, para o fundador devolver', async () => {
    const { checkout, registro } = montar()
    const antigo = await checkout.iniciar({ ...INICIAL_NO_CARTAO, meio: 'pix' })
    const novo = await checkout.iniciar({ ...INICIAL_NO_CARTAO, meio: 'pix', plano: 'escala' })
    if (antigo.tipo !== 'pix' || novo.tipo !== 'pix') throw new Error('esperava Pix')

    expect(await confirmarPagamentoDoCheckout(registro, novo.pagamentoId, 149_700)).toMatchObject({
      resultado: 'paga',
    })
    expect(await confirmarPagamentoDoCheckout(registro, antigo.pagamentoId, 29_700)).toMatchObject({
      resultado: 'paga_em_dobro',
      pagamento: { pedido: { plano: 'inicial' } },
    })
    expect(await confirmarPagamentoDoCheckout(registro, antigo.pagamentoId, 29_700)).toEqual({
      resultado: 'ja_aplicada',
    })
    expect(registro.pagamentos.filter((p) => p.estado === 'paga')).toHaveLength(1)
  })

  it('Pix antigo pago quando nenhum outro foi pago cobre a assinatura com o pedido dele', async () => {
    const { checkout, registro } = montar()
    const antigo = await checkout.iniciar({ ...INICIAL_NO_CARTAO, meio: 'pix' })
    await checkout.iniciar({ ...INICIAL_NO_CARTAO, plano: 'escala' })
    if (antigo.tipo !== 'pix') throw new Error('esperava Pix')
    expect(await confirmarPagamentoDoCheckout(registro, antigo.pagamentoId, 29_700)).toMatchObject({
      resultado: 'paga',
      pagamento: { pedido: { plano: 'inicial' } },
    })
    expect(await checkout.situacao()).toBe('paga')
  })

  it('recusa: situação recusada, aviso repetido não muda nada e a pessoa tenta de novo', async () => {
    const { checkout, registro } = montar()
    const inicio = await checkout.iniciar(INICIAL_NO_CARTAO)
    if (inicio.tipo !== 'cartao') throw new Error('esperava cartão')
    expect(await recusarPagamentoDoCheckout(registro, inicio.pagamentoId)).toBe('recusada')
    expect(await recusarPagamentoDoCheckout(registro, inicio.pagamentoId)).toBe('ja_aplicada')
    expect(await checkout.situacao()).toBe('recusada')
    expect(await checkout.iniciar(INICIAL_NO_CARTAO)).toMatchObject({ pagamentoId: 'pagamento-2' })
    expect(await checkout.situacao()).toBe('aguardando')
  })

  it('confirmação de pagamento que não é da conta é desconhecida', async () => {
    const { registro } = montar()
    expect(await confirmarPagamentoDoCheckout(registro, 'outro', 29_700)).toEqual({
      resultado: 'desconhecido',
    })
    expect(await recusarPagamentoDoCheckout(registro, 'outro')).toBe('desconhecido')
  })
})

const PAGADOR = {
  nome: 'Contábil Exemplo Ltda',
  email: 'financeiro@exemplo.com.br',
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

const INICIAL_NO_PIX: PedidoDeCheckout = { ...INICIAL_NO_CARTAO, meio: 'pix' }

function montarComWoovi(opcoes: { agora?: () => number; registro?: RegistroDoCheckout } = {}) {
  const agora = opcoes.agora ?? (() => AGORA)
  const woovi = new WooviSimulada()
  const registro = opcoes.registro ?? registroDoCheckoutEmMemoria()
  const pix = cobrancaNoPixDaWoovi({ woovi, agora, pagadorDaConta: async () => PAGADOR })
  let numero = 0
  const checkout = criarCheckout({
    contaId: CONTA,
    registro,
    pix,
    agora,
    novoId: () => `pagamento-${++numero}`,
  })
  /** As recorrências que ainda podem cobrar, pelo pagamento do checkout de cada uma. */
  const vivas = () =>
    [...woovi.recorrencias.values()]
      .filter((r) => r.status === 'ACTIVE')
      .map((r) => pagamentoDoIdentificador(r.identificador))
  return { woovi, registro, pix, checkout, vivas }
}

describe('mandatos do Pix Automático na Woovi simulada', () => {
  it('Pix vencido e pedido trocado cancelam o mandato anterior: só o último fica vivo', async () => {
    let agora = AGORA
    const { checkout, vivas, woovi } = montarComWoovi({ agora: () => agora })
    await checkout.iniciar(INICIAL_NO_PIX)
    agora += DIA_MS + 1
    await checkout.iniciar(INICIAL_NO_PIX)
    expect(vivas()).toEqual(['pagamento-2'])
    await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(vivas()).toEqual(['pagamento-3'])
    expect(woovi.canceladas).toHaveLength(2)
    // Do Pix para o cartão: o mandato do Pix também sai.
    await checkout.iniciar(INICIAL_NO_CARTAO)
    expect(vivas()).toEqual([])
  })

  it('dois cliques ao mesmo tempo: o mandato de quem perdeu a gravação é cancelado', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    let corrida = true
    // Na primeira gravação, outro clique grava antes (o mandato dele já existe na Woovi).
    const registro: RegistroDoCheckout = {
      ...memoria,
      async abrir(novo, anteriorId) {
        if (corrida) {
          corrida = false
          const outro = await pix.abrir({
            contaId: CONTA,
            identificador: 'pagamento-do-outro-clique',
            valorCentavos: novo.valorCentavos,
            descricao: 'PJ Closer plano Inicial',
          })
          await memoria.abrir({ ...novo, id: 'pagamento-do-outro-clique', pix: outro }, anteriorId)
          return false
        }
        return memoria.abrir(novo, anteriorId)
      },
    }
    const { checkout, pix, vivas } = montarComWoovi({ registro })
    const inicio = await checkout.iniciar(INICIAL_NO_PIX)
    // Relido, o pedido igual do outro clique é devolvido; o mandato órfão saiu.
    expect(inicio).toMatchObject({ tipo: 'pix', pagamentoId: 'pagamento-do-outro-clique' })
    expect(vivas()).toEqual(['pagamento-do-outro-clique'])
    expect(memoria.pagamentos.map((p) => p.id)).toEqual(['pagamento-do-outro-clique'])
  })

  it('Pix recusado pago depois de outro pago fica em dobro e devolve o mandato para cancelar', async () => {
    const registro = registroDoCheckoutEmMemoria()
    const { checkout, pix, vivas } = montarComWoovi({ registro })
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    if (antigo.tipo !== 'pix') throw new Error('esperava Pix')
    expect(await recusarPagamentoDoCheckout(registro, antigo.pagamentoId)).toBe('recusada')
    const novo = await checkout.iniciar(INICIAL_NO_PIX)
    if (novo.tipo !== 'pix') throw new Error('esperava Pix')
    // O recusado não estava aberto: não é cancelado na troca (a Woovi já o encerrou).
    expect(await confirmarPagamentoDoCheckout(registro, novo.pagamentoId, 29_700)).toMatchObject({
      resultado: 'paga',
      recorrenciasParaCancelar: [],
    })

    const emDobro = await confirmarPagamentoDoCheckout(registro, antigo.pagamentoId, 29_700)
    if (emDobro.resultado !== 'paga_em_dobro') throw new Error('esperava em dobro')
    const [idDoAntigo] = emDobro.recorrenciasParaCancelar
    expect(idDoAntigo).toBe(registro.pagamentos[0]!.pix!.idNoProvedor)
    // Quem trata o aviso cancela: só o mandato pago que vale fica vivo.
    for (const id of emDobro.recorrenciasParaCancelar) await pix.cancelar(id)
    expect(vivas()).toEqual(['pagamento-2'])
    // Cancelar de novo (aviso repetido) não falha.
    await pix.cancelar(idDoAntigo!)
  })

  it('Pix antigo pago antes do novo devolve o mandato do novo, ainda aberto, para cancelar', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    const { checkout, pix, vivas } = montarComWoovi({ registro: memoria })
    await checkout.iniciar(INICIAL_NO_PIX)
    // O cancelamento do antigo falhou na troca (Woovi fora do ar): ele seguiu vivo.
    const cancelar = pix.cancelar
    pix.cancelar = async () => {
      throw new Error('Woovi fora do ar')
    }
    await expect(checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })).rejects.toThrow()
    pix.cancelar = cancelar
    expect(vivas()).toEqual(['pagamento-1', 'pagamento-2'])

    const confirmacao = await confirmarPagamentoDoCheckout(memoria, 'pagamento-1', 29_700)
    if (confirmacao.resultado !== 'paga') throw new Error('esperava paga')
    expect(confirmacao.recorrenciasParaCancelar).toEqual([memoria.pagamentos[1]!.pix!.idNoProvedor])
    for (const id of confirmacao.recorrenciasParaCancelar) await pix.cancelar(id)
    expect(vivas()).toEqual(['pagamento-1'])
  })
})

describe('Pix do checkout pela Woovi simulada', () => {
  it('abre a recorrência no CNPJ da conta, com o valor e o identificador do pagamento', async () => {
    const woovi = new WooviSimulada()
    const pix = cobrancaNoPixDaWoovi({
      woovi,
      agora: () => AGORA,
      pagadorDaConta: async () => ({
        nome: 'Contábil Exemplo Ltda',
        email: 'financeiro@exemplo.com.br',
        documento: '11222333000181',
        endereco: {
          cep: '00000000',
          rua: 'Rua Exemplo',
          numero: '1',
          bairro: 'Centro',
          cidade: 'Cidade Exemplo',
          uf: 'SP',
        },
      }),
    })
    const cobranca = await pix.abrir({
      contaId: CONTA,
      identificador: 'pagamento-1',
      valorCentavos: 69_700,
      descricao: 'PJ Closer plano Crescimento',
    })
    const [recorrencia] = [...woovi.recorrencias.values()]
    expect(recorrencia.valorCentavos).toBe(69_700)
    expect(recorrencia.corpo).toMatchObject({
      customer: { taxID: '11222333000181' },
      comment: 'PJ Closer plano Crescimento',
      dayGenerateCharge: 17,
    })
    expect(pagamentoDoIdentificador(recorrencia.identificador)).toBe('pagamento-1')
    expect(cobranca).toEqual({
      idNoProvedor: recorrencia.id,
      copiaECola: recorrencia.copiaECola,
      expiraEm: AGORA + DIA_MS,
    })
  })

  it('identificadores da assinatura herdada não são do checkout', () => {
    expect(pagamentoDoIdentificador('pj-closer-conta-x-00000000-0000-0000-0000-000000000000')).toBe(
      null,
    )
    expect(pagamentoDoIdentificador(null)).toBe(null)
  })
})
