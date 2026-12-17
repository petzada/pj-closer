// Vendedor adicional no cartão contra o repositório real (D1 em memória) e a AbacatePay simulada.
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../assinatura'
import { DIA_MS, HORA_MS } from '../../contratos/tempo'
import { MAXIMO_DE_ADICIONAIS, idVendedor } from '../../contratos/vendedor'
import type { IdConta } from '../../contratos/conta'
import { daConta } from '../../db/dono'
import { adicionais, contas, vendedores } from '../../db/esquema'
import { repositorioDeAdicionais } from '../../db/repos/adicionais/adicionais'
import {
  adicionaisPagantes,
  aplicarPrazosDosAdicionais,
  receitaDoPeriodo,
  repositorioDeCobrancaDosAdicionais,
} from '../../db/repos/adicionais/cobranca'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { avisosPendentes } from '../../db/repos/fundador/avisos'
import { repositorioDePermanencia } from '../../db/repos/permanencia/permanencia'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../db/testes/isolamento'
import { eq } from 'drizzle-orm'
import { cancelarAdicionaisDaConta, cancelarAdicionalPelaPessoa } from '../adicionais'
import {
  CAMPO_DA_CHAVE,
  aplicarCobranca,
  assinarNoCartao,
  chaveDaCobranca,
  cobrarRenovacaoDoAdicional,
  comprarAdicionalNoCartao,
  aplicarCobrancaDoAdicional,
} from '.'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from './testes/simulada'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

let base = Date.UTC(2032, 0, 1)
function instante(): number {
  base += 70 * DIA_MS
  return base
}

/** Conta com assinatura paga no cartão (cartão salvo). */
async function assinante(
  d1: ReturnType<typeof bancoDeTeste>,
  api: AbacatePaySimulada,
  agora: number,
) {
  const contaId = await criarContaDeTeste(d1, 'adc')
  const adesao = await assinarNoCartao(
    { d1, api, plano: FOLGADO },
    {
      contaId,
      usuario: { nome: 'Pessoa', email: `${contaId}@teste.invalid` },
      token: TOKEN_DE_TESTE,
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
      consentimento: true,
      agora,
    },
  )
  expect(adesao.resultado).toBe('pago')
  return contaId
}

/**
 * Ocupa `quantas` vagas com vagas liberadas pelo fundador (sem cobrança), para o teste chegar perto
 * do teto (`MAXIMO_DE_ADICIONAIS`) com poucas compras.
 */
async function ocuparVagasLiberadas(
  d1: ReturnType<typeof bancoDeTeste>,
  contaId: IdConta,
  quantas: number,
  agora: number,
) {
  const escopo = daConta(d1, contaId)
  for (let i = 0; i < quantas; i += 1) {
    const vendedorId = idVendedor(`${contaId}-liberado-${i}`)
    await escopo.inserir(vendedores, {
      id: vendedorId,
      papel: 'adicional',
      nome: `Liberado ${i}`,
      criadoEm: agora,
      atualizadoEm: agora,
    })
    await escopo.inserir(adicionais, {
      id: crypto.randomUUID(),
      vendedorId,
      origem: 'liberada',
      estado: 'ativo',
      precoCentavos: 0,
      criadoEm: agora,
      atualizadoEm: agora,
    })
  }
}

function comprar(
  d1: ReturnType<typeof bancoDeTeste>,
  api: AbacatePaySimulada,
  contaId: IdConta,
  agora: number,
) {
  return comprarAdicionalNoCartao(
    { d1, api },
    {
      contaId,
      usuario: { nome: 'Pessoa', email: `${contaId}@teste.invalid` },
      cartao: 'salvo',
      consentimento: true,
      agora,
    },
  )
}

function cobrancasDoAdicional(api: AbacatePaySimulada) {
  return [...api.cobrancas.values()].filter((c) =>
    String(c.metadata?.[CAMPO_DA_CHAVE] ?? '').startsWith('adicional:'),
  )
}

describe('compra no cartão', () => {
  it('no cartão salvo: R$ 29,90 à parte, cópia do token, vendedor criando, Telegram uma vez; nada em `pagamentos`', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const assinaturas = repositorioDeAssinaturas(d1, contaId)
    const historicoAntes = await assinaturas.historico()
    const cartaoDaAssinatura = (await assinaturas.obter())!.idNoProvedor

    const r = await comprar(d1, api, contaId, agora + HORA_MS)
    expect(r.resultado).toBe('pago')
    const adicionalId = (r as { adicionalId: string }).adicionalId

    const [cobranca] = cobrancasDoAdicional(api)
    expect(cobranca!.amount).toBe(2_990)
    expect(api.cobrancasRecorrentes.at(-1)!.cardToken).toBe(cartaoDaAssinatura)

    const adicional = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(adicional).toMatchObject({ estado: 'ativo', idNoProvedor: cartaoDaAssinatura })
    const vendedor = await daConta(d1, contaId).primeiro(
      vendedores,
      eq(vendedores.id, adicional.vendedorId),
    )
    expect(vendedor).toMatchObject({ estado: 'criando', apagadoEm: null })
    expect(await assinaturas.historico()).toHaveLength(historicoAntes.length)

    const telegram = (await avisosPendentes(d1, agora + 2 * HORA_MS, 1_000)).filter((a) =>
      a.chave.startsWith('adicional:'),
    )
    expect(telegram).toHaveLength(1)
    expect(telegram[0]!.texto).toContain('R$ 29,90')

    // O cancelamento da assinatura apaga o cartão dela; a cópia do adicional fica.
    await assinaturas.vincularProvedor({ provedor: 'abacatepay', idNoProvedor: null, agora })
    expect((await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!.idNoProvedor).toBe(
      cartaoDaAssinatura,
    )
  })

  it('o teto vale no lote atômico, com a compra aberta contando', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const repo = repositorioDeCobrancaDosAdicionais(d1, contaId)
    // Duas vagas liberadas: sobram duas até o teto.
    await ocuparVagasLiberadas(d1, contaId, MAXIMO_DE_ADICIONAIS - 2, agora - 1)

    await repo.comprar({ meio: 'cartao', agora })
    // A compra aberta é reaproveitada; a segunda e a terceira correm ao mesmo tempo com outra conta
    // de vagas (simulando duas abas que já passaram da conferência rápida).
    const pago = await comprar(d1, api, contaId, agora + 1_000)
    expect(pago.resultado).toBe('pago')
    const corrida = await Promise.all([
      repo.comprar({ meio: 'cartao', agora: agora + 2_000 }),
      repo.comprar({ meio: 'cartao', agora: agora + 2_000 }),
    ])
    expect(await repositorioDeAdicionais(d1, contaId).ocupandoVaga()).toBe(MAXIMO_DE_ADICIONAIS)
    // Uma abre a última vaga; a outra reaproveita a compra aberta ou é desfeita pelo teto.
    const resultados = corrida.map((c) => c.resultado)
    expect(resultados).toContain('aberta')
    expect(['reaberta', 'recusada']).toContain(resultados.find((r) => r !== 'aberta') ?? 'reaberta')
    expect((await repo.comprar({ meio: 'cartao', agora: agora + 3_000 })).resultado).toBe(
      'reaberta',
    )
    // A compra aberta passa das 24 h e a rotina de prazos a encerra (até lá ela segue ocupando a vaga).
    await aplicarPrazosDosAdicionais(d1, agora + 2 * DIA_MS)
    const terceira = await repositorioDeCobrancaDosAdicionais(d1, contaId).comprar({
      meio: 'pix_automatico',
      agora: agora + 2 * DIA_MS,
    })
    // A vaga da compra expirada saiu, a terceira cabe; o teto continua o mesmo.
    expect(terceira.resultado).toBe('aberta')
    expect(await repositorioDeAdicionais(d1, contaId).ocupandoVaga()).toBe(MAXIMO_DE_ADICIONAIS)
    const quarta = await repo.comprar({ meio: 'cartao', agora: agora + 2 * DIA_MS + 1 })
    expect(quarta).toMatchObject({ resultado: 'reaberta' })
  })

  it('compra aberta a R$ 37 e nunca cobrada reabre a R$ 29,90; já cobrada, mantém o gravado', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const repo = repositorioDeCobrancaDosAdicionais(d1, contaId)
    const aberta = await repo.comprar({ meio: 'cartao', agora })
    if (aberta.resultado !== 'aberta') throw new Error(aberta.resultado)
    const daCompra = eq(adicionais.id, aberta.adicional.id)
    // Como ficou a compra aberta antes da tabela de 11/12.
    await daConta(d1, contaId).atualizar(adicionais, { precoCentavos: 3_700 }, daCompra)

    // A tela mostra o mesmo valor que a reabertura grava (e que a cobrança usa).
    expect(await repo.precoDaProximaCompra(agora + 1)).toBe(2_990)
    const reaberta = await repo.comprar({ meio: 'cartao', agora: agora + 2 })
    expect(reaberta).toMatchObject({ resultado: 'reaberta', adicional: { precoCentavos: 2_990 } })

    // Limite: com vínculo no provedor (já houve tentativa de cobrança), o preço gravado fica.
    await daConta(d1, contaId).atualizar(
      adicionais,
      { precoCentavos: 3_700, idNoProvedor: 'card_teste' },
      daCompra,
    )
    expect(await repo.precoDaProximaCompra(agora + 3)).toBe(3_700)
    expect(await repo.comprar({ meio: 'cartao', agora: agora + 4 })).toMatchObject({
      resultado: 'reaberta',
      adicional: { precoCentavos: 3_700 },
    })
  })

  it('no máximo 3 tentativas de compra no cartão em 24 h', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    api.proximas = [{ tipo: 'recusar' }, { tipo: 'recusar' }, { tipo: 'recusar' }]
    for (let i = 0; i < 3; i++) {
      expect((await comprar(d1, api, contaId, agora + i * 60_000)).resultado).toBe('recusado')
    }
    expect((await comprar(d1, api, contaId, agora + 10 * 60_000)).resultado).toBe('limite')
    expect((await comprar(d1, api, contaId, agora + DIA_MS + HORA_MS)).resultado).toBe('pago')
  })

  it('conta só com trial não compra', async () => {
    const d1 = bancoDeTeste()
    const agora = instante()
    const contaId = await criarContaDeTeste(d1, 'trial')
    await daConta(d1, contaId).atualizar(contas, { trialAte: agora + DIA_MS })
    const r = await repositorioDeCobrancaDosAdicionais(d1, contaId).comprar({
      meio: 'cartao',
      agora,
    })
    expect(r).toEqual({ resultado: 'recusada', motivo: 'trial' })
  })
})

describe('aviso e conciliação do cartão: assinatura e adicional na mesma conta', () => {
  it('cada chave vai para o seu dono; repetir não muda nada; estorno do adicional não toca a assinatura', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    api.proximas = [{ tipo: 'perder_resposta', status: 'PAID' }]
    const r = await comprar(d1, api, contaId, agora + HORA_MS)
    expect(r.resultado).toBe('processando')
    const adicionalId = (r as { adicionalId: string }).adicionalId
    const [doAdicional] = cobrancasDoAdicional(api)
    const chave = chaveDaCobranca(doAdicional!)!
    expect(chave).toMatch(new RegExp(`^adicional:${adicionalId}:compra:`))

    const assinaturas = repositorioDeAssinaturas(d1, contaId)
    const antes = await assinaturas.obter()
    expect(
      await aplicarCobrancaDoAdicional(d1, contaId, chave, doAdicional!, agora + 2 * HORA_MS),
    ).toBe('pago')
    expect(
      await aplicarCobrancaDoAdicional(d1, contaId, chave, doAdicional!, agora + 3 * HORA_MS),
    ).toBe('repetido')
    expect(await repositorioDeAdicionais(d1, contaId).pagamentos(adicionalId)).toHaveLength(1)
    expect((await assinaturas.obter())!.periodoAte).toBe(antes!.periodoAte)

    // A chave do adicional nunca é aplicada como assinatura (não está em `pagamentos`).
    expect(await aplicarCobranca(d1, contaId, chave, doAdicional!, agora + 3 * HORA_MS)).toBe(
      'ignorado',
    )

    api.mudarStatus(doAdicional!.id, 'REFUNDED')
    const estornado = await aplicarCobrancaDoAdicional(
      d1,
      contaId,
      chave,
      api.cobrancas.get(doAdicional!.id)!,
      agora + 4 * HORA_MS,
    )
    expect(estornado).toBe('estornado')
    expect((await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!.estado).toBe(
      'encerrado',
    )
    expect((await assinaturas.resumo(agora + 4 * HORA_MS)).situacao).toBe('ativa')
  })

  it('estorno da assinatura encerra os adicionais na hora', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const r = await comprar(d1, api, contaId, agora + HORA_MS)
    const adicionalId = (r as { adicionalId: string }).adicionalId
    const [daAssinatura] = [...api.cobrancas.values()].filter((c) =>
      String(c.metadata?.[CAMPO_DA_CHAVE]).startsWith('cartao:'),
    )
    api.mudarStatus(daAssinatura!.id, 'REFUNDED')
    await aplicarCobranca(
      d1,
      contaId,
      chaveDaCobranca(daAssinatura!)!,
      api.cobrancas.get(daAssinatura!.id)!,
      agora + 2 * HORA_MS,
    )
    expect((await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!.estado).toBe(
      'encerrado',
    )
  })
})

describe('renovação do adicional no cartão', () => {
  it('cobra no dia da compra; com a assinatura em nova tentativa, espera sem cobrar', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const r = await comprar(d1, api, contaId, agora + HORA_MS)
    const adicionalId = (r as { adicionalId: string }).adicionalId
    const adicional = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    const renova = adicional.proximaCobrancaEm!

    // A assinatura vence antes (comprou no mesmo dia, uma hora antes): põe ela em nova tentativa.
    await repositorioDeAssinaturas(d1, contaId).registrarFalhaDeCobranca({
      provedor: 'abacatepay',
      idNoProvedor: `falha-${crypto.randomUUID()}`,
      agora: renova,
    })
    const cobrancasAntes = cobrancasDoAdicional(api).length
    const esperando = await cobrarRenovacaoDoAdicional(
      { d1, api },
      { contaId, adicionalId },
      renova,
    )
    expect((await repositorioDeAssinaturas(d1, contaId).resumo(renova)).situacao).toBe(
      'em_tentativa',
    )
    expect(esperando).toBe('esperando_assinatura')
    expect(cobrancasDoAdicional(api)).toHaveLength(cobrancasAntes)
  })

  it('renova em dia com o valor travado e o período emendado', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    // Compra antes da assinatura renovar (a assinatura segue em dia na data do adicional).
    const r = await comprar(d1, api, contaId, agora + HORA_MS)
    const adicionalId = (r as { adicionalId: string }).adicionalId
    const adicional = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    // A assinatura renova primeiro (adiantamos o período dela) para seguir em dia.
    const assinaturas = repositorioDeAssinaturas(d1, contaId)
    const assinatura = (await assinaturas.obter())!
    await assinaturas.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor: `renovou-${crypto.randomUUID()}`,
      valorCentavos: assinatura.precoCentavos,
      pagoEm: adicional.periodoAte! - HORA_MS,
      agora: adicional.periodoAte! - HORA_MS,
    })
    const resultado = await cobrarRenovacaoDoAdicional(
      { d1, api },
      { contaId, adicionalId },
      adicional.periodoAte!,
    )
    expect(resultado).toBe('pago')
    const depois = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(depois.periodoAte).toBeGreaterThan(adicional.periodoAte!)
    expect(cobrancasDoAdicional(api).at(-1)!.amount).toBe(2_990)
  })

  it('permanência: 30% nas 2 próximas cobranças do adicional ativo no aceite', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const r = await comprar(d1, api, contaId, agora + HORA_MS)
    const adicionalId = (r as { adicionalId: string }).adicionalId
    const permanencia = repositorioDePermanencia(d1, contaId)
    const assinatura = (await repositorioDeAssinaturas(d1, contaId).obter())!
    const aceite = await permanencia.aceitar({
      assinaturaId: assinatura.id,
      meio: 'cartao',
      precoBaseCentavos: assinatura.precoCentavos,
      periodoAte: assinatura.periodoAte!,
      agora: agora + 2 * HORA_MS,
    })
    expect(aceite.resultado).toBe('aceita')
    const adicional = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(await permanencia.aceitarNosAdicionais([adicional], agora + 2 * HORA_MS)).toBe(2)
    expect(await permanencia.aceitarNosAdicionais([adicional], agora + 2 * HORA_MS)).toBe(0)

    const aberta = await repositorioDeCobrancaDosAdicionais(d1, contaId).registrarCobrancaCriada(
      adicionalId,
      {
        provedor: 'abacatepay',
        idNoProvedor: `adicional:${adicionalId}:teste`,
        agora: adicional.periodoAte!,
      },
    )
    expect(aberta!.valorCentavos).toBe(2_990 - Math.round(2_990 * 0.3))
  })
})

describe('cascata e cancelamento', () => {
  it('cancelar só o adicional nunca grava cancelada_em nem apagar_em; a cascata da assinatura cancela todos e apaga a cópia', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const contaId = await assinante(d1, api, agora)
    const a = (await comprar(d1, api, contaId, agora + HORA_MS)) as { adicionalId: string }
    const b = (await comprar(d1, api, contaId, agora + DIA_MS + 2 * HORA_MS)) as {
      adicionalId: string
    }

    const r = await cancelarAdicionalPelaPessoa(
      { d1, woovi: null },
      contaId,
      a.adicionalId,
      agora + 2 * DIA_MS,
    )
    expect(r.resultado).toBe('cancelado')
    const conta = (await daConta(d1, contaId).primeiro(contas))!
    expect(conta.canceladaEm).toBeNull()
    expect(conta.apagarEm).toBeNull()
    // A cópia fica até o fim (para desfazer).
    expect(
      (await repositorioDeAdicionais(d1, contaId).obter(a.adicionalId))!.idNoProvedor,
    ).not.toBeNull()

    await cancelarAdicionaisDaConta({ d1, woovi: null }, contaId, agora + 3 * DIA_MS)
    const depois = (await repositorioDeAdicionais(d1, contaId).obter(b.adicionalId))!
    expect(depois.canceladoEm).toBe(agora + 3 * DIA_MS)
    expect(depois.idNoProvedor).toBeNull()
    expect(depois.proximaCobrancaEm).toBeNull()
  })
})

describe('painel', () => {
  it('MRR soma os adicionais pagos e sem cancelamento; a receita soma os pagamentos', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = instante()
    const antes = await adicionaisPagantes(d1)
    const receitaAntes = await receitaDoPeriodo(d1, agora)
    const contaId = await assinante(d1, api, agora)
    await comprar(d1, api, contaId, agora + HORA_MS)
    const depois = await adicionaisPagantes(d1)
    expect(depois.quantidade - antes.quantidade).toBe(1)
    expect(depois.mrrCentavos - antes.mrrCentavos).toBe(2_990)
    const assinatura = (await repositorioDeAssinaturas(d1, contaId).obter())!
    expect((await receitaDoPeriodo(d1, agora)) - receitaAntes).toBe(
      assinatura.precoCentavos + 2_990,
    )
  })
})

testarIsolamento('cobrança dos vendedores adicionais', {
  async semear(d1, contaA) {
    const agora = instante()
    await daConta(d1, contaA).atualizar(contas, { papel: 'cliente' })
    // Isenta paga o adicional: compra direta, sem assinatura no cartão.
    await repositorioDeAssinaturas(d1, contaA).reservarVaga({ meio: 'cartao', agora })
    const repo = repositorioDeCobrancaDosAdicionais(d1, contaA)
    // Força a conta como isenta para poder comprar sem assinatura paga.
    const { assinaturas } = await import('../../db/esquema')
    await daConta(d1, contaA).atualizar(assinaturas, { meio: 'isenta', estado: 'ativa' })
    const compra = await repo.comprar({ meio: 'cartao', agora })
    if (compra.resultado !== 'aberta') throw new Error(`compra não abriu: ${compra.resultado}`)
    const fato = {
      provedor: 'abacatepay' as const,
      idNoProvedor: `adicional:${compra.adicional.id}:compra:x`,
      agora,
    }
    await repo.registrarCobrancaCriada(compra.adicional.id, fato)
    return { adicionalId: compra.adicional.id, chave: fato.idNoProvedor, agora }
  },
  tentativas: {
    'ler o adicional da A': (d1, contaB, { adicionalId }) =>
      repositorioDeCobrancaDosAdicionais(d1, contaB).obter(adicionalId),
    'confirmar o pagamento da A': async (d1, contaB, { adicionalId, chave, agora }) => {
      const r = await repositorioDeCobrancaDosAdicionais(d1, contaB).registrarPagamentoConfirmado({
        provedor: 'abacatepay',
        idNoProvedor: chave,
        adicionalId,
        valorCentavos: 2_990,
        pagoEm: agora,
        agora,
      })
      return r.resultado === 'sem_adicional' ? null : r
    },
    'cancelar o adicional da A': async (d1, contaB, { adicionalId, agora }) => {
      const r = await repositorioDeCobrancaDosAdicionais(d1, contaB).registrarCancelamento(
        adicionalId,
        agora,
      )
      return r.resultado === 'sem_adicional' ? null : r
    },
    'encerrar os adicionais da A em cascata': async (d1, contaB, { agora }) => {
      const ids = await repositorioDeCobrancaDosAdicionais(d1, contaB).encerrarTodos(agora)
      return ids.length > 0 ? ids : null
    },
    'estornar o pagamento da A': async (d1, contaB, { chave, agora }) => {
      const r = await repositorioDeCobrancaDosAdicionais(d1, contaB).registrarEstorno({
        provedor: 'abacatepay',
        idNoProvedor: chave,
        agora,
      })
      return r.resultado === 'pagamento_desconhecido' ? null : r
    },
  },
})
