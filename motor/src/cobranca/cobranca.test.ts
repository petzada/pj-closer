// Cobrança no cartão (T40) de ponta a ponta com a AbacatePay simulada e o D1 em memória: adesão,
// avisos, conciliação, renovação, nova tentativa, vencimento, estorno, rotina repetida e
// isolamento entre contas. Nenhuma API real é chamada.
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import { somarUmMes, type ConfiguracaoDoPlano } from '../../../shared/assinatura'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { DIA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { motivoParaDescartar } from '../../../shared/email/envio'
import {
  apagarContasDeTeste,
  bancoDeTeste,
  criarContaDeTeste,
  testarIsolamento,
} from '../../../shared/db/testes/isolamento'
import {
  AbacatePayNaoConfigurada,
  CAMPO_DA_CHAVE,
  JANELA_DAS_TENTATIVAS_NO_CARTAO_MS,
  TETO_DE_TENTATIVAS_NO_CARTAO,
  aplicarCobranca,
  assinarNoCartao,
  cancelarRecorrenciaNoCartao,
  cobrarRenovacao,
  pagarRenovacaoNoCartao,
  prepararAssinaturaNoCartao,
  renovacaoEmAberto,
  type ApiDaAbacatePay,
  type CobrancaNoCartao,
} from '../../../shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../../../shared/pagamento/abacatepay/testes/simulada'
import { daConta } from '../../../shared/db/dono'
import { assinaturas, contas } from '../../../shared/db/esquema'
import { processarAvisoDoCartao } from './avisos'
import { removerConexaoDaContaEncerrada } from './conexao'
import { conciliarPendentes } from './conciliacao'
import { rotinaDeCobranca } from './rotina'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

/** Sem limite prático de vagas e sem preço de fundador (o banco de teste é compartilhado). */
const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }
const PRECO = 9_700

class WhatsAppSimulado {
  removidas: string[] = []
  async removerConexao(instancia: string) {
    this.removidas.push(instancia)
  }
}

function cenario() {
  const d1 = bancoDeTeste()
  const api = new AbacatePaySimulada()
  const whatsapp = new WhatsAppSimulado()
  const rotina = (agora: number) =>
    rotinaDeCobranca(
      { d1, api: () => api, whatsapp: () => whatsapp as unknown as ProvedorWhatsApp },
      agora,
    )
  return { d1, api, whatsapp, rotina }
}

function pedido(contaId: IdConta, agora: number, extra: Record<string, unknown> = {}) {
  return {
    contaId,
    usuario: { nome: 'Pessoa de Teste', email: `${contaId}@teste.invalid` },
    token: TOKEN_DE_TESTE,
    cpf: CPF_DE_TESTE,
    celular: CELULAR_DE_TESTE,
    consentimento: true,
    agora,
    ...extra,
  }
}

async function assinar(d1: D1Database, api: ApiDaAbacatePay, contaId: IdConta, agora: number) {
  return assinarNoCartao({ d1, api, plano: FOLGADO }, pedido(contaId, agora))
}

/** O que a tela manda ao pagar a renovação com outro cartão. */
const OUTRO_CARTAO = {
  token: TOKEN_DE_TESTE,
  cpf: CPF_DE_TESTE,
  celular: CELULAR_DE_TESTE,
  usuario: { nome: 'Pessoa de Teste', email: 'outro-cartao@teste.invalid' },
  consentimento: true,
}

/** Conta assinante paga em `agora`. */
async function assinante(d1: D1Database, api: AbacatePaySimulada, agora: number) {
  const contaId = await criarContaDeTeste(d1, 'cartao')
  expect(await assinar(d1, api, contaId, agora)).toEqual({ resultado: 'pago' })
  const repo = repositorioDeAssinaturas(d1, contaId)
  const assinatura = (await repo.obter())!
  return { contaId, repo, assinatura }
}

/** Pedidos de cobrança enviados à AbacatePay para uma assinatura. */
function pedidosDa(api: AbacatePaySimulada, assinaturaId: string) {
  return api.pedidosDeCobranca.filter((p) => p.metadata[CAMPO_DA_CHAVE]?.includes(assinaturaId))
}

function cobrancaDa(api: AbacatePaySimulada, assinaturaId: string): CobrancaNoCartao[] {
  return [...api.cobrancas.values()].filter((c) =>
    c.metadata?.[CAMPO_DA_CHAVE]?.includes(assinaturaId),
  )
}

/** Aviso como a interface grava: só o mínimo. */
async function avisoGravado(d1: D1Database, idDoAviso: string, cobrancaId: string, agora: number) {
  const avisos = repositorioDeAvisos(d1)
  const registrado = await avisos.registrar(
    {
      provedor: 'abacatepay',
      idNoProvedor: idDoAviso,
      instancia: null,
      tipo: 'transparent.completed',
      corpo: { id: idDoAviso, evento: 'transparent.completed', cobrancaId, devMode: true },
    },
    agora,
  )
  return (await avisos.obter(registrado.id))!
}

describe('adesão no cartão', () => {
  it('fluxo feliz: cobra o valor da T15, ativa e guarda cliente e cartão no provedor', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { repo, assinatura } = await assinante(d1, api, agora)

    const [enviado] = pedidosDa(api, assinatura.id)
    expect(enviado!.valorCentavos).toBe(PRECO)
    expect(enviado!.token).toBe(TOKEN_DE_TESTE)
    expect(enviado!.pagador.taxId).toBe('52998224725')
    expect((await repo.resumo(agora)).situacao).toBe('ativa')
    expect(assinatura.provedor).toBe('abacatepay')
    expect(assinatura.idDoClienteNoProvedor).toMatch(/^cust_/)
    expect(api.cartoes.has(assinatura.idNoProvedor!)).toBe(true)
    // Nada do cartão nem do CPF no nosso banco além do token.
    const historico = await repo.historico()
    expect(JSON.stringify([assinatura, historico])).not.toContain('52998224725')
    // O número inteiro do cartão de teste: procurar só "4242" falhava ao acaso, quando um
    // identificador sorteado ou um horário continha esses dígitos.
    expect(JSON.stringify([assinatura, historico])).not.toContain('4242424242424242')
    expect(historico).toHaveLength(1)
    expect(historico[0]!.estado).toBe('pago')
  })

  it('valor vindo do navegador é ignorado', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const r = await assinarNoCartao(
      { d1, api, plano: FOLGADO },
      pedido(contaId, Date.now(), { valorCentavos: 1, amount: 1, plano: 'gratis' }),
    )
    expect(r.resultado).toBe('pago')
    expect(api.pedidosDeCobranca.at(-1)!.valorCentavos).toBe(PRECO)
  })

  it('nunca trava por capacidade: com as conexões contadas cheias, prepara, cobra e ativa', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    const lotado: ConfiguracaoDoPlano = { conexoesContratadas: 0 }
    expect(await prepararAssinaturaNoCartao(d1, contaId, agora, lotado)).toEqual({
      resultado: 'reservada',
      valorCentavos: PRECO,
      ciclo: 'mensal',
      parcelas: 1,
      plano: 'essencial',
    })
    expect(await assinarNoCartao({ d1, api, plano: lotado }, pedido(contaId, agora))).toEqual({
      resultado: 'pago',
    })
    expect((await repositorioDeAssinaturas(d1, contaId).resumo(agora)).situacao).toBe('ativa')
  })

  it('valida consentimento, token, CPF e celular antes de reservar', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    const casos = [
      { consentimento: false },
      { token: '4242424242424242' },
      { cpf: '111.111.111-11' },
      { celular: '123' },
    ]
    for (const extra of casos) {
      const r = await assinarNoCartao({ d1, api, plano: FOLGADO }, pedido(contaId, agora, extra))
      expect(r.resultado).toBe('invalido')
    }
    expect(api.pedidosDeCobranca).toHaveLength(0)
    expect(await repositorioDeAssinaturas(d1, contaId).obter()).toBeNull()
  })

  it('recusa mantém a reserva; outro cartão em seguida ativa', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'recusar' })
    const recusa = await assinar(d1, api, contaId, agora)
    expect(recusa.resultado).toBe('recusado')
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.resumo(agora)).situacao).toBe('aguardando_pagamento')
    expect((await repo.obter())!.idNoProvedor).toBeNull()

    expect(await assinar(d1, api, contaId, agora + 3 * MINUTO_MS)).toEqual({ resultado: 'pago' })
    expect((await repo.resumo(agora + 3 * MINUTO_MS)).situacao).toBe('ativa')
  })

  it('dois envios seguidos: o segundo é barrado enquanto o primeiro está pendente', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'pendente' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    expect((await assinar(d1, api, contaId, agora + 1000)).resultado).toBe('em_andamento')
    expect(api.pedidosDeCobranca).toHaveLength(1)
  })

  it('cobrança sem resposta e novo clique depois de 2 minutos: devolve o estado dela, sem cobrar de novo', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    // O cartão foi cobrado, mas a resposta se perdeu.
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')

    // A pessoa clica de novo 3 minutos depois: a cobrança que já saiu é achada e aplicada.
    expect(await assinar(d1, api, contaId, agora + 3 * MINUTO_MS)).toEqual({ resultado: 'pago' })
    expect(api.pedidosDeCobranca).toHaveLength(1)
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.obter())!.estado).toBe('ativa')
    expect(await repo.historico()).toHaveLength(1)
  })

  it('cobrança ainda pendente no provedor: o novo clique recebe "processando" e nada é cobrado', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'perder_resposta', status: 'PENDING' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')

    expect(await assinar(d1, api, contaId, agora + 5 * MINUTO_MS)).toEqual({
      resultado: 'processando',
    })
    expect(await assinar(d1, api, contaId, agora + 30 * MINUTO_MS)).toEqual({
      resultado: 'processando',
    })
    expect(api.pedidosDeCobranca).toHaveLength(1)
  })

  it('cobrança que não saiu: espera os 10 minutos, registra a falha e só então cobra de novo', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    // O provedor estava fora do ar: nada foi criado lá.
    api.proximas.push({ tipo: 'fora_do_ar' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')

    // Aos 3 minutos ainda não dá para saber se saiu: não cobra de novo.
    expect(await assinar(d1, api, contaId, agora + 3 * MINUTO_MS)).toEqual({
      resultado: 'processando',
    })
    expect(api.pedidosDeCobranca).toHaveLength(1)

    // Aos 11 minutos, fora da listagem do provedor: não saiu. A nova tentativa segue.
    expect(await assinar(d1, api, contaId, agora + 11 * MINUTO_MS)).toEqual({ resultado: 'pago' })
    expect(api.pedidosDeCobranca).toHaveLength(2)
    const estados = (await repositorioDeAssinaturas(d1, contaId).historico()).map((p) => p.estado)
    expect(estados).toEqual(['pago', 'falhou'])
  })

  it('provedor fora do ar ao conferir a cobrança pendente: não cobra de novo', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')

    const semListagem: ApiDaAbacatePay = Object.assign(Object.create(api), {
      listarCobrancas: async () => {
        throw new Error('The operation timed out')
      },
    })
    expect(await assinar(d1, semListagem, contaId, agora + 20 * MINUTO_MS)).toEqual({
      resultado: 'processando',
    })
    expect(api.pedidosDeCobranca).toHaveLength(1)
  })

  it('listagem incompleta ao conferir a cobrança pendente: não registra falha nem cobra de novo', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'fora_do_ar' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    // Conta compartilhada cheia e um rate limit na segunda página.
    api.criarCobrancasDeOutrosSistemas(150)
    api.falharListagemNaPagina = api.listagens.length + 1

    expect(await assinar(d1, api, contaId, agora + 11 * MINUTO_MS)).toEqual({
      resultado: 'processando',
    })
    expect(api.pedidosDeCobranca).toHaveLength(1)
    const estados = (await repositorioDeAssinaturas(d1, contaId).historico()).map((p) => p.estado)
    expect(estados).toEqual(['pendente'])
  })

  it('teto de 5 tentativas no cartão em 24 horas: a sexta não chega ao provedor', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.padrao = { tipo: 'recusar' }
    for (let i = 0; i < TETO_DE_TENTATIVAS_NO_CARTAO; i++) {
      const r = await assinar(d1, api, contaId, agora + i * 10 * MINUTO_MS)
      expect(r.resultado).toBe('recusado')
    }
    expect(api.pedidosDeCobranca).toHaveLength(TETO_DE_TENTATIVAS_NO_CARTAO)

    const clientesAntes = api.clientes.size
    const barrada = await assinar(d1, api, contaId, agora + 2 * 60 * MINUTO_MS)
    expect(barrada).toMatchObject({
      resultado: 'limite',
      liberaEm: agora + JANELA_DAS_TENTATIVAS_NO_CARTAO_MS,
    })
    expect((barrada as { erro: string }).erro).toMatch(/tente de novo em 22 horas/)
    expect((barrada as { erro: string }).erro).toContain('Pix Automático')
    // Nada foi ao provedor: nem cliente, nem cobrança, nem linha nova de pagamento.
    expect(api.pedidosDeCobranca).toHaveLength(TETO_DE_TENTATIVAS_NO_CARTAO)
    expect(api.clientes.size).toBe(clientesAntes)
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect(await repo.historico()).toHaveLength(TETO_DE_TENTATIVAS_NO_CARTAO)

    // Um cartão bom também é barrado enquanto o teto vale.
    api.padrao = { tipo: 'aprovar' }
    const ainda = await assinar(d1, api, contaId, agora + JANELA_DAS_TENTATIVAS_NO_CARTAO_MS - 1)
    expect(ainda.resultado).toBe('limite')

    // A tentativa mais antiga saiu da janela: volta a poder tentar.
    expect(await assinar(d1, api, contaId, agora + JANELA_DAS_TENTATIVAS_NO_CARTAO_MS)).toEqual({
      resultado: 'pago',
    })
  })

  it('o teto é por conta: as tentativas de uma não barram a outra', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const contaA = await criarContaDeTeste(d1, 'cartao')
    const contaB = await criarContaDeTeste(d1, 'cartao')
    api.padrao = { tipo: 'recusar' }
    for (let i = 0; i < TETO_DE_TENTATIVAS_NO_CARTAO; i++) await assinar(d1, api, contaA, agora + i)
    expect((await assinar(d1, api, contaA, agora + 10)).resultado).toBe('limite')

    api.padrao = { tipo: 'aprovar' }
    expect(await assinar(d1, api, contaB, agora + 10)).toEqual({ resultado: 'pago' })
  })

  it('cobrança de renovação feita pelo motor não conta para o teto nem é barrada por ele', async () => {
    // Banco só com esta conta: a rotina de um mês depois renovaria também as assinaturas dos testes
    // anteriores do arquivo, e esse trabalho todo passava dos 4 s na VPS (#126).
    await apagarContasDeTeste()
    const { d1, api, rotina } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)

    // O motor cobra a renovação e as três novas tentativas: todas recusadas.
    api.padrao = { tipo: 'recusar' }
    for (const dia of [0, 1, 3, 5]) await rotina(vencimento + dia * DIA_MS)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(5)
    expect((await repo.obter())!.estado).toBe('vencida_leitura')

    // A pessoa volta e tenta 4 cartões recusados: com as do motor seriam 8 cobranças recusadas.
    const volta = vencimento + 5 * DIA_MS + 5 * MINUTO_MS
    for (let i = 0; i < TETO_DE_TENTATIVAS_NO_CARTAO - 1; i++) {
      expect((await assinar(d1, api, contaId, volta + i * MINUTO_MS)).resultado).toBe('recusado')
    }
    // A quinta ainda é dela: as do motor não entram na conta.
    api.padrao = { tipo: 'aprovar' }
    expect(await assinar(d1, api, contaId, volta + 10 * MINUTO_MS)).toEqual({ resultado: 'pago' })
  })

  it('já assinante não é cobrado de novo', async () => {
    const { d1, api } = cenario()
    const { contaId, assinatura } = await assinante(d1, api, Date.now())
    expect((await assinar(d1, api, contaId, Date.now() + 1000)).resultado).toBe('ja_assinante')
    expect(pedidosDa(api, assinatura.id)).toHaveLength(1)
  })
})

describe('avisos da AbacatePay', () => {
  it('confirma consultando a cobrança no provedor; aviso duplicado não muda nada', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'pendente' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const assinatura = (await repo.obter())!
    const [cobranca] = cobrancaDa(api, assinatura.id)
    api.mudarStatus(cobranca!.id, 'APPROVED')

    const deps = { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() }
    const aviso = await avisoGravado(d1, `log_${crypto.randomUUID()}`, cobranca!.id, agora + 1000)
    expect(await processarAvisoDoCartao(deps, aviso, agora + 1000)).toBe('pago')
    const depois = (await repo.obter())!
    expect(depois.estado).toBe('ativa')
    expect(depois.idNoProvedor).toBe(cobranca!.cardToken)

    // O mesmo aviso de novo (fila entrega duas vezes) e outro aviso da mesma cobrança.
    const relido = (await repositorioDeAvisos(d1).obter(aviso.id))!
    expect(await processarAvisoDoCartao(deps, relido, agora + 2000)).toBe('ja_processado')
    const outro = await avisoGravado(d1, `log_${crypto.randomUUID()}`, cobranca!.id, agora + 3000)
    expect(await processarAvisoDoCartao(deps, outro, agora + 3000)).toBe('repetido')
    expect((await repo.obter())!.periodoAte).toBe(depois.periodoAte)
    expect(await repo.historico()).toHaveLength(1)
  })

  it('aviso de cobrança que não é do PJ Closer é ignorado', async () => {
    const { d1, api } = cenario()
    const estranha = await api.cobrarCartao({
      valorCentavos: 999,
      token: 'ctok_x',
      pagador: { name: 'x', email: 'x@x.invalid', taxId: '52998224725', cellphone: '11999990000' },
      metadata: { pedido: 'outro-sistema' },
    })
    const aviso = await avisoGravado(d1, `log_${crypto.randomUUID()}`, estranha.id, Date.now())
    expect(
      await processarAvisoDoCartao(
        { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() },
        aviso,
        Date.now(),
      ),
    ).toBe('ignorado')
    expect((await repositorioDeAvisos(d1).obter(aviso.id))!.estado).toBe('ignorado')
  })

  it('valor divergente: registra sem liberar e avisa nos registros', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'aprovar_com_valor', valorCentavos: 100 })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.resumo(agora)).situacao).toBe('aguardando_pagamento')
    const [pagamento] = await repo.historico()
    expect(pagamento!.valorCentavos).toBe(100)
  })

  it('estorno encerra na hora', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { repo, assinatura } = await assinante(d1, api, agora)
    const [cobranca] = cobrancaDa(api, assinatura.id)
    api.mudarStatus(cobranca!.id, 'REFUNDED')
    const aviso = await avisoGravado(d1, `log_${crypto.randomUUID()}`, cobranca!.id, agora + DIA_MS)
    expect(
      await processarAvisoDoCartao(
        { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() },
        aviso,
        agora + DIA_MS,
      ),
    ).toBe('estornado')
    expect((await repo.obter())!.estado).toBe('encerrada')
    expect((await repo.historico())[0]!.estado).toBe('reembolsado')
  })

  /** Aviso de um evento da AbacatePay para a cobrança, gravado como a interface grava. */
  async function avisoDoEvento(d1: D1Database, evento: string, cobrancaId: string, agora: number) {
    const avisos = repositorioDeAvisos(d1)
    const id = `log_${crypto.randomUUID()}`
    const registrado = await avisos.registrar(
      {
        provedor: 'abacatepay',
        idNoProvedor: id,
        instancia: null,
        tipo: evento,
        corpo: { id, evento, cobrancaId, devMode: true },
      },
      agora,
    )
    return (await avisos.obter(registrado.id))!
  }

  async function alertasDaContestacao(d1: D1Database, cobrancaId: string, agora: number) {
    return (await avisosPendentes(d1, agora, 10_000)).filter((a) =>
      a.chave.startsWith(`contestacao:abacatepay:${cobrancaId}:`),
    )
  }

  it('contestação aberta no cartão: avisa o fundador uma vez e não mexe na assinatura', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const [cobranca] = cobrancaDa(api, assinatura.id)
    const deps = { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() }
    api.mudarStatus(cobranca!.id, 'UNDER_DISPUTE')

    const aviso = await avisoDoEvento(d1, 'transparent.disputed', cobranca!.id, agora + DIA_MS)
    expect(await processarAvisoDoCartao(deps, aviso, agora + DIA_MS)).toBe('disputa')

    const [alerta, ...outros] = await alertasDaContestacao(d1, cobranca!.id, agora + DIA_MS)
    expect(outros).toEqual([])
    expect(alerta!.chave).toBe(`contestacao:abacatepay:${cobranca!.id}:aberta`)
    expect(alerta!.texto).toContain('Contestação aberta')
    expect(alerta!.texto).toContain(`${contaId}@teste.invalid`)
    expect(alerta!.texto).toContain(
      `AbacatePay (cartão) · R$ ${(assinatura.precoCentavos / 100).toFixed(2).replace('.', ',')}`,
    )
    expect(alerta!.texto).toContain(cobranca!.id)
    expect(alerta!.texto).toContain('a decisão é sua')
    // Nada muda sozinho.
    expect((await repo.obter())!.estado).toBe('ativa')
    expect((await repo.historico())[0]!.estado).toBe('pago')
    expect((await repositorioDeAvisos(d1).obter(aviso.id))!.estado).toBe('processado')

    // Outro aviso da mesma contestação (a AbacatePay manda de novo): o fundador não é avisado 2 vezes.
    const outro = await avisoDoEvento(d1, 'transparent.disputed', cobranca!.id, agora + 2 * DIA_MS)
    expect(await processarAvisoDoCartao(deps, outro, agora + 2 * DIA_MS)).toBe('disputa')
    expect(await alertasDaContestacao(d1, cobranca!.id, agora + 2 * DIA_MS)).toHaveLength(1)
  })

  it('contestação perdida no cartão: o estorno segue a regra de sempre e o fundador é avisado', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { repo, assinatura } = await assinante(d1, api, agora)
    const [cobranca] = cobrancaDa(api, assinatura.id)
    api.mudarStatus(cobranca!.id, 'REFUNDED')

    const aviso = await avisoDoEvento(d1, 'transparent.lost', cobranca!.id, agora + DIA_MS)
    expect(
      await processarAvisoDoCartao(
        { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() },
        aviso,
        agora + DIA_MS,
      ),
    ).toBe('estornado')
    expect((await repo.obter())!.estado).toBe('encerrada')

    const [alerta, ...outros] = await alertasDaContestacao(d1, cobranca!.id, agora + DIA_MS)
    expect(outros).toEqual([])
    expect(alerta!.chave).toBe(`contestacao:abacatepay:${cobranca!.id}:perdida`)
    expect(alerta!.texto).toContain('Contestação perdida no cartão')
    expect(alerta!.texto).toContain('a assinatura foi encerrada')
  })

  it('estorno comum no cartão (sem contestação) não gera aviso de contestação', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { assinatura } = await assinante(d1, api, agora)
    const [cobranca] = cobrancaDa(api, assinatura.id)
    api.mudarStatus(cobranca!.id, 'REFUNDED')
    const aviso = await avisoDoEvento(d1, 'transparent.refunded', cobranca!.id, agora + DIA_MS)
    await processarAvisoDoCartao(
      { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() },
      aviso,
      agora + DIA_MS,
    )
    expect(await alertasDaContestacao(d1, cobranca!.id, agora + DIA_MS)).toEqual([])
  })

  it('estorno pelo provedor remove a conexão no WhatsMiau na hora, sem esperar os 7 dias', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, assinatura } = await assinante(d1, api, agora)
    const conexao = await repositorioDeConexoes(
      d1,
      contaId,
      vendedorPrincipalDa(contaId),
    ).registrar({ instancia: `pj-closer-${contaId}` }, agora)
    const [cobranca] = cobrancaDa(api, assinatura.id)
    api.mudarStatus(cobranca!.id, 'REFUNDED')
    const whatsapp = new WhatsAppSimulado()
    const deps = { d1, api: () => api, whatsapp: () => whatsapp }

    const aviso = await avisoGravado(d1, `log_${crypto.randomUUID()}`, cobranca!.id, agora + DIA_MS)
    expect(await processarAvisoDoCartao(deps, aviso, agora + DIA_MS)).toBe('estornado')
    expect(whatsapp.removidas).toEqual([conexao.instancia])
    expect(
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).toBeNull()

    // Outro aviso do mesmo estorno não chama o provedor de novo.
    const outro = await avisoGravado(d1, `log_${crypto.randomUUID()}`, cobranca!.id, agora + DIA_MS)
    await processarAvisoDoCartao(deps, outro, agora + DIA_MS + 1)
    expect(whatsapp.removidas).toHaveLength(1)
  })

  it('a rotina remove na hora a conexão de conta estornada que ficou viva', async () => {
    const { d1, api, whatsapp, rotina } = cenario()
    const agora = Date.now()
    const { contaId, repo } = await assinante(d1, api, agora)
    const conexao = await repositorioDeConexoes(
      d1,
      contaId,
      vendedorPrincipalDa(contaId),
    ).registrar({ instancia: `pj-closer-${contaId}` }, agora)
    // Estorno registrado sem remover a conexão (o WhatsMiau falhou no reembolso pelo painel).
    const [pagamento] = await repo.historico()
    await repo.registrarEstorno({
      provedor: pagamento!.provedor,
      idNoProvedor: pagamento!.idNoProvedor!,
      agora: agora + DIA_MS,
    })

    await rotina(agora + DIA_MS + 60 * MINUTO_MS)
    expect(whatsapp.removidas).toEqual([conexao.instancia])
    expect(
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).toBeNull()
  })

  it('encerramento natural (sem estorno) mantém os 7 dias de carência', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo } = await assinante(d1, api, agora)
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).registrar(
      { instancia: `pj-closer-${contaId}` },
      agora,
    )
    // Sem pagar a renovação: vence e encerra sozinha. Em qualquer ponto da carência (inclusive já
    // encerrada), sem estorno a conexão não sai por aqui.
    const periodoAte = (await repo.obter())!.periodoAte!
    const vencida = periodoAte + 6 * DIA_MS
    expect(['vencida_leitura', 'encerrada', 'em_tentativa']).toContain(
      (await repo.resumo(vencida)).situacao,
    )

    const whatsapp = new WhatsAppSimulado()
    expect(await removerConexaoDaContaEncerrada(d1, contaId, () => whatsapp, vencida)).toBe(false)
    expect(whatsapp.removidas).toHaveLength(0)
    expect(
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).not.toBeNull()
  })

  it('estornada com trial que ainda segura a conexão: não remove', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo } = await assinante(d1, api, agora)
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).registrar(
      { instancia: `pj-closer-${contaId}` },
      agora,
    )
    const [pagamento] = await repo.historico()
    await repo.registrarEstorno({
      provedor: pagamento!.provedor,
      idNoProvedor: pagamento!.idNoProvedor!,
      agora: agora + DIA_MS,
    })
    // Trial ainda em curso no momento da remoção: a conexão fica.
    await daConta(d1, contaId).atualizar(contas, { trialAte: agora + 2 * DIA_MS })

    const whatsapp = new WhatsAppSimulado()
    expect(await removerConexaoDaContaEncerrada(d1, contaId, () => whatsapp, agora + DIA_MS)).toBe(
      false,
    )
    expect(whatsapp.removidas).toHaveLength(0)
  })

  it('estorno com o WhatsMiau fora: a conexão continua viva e o aviso volta para a fila', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, assinatura } = await assinante(d1, api, agora)
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).registrar(
      { instancia: `pj-closer-${contaId}` },
      agora,
    )
    const [cobranca] = cobrancaDa(api, assinatura.id)
    api.mudarStatus(cobranca!.id, 'REFUNDED')
    const fora = {
      removerConexao: async () => {
        throw new Error('WhatsMiau fora')
      },
    }

    const aviso = await avisoGravado(d1, `log_${crypto.randomUUID()}`, cobranca!.id, agora + DIA_MS)
    await expect(
      processarAvisoDoCartao({ d1, api: () => api, whatsapp: () => fora }, aviso, agora + DIA_MS),
    ).rejects.toThrow('WhatsMiau fora')
    expect(
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).not.toBeNull()

    // Na nova entrega, com o provedor de volta, a conexão sai.
    const whatsapp = new WhatsAppSimulado()
    const relido = (await repositorioDeAvisos(d1).obter(aviso.id))!
    await processarAvisoDoCartao(
      { d1, api: () => api, whatsapp: () => whatsapp },
      relido,
      agora + DIA_MS + 60_000,
    )
    expect(whatsapp.removidas).toHaveLength(1)
    expect(
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).toBeNull()
  })

  it('erro ao consultar o provedor devolve o aviso para a fila', async () => {
    const { d1 } = cenario()
    const aviso = await avisoGravado(
      d1,
      `log_${crypto.randomUUID()}`,
      'card_inexistente',
      Date.now(),
    )
    const api = new AbacatePaySimulada()
    await expect(
      processarAvisoDoCartao(
        { d1, api: () => api, whatsapp: () => new WhatsAppSimulado() },
        aviso,
        Date.now(),
      ),
    ).rejects.toThrow()
    expect((await repositorioDeAvisos(d1).obter(aviso.id))!.estado).toBe('falhou')
  })
})

describe('conciliação de cobrança sem resposta', () => {
  it('acha a cobrança pela chave na listagem, aplica e guarda o cartão', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.obter())!.idNoProvedor).toBeNull()

    // Ainda dentro da espera: não mexe.
    await conciliarPendentes({ d1, api }, agora + MINUTO_MS)
    expect((await repo.resumo(agora + MINUTO_MS)).situacao).toBe('aguardando_pagamento')

    await conciliarPendentes({ d1, api }, agora + 3 * MINUTO_MS)
    const assinatura = (await repo.obter())!
    expect(assinatura.estado).toBe('ativa')
    expect(api.cartoes.has(assinatura.idNoProvedor!)).toBe(true)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(1)
  })

  it('sem cobrança no provedor depois do prazo: registra como falha', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'fora_do_ar' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    await conciliarPendentes({ d1, api }, agora + 11 * MINUTO_MS)
    const [pagamento] = await repositorioDeAssinaturas(d1, contaId).historico()
    expect(pagamento!.estado).toBe('falhou')
  })

  it('mais de 100 cobranças de outros sistemas na conta: acha a do PJ Closer fora da primeira página', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    // A conta da AbacatePay é compartilhada: 150 cobranças de outros sistemas chegam depois.
    api.criarCobrancasDeOutrosSistemas(150)

    await conciliarPendentes({ d1, api }, agora + 11 * MINUTO_MS)

    const repo = repositorioDeAssinaturas(d1, contaId)
    const assinatura = (await repo.obter())!
    expect(assinatura.estado).toBe('ativa')
    expect((await repo.historico()).map((p) => p.estado)).toEqual(['pago'])
    expect(api.listagens.length).toBeGreaterThanOrEqual(2)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(1)
  })

  it('listagem incompleta (rate limit no meio): não registra falha de cobrança que pode ter saído', async () => {
    const { d1, api } = cenario()
    const contaId = await criarContaDeTeste(d1, 'cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'fora_do_ar' })
    expect((await assinar(d1, api, contaId, agora)).resultado).toBe('processando')
    api.criarCobrancasDeOutrosSistemas(150)
    api.falharListagemNaPagina = api.listagens.length + 1

    await conciliarPendentes({ d1, api }, agora + 11 * MINUTO_MS)
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.historico()).map((p) => p.estado)).toEqual(['pendente'])

    // Na rodada seguinte a listagem completa: aí sim a ausência prova que não saiu.
    api.falharListagemNaPagina = null
    await conciliarPendentes({ d1, api }, agora + 12 * MINUTO_MS)
    expect((await repo.historico()).map((p) => p.estado)).toEqual(['falhou'])
  })
})

describe('recorrência pela rotina', () => {
  it('renova no fim do período com o cartão guardado, sem o cliente presente', async () => {
    const { d1, api, rotina } = cenario()
    const agora = Date.now()
    const { repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)

    await rotina(vencimento - MINUTO_MS)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(1)

    await rotina(vencimento)
    const pedidos = pedidosDa(api, assinatura.id)
    expect(pedidos).toHaveLength(2)
    expect(pedidos[1]!.cardToken).toBe(assinatura.idNoProvedor)
    expect(pedidos[1]!.token).toBeUndefined()
    expect(pedidos[1]!.valorCentavos).toBe(PRECO)
    expect(pedidos[1]!.pagador.taxId).toBe('52998224725')
    const renovada = (await repo.obter())!
    expect(renovada.estado).toBe('ativa')
    expect(renovada.periodoAte).toBe(somarUmMes(vencimento))
  })

  it('renovação no cartão nunca cobra acima do preço vigente: R$ 147 gravado cobra R$ 97', async () => {
    const { d1, api, rotina } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    expect(pedidosDa(api, assinatura.id)[0]!.valorCentavos).toBe(9_700)
    // R$ 147 gravado na assinatura (como ficou em produção depois de cancelar ou estornar).
    await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: 14_700 })
    const vencimento = somarUmMes(agora)

    await rotina(vencimento)
    const pedidos = pedidosDa(api, assinatura.id)
    expect(pedidos).toHaveLength(2)
    expect(pedidos[1]!.valorCentavos).toBe(9_700)
    expect((await repo.obter())!).toMatchObject({ estado: 'ativa', precoCentavos: 9_700 })
  })

  it('rodar a rotina duas vezes (inclusive ao mesmo tempo) não cobra em dobro', async () => {
    const { d1, api, rotina } = cenario()
    const agora = Date.now()
    const { contaId, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)
    api.padrao = { tipo: 'pendente' } // resultado chega depois: a assinatura fica sem cobrança devida

    await Promise.all([
      cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento),
      cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento + 1),
    ])
    await rotina(vencimento + 2)
    await rotina(vencimento + 3)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(2) // adesão + uma renovação
  })

  it('falha: novas tentativas nos dias 1, 3 e 5; a última recusa vence; conexão sai em 7 dias', async () => {
    const { d1, api, whatsapp, rotina } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const conexao = await repositorioDeConexoes(
      d1,
      contaId,
      vendedorPrincipalDa(contaId),
    ).registrar({ instancia: `pj-closer-${contaId}` }, agora)
    const vencimento = somarUmMes(agora)

    api.padrao = { tipo: 'recusar' }
    await rotina(vencimento)
    let atual = (await repo.obter())!
    expect(atual.estado).toBe('em_tentativa')
    expect(atual.novaTentativaEm).toBe(vencimento + DIA_MS)
    expect(atual.proximaCobrancaEm).toBe(vencimento + DIA_MS)

    // Antes de um dia: nada.
    await rotina(vencimento + 12 * 60 * MINUTO_MS)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(2)

    await rotina(vencimento + DIA_MS)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(3)
    expect((await repo.obter())!).toMatchObject({
      estado: 'em_tentativa',
      proximaCobrancaEm: vencimento + 3 * DIA_MS,
    })
    await rotina(vencimento + 3 * DIA_MS)
    await rotina(vencimento + 5 * DIA_MS)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(5)
    atual = (await repo.obter())!
    expect(atual.estado).toBe('vencida_leitura')
    const vencidaEm = atual.vencidaEm!

    // 3 dias de leitura e depois encerrada; a conexão fica até 7 dias do vencimento.
    await rotina(vencidaEm + 4 * DIA_MS)
    expect((await repo.obter())!.estado).toBe('encerrada')
    expect(whatsapp.removidas).not.toContain(conexao.instancia)

    await rotina(vencidaEm + 7 * DIA_MS)
    expect(whatsapp.removidas).toContain(conexao.instancia)
    expect(
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).toBeNull()

    // Rodar de novo não tenta remover outra vez.
    await rotina(vencidaEm + 7 * DIA_MS + 60 * MINUTO_MS)
    expect(whatsapp.removidas.filter((i) => i === conexao.instancia)).toHaveLength(1)
    expect(pedidosDa(api, assinatura.id)).toHaveLength(5)

    // O aviso de acesso encerrado entra na fila de e-mails uma vez só, na remoção da conexão.
    const encerrados = (await repositorioDeEmails(d1, contaId).listar()).filter(
      (email) => email.tipo === 'acesso_encerrado',
    )
    expect(encerrados).toHaveLength(1)
    expect(encerrados[0].chave).toBe(`acesso_encerrado:${conexao.id}`)
    expect(await motivoParaDescartar(d1, encerrados[0], vencidaEm + 8 * DIA_MS)).toBeNull()
  })

  it('nova tentativa aprovada mantém o dia de cobrança', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)
    const devida = { contaId, assinaturaId: assinatura.id }
    // Direto pelo cobrador: a rotina também cobraria as contas dos outros testes.
    api.proximas.push({ tipo: 'recusar' }, { tipo: 'recusar' })
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento)).toBe('recusado')
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + 1000)).toBe('em_andamento')
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + DIA_MS)).toBe('recusado')
    // A tentativa do dia 3 passa: o período emenda no anterior.
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + 3 * DIA_MS)).toBe('pago')
    const atual = (await repo.obter())!
    expect(atual.estado).toBe('ativa')
    expect(atual.periodoAte).toBe(somarUmMes(vencimento))
  })

  it('pagar agora em nova tentativa: cobra o cartão guardado e mantém o dia de cobrança', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)
    const devida = { contaId, assinaturaId: assinatura.id }
    // Em dia, não há o que pagar.
    expect(await renovacaoEmAberto(d1, contaId, agora + DIA_MS)).toEqual({ resultado: 'em_dia' })
    api.proximas.push({ tipo: 'recusar' })
    await cobrarRenovacao({ d1, api }, devida, vencimento)
    const depois = vencimento + 6 * 60 * MINUTO_MS
    expect(await renovacaoEmAberto(d1, contaId, depois)).toEqual({
      resultado: 'pode',
      valorCentavos: PRECO,
      ciclo: 'mensal',
      temCartao: true,
      novaTentativaEm: vencimento + DIA_MS,
    })
    expect(
      await pagarRenovacaoNoCartao({ d1, api }, { contaId, valorTokenizado: PRECO, agora: depois }),
    ).toEqual({ resultado: 'pago' })
    expect(await repo.obter()).toMatchObject({
      estado: 'ativa',
      periodoAte: somarUmMes(vencimento),
      novaTentativaEm: null,
    })
    // A tentativa automática que estava marcada não cobra de novo.
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + DIA_MS)).toBe('em_andamento')
    expect(pedidosDa(api, assinatura.id)).toHaveLength(3)
    expect(await pagarRenovacaoNoCartao({ d1, api }, { contaId, agora: depois + 1000 })).toEqual({
      resultado: 'em_dia',
    })
  })

  it('recusa do pagar agora não gasta as novas tentativas automáticas', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)
    const devida = { contaId, assinaturaId: assinatura.id }
    api.padrao = { tipo: 'recusar' }
    await cobrarRenovacao({ d1, api }, devida, vencimento)
    // Duas recusas da própria pessoa: com o cartão guardado e com outro cartão.
    const t1 = vencimento + 60 * MINUTO_MS
    expect((await pagarRenovacaoNoCartao({ d1, api }, { contaId, agora: t1 })).resultado).toBe(
      'recusado',
    )
    expect(
      (
        await pagarRenovacaoNoCartao(
          { d1, api },
          { contaId, ...OUTRO_CARTAO, consentimento: true, agora: t1 + 5 * MINUTO_MS },
        )
      ).resultado,
    ).toBe('recusado')
    // Nada mudou: mesma data marcada, e a cobrança voltou a ficar devida nela.
    expect(await repo.obter()).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: vencimento + DIA_MS,
      proximaCobrancaEm: vencimento + DIA_MS,
      idNoProvedor: assinatura.idNoProvedor,
    })
    // As três automáticas continuam: só a recusa do dia 5 vence.
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + DIA_MS)).toBe('recusado')
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + 3 * DIA_MS)).toBe('recusado')
    expect((await repo.obter())!.estado).toBe('em_tentativa')
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + 5 * DIA_MS)).toBe('recusado')
    expect((await repo.obter())!.estado).toBe('vencida_leitura')
    expect(await renovacaoEmAberto(d1, contaId, vencimento + 5 * DIA_MS)).toEqual({
      resultado: 'indisponivel',
    })
  })

  it('pagar agora sem resposta do provedor: o motor não cobra por cima', async () => {
    const { d1, api } = cenario()
    // A simulada data as cobranças pelo relógio real: o clique precisa ficar no passado.
    const agora = Date.now() - 35 * DIA_MS
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)
    const devida = { contaId, assinaturaId: assinatura.id }
    api.proximas.push({ tipo: 'recusar' })
    await cobrarRenovacao({ d1, api }, devida, vencimento)
    // A pessoa paga um instante antes da tentativa automática e a resposta se perde.
    const clique = vencimento + DIA_MS - MINUTO_MS
    api.proximas.push({ tipo: 'perder_resposta' })
    expect(await pagarRenovacaoNoCartao({ d1, api }, { contaId, agora: clique })).toEqual({
      resultado: 'processando',
    })
    const pedidos = pedidosDa(api, assinatura.id).length
    expect(await cobrarRenovacao({ d1, api }, devida, vencimento + DIA_MS)).toBe('em_andamento')
    // Outro clique dentro de 2 minutos também não cobra.
    expect(
      (await pagarRenovacaoNoCartao({ d1, api }, { contaId, agora: clique + 30_000 })).resultado,
    ).toBe('em_andamento')
    expect(pedidosDa(api, assinatura.id)).toHaveLength(pedidos)
    // A cobrança perdida tinha sido aprovada: o clique seguinte acha e aplica, sem cobrar de novo.
    expect(
      await pagarRenovacaoNoCartao({ d1, api }, { contaId, agora: clique + 3 * MINUTO_MS }),
    ).toEqual({ resultado: 'pago' })
    expect(pedidosDa(api, assinatura.id)).toHaveLength(pedidos)
    expect((await repo.obter())!.periodoAte).toBe(somarUmMes(vencimento))
  })

  it('outro cartão aprovado passa a ser o cartão da assinatura', async () => {
    const { d1, api } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    const vencimento = somarUmMes(agora)
    api.proximas.push({ tipo: 'recusar' })
    await cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento)
    const t = vencimento + 60 * MINUTO_MS
    expect(
      (
        await pagarRenovacaoNoCartao(
          { d1, api },
          { contaId, ...OUTRO_CARTAO, token: 'x', agora: t },
        )
      ).resultado,
    ).toBe('invalido')
    expect(
      (
        await pagarRenovacaoNoCartao(
          { d1, api },
          { contaId, ...OUTRO_CARTAO, consentimento: false, agora: t },
        )
      ).resultado,
    ).toBe('invalido')
    expect(
      await pagarRenovacaoNoCartao(
        { d1, api },
        { contaId, ...OUTRO_CARTAO, consentimento: true, valorTokenizado: PRECO, agora: t },
      ),
    ).toEqual({ resultado: 'pago' })
    const atual = (await repo.obter())!
    expect(atual.estado).toBe('ativa')
    const paga = cobrancaDa(api, assinatura.id).at(-1)!
    expect(atual.idNoProvedor).toBe(paga.cardToken)
    // O cadastro do titular do cartão novo também passa a valer.
    expect(atual.idDoClienteNoProvedor).not.toBe(assinatura.idDoClienteNoProvedor)
  })

  it('cancelada: apaga o cartão guardado e não cobra mais', async () => {
    const { d1, api, rotina } = cenario()
    const agora = Date.now()
    const { contaId, repo, assinatura } = await assinante(d1, api, agora)
    await repo.registrarCancelamento({ agora: agora + DIA_MS, pedidoPeloUsuario: true })
    expect(await cancelarRecorrenciaNoCartao(d1, contaId, agora + DIA_MS)).toEqual({
      cancelada: true,
    })
    expect(await cancelarRecorrenciaNoCartao(d1, contaId, agora + DIA_MS)).toEqual({
      cancelada: false,
    })
    expect((await repo.obter())!.idNoProvedor).toBeNull()
    await rotina(somarUmMes(agora))
    expect(pedidosDa(api, assinatura.id)).toHaveLength(1)
    expect((await repo.obter())!.estado).toBe('vencida_leitura')
  })

  it('sem a chave da AbacatePay a rotina ainda aplica os prazos e acusa o erro', async () => {
    const d1 = bancoDeTeste()
    await expect(
      rotinaDeCobranca(
        {
          d1,
          api: () => {
            throw new Error('ABACATEPAY_API_KEY não está configurada')
          },
          whatsapp: () => new WhatsAppSimulado() as unknown as ProvedorWhatsApp,
        },
        Date.now(),
      ).then((r) => r.erros),
    ).resolves.toEqual([expect.stringContaining('abacatepay')])
  })

  it('no dev, sem cartão por decisão, a falta da chave não vira erro; outra falha da API continua erro', async () => {
    const d1 = bancoDeTeste()
    const whatsapp = () => new WhatsAppSimulado() as unknown as ProvedorWhatsApp
    const semChave = () => {
      throw new AbacatePayNaoConfigurada('ABACATEPAY_API_KEY')
    }
    const semCartao = await rotinaDeCobranca(
      { d1, api: semChave, whatsapp, semCartao: true },
      Date.now(),
    )
    expect(semCartao.erros).toEqual([])
    const producao = await rotinaDeCobranca({ d1, api: semChave, whatsapp }, Date.now())
    expect(producao.erros).toEqual([expect.stringContaining('ABACATEPAY_API_KEY')])
    const outraFalha = await rotinaDeCobranca(
      {
        d1,
        api: () => {
          throw new Error('chave inválida')
        },
        whatsapp,
        semCartao: true,
      },
      Date.now(),
    )
    expect(outraFalha.erros).toEqual([expect.stringContaining('chave inválida')])
  })
})

interface DadosDeA {
  api: AbacatePaySimulada
  assinaturaId: string
  chave: string
  cobranca: CobrancaNoCartao
}

testarIsolamento<DadosDeA>('pagamento no cartão', {
  async semear(d1, contaA) {
    const api = new AbacatePaySimulada()
    expect(await assinar(d1, api, contaA, Date.now())).toEqual({ resultado: 'pago' })
    const assinatura = (await repositorioDeAssinaturas(d1, contaA).obter())!
    const [cobranca] = cobrancaDa(api, assinatura.id)
    return {
      api,
      assinaturaId: assinatura.id,
      chave: cobranca!.metadata![CAMPO_DA_CHAVE]!,
      cobranca: cobranca!,
    }
  },
  tentativas: {
    'cancelar o cartão de A': async (d1, contaB) =>
      (await cancelarRecorrenciaNoCartao(d1, contaB, Date.now())).cancelada,
    'cobrar a renovação de A': async (d1, contaB, a) => {
      const antes = a.api.pedidosDeCobranca.length
      await cobrarRenovacao(
        { d1, api: a.api },
        { contaId: contaB, assinaturaId: a.assinaturaId },
        somarUmMes(Date.now()),
      )
      return a.api.pedidosDeCobranca.length - antes
    },
    'estornar o pagamento de A': async (d1, contaB, a) => {
      await aplicarCobranca(d1, contaB, a.chave, { ...a.cobranca, status: 'REFUNDED' }, Date.now())
      return repositorioDeAssinaturas(d1, contaB).historico()
    },
    'confirmar a cobrança de A na própria conta': async (d1, contaB, a) => {
      await aplicarCobranca(d1, contaB, a.chave, { ...a.cobranca, status: 'APPROVED' }, Date.now())
      return repositorioDeAssinaturas(d1, contaB).obter()
    },
  },
})
