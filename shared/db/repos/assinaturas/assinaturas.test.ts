import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../../../contratos/tempo'
import {
  APAGAMENTO_DEPOIS_DO_PERIODO_MS,
  MARGEM_DA_NOVA_TENTATIVA_MS,
  PRECO_ANUAL_CENTAVOS,
  somarUmAno,
} from '../../../assinatura'
import type { IdConta } from '../../../contratos/conta'
import { daConta, entreContas, global } from '../../dono'
import {
  acoesAdministrativas,
  assinaturas,
  configuracoes,
  conexoes,
  contas,
  pagamentos,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  aplicarPrazos,
  cobrancasDevidas,
  conexoesParaRemover,
  contaDaAssinaturaNoProvedor,
  contaDoPagamentoNoProvedor,
  repositorioDeAssinaturas,
  assinantesPagantes,
  saidasDoPeriodo,
} from './assinaturas'
import { repositorioDeEmails } from '../emails/emails'
import { chaveDoPlanoAnual, mudarChaveDoPlanoAnual } from './plano-anual'
import { chaveDosPlanos, planoDaConta } from './planos'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

let cobranca = 0
function idCobranca(): string {
  cobranca += 1
  return `cobranca-${cobranca}-${crypto.randomUUID().slice(0, 8)}`
}

/** Conta com assinatura paga em `agora` (cartão, preço cheio). Devolve a cobrança usada. */
async function contaAssinante(agora: number) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'assinante')
  const repo = repositorioDeAssinaturas(d1, contaId)
  const reserva = await repo.reservarVaga({ meio: 'cartao', agora })
  expect(reserva.resultado).toBe('reservada')
  const idNoProvedor = idCobranca()
  const aberta = await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
  const pago = await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: agora,
    agora,
  })
  expect(pago.resultado).toBe('aplicado')
  return { d1, contaId, repo, idNoProvedor }
}

describe('reserva de vaga', () => {
  it('reserva, devolve a mesma reserva no segundo clique e troca o meio', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeAssinaturas(d1, contaId)
    const agora = Date.now()

    const primeira = await repo.reservarVaga({ meio: 'cartao', agora })
    expect(primeira.resultado).toBe('reservada')
    const segunda = await repo.reservarVaga({ meio: 'pix_automatico', agora: agora + 1 })
    expect(segunda.resultado).toBe('reservada')
    if (primeira.resultado !== 'reservada' || segunda.resultado !== 'reservada') return
    expect(segunda.assinatura.id).toBe(primeira.assinatura.id)
    expect(segunda.assinatura.meio).toBe('pix_automatico')
    expect((await repo.resumo(agora)).situacao).toBe('aguardando_pagamento')
  })

  it('a conta do fundador é isenta: não reserva e pode tudo', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    await daConta(d1, contaId).atualizar(contas, { papel: 'fundador' })
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect(await repo.reservarVaga({ meio: 'cartao', agora: Date.now() })).toEqual({
      resultado: 'isenta',
    })
    const resumo = await repo.resumo(Date.now())
    expect(resumo.situacao).toBe('isenta')
    expect(resumo.permissoes.podeIniciarEnvios).toBe(true)
    expect(await repo.obter()).toBeNull()
  })

  it('quem já assina não reserva outra vaga', async () => {
    const { repo } = await contaAssinante(Date.now())
    const r = await repo.reservarVaga({ meio: 'cartao', agora: Date.now() })
    expect(r.resultado).toBe('ja_assinante')
  })

  it('a reserva não trava por capacidade e reserva não paga não conta como pagante', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const antes = await assinantesPagantes(d1)
    const contasNovas = await Promise.all(
      Array.from({ length: 3 }, () => criarContaDeTeste(d1, 'sem-limite')),
    )
    const resultados = await Promise.all(
      contasNovas.map((contaId) =>
        repositorioDeAssinaturas(d1, contaId).reservarVaga({ meio: 'cartao', agora }),
      ),
    )
    expect(resultados.map((r) => r.resultado)).toEqual(['reservada', 'reservada', 'reservada'])
    expect(await assinantesPagantes(d1)).toEqual(antes)
  })

  it('pagante conta no número de pagantes e no MRR; a conta do fundador não', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const antes = await assinantesPagantes(d1)
    const dono = await criarContaDeTeste(d1, 'dono-mrr')
    await daConta(d1, dono).atualizar(contas, { papel: 'fundador' })
    await contaAssinante(agora)
    const depois = await assinantesPagantes(d1)
    expect(depois.quantidade).toBe(antes.quantidade + 1)
    expect(depois.mrrCentavos).toBe(antes.mrrCentavos + 9_700)
  })

  it('cancelada no período pago sai dos pagantes e do MRR e entra nas saídas pelo valor que pagava', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const antes = await assinantesPagantes(d1)
    const saidasAntes = await saidasDoPeriodo(d1, agora)
    const { repo } = await contaAssinante(agora)
    const pagando = await assinantesPagantes(d1)
    expect(pagando.mrrCentavos).toBe(antes.mrrCentavos + 9_700)
    // Preço único desde 29/11/2026: assinatura nova não leva a marca de fundador.
    expect(pagando.deFundador).toBe(antes.deFundador)

    await repo.registrarCancelamento({ agora: agora + 1, pedidoPeloUsuario: true })
    // O cancelamento grava o preço único, mas o acesso segue até o fim do período.
    const cancelada = (await repo.obter())!
    expect(cancelada).toMatchObject({ estado: 'ativa', precoCentavos: 9_700 })
    const depois = await assinantesPagantes(d1)
    expect(depois).toEqual(antes)
    expect(await saidasDoPeriodo(d1, agora)).toEqual({
      quantidade: saidasAntes.quantidade + 1,
      valorCentavos: saidasAntes.valorCentavos + 9_700,
    })
  })

  it('reembolso sem passar pela tela de cancelamento também é saída, pelo valor devolvido', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const { repo, idNoProvedor } = await contaAssinante(agora)
    const antes = await saidasDoPeriodo(d1, agora)
    await repo.registrarEstorno({ provedor: 'abacatepay', idNoProvedor, agora: agora + 1 })
    expect(await saidasDoPeriodo(d1, agora)).toEqual({
      quantidade: antes.quantidade + 1,
      valorCentavos: antes.valorCentavos + 9_700,
    })
  })

  it('reserva nunca paga e cancelada não é saída', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const antes = await saidasDoPeriodo(d1, agora)
    const contaId = await criarContaDeTeste(d1, 'reserva-saida')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora })
    await repo.registrarCancelamento({ agora: agora + 1, pedidoPeloUsuario: true })
    expect(await saidasDoPeriodo(d1, agora)).toEqual(antes)
  })

  it('todo mundo assina pelo preço único, sem marca de fundador (preço único desde 29/11/2026)', async () => {
    const agora = Date.now()
    const primeira = await contaAssinante(agora)
    expect(await primeira.repo.obter()).toMatchObject({ fundador: false, precoCentavos: 9_700 })
    const segunda = await contaAssinante(agora)
    expect(await segunda.repo.obter()).toMatchObject({ fundador: false, precoCentavos: 9_700 })
  })

  it('a reserva aberta antes do preço único, a R$ 147, passa a R$ 97 ao reservar de novo', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const contaId = await criarContaDeTeste(d1, 'reserva-antiga')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora })
    // Simula a reserva gravada com o preço cheio antigo (antes do deploy).
    await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: 14_700 })
    expect(await repo.reservarVaga({ meio: 'cartao', agora: agora + 1 })).toMatchObject({
      resultado: 'reservada',
      assinatura: { precoCentavos: 9_700, fundador: false },
    })
  })

  it('nenhuma assinatura cobra acima do preço vigente: R$ 147 gravado aparece e cobra R$ 97', async () => {
    const agora = Date.now()
    const antiga = await contaAssinante(agora)
    // Gravado por `cancelar`/`estornar`/`avancarNoTempo` antes do preço único (há 30 em produção).
    await daConta(antiga.d1, antiga.contaId).atualizar(assinaturas, {
      precoCentavos: 14_700,
      fundador: true,
    })
    expect((await antiga.repo.resumo(agora + 1)).assinatura).toMatchObject({ precoCentavos: 9_700 })
    expect(await antiga.repo.obter()).toMatchObject({ fundador: true, precoCentavos: 9_700 })
    // O banco não é alterado pela leitura: o teto é só no código.
    expect((await daConta(antiga.d1, antiga.contaId).primeiro(assinaturas))?.precoCentavos).toBe(
      14_700,
    )
  })

  it.each([
    [14_700, 9_700],
    [5_880, 5_880],
  ])(
    'reativação de vencida com %i gravado sai a %i (nunca acima do preço vigente)',
    async (gravado, esperado) => {
      const agora = Date.now()
      const c = await contaAssinante(agora)
      // Vencida há pouco, pagando o preço gravado (o último pagamento foi desse valor).
      await daConta(c.d1, c.contaId).atualizar(assinaturas, {
        estado: 'vencida_leitura',
        periodoAte: agora,
        vencidaEm: agora,
        proximaCobrancaEm: null,
        novaTentativaEm: null,
        precoCentavos: gravado,
      })
      await daConta(c.d1, c.contaId).atualizar(pagamentos, {
        valorCentavos: Math.min(gravado, 9_700),
      })
      const r = await c.repo.reservarVaga({ meio: 'cartao', agora: agora + 1 })
      expect(r).toMatchObject({ resultado: 'reativar', assinatura: { precoCentavos: esperado } })
      const aberta = await c.repo.registrarCobrancaCriada({
        provedor: 'abacatepay',
        idNoProvedor: idCobranca(),
        agora: agora + 2,
      })
      expect(aberta?.valorCentavos).toBe(esperado)
    },
  )
})

/**
 * Assinante que pagou `valor` (o primeiro pagamento foi desse valor e o preço gravado é ele). Como
 * quem entrou na Black Friday (R$ 58,80 ou R$ 44,10) ou com a recuperação (R$ 77,60).
 */
async function assinantePorValor(agora: number, valor: number) {
  const c = await contaAssinante(agora)
  await daConta(c.d1, c.contaId).atualizar(assinaturas, { precoCentavos: valor })
  await daConta(c.d1, c.contaId).atualizar(pagamentos, { valorCentavos: valor })
  return c
}

describe('preço de quem já pagou (regra do fundador, 30/11/2026)', () => {
  it('a renovação mantém o preço que pagava', async () => {
    const inicio = Date.now() - 31 * DIA_MS
    const c = await assinantePorValor(inicio, 4_410)
    const vence = (await c.repo.obter())!.periodoAte!
    const id = idCobranca()
    const aberta = await c.repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: id,
      agora: vence,
    })
    expect(aberta?.valorCentavos).toBe(4_410)
    const pago = await c.repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor: id,
      valorCentavos: 4_410,
      pagoEm: vence,
      agora: vence,
    })
    expect(pago.resultado).toBe('aplicado')
    expect(await c.repo.obter()).toMatchObject({ estado: 'ativa', precoCentavos: 4_410 })
  })

  it('cancelar e voltar (vencida) mantém o último valor pago', async () => {
    const inicio = Date.now() - 40 * DIA_MS
    const c = await assinantePorValor(inicio, 7_760)
    const vence = (await c.repo.obter())!.periodoAte!
    await c.repo.registrarCancelamento({ agora: vence - DIA_MS, pedidoPeloUsuario: true })
    // Cancelar não mexe no preço gravado.
    expect((await daConta(c.d1, c.contaId).primeiro(assinaturas))?.precoCentavos).toBe(7_760)
    const depois = vence + DIA_MS
    expect(await c.repo.reservarVaga({ meio: 'cartao', agora: depois })).toMatchObject({
      resultado: 'reativar',
      assinatura: { precoCentavos: 7_760 },
    })
    const aberta = await c.repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: idCobranca(),
      agora: depois,
    })
    expect(aberta?.valorCentavos).toBe(7_760)
  })

  it('encerrada (sem a conexão) e voltar assina de novo pelo último valor pago', async () => {
    const inicio = Date.now() - 80 * DIA_MS
    const c = await assinantePorValor(inicio, 5_880)
    const vence = (await c.repo.obter())!.periodoAte!
    await c.repo.registrarCancelamento({ agora: vence - DIA_MS, pedidoPeloUsuario: true })
    const muitoDepois = vence + 20 * DIA_MS
    await aplicarPrazos(c.d1, muitoDepois)
    expect(await daConta(c.d1, c.contaId).primeiro(assinaturas)).toMatchObject({
      estado: 'encerrada',
      precoCentavos: 5_880,
    })
    const r = await c.repo.reservarVaga({ meio: 'pix_automatico', agora: muitoDepois })
    expect(r).toMatchObject({ resultado: 'reservada', assinatura: { precoCentavos: 5_880 } })
  })

  it('o preço gravado pelo código antigo não vale: volta pelo que pagou de fato', async () => {
    const inicio = Date.now() - 40 * DIA_MS
    const c = await assinantePorValor(inicio, 5_880)
    const vence = (await c.repo.obter())!.periodoAte!
    await c.repo.registrarCancelamento({ agora: vence - DIA_MS, pedidoPeloUsuario: true })
    // O cancelamento antigo gravava o preço cheio da época.
    await daConta(c.d1, c.contaId).atualizar(assinaturas, { precoCentavos: 9_700 })
    expect(await c.repo.reservarVaga({ meio: 'cartao', agora: vence + DIA_MS })).toMatchObject({
      resultado: 'reativar',
      assinatura: { precoCentavos: 5_880 },
    })
  })

  it('depois de um estorno, quem volta paga o preço vigente', async () => {
    const agora = Date.now()
    const c = await assinantePorValor(agora, 4_410)
    await c.repo.registrarEstorno({
      provedor: 'abacatepay',
      idNoProvedor: c.idNoProvedor,
      agora: agora + DIA_MS,
    })
    expect(await c.repo.obter()).toMatchObject({ estado: 'encerrada', precoCentavos: 9_700 })
    expect(await c.repo.precoDeVolta()).toBeNull()
    expect(await c.repo.reservarVaga({ meio: 'cartao', agora: agora + 2 * DIA_MS })).toMatchObject({
      resultado: 'reativar',
      assinatura: { precoCentavos: 9_700 },
    })
  })
})

describe('fatos do provedor de pagamento', () => {
  it('pagamento confirmado ativa; o mesmo aviso de novo não estende o período', async () => {
    const agora = Date.now()
    const { repo, idNoProvedor } = await contaAssinante(agora)
    const antes = await repo.obter()
    expect(antes).toMatchObject({ estado: 'ativa', iniciadaEm: agora })
    expect(antes!.periodoAte).toBeGreaterThan(agora + 27 * DIA_MS)

    const repetido = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: 9_700,
      pagoEm: agora,
      agora: agora + HORA_MS,
    })
    expect(repetido.resultado).toBe('repetido')
    expect((await repo.obter())!.periodoAte).toBe(antes!.periodoAte)
    const historico = await repo.historico()
    expect(historico).toHaveLength(1)
    expect(historico[0]).toMatchObject({ estado: 'pago', valorCentavos: 9_700 })
  })

  it('pagamento sem cobrança aberta antes (Pix) também ativa, e pago a menos não libera', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const repo = repositorioDeAssinaturas(d1, await criarContaDeTeste(d1, 'pix'))
    await repo.reservarVaga({ meio: 'pix_automatico', agora })

    const menos = await repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 100,
      pagoEm: agora,
      agora,
    })
    expect(menos.resultado).toBe('valor_divergente')
    expect((await repo.resumo(agora)).situacao).toBe('aguardando_pagamento')

    const certo = await repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 9_700,
      pagoEm: agora,
      agora,
    })
    expect(certo.resultado).toBe('aplicado')
    expect((await repo.resumo(agora)).situacao).toBe('ativa')
  })

  it('falha no cartão: a mesma falha repetida conta uma vez; novas tentativas nos dias 1, 3 e 5; a quarta recusa vence', async () => {
    const inicio = Date.now() - 40 * DIA_MS
    const { d1, contaId, repo } = await contaAssinante(inicio)
    const vence = (await repo.obter())!.periodoAte!

    const devidas = await cobrancasDevidas(d1, vence)
    expect(devidas.find((c) => c.contaId === contaId)).toMatchObject({
      tentativa: 1,
      valorCentavos: 9_700,
    })
    const primeira = idCobranca()
    await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: primeira,
      agora: vence,
    })
    expect((await cobrancasDevidas(d1, vence)).some((c) => c.contaId === contaId)).toBe(false)

    const falha = await repo.registrarFalhaDeCobranca({
      provedor: 'abacatepay',
      idNoProvedor: primeira,
      erro: 'cartão recusado',
      agora: vence,
    })
    expect(falha).toMatchObject({ resultado: 'aplicado', avisos: ['cobranca_falhou'] })
    expect(await repo.obter()).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: vence + DIA_MS,
    })
    const repetida = await repo.registrarFalhaDeCobranca({
      provedor: 'abacatepay',
      idNoProvedor: primeira,
      agora: vence + 1,
    })
    expect(repetida.resultado).toBe('repetido')

    const retentativa = (await cobrancasDevidas(d1, vence + DIA_MS)).find(
      (c) => c.contaId === contaId,
    )
    expect(retentativa?.tentativa).toBe(2)
    // Recusas dos dias 1 e 3 abrem as tentativas dos dias 3 e 5; a do dia 5 vence.
    let desfecho: Awaited<ReturnType<typeof repo.registrarFalhaDeCobranca>> | null = null
    for (const dia of [1, 3, 5]) {
      const agora = vence + dia * DIA_MS
      expect((await cobrancasDevidas(d1, agora - 1)).some((c) => c.contaId === contaId)).toBe(false)
      const cobranca = idCobranca()
      await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor: cobranca, agora })
      desfecho = await repo.registrarFalhaDeCobranca({
        provedor: 'abacatepay',
        idNoProvedor: cobranca,
        agora,
      })
      if (dia < 5) {
        expect(desfecho).toMatchObject({ resultado: 'aplicado', avisos: ['cobranca_falhou'] })
        expect(await repo.obter()).toMatchObject({
          estado: 'em_tentativa',
          novaTentativaEm: vence + (dia + 2) * DIA_MS,
        })
      }
    }
    expect(desfecho).toMatchObject({ resultado: 'aplicado', avisos: ['vencida'] })
    const resumo = await repo.resumo(vence + 5 * DIA_MS)
    expect(resumo.situacao).toBe('vencida_leitura')
    expect(resumo.permissoes).toMatchObject({ podeIniciarEnvios: false, podeLerEResponder: true })

    // T47: cada aviso entra uma vez na fila de e-mail (a falha repetida não duplica).
    const naFila = await repositorioDeEmails(d1, contaId).listar()
    expect(naFila.map((email) => email.tipo)).toEqual([
      'cobranca_falhou',
      'cobranca_falhou',
      'cobranca_falhou',
      'assinatura_vencida',
    ])
    expect(naFila[0].dados).toEqual({ novaTentativaEm: vence + DIA_MS })
  })

  it('estorno encerra; estorno repetido ou de cobrança desconhecida não muda nada', async () => {
    const agora = Date.now()
    const { repo, idNoProvedor } = await contaAssinante(agora)
    expect((await repo.resumo(agora)).garantia?.vigente).toBe(true)

    const estorno = await repo.registrarEstorno({
      provedor: 'abacatepay',
      idNoProvedor,
      agora: agora + DIA_MS,
    })
    expect(estorno).toMatchObject({ resultado: 'aplicado', avisos: ['encerrada'] })
    expect((await repo.resumo(agora + DIA_MS)).situacao).toBe('encerrada')
    expect(
      (await repo.registrarEstorno({ provedor: 'abacatepay', idNoProvedor, agora: agora + DIA_MS }))
        .resultado,
    ).toBe('repetido')
    expect(
      (
        await repo.registrarEstorno({
          provedor: 'abacatepay',
          idNoProvedor: 'nao-existe',
          agora: agora + DIA_MS,
        })
      ).resultado,
    ).toBe('pagamento_desconhecido')
    // Um aviso de pagamento atrasado do mesmo período não reativa a assinatura estornada.
    const atrasado = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: 9_700,
      pagoEm: agora,
      agora: agora + 2 * DIA_MS,
    })
    expect(atrasado.resultado).toBe('repetido')
  })

  it('vencida pode pagar direto, sem reserva, e volta a ativa', async () => {
    const inicio = Date.now() - 40 * DIA_MS
    const { repo } = await contaAssinante(inicio)
    const vence = (await repo.obter())!.periodoAte!
    await repo.registrarCancelamento({ agora: vence - DIA_MS, pedidoPeloUsuario: true })
    const depois = vence + DIA_MS
    expect(await repo.reservarVaga({ meio: 'cartao', agora: depois })).toMatchObject({
      resultado: 'reativar',
    })
    const id = idCobranca()
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: id,
      agora: depois,
    })
    expect(aberta?.valorCentavos).toBe(9_700)
    const pago = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor: id,
      valorCentavos: 9_700,
      pagoEm: depois,
      agora: depois,
    })
    expect(pago.resultado).toBe('aplicado')
    expect(await repo.obter()).toMatchObject({
      estado: 'ativa',
      canceladaEm: null,
      vencidaEm: null,
    })
  })

  it('pagamento que chega depois da reserva vencer reserva de novo, se houver vaga, e ativa', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const repo = repositorioDeAssinaturas(d1, await criarContaDeTeste(d1, 'atrasado'))
    await repo.reservarVaga({ meio: 'pix_automatico', agora })
    const depois = agora + 2 * DIA_MS
    const r = await repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 9_700,
      pagoEm: depois,
      agora: depois,
    })
    expect(r.resultado).toBe('aplicado')
    expect(await repo.obter()).toMatchObject({ estado: 'ativa', iniciadaEm: depois })
  })

  it('acha a conta pela assinatura e pela cobrança no provedor', async () => {
    const agora = Date.now()
    const { d1, contaId, repo, idNoProvedor } = await contaAssinante(agora)
    const idDoCliente = `cliente-${crypto.randomUUID()}`
    await repo.vincularProvedor({
      provedor: 'abacatepay',
      idDoClienteNoProvedor: idDoCliente,
      agora,
    })
    expect(
      await contaDaAssinaturaNoProvedor(d1, 'abacatepay', { idDoClienteNoProvedor: idDoCliente }),
    ).toBe(contaId)
    expect(
      await contaDaAssinaturaNoProvedor(d1, 'woovi', { idDoClienteNoProvedor: idDoCliente }),
    ).toBeNull()
    expect(await contaDoPagamentoNoProvedor(d1, 'abacatepay', idNoProvedor)).toBe(contaId)
  })
})

describe('rotinas de prazo', () => {
  it('grava os prazos vencidos, devolve os avisos e lista as conexões a remover', async () => {
    const inicio = Date.now() - 60 * DIA_MS
    const { d1, contaId, repo } = await contaAssinante(inicio)
    const vence = (await repo.obter())!.periodoAte!
    await daConta(d1, contaId).inserir(conexoes, {
      vendedorId: vendedorPrincipalDa(contaId),
      id: crypto.randomUUID(),
      instancia: `instancia-${contaId}`,
      criadoEm: inicio,
      atualizadoEm: inicio,
    })

    const fimDaTentativa = vence + DIA_MS + MARGEM_DA_NOVA_TENTATIVA_MS
    const mudancas = await aplicarPrazos(d1, fimDaTentativa)
    expect(mudancas.find((m) => m.contaId === contaId)).toEqual({
      contaId,
      de: 'ativa',
      para: 'vencida_leitura',
      avisos: ['vencida'],
    })
    expect((await aplicarPrazos(d1, fimDaTentativa)).some((m) => m.contaId === contaId)).toBe(false)
    // T47: o vencimento entra uma vez na fila de e-mail.
    expect((await repositorioDeEmails(d1, contaId).listar()).map((email) => email.tipo)).toEqual([
      'assinatura_vencida',
    ])

    expect(await conexoesParaRemover(d1, fimDaTentativa + 6 * DIA_MS)).not.toContain(contaId)
    const encerra = await aplicarPrazos(d1, fimDaTentativa + 7 * DIA_MS)
    expect(encerra.find((m) => m.contaId === contaId)?.para).toBe('encerrada')
    expect(await conexoesParaRemover(d1, fimDaTentativa + 7 * DIA_MS)).toContain(contaId)

    // Removida a conexão, a conta não volta à lista (nem com outra conexão antiga removida).
    await daConta(d1, contaId).atualizar(conexoes, { removidaEm: fimDaTentativa + 7 * DIA_MS })
    expect(await conexoesParaRemover(d1, fimDaTentativa + 8 * DIA_MS)).not.toContain(contaId)
  })

  it('trial que acabou sai na hora; conta sem assinatura e sem trial também', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const conectar = (contaId: IdConta) =>
      daConta(d1, contaId).inserir(conexoes, {
        vendedorId: vendedorPrincipalDa(contaId),
        id: crypto.randomUUID(),
        instancia: `instancia-${contaId}`,
        criadoEm: agora,
        atualizadoEm: agora,
      })

    // Trial encerrado (pelo prazo ou pelo painel): sem carência.
    const exTrial = await criarContaDeTeste(d1, 'ex-trial')
    await daConta(d1, exTrial).atualizar(contas, { trialAte: agora - HORA_MS })
    await conectar(exTrial)
    // Trial em curso: fica.
    const emTrial = await criarContaDeTeste(d1, 'em-trial')
    await daConta(d1, emTrial).atualizar(contas, { trialAte: agora + DIA_MS })
    await conectar(emTrial)
    // Isenção removida: a conta fica sem assinatura e sem trial.
    const exIsenta = await criarContaDeTeste(d1, 'ex-isenta')
    await conectar(exIsenta)
    // Fundador nunca sai.
    const fundador = await criarContaDeTeste(d1, 'fundador')
    await daConta(d1, fundador).atualizar(contas, { papel: 'fundador' })
    await conectar(fundador)

    const lista = await conexoesParaRemover(d1, agora)
    expect(lista).toContain(exTrial)
    expect(lista).toContain(exIsenta)
    expect(lista).not.toContain(emTrial)
    expect(lista).not.toContain(fundador)
    // A rotina confere de novo antes de remover: o ex-trial não segura mais a conexão.
    const { permissoes } = await repositorioDeAssinaturas(d1, exTrial).resumo(agora)
    expect(permissoes.manterConexao).toBe(false)
  })

  it('conta vencida que nunca conectou um número não entra na lista de remoção', async () => {
    const inicio = Date.now() - 60 * DIA_MS
    const { d1, contaId, repo } = await contaAssinante(inicio)
    const vence = (await repo.obter())!.periodoAte!
    await aplicarPrazos(d1, vence + 30 * DIA_MS)
    expect(await conexoesParaRemover(d1, vence + 30 * DIA_MS)).not.toContain(contaId)
  })
})

describe('estado pendente', () => {
  it('a reserva nova grava `pendente` e aparece como aguardando pagamento, sem liberar nada', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'pendente')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const agora = Date.now()
    await repo.reservarVaga({ meio: 'cartao', agora })
    expect((await repo.obter())?.estado).toBe('pendente')
    const resumo = await repo.resumo(agora)
    expect(resumo.situacao).toBe('aguardando_pagamento')
    expect(resumo.permissoes).toEqual({
      podeIniciarEnvios: false,
      botPodeResponder: false,
      podeLerEResponder: false,
      manterConexao: false,
    })
    // Sem pagamento, a reserva expira em um dia e a vaga volta.
    const mudancas = await aplicarPrazos(d1, agora + DIA_MS + 1)
    expect(mudancas.find((m) => m.contaId === contaId)).toBeDefined()
    expect((await repo.obter())?.estado).toBe('encerrada')
  })

  it('a forma antiga (em_tentativa sem primeiro pagamento) continua valendo como reserva', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'antiga')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const agora = Date.now() + 1200 * DIA_MS
    const antes = await assinantesPagantes(d1)
    await repo.reservarVaga({ meio: 'cartao', agora })
    await entreContas(d1, 'teste: linha gravada antes da TS7').atualizar(
      assinaturas,
      { estado: 'em_tentativa' },
      eq(assinaturas.contaId, contaId),
    )
    expect((await repo.resumo(agora)).situacao).toBe('aguardando_pagamento')
    // Reserva antiga também não conta como pagante.
    expect(await assinantesPagantes(d1)).toEqual(antes)
    // Paga: ativa normalmente.
    const idNoProvedor = idCobranca()
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor,
      agora,
    })
    const pago = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: aberta!.valorCentavos,
      pagoEm: agora,
      agora,
    })
    expect(pago.resultado).toBe('aplicado')
    expect((await repo.obter())?.estado).toBe('ativa')
  })
})

describe('cancelamento pedido pelo usuário e apagamento dos dados', () => {
  const marcas = async (d1: D1Database, contaId: IdConta) => {
    const conta = await daConta(d1, contaId).primeiro(contas)
    return { canceladaEm: conta!.canceladaEm, apagarEm: conta!.apagarEm }
  }

  it('grava na conta a marca e o apagamento em fim do período pago + 30 dias', async () => {
    const agora = Date.now()
    const { d1, contaId, repo } = await contaAssinante(agora)
    const vence = (await repo.obter())!.periodoAte!
    const pedido = agora + 2 * DIA_MS
    const fato = await repo.registrarCancelamento({ agora: pedido, pedidoPeloUsuario: true })
    expect(fato.resultado).toBe('aplicado')
    expect(await marcas(d1, contaId)).toEqual({
      canceladaEm: pedido,
      apagarEm: vence + APAGAMENTO_DEPOIS_DO_PERIODO_MS,
    })
    // O acesso segue até o fim do período pago.
    expect((await repo.resumo(vence - 1)).permissoes.podeIniciarEnvios).toBe(true)
    // Repetir o pedido não empurra a data.
    await repo.registrarCancelamento({ agora: pedido + DIA_MS, pedidoPeloUsuario: true })
    expect((await marcas(d1, contaId)).canceladaEm).toBe(pedido)
  })

  it('cancelamento vindo do provedor não grava a marca', async () => {
    const agora = Date.now()
    const { d1, contaId, repo } = await contaAssinante(agora)
    const fato = await repo.registrarCancelamento({
      agora: agora + DIA_MS,
      pedidoPeloUsuario: false,
    })
    expect(fato.resultado).toBe('aplicado')
    expect((await repo.obter())?.canceladaEm).toBe(agora + DIA_MS)
    expect(await marcas(d1, contaId)).toEqual({ canceladaEm: null, apagarEm: null })
  })

  it('reserva nunca paga: cancelar só desfaz a reserva, sem marcar a conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'reserva-cancelada')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const agora = Date.now()
    await repo.reservarVaga({ meio: 'cartao', agora })
    await repo.registrarCancelamento({ agora: agora + 1, pedidoPeloUsuario: true })
    expect((await repo.obter())?.estado).toBe('encerrada')
    // Reserva nunca paga: só desfaz a reserva; a conta não fica cancelada nem é apagada.
    expect(await marcas(d1, contaId)).toEqual({ canceladaEm: null, apagarEm: null })
  })

  it('voltar a assinar (pagamento confirmado) desfaz as duas marcas', async () => {
    const inicio = Date.now() - 40 * DIA_MS
    const { d1, contaId, repo } = await contaAssinante(inicio)
    const vence = (await repo.obter())!.periodoAte!
    await repo.registrarCancelamento({ agora: vence - DIA_MS, pedidoPeloUsuario: true })
    expect((await marcas(d1, contaId)).apagarEm).toBe(vence + APAGAMENTO_DEPOIS_DO_PERIODO_MS)

    const depois = vence + DIA_MS
    const idNoProvedor = idCobranca()
    await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora: depois })
    const pago = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: 9_700,
      pagoEm: depois,
      agora: depois,
    })
    expect(pago.resultado).toBe('aplicado')
    expect((await repo.obter())?.canceladaEm).toBeNull()
    expect(await marcas(d1, contaId)).toEqual({ canceladaEm: null, apagarEm: null })
  })

  it('a conta do fundador nunca recebe a marca', async () => {
    const agora = Date.now()
    const { d1, contaId, repo } = await contaAssinante(agora)
    await daConta(d1, contaId).atualizar(contas, { papel: 'fundador' })
    await repo.registrarCancelamento({ agora: agora + 1, pedidoPeloUsuario: true })
    expect(await marcas(d1, contaId)).toEqual({ canceladaEm: null, apagarEm: null })
  })
})

describe('troca de meio de pagamento', () => {
  it('troca o meio e limpa o vínculo com o provedor antigo', async () => {
    const agora = Date.now()
    const { d1, contaId, repo } = await contaAssinante(agora)
    await repo.vincularProvedor({
      provedor: 'abacatepay',
      idDoClienteNoProvedor: `cliente-${contaId}`,
      idNoProvedor: `assinatura-${contaId}`,
      agora,
    })
    expect(
      await contaDaAssinaturaNoProvedor(d1, 'abacatepay', {
        idNoProvedor: `assinatura-${contaId}`,
      }),
    ).toBe(contaId)

    // O mesmo meio não muda nada.
    const igual = await repo.trocarMeio({ meio: 'cartao', agora: agora + 1 })
    expect(igual).toMatchObject({ meio: 'cartao', provedor: 'abacatepay' })

    const trocada = await repo.trocarMeio({ meio: 'pix_automatico', agora: agora + 2 })
    expect(trocada).toMatchObject({
      meio: 'pix_automatico',
      provedor: null,
      idNoProvedor: null,
      idDoClienteNoProvedor: null,
      estado: 'ativa',
    })
    expect(
      await contaDaAssinaturaNoProvedor(d1, 'abacatepay', {
        idNoProvedor: `assinatura-${contaId}`,
      }),
    ).toBeNull()
  })

  it('sem assinatura não há o que trocar', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAssinaturas(d1, await criarContaDeTeste(d1, 'sem'))
    expect(await repo.trocarMeio({ meio: 'cartao', agora: Date.now() })).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// Isolamento
// ---------------------------------------------------------------------------------------------

async function assinanteB(d1: D1Database, contaB: IdConta) {
  const repo = repositorioDeAssinaturas(d1, contaB)
  await repo.reservarVaga({ meio: 'cartao', agora: Date.now() })
  return repo
}

/** Só o que indicaria vazamento: um fato aplicado ou dados devolvidos. */
function aplicado(r: { resultado: string }) {
  return r.resultado === 'aplicado' ? r : null
}

describe('plano anual (seção 17)', () => {
  /** Conta que assinou o anual em `agora`, no cartão, em `parcelas` vezes. */
  async function contaAnual(agora: number, parcelas: 1 | 2 | 3 = 1) {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'anual')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const reserva = await repo.reservarVaga({ meio: 'cartao', agora, ciclo: 'anual' })
    expect(reserva).toMatchObject({
      resultado: 'reservada',
      assinatura: { ciclo: 'anual', precoCentavos: PRECO_ANUAL_CENTAVOS },
    })
    const idNoProvedor = idCobranca()
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor,
      agora,
      parcelas,
    })
    const pago = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: aberta!.valorCentavos,
      pagoEm: agora,
      agora,
    })
    expect(pago.resultado).toBe('aplicado')
    return { d1, contaId, repo, aberta: aberta! }
  }

  it('reserva pelo preço do ano, cobra o total das parcelas e cobre 12 meses', async () => {
    const agora = Date.now()
    const c = await contaAnual(agora, 3)
    expect(c.aberta.valorCentavos).toBe(39_357)
    expect(c.aberta.pagamento).toMatchObject({ ciclo: 'anual', parcelas: 3 })
    // O teto do mensal não rebaixa o preço do ano.
    expect(await c.repo.obter()).toMatchObject({
      estado: 'ativa',
      ciclo: 'anual',
      precoCentavos: PRECO_ANUAL_CENTAVOS,
      periodoAte: somarUmAno(agora),
    })
  })

  it('quem tem o mensal em vigor não reserva o anual', async () => {
    const agora = Date.now()
    const c = await contaAssinante(agora)
    expect(await c.repo.podeAssinarOAnual(agora + DIA_MS)).toBe(false)
    expect(
      await c.repo.reservarVaga({ meio: 'cartao', agora: agora + DIA_MS, ciclo: 'anual' }),
    ).toMatchObject({ resultado: 'ja_assinante', assinatura: { ciclo: 'mensal' } })
  })

  it('pagamento do anual não vira preço mensal: quem volta no mensal paga o preço vigente', async () => {
    const inicio = Date.now() - 400 * DIA_MS
    const c = await contaAnual(inicio)
    const vence = (await c.repo.obter())!.periodoAte!
    await c.repo.registrarCancelamento({ agora: vence - DIA_MS, pedidoPeloUsuario: false })
    const depois = vence + DIA_MS
    expect(await c.repo.precoDeVolta()).toBeNull()
    expect(await c.repo.podeAssinarOAnual(depois)).toBe(true)
    expect(await c.repo.reservarVaga({ meio: 'cartao', agora: depois })).toMatchObject({
      resultado: 'reativar',
      assinatura: { ciclo: 'mensal', precoCentavos: 9_700 },
    })
  })

  it('cobrança do anual confirmada depois de a reserva voltar ao mensal não vira um mês', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'anual-tardio')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const agora = Date.now()
    await repo.reservarVaga({ meio: 'cartao', agora, ciclo: 'anual' })
    const idNoProvedor = idCobranca()
    await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
    // Sem resposta por mais de 24 horas: a reserva troca para o mensal.
    const depois = agora + 25 * HORA_MS
    expect(await repo.reservarVaga({ meio: 'cartao', agora: depois })).toMatchObject({
      assinatura: { ciclo: 'mensal' },
    })
    const r = await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: PRECO_ANUAL_CENTAVOS,
      pagoEm: depois,
      agora: depois,
    })
    expect(r.resultado).toBe('valor_divergente')
    expect((await repo.obter())!).toMatchObject({ ciclo: 'mensal', iniciadaEm: null })
  })

  it('a chave nasce desligada e muda com auditoria', async () => {
    const d1 = bancoDeTeste()
    expect(await chaveDoPlanoAnual(d1)).toBe('desligado')
    await mudarChaveDoPlanoAnual(d1, 'ligado', 'fundador-anual', 5_000, 'lançamento')
    expect(await chaveDoPlanoAnual(d1)).toBe('ligado')
    await mudarChaveDoPlanoAnual(d1, 'desligado', 'fundador-anual', 6_000)
    expect(await chaveDoPlanoAnual(d1)).toBe('desligado')
    const auditoria = await global(d1)
      .selecionar(acoesAdministrativas, eq(acoesAdministrativas.autor, 'fundador-anual'))
      .orderBy(acoesAdministrativas.criadoEm)
    expect(auditoria.map((acao) => acao.tipo)).toEqual([
      'ligar_plano_anual',
      'desligar_plano_anual',
    ])
  })
})

/** Liga ou desliga a chave dos planos (sem painel ainda: grava direto). */
async function chaveDosPlanosEm(d1: D1Database, valor: 'ligado' | 'desligado') {
  await global(d1)
    .inserir(configuracoes, { chave: 'planos', valor, atualizadoEm: 1 })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor } })
}

/**
 * Assinante no cartão que subiu para o Completo (chave ligada), com o preço travado de R$ 44,10
 * (abaixo do Essencial de tabela: a descida volta a ele, seção 21).
 */
async function noCompleto(agora: number) {
  const conta = await contaAssinante(agora)
  await chaveDosPlanosEm(conta.d1, 'ligado')
  await daConta(conta.d1, conta.contaId).atualizar(assinaturas, { precoCentavos: 4_410 })
  const antes = (await conta.repo.obter())!
  const subida = await conta.repo.subirParaOCompleto(agora + 1)
  if (subida.resultado !== 'subiu') throw new Error(`não subiu: ${JSON.stringify(subida)}`)
  return { ...conta, antes, subiu: subida.assinatura }
}

describe('planos Essencial e Completo (seções 20 e 21)', () => {
  it('sobe para a tabela do Completo guardando o preço de antes, sem somar ao repetir; a confirmação não depende da chave', async () => {
    const agora = Date.now()
    const { d1, contaId, repo } = await contaAssinante(agora)
    const antes = (await repo.obter())!
    expect(antes.plano).toBe('inicial')

    // A chave controla só a venda (abrir a subida): a confirmação de uma subida paga sobe mesmo
    // com ela desligada.
    await chaveDosPlanosEm(d1, 'desligado')
    expect(await chaveDosPlanos(d1)).toBe('desligado')
    const subida = await repo.subirParaOCompleto(agora + 2)
    expect(subida).toMatchObject({
      resultado: 'subiu',
      assinatura: {
        plano: 'crescimento',
        precoCentavos: 9_700,
        precoAntesDoCompletoCentavos: antes.precoCentavos,
      },
    })
    expect(await planoDaConta(d1, contaId, agora + 2)).toBe('crescimento')
    const repetida = await repo.subirParaOCompleto(agora + 3)
    expect(repetida).toMatchObject({
      resultado: 'ja_completo',
      assinatura: { precoCentavos: 9_700 },
    })
  })

  it('não sobe no Pix Automático nem com cancelamento pedido', async () => {
    const agora = Date.now()
    const { d1, contaId, repo } = await contaAssinante(agora)
    await chaveDosPlanosEm(d1, 'ligado')
    await daConta(d1, contaId).atualizar(assinaturas, { meio: 'pix_automatico' })
    expect(await repo.subirParaOCompleto(agora + 1)).toEqual({
      resultado: 'recusada',
      motivo: 'pix_precisa_de_autorizacao_nova',
    })
    await daConta(d1, contaId).atualizar(assinaturas, { meio: 'cartao', canceladaEm: agora })
    expect(await repo.subirParaOCompleto(agora + 2)).toEqual({
      resultado: 'recusada',
      motivo: 'cancelada',
    })
    expect((await repo.obter())!.plano).toBe('inicial')
  })

  it('descida: só antes da data se desfaz; a renovação cobra e aplica o preço de antes', async () => {
    const inicio = Date.now() - 40 * DIA_MS
    const { d1, contaId, repo, antes, subiu } = await noCompleto(inicio)
    const vence = subiu.periodoAte!

    expect(await repo.pedirDescidaParaOEssencial(inicio + 2)).toEqual({
      pode: true,
      descidaEm: vence,
    })
    // Desfaz antes da data e marca de novo.
    expect((await repo.desfazerDescidaDoPlano(inicio + 3))!.descidaDoPlanoEm).toBeNull()
    await repo.pedirDescidaParaOEssencial(inicio + 4)
    // Na data, desfazer não vale mais.
    expect((await repo.desfazerDescidaDoPlano(vence))!.descidaDoPlanoEm).toBe(vence)
    expect(await planoDaConta(d1, contaId, vence - 1)).toBe('crescimento')

    // A cobrança devida na data já sai com o preço de antes da subida.
    expect((await cobrancasDevidas(d1, vence)).find((c) => c.contaId === contaId)).toMatchObject({
      valorCentavos: antes.precoCentavos,
    })
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: idCobranca(),
      agora: vence,
    })
    expect(aberta!.valorCentavos).toBe(antes.precoCentavos)
    expect(await repo.obter()).toMatchObject({
      plano: 'inicial',
      precoCentavos: antes.precoCentavos,
      precoAntesDoCompletoCentavos: null,
      // Fica como registro de quando o Completo acabou (início da saída dos sites).
      descidaDoPlanoEm: vence,
    })
    // Idempotente.
    expect((await repo.aplicarDescidaDoPlano(vence + 1))!.precoCentavos).toBe(antes.precoCentavos)
  })

  it('pedir a descida pede a assinatura ativa, sem cancelamento, e não depende da chave', async () => {
    const agora = Date.now()
    const { d1, contaId, repo, subiu } = await noCompleto(agora)
    await daConta(d1, contaId).atualizar(assinaturas, { canceladaEm: agora })
    expect(await repo.pedirDescidaParaOEssencial(agora + 2)).toEqual({
      pode: false,
      motivo: 'assinatura_nao_permite',
    })
    await daConta(d1, contaId).atualizar(assinaturas, { canceladaEm: null })
    await chaveDosPlanosEm(d1, 'desligado')
    expect(await repo.pedirDescidaParaOEssencial(agora + 3)).toEqual({
      pode: true,
      descidaEm: subiu.periodoAte,
    })
  })

  it('quem volta depois de vencer no Completo volta no Essencial, pelo preço de quem volta', async () => {
    const inicio = Date.now() - 60 * DIA_MS
    const { d1, contaId, repo, antes, subiu } = await noCompleto(inicio)
    const vence = subiu.periodoAte!
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'vencida_leitura',
      vencidaEm: vence,
      proximaCobrancaEm: null,
      novaTentativaEm: null,
    })
    const volta = await repo.reservarVaga({ meio: 'cartao', agora: vence + DIA_MS })
    expect(volta).toMatchObject({
      resultado: 'reativar',
      assinatura: {
        plano: 'inicial',
        precoCentavos: antes.precoCentavos,
        precoAntesDoCompletoCentavos: null,
        descidaDoPlanoEm: vence,
      },
    })
  })

  it('quem pagava R$ 44,10, pagou o Completo e deixou vencer volta pelos R$ 44,10', async () => {
    const inicio = Date.now() - 90 * DIA_MS
    const { d1, contaId, repo } = await contaAssinante(inicio)
    await chaveDosPlanosEm(d1, 'ligado')
    await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: 4_410 })
    const subida = await repo.subirParaOCompleto(inicio + 1)
    if (subida.resultado !== 'subiu') throw new Error(`não subiu: ${JSON.stringify(subida)}`)
    // Uma renovação paga no Completo: o último pagamento mensal passa a ser R$ 97.
    const renova = subida.assinatura.periodoAte!
    const idNoProvedor = idCobranca()
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor,
      agora: renova,
    })
    expect(aberta!.valorCentavos).toBe(9_700)
    await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: 9_700,
      pagoEm: renova,
      agora: renova,
    })
    const vence = (await repo.obter())!.periodoAte!
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'vencida_leitura',
      vencidaEm: vence,
      proximaCobrancaEm: null,
      novaTentativaEm: null,
    })

    const volta = await repo.reservarVaga({ meio: 'cartao', agora: vence + DIA_MS })
    expect(volta).toMatchObject({
      resultado: 'reativar',
      assinatura: { plano: 'inicial', precoCentavos: 4_410, precoAntesDoCompletoCentavos: null },
    })
  })
})

testarIsolamento('assinaturas e pagamentos', {
  async semear(d1, contaA) {
    const repo = repositorioDeAssinaturas(d1, contaA)
    const agora = Date.now()
    await repo.reservarVaga({ meio: 'cartao', agora })
    const idNoProvedor = idCobranca()
    await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
    await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: 9_700,
      pagoEm: agora,
      agora,
    })
    const pendente = idCobranca()
    await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor: pendente, agora })
    return { idNoProvedor, pendente }
  },
  tentativas: {
    'ler a assinatura de A': async (d1, contaB) => repositorioDeAssinaturas(d1, contaB).obter(),
    'ler os pagamentos de A': async (d1, contaB) =>
      repositorioDeAssinaturas(d1, contaB).historico(),
    'confirmar a cobrança de A': async (d1, contaB, { pendente }) =>
      aplicado(
        await (
          await assinanteB(d1, contaB)
        ).registrarPagamentoConfirmado({
          provedor: 'abacatepay',
          idNoProvedor: pendente,
          valorCentavos: 9_700,
          pagoEm: Date.now(),
          agora: Date.now(),
        }),
      ),
    'marcar falha na cobrança de A': async (d1, contaB, { pendente }) =>
      aplicado(
        await (
          await assinanteB(d1, contaB)
        ).registrarFalhaDeCobranca({
          provedor: 'abacatepay',
          idNoProvedor: pendente,
          agora: Date.now(),
        }),
      ),
    'estornar o pagamento de A': async (d1, contaB, { idNoProvedor }) =>
      aplicado(
        await (
          await assinanteB(d1, contaB)
        ).registrarEstorno({
          provedor: 'abacatepay',
          idNoProvedor,
          agora: Date.now(),
        }),
      ),
    'trocar o meio de pagamento de A': async (d1, contaB) =>
      repositorioDeAssinaturas(d1, contaB).trocarMeio({
        meio: 'pix_automatico',
        agora: Date.now(),
      }),
    'cancelar a assinatura de A': async (d1, contaB) =>
      aplicado(
        await repositorioDeAssinaturas(d1, contaB).registrarCancelamento({
          agora: Date.now(),
          pedidoPeloUsuario: true,
        }),
      ),
  },
})

describe('plano gravado com os nomes herdados', () => {
  it('grava inicial e crescimento como essencial e completo, e lê de volta pelos da fase A', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'plano-gravado')
    const escopo = daConta(d1, contaId)
    await escopo.inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'ativa',
      meio: 'cartao',
      precoCentavos: 100,
      fundador: false,
      plano: 'crescimento',
      criadoEm: 1,
      atualizadoEm: 1,
    })
    const cru = () =>
      d1
        .prepare('select plano from assinaturas where conta_id = ?')
        .bind(contaId)
        .first<{ plano: string }>()
    // O app de antes da S1 (#104) ainda lê a linha se for revertido.
    expect(await cru()).toEqual({ plano: 'completo' })
    expect((await escopo.primeiro(assinaturas))?.plano).toBe('crescimento')
    // Filtro pelo plano também passa pela tradução.
    expect(await escopo.contar(assinaturas, eq(assinaturas.plano, 'crescimento'))).toBe(1)

    await escopo.atualizar(assinaturas, { plano: 'inicial' })
    expect(await cru()).toEqual({ plano: 'essencial' })
    expect((await escopo.primeiro(assinaturas))?.plano).toBe('inicial')

    // `escala` não tem nome herdado e vai como está.
    await escopo.atualizar(assinaturas, { plano: 'escala' })
    expect(await cru()).toEqual({ plano: 'escala' })
  })
})
