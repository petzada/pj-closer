// Plano anual no cartão (decisões, seção 17; task A2) de ponta a ponta com a AbacatePay simulada e
// o D1 em memória: adesão em 1x e 3x, recusas, aviso repetido, renovação em 1x pelo preço gravado,
// Telegram e reembolso do parcelado. Nenhuma API real é chamada.
import { describe, expect, it } from 'vitest'
import {
  PRECO_ANUAL_CENTAVOS,
  somarUmAno,
  totalDoAnual,
  type ConfiguracaoDoPlano,
} from '../../../shared/assinatura'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { DIA_MS } from '../../../shared/contratos/tempo'
import { daConta, global } from '../../../shared/db/dono'
import { assinaturas, avisosAoFundador } from '../../../shared/db/esquema'
import {
  cobrancasDevidas,
  repositorioDeAssinaturas,
} from '../../../shared/db/repos/assinaturas/assinaturas'
import { mudarChaveDoPlanoAnual } from '../../../shared/db/repos/assinaturas/plano-anual'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { repositorioDePermanencia } from '../../../shared/db/repos/permanencia/permanencia'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  assinarNoCartao,
  cobrarRenovacao,
  prepararAssinaturaNoCartao,
} from '../../../shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../../../shared/pagamento/abacatepay/testes/simulada'
import { reembolsarPeloPainel } from '../../../shared/pagamento/reembolso'
import { processarAvisoDoCartao } from './avisos'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

async function cenario(chave: 'ligado' | 'desligado' = 'ligado') {
  const d1 = bancoDeTeste()
  await mudarChaveDoPlanoAnual(d1, chave, 'fundador-teste-anual', Date.now())
  return { d1, api: new AbacatePaySimulada() }
}
type Cenario = Awaited<ReturnType<typeof cenario>>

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

function assinarAnual(c: Cenario, contaId: IdConta, agora: number, parcelas: number) {
  return assinarNoCartao(
    { d1: c.d1, api: c.api, plano: FOLGADO },
    pedido(contaId, agora, { ciclo: 'anual', parcelas }),
  )
}

function pedidosDa(api: AbacatePaySimulada, assinaturaId: string) {
  return api.pedidosDeCobranca.filter((p) => p.metadata[CAMPO_DA_CHAVE]?.includes(assinaturaId))
}

async function textosAoFundador(c: Cenario) {
  return (await global(c.d1).selecionar(avisosAoFundador)).map((a) => a.texto)
}

describe('adesão no anual', () => {
  it('1x: cobra R$ 383,20 à vista, cobre 12 meses e avisa "Assinatura anual: R$ 383,20 (1x)"', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-1x')
    const agora = Date.now()
    expect(await assinarAnual(c, contaId, agora, 1)).toEqual({ resultado: 'pago' })

    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const assinatura = (await repo.obter())!
    expect(assinatura).toMatchObject({
      estado: 'ativa',
      ciclo: 'anual',
      precoCentavos: PRECO_ANUAL_CENTAVOS,
      periodoAte: somarUmAno(agora),
    })
    const [enviado] = pedidosDa(c.api, assinatura.id)
    expect(enviado).toMatchObject({ valorCentavos: 38_320, parcelas: 1 })
    const [pago] = await repo.historico()
    expect(pago).toMatchObject({
      estado: 'pago',
      ciclo: 'anual',
      parcelas: 1,
      valorCentavos: 38_320,
    })
    expect(
      (await textosAoFundador(c)).some((t) => t.includes('Assinatura anual: R$ 383,20 (1x)')),
    ).toBe(true)
  })

  it('3x: o preparo e a cobrança levam o total do servidor (R$ 393,57) com installmentCount 3', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-3x')
    const agora = Date.now()
    const preparo = await prepararAssinaturaNoCartao(c.d1, contaId, agora, FOLGADO, null, {
      ciclo: 'anual',
      parcelas: 3,
    })
    expect(preparo).toEqual({
      resultado: 'reservada',
      valorCentavos: 39_357,
      ciclo: 'anual',
      parcelas: 3,
      plano: 'essencial',
    })
    expect(
      await assinarNoCartao(
        { d1: c.d1, api: c.api, plano: FOLGADO },
        // O valor vindo do navegador só confere o token; o total sai do servidor.
        pedido(contaId, agora, { ciclo: 'anual', parcelas: 3, valorCentavos: 39_357 }),
      ),
    ).toEqual({ resultado: 'pago' })

    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const assinatura = (await repo.obter())!
    const [enviado] = pedidosDa(c.api, assinatura.id)
    expect(enviado).toMatchObject({ valorCentavos: totalDoAnual(3), parcelas: 3 })
    expect([...c.api.cobrancas.values()].at(-1)).toMatchObject({ installmentCount: 3 })
    // O preço gravado é o do ano, sem o acréscimo; o pagamento leva o total das parcelas.
    expect(assinatura).toMatchObject({
      precoCentavos: PRECO_ANUAL_CENTAVOS,
      periodoAte: somarUmAno(agora),
    })
    expect((await repo.historico())[0]).toMatchObject({
      ciclo: 'anual',
      parcelas: 3,
      valorCentavos: 39_357,
    })
    expect(
      (await textosAoFundador(c)).some((t) => t.includes('Assinatura anual: R$ 383,20 (3x)')),
    ).toBe(true)
  })

  it('preço de oferta da recuperação não vale: o anual é sempre R$ 383,20', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-sem-desconto')
    const agora = Date.now()
    // Uma reserva mensal com preço de oferta (recuperação de 20%) trocada pelo anual.
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora })
    await daConta(c.d1, contaId).atualizar(assinaturas, { precoCentavos: 7_760 })
    const preparo = await prepararAssinaturaNoCartao(c.d1, contaId, agora + 1, FOLGADO, null, {
      ciclo: 'anual',
      parcelas: 1,
    })
    expect(preparo).toMatchObject({ valorCentavos: PRECO_ANUAL_CENTAVOS, ciclo: 'anual' })
    expect((await repo.obter())!).toMatchObject({ ciclo: 'anual' })
  })
})

describe('recusas do anual', () => {
  it('chave desligada: anual_indisponivel, sem reservar nem cobrar', async () => {
    const c = await cenario('desligado')
    const contaId = await criarContaDeTeste(c.d1, 'anual-desligado')
    expect(await assinarAnual(c, contaId, Date.now(), 1)).toEqual({
      resultado: 'anual_indisponivel',
    })
    expect(await repositorioDeAssinaturas(c.d1, contaId).obter()).toBeNull()
    expect(c.api.pedidosDeCobranca).toHaveLength(0)
  })

  it('mensal em vigor: anual_com_assinatura_em_vigor, e a mensal fica como estava', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-com-mensal')
    const agora = Date.now()
    expect(
      await assinarNoCartao({ d1: c.d1, api: c.api, plano: FOLGADO }, pedido(contaId, agora)),
    ).toEqual({ resultado: 'pago' })
    const antes = await repositorioDeAssinaturas(c.d1, contaId).obter()
    expect(await assinarAnual(c, contaId, agora + DIA_MS, 3)).toEqual({
      resultado: 'anual_com_assinatura_em_vigor',
    })
    expect(await repositorioDeAssinaturas(c.d1, contaId).obter()).toEqual(antes)
    expect(c.api.pedidosDeCobranca).toHaveLength(1)
  })

  it('parcelas ou ciclo fora do aceito: nada é reservado', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-parcelas')
    const agora = Date.now()
    const tentar = (extra: Record<string, unknown>) =>
      assinarNoCartao({ d1: c.d1, api: c.api, plano: FOLGADO }, pedido(contaId, agora, extra))
    expect(await tentar({ ciclo: 'mensal', parcelas: 3 })).toMatchObject({
      resultado: 'parcelas_invalidas',
    })
    expect(await tentar({ parcelas: 2 })).toMatchObject({ resultado: 'parcelas_invalidas' })
    expect(await tentar({ ciclo: 'anual', parcelas: 4 })).toMatchObject({
      resultado: 'parcelas_invalidas',
    })
    expect(await tentar({ ciclo: 'anual', parcelas: '3' })).toMatchObject({
      resultado: 'parcelas_invalidas',
    })
    expect(await tentar({ ciclo: 'semestral' })).toMatchObject({ resultado: 'ciclo_invalido' })
    expect(await repositorioDeAssinaturas(c.d1, contaId).obter()).toBeNull()
    expect(c.api.pedidosDeCobranca).toHaveLength(0)
  })
})

describe('avisos e renovação do anual', () => {
  it('aviso repetido no anual parcelado: aplica uma vez, com as parcelas e os 12 meses', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-aviso')
    const agora = Date.now()
    c.api.proximas.push({ tipo: 'pendente' })
    expect((await assinarAnual(c, contaId, agora, 3)).resultado).toBe('processando')
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const assinatura = (await repo.obter())!
    const cobranca = [...c.api.cobrancas.values()].find((x) =>
      x.metadata?.[CAMPO_DA_CHAVE]?.includes(assinatura.id),
    )!
    c.api.mudarStatus(cobranca.id, 'APPROVED')

    const deps = {
      d1: c.d1,
      api: () => c.api,
      whatsapp: () => ({}) as unknown as ProvedorWhatsApp,
    }
    const avisos = repositorioDeAvisos(c.d1)
    const gravar = async (instante: number) => {
      const id = `log_${crypto.randomUUID()}`
      const r = await avisos.registrar(
        {
          provedor: 'abacatepay',
          idNoProvedor: id,
          instancia: null,
          tipo: 'transparent.completed',
          corpo: { id, evento: 'transparent.completed', cobrancaId: cobranca.id, devMode: true },
        },
        instante,
      )
      return (await avisos.obter(r.id))!
    }
    const aviso = await gravar(agora + 1000)
    expect(await processarAvisoDoCartao(deps, aviso, agora + 1000)).toBe('pago')
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({ estado: 'ativa', ciclo: 'anual' })
    expect(depois.periodoAte).toBe(somarUmAno(agora + 1000))

    const relido = (await avisos.obter(aviso.id))!
    expect(await processarAvisoDoCartao(deps, relido, agora + 2000)).toBe('ja_processado')
    const outro = await gravar(agora + 3000)
    expect(await processarAvisoDoCartao(deps, outro, agora + 3000)).toBe('repetido')
    expect((await repo.obter())!.periodoAte).toBe(depois.periodoAte)
    const historico = await repo.historico()
    expect(historico).toHaveLength(1)
    expect(historico[0]).toMatchObject({ parcelas: 3, valorCentavos: 39_357, ciclo: 'anual' })
  })

  it('renova em 1x pelo preço gravado, sem desconto de permanência; recusa tenta de novo no dia seguinte', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-renova')
    const agora = Date.now()
    expect(await assinarAnual(c, contaId, agora, 3)).toEqual({ resultado: 'pago' })
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const assinatura = (await repo.obter())!
    const vencimento = somarUmAno(agora)
    expect(assinatura.proximaCobrancaEm).toBe(vencimento)
    // Uma oferta de permanência gravada por engano no anual não entra na renovação.
    await repositorioDePermanencia(c.d1, contaId).aceitar({
      assinaturaId: assinatura.id,
      meio: 'cartao',
      precoBaseCentavos: PRECO_ANUAL_CENTAVOS,
      periodoAte: vencimento,
      agora,
    })

    const devida = (await cobrancasDevidas(c.d1, vencimento, 'cartao')).find(
      (d) => d.contaId === contaId,
    )!
    expect(devida).toMatchObject({ valorCentavos: PRECO_ANUAL_CENTAVOS, tentativa: 1 })

    // Primeira tentativa recusada: nova tentativa em um dia, pelo mesmo valor e em 1x.
    c.api.proximas.push({ tipo: 'recusar' })
    expect(await cobrarRenovacao({ d1: c.d1, api: c.api }, devida, vencimento)).toBe('recusado')
    expect((await repo.obter())!.estado).toBe('em_tentativa')
    expect(await cobrarRenovacao({ d1: c.d1, api: c.api }, devida, vencimento + DIA_MS)).toBe(
      'pago',
    )

    const pedidos = pedidosDa(c.api, assinatura.id)
    expect(pedidos).toHaveLength(3)
    for (const renovacao of pedidos.slice(1)) {
      expect(renovacao).toMatchObject({
        valorCentavos: PRECO_ANUAL_CENTAVOS,
        cardToken: assinatura.idNoProvedor,
      })
      // À vista: sem `installmentCount`.
      expect(renovacao.parcelas ?? 1).toBe(1)
    }
    // Mantém o dia de cobrança: o novo ano emenda no anterior.
    const renovada = (await repo.obter())!
    expect(renovada).toMatchObject({
      estado: 'ativa',
      ciclo: 'anual',
      precoCentavos: PRECO_ANUAL_CENTAVOS,
      periodoAte: somarUmAno(vencimento),
    })
    expect((await repo.historico())[0]).toMatchObject({
      estado: 'pago',
      ciclo: 'anual',
      parcelas: 1,
      valorCentavos: PRECO_ANUAL_CENTAVOS,
    })
  })

  it('quem volta depois de vencer e escolhe 3x: o preparo e a cobrança levam o mesmo total, em 3x', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-volta-3x')
    const agora = Date.now()
    expect(await assinarAnual(c, contaId, agora, 1)).toEqual({ resultado: 'pago' })
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const assinatura = (await repo.obter())!
    const vencimento = somarUmAno(agora)
    const devida = { contaId, assinaturaId: assinatura.id }
    // Renovação e as três novas tentativas recusadas: vence (a vaga ainda é dela, pela reativação).
    for (const dia of [0, 1, 3, 5]) {
      c.api.proximas.push({ tipo: 'recusar' })
      await cobrarRenovacao({ d1: c.d1, api: c.api }, devida, vencimento + dia * DIA_MS)
    }
    const volta = vencimento + 6 * DIA_MS
    expect((await repo.resumo(volta)).situacao).toBe('vencida_leitura')

    const preparo = await prepararAssinaturaNoCartao(c.d1, contaId, volta, FOLGADO, null, {
      ciclo: 'anual',
      parcelas: 3,
    })
    expect(preparo).toMatchObject({ resultado: 'reativar', valorCentavos: totalDoAnual(3) })
    expect(
      await assinarNoCartao(
        { d1: c.d1, api: c.api, plano: FOLGADO },
        pedido(contaId, volta, { ciclo: 'anual', parcelas: 3, valorCentavos: totalDoAnual(3) }),
      ),
    ).toEqual({ resultado: 'pago' })
    const enviado = pedidosDa(c.api, assinatura.id).at(-1)
    expect(enviado).toMatchObject({ valorCentavos: totalDoAnual(3), parcelas: 3 })
    expect((await repo.historico())[0]).toMatchObject({
      estado: 'pago',
      parcelas: 3,
      valorCentavos: totalDoAnual(3),
    })
    expect((await repo.obter())!).toMatchObject({ estado: 'ativa', periodoAte: somarUmAno(volta) })
  })

  it('reembolso pelo painel do parcelado devolve o total das parcelas e encerra', async () => {
    const c = await cenario()
    const contaId = await criarContaDeTeste(c.d1, 'anual-reembolso')
    const agora = Date.now()
    expect(await assinarAnual(c, contaId, agora, 3)).toEqual({ resultado: 'pago' })
    const r = await reembolsarPeloPainel(
      {
        d1: c.d1,
        contaId,
        agora: agora + 1000,
        abacatepay: () => c.api,
        woovi: () => {
          throw new Error('sem Woovi no cartão')
        },
        whatsapp: () => ({ removerConexao: async () => {} }) as unknown as ProvedorWhatsApp,
      },
      { devolverNoProvedor: true, motivo: 'Garantia' },
    )
    expect(r).toMatchObject({ ok: true, provedor: 'abacatepay', valorCentavos: 39_357 })
    expect(c.api.reembolsos).toHaveLength(1)
    expect((await repositorioDeAssinaturas(c.d1, contaId).resumo(agora + 1000)).situacao).toBe(
      'encerrada',
    )
  })
})
