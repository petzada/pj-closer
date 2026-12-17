// Rotas do checkout da fase A (o que o onboarding chama), com o registro real no D1 descartável, o
// pagador lido da conta e as travas (produção, aceites, assinatura herdada, cartão em cobrança).
// AbacatePay e Woovi simuladas: nada real é cobrado.
import { describe, expect, it } from 'vitest'
import type { Ambiente } from '@/lib/ambiente'
import type { IdConta } from '@shared/contratos/conta'
import { registroDoCheckout } from '@shared/db/repos/checkout/checkout'
import { repositorioDoCnpjDaConta } from '@shared/db/repos/conta/cnpj'
import { avisosPendentes } from '@shared/db/repos/fundador/avisos'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { CAMPO_DA_CHAVE, assinarNoCartao } from '@shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '@shared/pagamento/abacatepay/testes/simulada'
import { esquecerConferenciasInterativas } from '@shared/pagamento/checkout-cartao'
import { WooviSimulada } from '@shared/pagamento/woovi/testes/woovi-simulada'
import { FALTAM_OS_ACEITES } from '../_lib/aceites'
import { contextoDaRota, type Provedores, type QuemAssina } from './_lib/checkout-da-conta'
import { iniciar, pagarNoCartao, situacao } from './_lib/tratadores'

const HORA_MS = 60 * 60_000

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
  aceitouOsTermos: true,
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

type Banco = ReturnType<typeof bancoDeTeste>

async function contaComCnpj(d1: Banco, opcoes: { razaoSocial?: string | null } = {}) {
  const contaId = await criarContaDeTeste(d1, 'checkout')
  const cnpj = cnpjFicticio()
  const razaoSocial =
    opcoes.razaoSocial === undefined ? 'Contábil Exemplo Ltda' : opcoes.razaoSocial
  await repositorioDoCnpjDaConta(d1, contaId).gravar({ cnpj, razaoSocial }, Date.now())
  return { contaId, cnpj }
}

function rotas(
  d1: Banco,
  contaId: IdConta,
  opcoes: { provedores?: Provedores; producao?: boolean } = {},
) {
  const ambiente = {
    DB: d1,
    ...(opcoes.producao ? {} : { AMBIENTE: 'dev' }),
  } as unknown as Ambiente
  const quem: QuemAssina = {
    contaId,
    usuario: { nome: 'Pessoa Exemplo', email: 'financeiro@exemplo.invalid' },
  }
  const contexto = () => contextoDaRota(ambiente, quem, opcoes.provedores ?? {})
  return {
    iniciar: (corpo: unknown) => iniciar(pedido(corpo), contexto()),
    pagar: (corpo: unknown) => pagarNoCartao(pedido(corpo), contexto()),
    situacao: async () => (await (await situacao(contexto())).json()) as { situacao: string },
  }
}

async function montar(opcoes: { comCnpj?: boolean; woovi?: WooviSimulada | null } = {}) {
  const d1 = bancoDeTeste()
  const { contaId, cnpj } =
    opcoes.comCnpj === false
      ? { contaId: await criarContaDeTeste(d1, 'checkout'), cnpj: cnpjFicticio() }
      : await contaComCnpj(d1)
  const api = new AbacatePaySimulada()
  const woovi = opcoes.woovi === undefined ? new WooviSimulada() : opcoes.woovi
  return {
    d1,
    contaId,
    cnpj,
    api,
    woovi,
    ...rotas(d1, contaId, { provedores: { abacatepay: api, woovi } }),
  }
}

function contextoNaProducao(d1: Banco, contaId: IdConta) {
  const ambiente = { DB: d1 } as unknown as Ambiente
  return contextoDaRota(ambiente, { contaId, usuario: { nome: 'P', email: 'p@exemplo.invalid' } })
}

/** Um pagamento no cartão já em cobrança, aberto em `criadoEm`. */
async function emCobranca(
  registro: ReturnType<typeof registroDoCheckout>,
  id: string,
  criadoEm: number,
) {
  await registro.abrir(
    {
      id,
      pedido: {
        plano: 'inicial',
        meio: 'cartao',
        agentesAdicionais: 0,
        pacotesDeEmpresasExtras: 0,
      },
      valorCentavos: 29_700,
      estado: 'aguardando',
      criadoEm,
      pix: null,
      cobrancaNoCartao: null,
    },
    null,
  )
  await registro.trocarEstado(id, 'aguardando', 'cobrando')
}

async function abrirNoCartao(m: Awaited<ReturnType<typeof montar>>) {
  const resposta = await m.iniciar(INICIAL_NO_CARTAO)
  const inicio = (await resposta.json()) as {
    tipo: string
    pagamentoId: string
    valorCentavos: number
  }
  return inicio
}

describe('rotas do checkout', () => {
  it('cartão: abre com o valor da tabela, cobra no CNPJ da conta e confirma', async () => {
    const m = await montar()
    expect((await m.iniciar({ plano: 'ouro', meio: 'cartao', aceitouOsTermos: true })).status).toBe(
      400,
    )

    const inicio = await abrirNoCartao(m)
    expect(inicio).toMatchObject({ tipo: 'cartao', valorCentavos: 39_400 })

    expect((await m.pagar({ pagamentoId: inicio.pagamentoId, aceitouOsTermos: true })).status).toBe(
      400,
    )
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
    expect(avisos.map((a) => a.chave)).toContain(`checkout-pago:${inicio.pagamentoId}`)

    // Depois de pago, iniciar não abre outro.
    expect(await (await m.iniciar(INICIAL_NO_CARTAO)).json()).toEqual({ tipo: 'ja_paga' })
  })

  it('em produção as três rotas respondem 503 e nada abre nem cobra', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaComCnpj(d1)
    const api = new AbacatePaySimulada()
    const r = rotas(d1, contaId, { producao: true, provedores: { abacatepay: api } })
    expect((await r.iniciar(INICIAL_NO_CARTAO)).status).toBe(503)
    expect((await r.pagar({ pagamentoId: 'x', token: TOKEN_DE_TESTE })).status).toBe(503)
    expect((await situacao(contextoNaProducao(d1, contaId))).status).toBe(503)
    expect(await registroDoCheckout(d1, contaId).listar()).toEqual([])
    expect(api.pedidosDeCobranca).toHaveLength(0)
  })

  it('sem os aceites em vigor e sem aceitouOsTermos: 400, nada abre nem cobra', async () => {
    const m = await montar()
    const semAceite = await m.iniciar({ ...INICIAL_NO_CARTAO, aceitouOsTermos: undefined })
    expect(semAceite.status).toBe(400)
    expect(await semAceite.json()).toEqual({ erro: FALTAM_OS_ACEITES })
    expect(await registroDoCheckout(m.d1, m.contaId).listar()).toEqual([])

    const recusado = await m.pagar({ pagamentoId: 'qualquer', token: TOKEN_DE_TESTE })
    expect(recusado.status).toBe(400)
    expect(await recusado.json()).toEqual({ erro: FALTAM_OS_ACEITES })
    expect(m.api.pedidosDeCobranca).toHaveLength(0)
  })

  it('sem CNPJ, sem razão social ou sem celular: 400, nada cobrado, e o pagamento continua aberto', async () => {
    const m = await montar({ comCnpj: false })
    const { pagamentoId } = await abrirNoCartao(m)
    const semCnpj = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE, celular: '11900000000' })
    expect(semCnpj.status).toBe(400)
    expect(await semCnpj.json()).toEqual({ erro: 'Informe o CNPJ da empresa antes de pagar.' })

    await repositorioDoCnpjDaConta(m.d1, m.contaId).gravar(
      { cnpj: m.cnpj, razaoSocial: null },
      Date.now(),
    )
    const semRazao = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE, celular: '11900000000' })
    expect(semRazao.status).toBe(400)

    await repositorioDoCnpjDaConta(m.d1, m.contaId).gravar(
      { cnpj: m.cnpj, razaoSocial: 'Contábil Exemplo Ltda' },
      Date.now(),
    )
    const semCelular = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE })
    expect(semCelular.status).toBe(400)
    expect(m.api.pedidosDeCobranca).toHaveLength(0)
    expect(await m.situacao()).toEqual({ situacao: 'aguardando' })

    const paga = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE, celular: '11900000000' })
    expect(await paga.json()).toEqual({ resultado: 'paga' })
  })

  it('pagamento de outra conta: encerrado, sem chamar a AbacatePay', async () => {
    const m = await montar()
    const { pagamentoId } = await abrirNoCartao(m)
    const { contaId: outra } = await contaComCnpj(m.d1)
    const daOutra = rotas(m.d1, outra, { provedores: { abacatepay: m.api } })
    const resposta = await daOutra.pagar({
      pagamentoId,
      token: TOKEN_DE_TESTE,
      celular: '11900000000',
      aceitouOsTermos: true,
    })
    expect(await resposta.json()).toEqual({ resultado: 'encerrado' })
    expect(m.api.pedidosDeCobranca).toHaveLength(0)
    expect(await m.situacao()).toEqual({ situacao: 'aguardando' })
  })

  it('cartão em cobrança recente segura um novo iniciar; o velho é conciliado na AbacatePay', async () => {
    const m = await montar()
    const registro = registroDoCheckout(m.d1, m.contaId)
    const pedidoDoCartao = {
      plano: 'inicial' as const,
      meio: 'cartao' as const,
      agentesAdicionais: 0,
      pacotesDeEmpresasExtras: 0,
    }
    // Um pagamento em cobrança agora: outro iniciar cobraria duas vezes.
    await registro.abrir(
      {
        id: 'pagamento-recente',
        pedido: pedidoDoCartao,
        valorCentavos: 29_700,
        estado: 'aguardando',
        criadoEm: Date.now(),
        pix: null,
        cobrancaNoCartao: null,
      },
      null,
    )
    await registro.trocarEstado('pagamento-recente', 'aguardando', 'cobrando')
    expect((await m.iniciar(INICIAL_NO_CARTAO)).status).toBe(409)

    // O mesmo pagamento, mas aberto há uma hora: a cobrança dele aparece paga na listagem.
    const outra = await montar()
    const registroVelho = registroDoCheckout(outra.d1, outra.contaId)
    await registroVelho.abrir(
      {
        id: 'pagamento-velho',
        pedido: pedidoDoCartao,
        valorCentavos: 29_700,
        estado: 'aguardando',
        criadoEm: Date.now() - 60 * 60_000,
        pix: null,
        cobrancaNoCartao: null,
      },
      null,
    )
    await registroVelho.trocarEstado('pagamento-velho', 'aguardando', 'cobrando')
    outra.api.proximas.push({ tipo: 'perder_resposta' })
    await outra.api
      .cobrarCartao({
        valorCentavos: 29_700,
        token: TOKEN_DE_TESTE,
        pagador: {
          name: 'X',
          email: 'x@exemplo.invalid',
          taxId: outra.cnpj,
          cellphone: '11900000000',
        },
        metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-velho' },
      })
      .catch(() => {})
    expect(await (await outra.iniciar(INICIAL_NO_CARTAO)).json()).toEqual({ tipo: 'ja_paga' })
    expect((await registroVelho.listar())[0]).toMatchObject({ estado: 'paga' })
  })

  it('conta com a assinatura herdada em dia: ja_paga, sem abrir nada nem cobrar', async () => {
    const m = await montar()
    // Um pagamento do checkout aberto antes de a assinatura herdada ser paga.
    const { pagamentoId } = await abrirNoCartao(m)
    const adesao = await assinarNoCartao(
      { d1: m.d1, api: m.api, plano: { conexoesContratadas: 1_000_000 } },
      {
        contaId: m.contaId,
        usuario: { nome: 'Pessoa', email: 'pessoa@exemplo.invalid' },
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora: Date.now(),
      },
    )
    expect(adesao.resultado).not.toBe('invalido')
    const cobrancasDaAdesao = m.api.pedidosDeCobranca.length
    expect(await (await m.iniciar(INICIAL_NO_CARTAO)).json()).toEqual({ tipo: 'ja_paga' })
    const pagar = await m.pagar({ pagamentoId, token: TOKEN_DE_TESTE, celular: '11900000000' })
    expect(await pagar.json()).toEqual({ resultado: 'ja_paga' })
    expect(m.api.pedidosDeCobranca).toHaveLength(cobrancasDaAdesao)
    expect(await registroDoCheckout(m.d1, m.contaId).listar()).toHaveLength(1)
  })

  it('cartão parado: pendente no provedor segura o iniciar; mais de 24 horas avisa o fundador', async () => {
    const m = await montar()
    const registro = registroDoCheckout(m.d1, m.contaId)
    await emCobranca(registro, 'pagamento-pendente', Date.now() - 60 * 60_000)
    m.api.proximas.push({ tipo: 'pendente' })
    await m.api.cobrarCartao({
      valorCentavos: 29_700,
      token: TOKEN_DE_TESTE,
      pagador: { name: 'X', email: 'x@exemplo.invalid', taxId: m.cnpj, cellphone: '11900000000' },
      metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-pendente' },
    })
    // Achada ainda pendente: pode ser cobrada a qualquer momento, então outro pagamento espera.
    expect((await m.iniciar(INICIAL_NO_CARTAO)).status).toBe(409)
    expect((await m.situacao()).situacao).toBe('aguardando')

    const parado = await montar()
    await emCobranca(
      registroDoCheckout(parado.d1, parado.contaId),
      'pagamento-parado',
      Date.now() - 25 * 60 * 60_000,
    )
    parado.api.proximas.push({ tipo: 'pendente' })
    await parado.api.cobrarCartao({
      valorCentavos: 29_700,
      token: TOKEN_DE_TESTE,
      pagador: {
        name: 'X',
        email: 'x@exemplo.invalid',
        taxId: parado.cnpj,
        cellphone: '11900000000',
      },
      metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-parado' },
    })
    // Ainda pendente depois de um dia: segura a conta e o fundador é avisado uma vez.
    expect((await parado.iniciar(INICIAL_NO_CARTAO)).status).toBe(409)
    const avisos = await avisosPendentes(parado.d1, Date.now())
    expect(avisos.map((a) => a.chave)).toContain('checkout-cobrando-parado:pagamento-parado')
    // A consulta da tela repete a conferência sem avisar de novo.
    await parado.situacao()
    const depois = await avisosPendentes(parado.d1, Date.now())
    expect(
      depois.filter((a) => a.chave === 'checkout-cobrando-parado:pagamento-parado'),
    ).toHaveLength(1)
  })

  it('listagem da AbacatePay com erro ou incompleta não libera o cartão parado', async () => {
    // Erro na primeira página: nada foi lido.
    const comErro = await montar()
    await emCobranca(
      registroDoCheckout(comErro.d1, comErro.contaId),
      'pagamento-a',
      Date.now() - HORA_MS,
    )
    comErro.api.falharListagemNaPagina = 0
    expect((await comErro.iniciar(INICIAL_NO_CARTAO)).status).toBe(409)

    // Incompleta: muitas cobranças de outros sistemas mais novas e um 429 na segunda página.
    const incompleta = await montar()
    await emCobranca(
      registroDoCheckout(incompleta.d1, incompleta.contaId),
      'pagamento-b',
      Date.now() - HORA_MS,
    )
    incompleta.api.tamanhoDaPagina = 10
    incompleta.api.criarCobrancasDeOutrosSistemas(50, Date.now())
    incompleta.api.falharListagemNaPagina = 1
    expect((await incompleta.iniciar(INICIAL_NO_CARTAO)).status).toBe(409)

    // Ausência provada (listagem completa, sem a cobrança): libera.
    // Fica `recusada` (estado final): a conta não depende de provar a ausência de novo.
    const ausente = await montar()
    const registroAusente = registroDoCheckout(ausente.d1, ausente.contaId)
    await emCobranca(registroAusente, 'pagamento-c', Date.now() - HORA_MS)
    expect((await ausente.iniciar(INICIAL_NO_CARTAO)).status).toBe(200)
    const antigo = (await registroAusente.listar()).find((p) => p.id === 'pagamento-c')
    expect(antigo?.estado).toBe('recusada')
    // O fundador sabe, uma vez só (a consulta seguinte não repete).
    await ausente.situacao()
    const ausentes = (await avisosPendentes(ausente.d1, Date.now())).filter(
      (a) => a.chave === 'checkout-cobrando-ausente:pagamento-c',
    )
    expect(ausentes).toHaveLength(1)
  })

  it('cartão parado achado como devolvido avisa o fundador e não trava a conta', async () => {
    const m = await montar()
    await emCobranca(
      registroDoCheckout(m.d1, m.contaId),
      'pagamento-devolvido',
      Date.now() - HORA_MS,
    )
    const cobranca = await m.api.cobrarCartao({
      valorCentavos: 29_700,
      token: TOKEN_DE_TESTE,
      pagador: { name: 'X', email: 'x@exemplo.invalid', taxId: m.cnpj, cellphone: '11900000000' },
      metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-devolvido' },
    })
    m.api.mudarStatus(cobranca.id, 'REFUNDED')
    expect((await m.iniciar(INICIAL_NO_CARTAO)).status).toBe(200)
    const avisos = await avisosPendentes(m.d1, Date.now())
    expect(avisos.map((a) => a.chave)).toContain(`checkout-cobrando-refunded:${cobranca.id}`)
  })

  it('a consulta da situação busca na AbacatePay no máximo uma vez a cada 2 minutos', async () => {
    esquecerConferenciasInterativas()
    const m = await montar()
    await emCobranca(
      registroDoCheckout(m.d1, m.contaId),
      'pagamento-consultado',
      Date.now() - HORA_MS,
    )
    m.api.proximas.push({ tipo: 'pendente' })
    await m.api.cobrarCartao({
      valorCentavos: 29_700,
      token: TOKEN_DE_TESTE,
      pagador: { name: 'X', email: 'x@exemplo.invalid', taxId: m.cnpj, cellphone: '11900000000' },
      metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-consultado' },
    })
    for (let i = 0; i < 5; i++) expect(await m.situacao()).toEqual({ situacao: 'aguardando' })
    expect(m.api.listagens).toHaveLength(1)
  })

  it('cartão parado achado como REDEEMED segura a conta e avisa depois de um dia', async () => {
    const m = await montar()
    await emCobranca(
      registroDoCheckout(m.d1, m.contaId),
      'pagamento-resgatado',
      Date.now() - 25 * HORA_MS,
    )
    m.api.proximas.push({ tipo: 'pendente' })
    const cobranca = await m.api.cobrarCartao({
      valorCentavos: 29_700,
      token: TOKEN_DE_TESTE,
      pagador: { name: 'X', email: 'x@exemplo.invalid', taxId: m.cnpj, cellphone: '11900000000' },
      metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-resgatado' },
    })
    m.api.mudarStatus(cobranca.id, 'REDEEMED')
    expect((await m.iniciar(INICIAL_NO_CARTAO)).status).toBe(409)
    const chaves = (await avisosPendentes(m.d1, Date.now())).map((a) => a.chave)
    expect(chaves).toContain('checkout-cobrando-parado:pagamento-resgatado')
    expect(chaves.some((c) => c.startsWith('checkout-cobrando-redeemed'))).toBe(false)
  })

  it('a consulta da situação responde mesmo com a conferência falhando', async () => {
    esquecerConferenciasInterativas()
    const d1 = bancoDeTeste()
    const { contaId, cnpj } = await contaComCnpj(d1)
    const api = new AbacatePaySimulada()
    const { situacao: consultar } = rotas(d1, contaId, {
      provedores: {
        abacatepay: api,
        woovi: new WooviSimulada(),
        alertar: async () => {
          throw new Error('aviso fora do ar')
        },
      },
    })
    // Parado há mais de um dia e pendente no provedor: a conferência tenta avisar e o aviso falha.
    await emCobranca(registroDoCheckout(d1, contaId), 'pagamento-x', Date.now() - 25 * HORA_MS)
    api.proximas.push({ tipo: 'pendente' })
    await api.cobrarCartao({
      valorCentavos: 29_700,
      token: TOKEN_DE_TESTE,
      pagador: { name: 'X', email: 'x@exemplo.invalid', taxId: cnpj, cellphone: '11900000000' },
      metadata: { [CAMPO_DA_CHAVE]: 'checkout:pagamento-x' },
    })
    expect(await consultar()).toEqual({ situacao: 'aguardando' })
  })

  it('Pix: exige o endereço e abre o mandato no CNPJ da conta', async () => {
    const m = await montar()
    const pix = { ...INICIAL_NO_CARTAO, meio: 'pix' }
    expect((await m.iniciar(pix)).status).toBe(400)
    expect(m.woovi!.criadas).toBe(0)

    const inicio = (await (await m.iniciar({ ...pix, endereco: ENDERECO })).json()) as {
      tipo: string
      copiaECola: string
    }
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
})
