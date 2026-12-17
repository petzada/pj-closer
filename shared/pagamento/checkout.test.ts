import { describe, expect, it } from 'vitest'
import type { InicioDoCheckout, PedidoDeCheckout } from '../contratos/checkout'
import { idConta } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import {
  cancelarMandatosPendentes,
  confirmarPagamentoDoCheckout,
  FOLGA_DO_PIX_VENCIDO_MS,
  PRAZO_DA_CONFIRMACAO_DO_AUTORIZADO_MS,
  criarCheckout,
  mandatosParaCancelar,
  PedidoDeCheckoutInvalido,
  recusarPagamentoDoCheckout,
  type RegistroDoCheckout,
} from './checkout'
import { cobrancaNoPixDaWoovi, pagamentoDoIdentificador } from './checkout-woovi'
import { pixSimulado, registroDoCheckoutEmMemoria } from './testes/checkout-simulado'
import { ErroDaWoovi } from './woovi/cliente'
import { WooviSimulada } from './woovi/testes/woovi-simulada'

const CONTA = idConta('conta-exemplo')
const AGORA = Date.UTC(2026, 11, 17, 15)

const INICIAL_NO_CARTAO: PedidoDeCheckout = {
  plano: 'inicial',
  meio: 'cartao',
  agentesAdicionais: 0,
  pacotesDeEmpresasExtras: 0,
}
const INICIAL_NO_PIX: PedidoDeCheckout = { ...INICIAL_NO_CARTAO, meio: 'pix' }

function idDe(inicio: InicioDoCheckout): string {
  if (inicio.tipo === 'ja_paga') throw new Error('esperava um pagamento aberto')
  return inicio.pagamentoId
}

const PAGADOR = {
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

/** Checkout com o registro em memória e um Pix de mentira (regras de valor e de estado). */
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
  return { registro, pix, checkout, deps: { registro, pix, agora } }
}

/** Checkout com a Woovi simulada (mandatos do Pix Automático). */
function montarComWoovi(opcoes: { agora?: () => number; registro?: RegistroDoCheckout } = {}) {
  const agora = opcoes.agora ?? (() => AGORA)
  const woovi = new WooviSimulada()
  const memoria = registroDoCheckoutEmMemoria()
  const registro = opcoes.registro ?? memoria
  const pix = cobrancaNoPixDaWoovi({ woovi, agora, pagadorDaConta: async () => PAGADOR })
  let numero = 0
  const checkout = criarCheckout({
    contaId: CONTA,
    registro,
    pix,
    agora,
    novoId: () => `pagamento-${++numero}`,
  })
  /** Os pagamentos cujo mandato ainda pode cobrar na Woovi. */
  const vivos = () =>
    [...woovi.recorrencias.values()]
      .filter((r) => r.status === 'ACTIVE')
      .map((r) => pagamentoDoIdentificador(r.identificador))
  /** Deixa a Woovi fora do ar até chamar a função devolvida. */
  const foraDoAr = () => {
    const obter = woovi.obterRecorrencia.bind(woovi)
    woovi.obterRecorrencia = async () => {
      throw new ErroDaWoovi('consultar recorrência', 503, true)
    }
    return () => {
      woovi.obterRecorrencia = obter
    }
  }
  return {
    woovi,
    memoria,
    registro,
    pix,
    checkout,
    vivos,
    foraDoAr,
    deps: { registro, pix, agora },
  }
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
    const inicio = await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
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
    const primeiro = await checkout.iniciar(INICIAL_NO_PIX)
    expect(await checkout.iniciar(INICIAL_NO_PIX)).toEqual(primeiro)
    expect(pix.abertos).toHaveLength(1)
    expect(pix.cancelados).toEqual([])
    expect(await checkout.situacao()).toBe('aguardando')
  })

  it('confirmado, a situação é paga e não cobra de novo; o aviso repetido não muda nada', async () => {
    const { checkout, deps } = montar()
    const inicio = await checkout.iniciar(INICIAL_NO_CARTAO)
    expect(await confirmarPagamentoDoCheckout(deps, idDe(inicio), 29_700)).toMatchObject({
      resultado: 'paga',
      pagamento: { estado: 'paga' },
    })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(inicio), 29_700)).toEqual({
      resultado: 'ja_aplicada',
    })
    expect(await checkout.situacao()).toBe('paga')
    expect(await checkout.iniciar({ ...INICIAL_NO_CARTAO, plano: 'escala' })).toEqual({
      tipo: 'ja_paga',
    })
    // A recusa que chega depois da confirmação não desfaz o pagamento.
    expect(await recusarPagamentoDoCheckout(deps, idDe(inicio))).toBe('ignorada')
    expect(await checkout.situacao()).toBe('paga')
  })

  it('valor diferente do pedido não libera nada; a pessoa tenta de novo', async () => {
    const { checkout, deps } = montar()
    const inicio = await checkout.iniciar(INICIAL_NO_CARTAO)
    const divergente = {
      resultado: 'valor_divergente',
      esperadoCentavos: 29_700,
      pagoCentavos: 29_699,
    }
    expect(await confirmarPagamentoDoCheckout(deps, idDe(inicio), 29_699)).toEqual(divergente)
    // O aviso repetido devolve o mesmo, até com o valor certo: o pagamento já foi lido divergente.
    expect(await confirmarPagamentoDoCheckout(deps, idDe(inicio), 29_699)).toEqual(divergente)
    expect(await checkout.situacao()).toBe('recusada')
    expect(await checkout.iniciar(INICIAL_NO_CARTAO)).toMatchObject({ pagamentoId: 'pagamento-2' })
  })

  it('Pix antigo pago depois do novo fica em dobro, para o fundador devolver', async () => {
    const { checkout, registro, deps } = montar()
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    const novo = await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(novo), 149_700)).toMatchObject({
      resultado: 'paga',
    })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toMatchObject({
      resultado: 'paga_em_dobro',
      pagamento: { pedido: { plano: 'inicial' } },
    })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toEqual({
      resultado: 'ja_aplicada',
    })
    expect(registro.pagamentos.filter((p) => p.estado === 'paga')).toHaveLength(1)
  })

  it('Pix antigo pago quando nenhum outro foi pago cobre a assinatura com o pedido dele', async () => {
    const { checkout, deps, pix } = montar()
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    // A pessoa autorizou o Pix antigo: ele não é cancelado na troca e a confirmação decide.
    pix.autorizados.add('rec-pagamento-1')
    await checkout.iniciar({ ...INICIAL_NO_CARTAO, plano: 'escala' })
    expect(pix.cancelados).toEqual([])
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toMatchObject({
      resultado: 'paga',
      pagamento: { pedido: { plano: 'inicial' } },
    })
    expect(await checkout.situacao()).toBe('paga')
  })

  it('recusa: situação recusada, aviso repetido não muda nada e a pessoa tenta de novo', async () => {
    const { checkout, deps } = montar()
    const inicio = await checkout.iniciar(INICIAL_NO_CARTAO)
    expect(await recusarPagamentoDoCheckout(deps, idDe(inicio))).toBe('recusada')
    expect(await recusarPagamentoDoCheckout(deps, idDe(inicio))).toBe('ja_aplicada')
    expect(await checkout.situacao()).toBe('recusada')
    expect(await checkout.iniciar(INICIAL_NO_CARTAO)).toMatchObject({ pagamentoId: 'pagamento-2' })
    expect(await checkout.situacao()).toBe('aguardando')
  })

  it('confirmação de pagamento que não é da conta é desconhecida', async () => {
    const { deps } = montar()
    expect(await confirmarPagamentoDoCheckout(deps, 'outro', 29_700)).toEqual({
      resultado: 'desconhecido',
    })
    expect(await recusarPagamentoDoCheckout(deps, 'outro')).toBe('desconhecido')
  })
})

describe('mandatos do Pix Automático na Woovi simulada', () => {
  it('Pix vencido, pedido trocado e troca para o cartão cancelam o mandato anterior', async () => {
    let agora = AGORA
    const { checkout, vivos, memoria } = montarComWoovi({ agora: () => agora })
    await checkout.iniciar(INICIAL_NO_PIX)
    expect(vivos()).toEqual(['pagamento-1'])
    agora += DIA_MS + 1
    await checkout.iniciar(INICIAL_NO_PIX)
    expect(vivos()).toEqual(['pagamento-2'])
    await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(vivos()).toEqual(['pagamento-3'])
    await checkout.iniciar(INICIAL_NO_CARTAO)
    expect(vivos()).toEqual([])
    expect(memoria.pagamentos.map((p) => p.pix?.mandatoCanceladoEm ?? null)).toEqual([
      AGORA + DIA_MS + 1,
      AGORA + DIA_MS + 1,
      AGORA + DIA_MS + 1,
      null,
    ])
  })

  it('o aberto vencido sai na conciliação, mesmo sem a pessoa voltar', async () => {
    let agora = AGORA
    const { checkout, vivos, deps } = montarComWoovi({ agora: () => agora })
    await checkout.iniciar(INICIAL_NO_PIX)
    const nada = { cancelados: [], falharam: [], autorizados: [], alertas: [] }
    expect(await cancelarMandatosPendentes(deps)).toEqual(nada)
    // Vencido (24 h), mas dentro da folga de mais 24 h: a autorização ainda pode chegar.
    agora += DIA_MS
    expect(await cancelarMandatosPendentes(deps)).toEqual(nada)
    agora += FOLGA_DO_PIX_VENCIDO_MS
    expect(await cancelarMandatosPendentes(deps)).toEqual({ ...nada, cancelados: ['pagamento-1'] })
    expect(vivos()).toEqual([])
  })

  it('confirmação repetida (ja_aplicada) cancela o mandato em dobro que falhou da primeira vez', async () => {
    const { checkout, deps, vivos, foraDoAr, memoria } = montarComWoovi()
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    const voltar = foraDoAr()
    const novo = await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(novo), 149_700)).toMatchObject({
      resultado: 'paga',
    })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toMatchObject({
      resultado: 'paga_em_dobro',
    })
    // A Woovi fora do ar: o mandato em dobro segue vivo e pendente.
    expect(vivos()).toEqual(['pagamento-1', 'pagamento-2'])
    expect(mandatosParaCancelar(memoria.pagamentos, AGORA).map((p) => p.id)).toEqual([
      'pagamento-1',
    ])
    voltar()
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toEqual({
      resultado: 'ja_aplicada',
    })
    expect(vivos()).toEqual(['pagamento-2'])
    expect(mandatosParaCancelar(memoria.pagamentos, AGORA)).toEqual([])
  })

  it('confirmação chegando entre listar e gravar: o pago fica, o novo é descartado e cancelado', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    let corrida = true
    const registro: RegistroDoCheckout = {
      ...memoria,
      async abrir(novo, anteriorId) {
        if (corrida && anteriorId) {
          corrida = false
          // O aviso do Pix anterior chega agora.
          await memoria.trocarEstado(anteriorId, 'aguardando', 'paga')
        }
        return memoria.abrir(novo, anteriorId)
      },
    }
    const { checkout, vivos } = montarComWoovi({ registro })
    await checkout.iniciar(INICIAL_NO_PIX)
    expect(await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })).toEqual({
      tipo: 'ja_paga',
    })
    expect(memoria.pagamentos.map((p) => [p.id, p.estado])).toEqual([
      ['pagamento-1', 'paga'],
      ['pagamento-2', 'descartada'],
    ])
    // O mandato do pago nunca é cancelado; o do descartado sai.
    expect(vivos()).toEqual(['pagamento-1'])
  })

  it('dois cliques: o mandato órfão fica registrado e sai na conciliação se o cancelamento falhar', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    let corrida = true
    let voltar = () => {}
    const registro: RegistroDoCheckout = {
      ...memoria,
      async abrir(novo, anteriorId) {
        if (corrida) {
          corrida = false
          // Outro clique grava antes, com o mandato dele, e a Woovi cai em seguida.
          const outro = await pix.abrir({
            contaId: CONTA,
            identificador: 'pagamento-do-outro-clique',
            valorCentavos: novo.valorCentavos,
            descricao: 'PJ Closer plano Inicial',
          })
          await memoria.abrir(
            {
              ...novo,
              id: 'pagamento-do-outro-clique',
              pix: { ...outro, mandatoCanceladoEm: null },
            },
            anteriorId,
          )
          voltar = foraDoAr()
          return false
        }
        return memoria.abrir(novo, anteriorId)
      },
    }
    const { checkout, pix, vivos, foraDoAr, deps } = montarComWoovi({ registro })
    const inicio = await checkout.iniciar(INICIAL_NO_PIX)
    // Relido, o pedido igual do outro clique é devolvido.
    expect(inicio).toMatchObject({ tipo: 'pix', pagamentoId: 'pagamento-do-outro-clique' })
    expect(memoria.pagamentos.map((p) => [p.id, p.estado])).toEqual([
      ['pagamento-do-outro-clique', 'aguardando'],
      ['pagamento-1', 'descartada'],
    ])
    expect(vivos()).toEqual(['pagamento-1', 'pagamento-do-outro-clique'])
    voltar()
    expect(await cancelarMandatosPendentes(deps)).toEqual({
      cancelados: ['pagamento-1'],
      falharam: [],
      autorizados: [],
      alertas: [],
    })
    expect(vivos()).toEqual(['pagamento-do-outro-clique'])
  })

  it('substituído que seguiu vivo é cancelado quando outro é pago', async () => {
    const { checkout, deps, vivos, foraDoAr } = montarComWoovi()
    await checkout.iniciar(INICIAL_NO_PIX)
    const voltar = foraDoAr()
    const novo = await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    voltar()
    expect(vivos()).toEqual(['pagamento-1', 'pagamento-2'])
    expect(await confirmarPagamentoDoCheckout(deps, idDe(novo), 149_700)).toMatchObject({
      resultado: 'paga',
    })
    expect(vivos()).toEqual(['pagamento-2'])
  })

  it('o pago antigo leva ao cancelamento do aberto mais novo', async () => {
    const { checkout, deps, vivos, foraDoAr } = montarComWoovi()
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    const voltar = foraDoAr()
    await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    voltar()
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toMatchObject({
      resultado: 'paga',
    })
    expect(vivos()).toEqual(['pagamento-1'])
  })

  it('recusado com o mandato ainda ACTIVE na Woovi: a recusa cancela', async () => {
    const { checkout, deps, vivos, woovi } = montarComWoovi()
    const inicio = await checkout.iniciar(INICIAL_NO_PIX)
    expect([...woovi.recorrencias.values()][0]!.status).toBe('ACTIVE')
    expect(await recusarPagamentoDoCheckout(deps, idDe(inicio))).toBe('recusada')
    expect(vivos()).toEqual([])
  })

  it('valor divergente cancela o mandato, que cobraria o valor errado todo mês', async () => {
    const { checkout, deps, vivos } = montarComWoovi()
    const inicio = await checkout.iniciar(INICIAL_NO_PIX)
    expect(await confirmarPagamentoDoCheckout(deps, idDe(inicio), 100)).toMatchObject({
      resultado: 'valor_divergente',
    })
    expect(vivos()).toEqual([])
  })
})

describe('bordas do cancelamento dos mandatos', () => {
  it('a Woovi recusa cancelar um mandato só criado: não marca e fica para a próxima', async () => {
    const { checkout, woovi, memoria, deps, vivos } = montarComWoovi()
    await checkout.iniciar(INICIAL_NO_PIX)
    const cancelar = woovi.cancelarRecorrencia.bind(woovi)
    woovi.cancelarRecorrencia = async () => {
      throw new ErroDaWoovi('cancelar recorrência', 400, false, 'não é possível cancelar')
    }
    await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(memoria.pagamentos[0]!.pix!.mandatoCanceladoEm).toBeNull()
    expect(vivos()).toEqual(['pagamento-1', 'pagamento-2'])
    woovi.cancelarRecorrencia = cancelar
    expect(await cancelarMandatosPendentes(deps)).toMatchObject({ cancelados: ['pagamento-1'] })
    expect(vivos()).toEqual(['pagamento-2'])
  })

  it('o mandato autorizado do substituído não é cancelado; pago depois do outro, sai em dobro', async () => {
    const { checkout, woovi, deps, vivos } = montarComWoovi()
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    const [recorrencia] = [...woovi.recorrencias.values()]
    recorrencia!.autorizacao = 'APPROVED'
    const novo = await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(vivos()).toEqual(['pagamento-1', 'pagamento-2'])
    expect(await cancelarMandatosPendentes(deps)).toMatchObject({ autorizados: ['pagamento-1'] })
    expect(await confirmarPagamentoDoCheckout(deps, idDe(novo), 149_700)).toMatchObject({
      resultado: 'paga',
    })
    expect(vivos()).toEqual(['pagamento-1', 'pagamento-2'])
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toMatchObject({
      resultado: 'paga_em_dobro',
    })
    expect(vivos()).toEqual(['pagamento-2'])
  })

  it('relê o pagamento antes de cancelar: o que virou pago no meio não é cancelado', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    let leituras = 0
    let armado = false
    const registro: RegistroDoCheckout = {
      ...memoria,
      async listar() {
        leituras += 1
        // Entre a lista inicial e o cancelamento, a confirmação do substituído chega.
        if (armado && leituras === 2)
          await memoria.trocarEstado('pagamento-1', 'substituida', 'paga')
        return memoria.listar()
      },
    }
    const { checkout, deps, vivos, foraDoAr } = montarComWoovi({ registro })
    await checkout.iniciar(INICIAL_NO_PIX)
    const voltar = foraDoAr()
    await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    voltar()
    armado = true
    leituras = 0
    const resultado = await cancelarMandatosPendentes(deps)
    expect(resultado.cancelados).not.toContain('pagamento-1')
    expect(memoria.pagamentos[0]!.estado).toBe('paga')
    expect(vivos()).toContain('pagamento-1')
  })

  it('pago com o mandato já cancelado avisa; o segundo pago sai em dobro', async () => {
    const { checkout, woovi, deps, vivos } = montarComWoovi()
    const antigo = await checkout.iniciar(INICIAL_NO_PIX)
    const novo = await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    // O antigo foi cancelado na troca; a parcela dele, paga no limite, chega depois.
    expect(vivos()).toEqual(['pagamento-2'])
    ;[...woovi.recorrencias.values()][1]!.autorizacao = 'APPROVED'
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toMatchObject({
      resultado: 'paga_sem_mandato',
      pagamento: { estado: 'paga' },
    })
    expect(await checkout.situacao()).toBe('paga')
    // O novo, autorizado, não é cancelado só por haver um pago: a confirmação dele decide.
    expect(vivos()).toEqual(['pagamento-2'])
    expect(await confirmarPagamentoDoCheckout(deps, idDe(novo), 149_700)).toMatchObject({
      resultado: 'paga_em_dobro',
    })
    expect(vivos()).toEqual([])
    expect(await confirmarPagamentoDoCheckout(deps, idDe(antigo), 29_700)).toEqual({
      resultado: 'ja_aplicada',
    })
  })

  it('a conciliação cancela o mandato entre a leitura e a troca: a confirmação relê e avisa', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    const registro: RegistroDoCheckout = {
      ...memoria,
      async trocarEstado(id, de, para) {
        // A conciliação marca o mandato cancelado logo antes da troca para pago.
        if (para === 'paga') await memoria.marcarMandatoCancelado(id, AGORA)
        return memoria.trocarEstado(id, de, para)
      },
    }
    const { checkout, deps } = montarComWoovi({ registro })
    const inicio = await checkout.iniciar(INICIAL_NO_PIX)
    expect(await confirmarPagamentoDoCheckout(deps, idDe(inicio), 29_700)).toMatchObject({
      resultado: 'paga_sem_mandato',
      pagamento: { estado: 'paga', pix: { mandatoCanceladoEm: AGORA } },
    })
  })

  it('autorizado sem confirmação por mais de 48 h vira alerta, sem cancelar', async () => {
    let agora = AGORA
    const { checkout, woovi, deps, vivos } = montarComWoovi({ agora: () => agora })
    await checkout.iniciar(INICIAL_NO_PIX)
    ;[...woovi.recorrencias.values()][0]!.autorizacao = 'APPROVED'
    await checkout.iniciar({ ...INICIAL_NO_PIX, plano: 'escala' })
    expect(await cancelarMandatosPendentes(deps)).toMatchObject({
      autorizados: ['pagamento-1'],
      alertas: [],
    })
    agora += PRAZO_DA_CONFIRMACAO_DO_AUTORIZADO_MS + 1
    expect(await cancelarMandatosPendentes(deps)).toMatchObject({
      autorizados: ['pagamento-1'],
      alertas: ['pagamento-1'],
    })
    expect(vivos()).toContain('pagamento-1')
  })

  it('confirmar não aceita o descartado', async () => {
    const memoria = registroDoCheckoutEmMemoria()
    const { deps, pix } = montarComWoovi({ registro: memoria })
    const mandato = await pix.abrir({
      contaId: CONTA,
      identificador: 'pagamento-orfao',
      valorCentavos: 29_700,
      descricao: 'PJ Closer plano Inicial',
    })
    await memoria.descartar({
      id: 'pagamento-orfao',
      pedido: INICIAL_NO_PIX,
      valorCentavos: 29_700,
      estado: 'aguardando',
      cobrancaNoCartao: null,
      criadoEm: AGORA,
      pix: { ...mandato, mandatoCanceladoEm: null },
    })
    expect(await confirmarPagamentoDoCheckout(deps, 'pagamento-orfao', 29_700)).toEqual({
      resultado: 'descartada',
    })
    expect(memoria.pagamentos[0]!.estado).toBe('descartada')
  })
})

describe('Pix do checkout pela Woovi simulada', () => {
  it('abre a recorrência no CNPJ da conta, com o valor e o identificador do pagamento', async () => {
    const { pix, woovi } = montarComWoovi()
    const cobranca = await pix.abrir({
      contaId: CONTA,
      identificador: 'pagamento-1',
      valorCentavos: 69_700,
      descricao: 'PJ Closer plano Crescimento',
    })
    const [recorrencia] = [...woovi.recorrencias.values()]
    expect(recorrencia!.valorCentavos).toBe(69_700)
    expect(recorrencia!.corpo).toMatchObject({
      customer: { taxID: '11222333000181' },
      comment: 'PJ Closer plano Crescimento',
      dayGenerateCharge: 17,
    })
    expect(pagamentoDoIdentificador(recorrencia!.identificador)).toBe('pagamento-1')
    expect(cobranca).toEqual({
      idNoProvedor: recorrencia!.id,
      copiaECola: recorrencia!.copiaECola,
      // O copia e cola vale 30 minutos (decisão do fundador); vencido, a tela gera outro.
      expiraEm: AGORA + 30 * 60_000,
    })
    // Cancelar duas vezes não falha (aviso repetido, conciliação).
    await pix.cancelar(recorrencia!.id)
    await pix.cancelar(recorrencia!.id)
  })

  it('identificadores da assinatura herdada não são do checkout', () => {
    expect(pagamentoDoIdentificador('pj-closer-conta-x-00000000-0000-0000-0000-000000000000')).toBe(
      null,
    )
    expect(pagamentoDoIdentificador(null)).toBe(null)
  })
})
