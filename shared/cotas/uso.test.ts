import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { EstadoDoPagamento } from '../contratos/assinatura'
import type { IdConta } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import { daConta, global } from '../db/dono'
import { assinaturas, buscas, configuracoes, contas, filaDeEnvio, pagamentos } from '../db/esquema'
import { repositorioDeCampanhas } from '../db/repos/campanhas/campanhas'
import { criarLeads } from '../db/repos/campanhas/testes/apoio'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { repositorioDeLeads } from '../db/repos/leads/leads'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../db/testes/isolamento'
import { br } from '../regras/testes/apoio'
import { COTA_MENSAL_DA_RECEITA } from '../contratos/receita'
import { criarAdicional } from '../db/repos/adicionais/testes/apoio'
import { cotaDaReceita, mensagemDeCotaDaReceitaEsgotada } from './receita'
import {
  buscasDoLimite,
  CHAMADAS_POR_ADICIONAL,
  CHAMADAS_POR_MES,
  CHAMADAS_POR_MES_ANTIGAS,
  CORTE_DA_COTA_ANTIGA,
  mesDaCota,
  PERIODO_PRESUMIDO_MS,
} from './busca'
import { DIAS_DE_ESTOQUE } from './estoque'
import { chamadasNoMes, estoqueDaConta, limiteDeChamadas, usoDoMes } from './uso'

const AGORA = br('2026-11-15T10:00')

async function buscou(d1: D1Database, contaId: IdConta, criadoEm: number, chamadasAoMaps: number) {
  await daConta(d1, contaId).inserir(buscas, {
    id: crypto.randomUUID(),
    nicho: 'clínica',
    cidade: 'Santo André',
    chamadasAoMaps,
    criadoEm,
  })
}

describe('uso da cota no mês', () => {
  it('soma as chamadas ao Google do mês de Brasília, sem o mês anterior', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    await buscou(d1, conta, br('2026-10-31T22:00'), 3) // ainda outubro em Brasília
    await buscou(d1, conta, br('2026-11-01T00:00'), 3)
    await buscou(d1, conta, br('2026-11-14T09:00'), 2)
    await buscou(d1, conta, br('2026-12-01T00:00'), 3) // mês seguinte
    expect(await chamadasNoMes(d1, conta, AGORA)).toBe(5)
    expect(await usoDoMes(d1, conta, AGORA)).toMatchObject({
      nivel: 'livre',
      usadas: 5,
      restantes: 295,
      podeBuscar: true,
    })
  })

  it('esgota no limite e renova no mês seguinte', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    for (let i = 0; i < 4; i += 1) await buscou(d1, conta, br('2026-11-10T10:00') + i, 3)
    expect((await usoDoMes(d1, conta, AGORA, 12)).podeBuscar).toBe(false)
    expect((await usoDoMes(d1, conta, AGORA, 15)).nivel).toBe('aviso')
    expect((await usoDoMes(d1, conta, br('2026-12-01T00:00'), 12)).podeBuscar).toBe(true)
  })

  it('a conta do fundador não tem cota', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'fundador')
    await daConta(d1, conta).atualizar(contas, { papel: 'fundador' })
    for (let i = 0; i < 4; i += 1) await buscou(d1, conta, br('2026-11-10T10:00') + i, 3)
    expect(await usoDoMes(d1, conta, AGORA, 6)).toMatchObject({
      nivel: 'ilimitada',
      usadas: 12,
      podeBuscar: true,
    })
  })
})

/** Pagamento da assinatura da conta (cria a assinatura na primeira vez). */
async function pagou(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    pagoEm: number
    periodoAte: number | null
    estado?: EstadoDoPagamento
    meio?: 'cartao' | 'pix_automatico'
  },
) {
  const escopo = daConta(d1, contaId)
  const meio = dados.meio ?? 'cartao'
  let assinatura = await escopo.primeiro(assinaturas)
  if (!assinatura) {
    await escopo.inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'ativa',
      meio,
      precoCentavos: 14_700,
      criadoEm: dados.pagoEm,
      atualizadoEm: dados.pagoEm,
    })
    assinatura = await escopo.primeiro(assinaturas)
  }
  await escopo.inserir(pagamentos, {
    id: crypto.randomUUID(),
    assinaturaId: assinatura!.id,
    provedor: meio === 'cartao' ? 'abacatepay' : 'woovi',
    meio,
    idNoProvedor: crypto.randomUUID(),
    valorCentavos: 14_700,
    estado: dados.estado ?? 'pago',
    periodoDe: dados.periodoAte === null ? null : dados.pagoEm,
    periodoAte: dados.periodoAte,
    pagoEm: dados.pagoEm,
    criadoEm: dados.pagoEm,
    atualizadoEm: dados.pagoEm,
  })
}

describe('limite de chamadas da conta', () => {
  const ANTES = CORTE_DA_COTA_ANTIGA - 3 * DIA_MS
  const DEPOIS = CORTE_DA_COTA_ANTIGA + 2 * DIA_MS
  const FIM = ANTES + 30 * DIA_MS
  /** Dia 1º (Brasília) do mês seguinte ao do fim do período pago antes do corte. */
  const VIRADA = mesDaCota(FIM).fim

  it('quem pagou antes de a cota baixar mantém 600 até o fim do mês em que o período acaba, no cartão e no Pix', async () => {
    const d1 = bancoDeTeste()
    for (const meio of ['cartao', 'pix_automatico'] as const) {
      const conta = await criarContaDeTeste(d1, 'cota')
      await pagou(d1, conta, { pagoEm: ANTES, periodoAte: FIM, meio })
      expect(await limiteDeChamadas(d1, conta, DEPOIS)).toBe(CHAMADAS_POR_MES_ANTIGAS)
      expect(await limiteDeChamadas(d1, conta, FIM - 1)).toBe(CHAMADAS_POR_MES_ANTIGAS)
      // O período acabou no meio do mês: a cota antiga segue até o dia 1º, com ou sem renovação.
      expect(await limiteDeChamadas(d1, conta, FIM)).toBe(CHAMADAS_POR_MES_ANTIGAS)
      await pagou(d1, conta, { pagoEm: FIM, periodoAte: FIM + 30 * DIA_MS, meio })
      expect(await limiteDeChamadas(d1, conta, FIM + DIA_MS)).toBe(CHAMADAS_POR_MES_ANTIGAS)
      expect(await limiteDeChamadas(d1, conta, VIRADA - 1)).toBe(CHAMADAS_POR_MES_ANTIGAS)
      // Virou o mês: vale a cota nova, mesmo com a renovação em curso.
      expect(await limiteDeChamadas(d1, conta, VIRADA)).toBe(CHAMADAS_POR_MES)
    }
  })

  it('período que acabou no dia 5: 600 no dia 20 do mesmo mês e 300 no dia 1º seguinte', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    await pagou(d1, conta, { pagoEm: br('2026-11-05T09:00'), periodoAte: br('2026-12-05T09:00') })
    expect(await limiteDeChamadas(d1, conta, br('2026-12-05T08:59'))).toBe(CHAMADAS_POR_MES_ANTIGAS)
    expect(await limiteDeChamadas(d1, conta, br('2026-12-05T09:00'))).toBe(CHAMADAS_POR_MES_ANTIGAS)
    expect(await limiteDeChamadas(d1, conta, br('2026-12-20T10:00'))).toBe(CHAMADAS_POR_MES_ANTIGAS)
    expect(await limiteDeChamadas(d1, conta, br('2026-12-31T23:59'))).toBe(CHAMADAS_POR_MES_ANTIGAS)
    expect(await limiteDeChamadas(d1, conta, br('2027-01-01T00:00'))).toBe(CHAMADAS_POR_MES)
  })

  it('renovação no meio do mês com 400 chamadas usadas continua buscando', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    const renovacao = br('2026-12-05T09:00')
    await pagou(d1, conta, { pagoEm: br('2026-11-05T09:00'), periodoAte: renovacao })
    await buscou(d1, conta, br('2026-12-03T10:00'), 400)
    await pagou(d1, conta, { pagoEm: renovacao, periodoAte: br('2027-01-05T09:00') })
    expect(await usoDoMes(d1, conta, br('2026-12-05T09:01'))).toMatchObject({
      nivel: 'livre',
      usadas: 400,
      limite: 600,
      restantes: 200,
      podeBuscar: true,
    })
    // No mês seguinte o uso zera e o limite é o novo.
    expect(await usoDoMes(d1, conta, br('2027-01-01T00:00'))).toMatchObject({
      usadas: 0,
      limite: 300,
      podeBuscar: true,
    })
  })

  it('período que acabou no mês anterior, ou na virada exata do mês, fica com 300', async () => {
    const d1 = bancoDeTeste()
    const mesAnterior = await criarContaDeTeste(d1, 'cota')
    await pagou(d1, mesAnterior, {
      pagoEm: br('2026-10-28T09:00'),
      periodoAte: br('2026-11-28T09:00'),
    })
    expect(await limiteDeChamadas(d1, mesAnterior, br('2026-11-30T23:59'))).toBe(
      CHAMADAS_POR_MES_ANTIGAS,
    )
    expect(await limiteDeChamadas(d1, mesAnterior, br('2026-12-01T00:00'))).toBe(CHAMADAS_POR_MES)
    expect(await limiteDeChamadas(d1, mesAnterior, br('2026-12-20T10:00'))).toBe(CHAMADAS_POR_MES)

    // Período que termina à meia-noite do dia 1º não alcança o mês novo.
    const naVirada = await criarContaDeTeste(d1, 'cota')
    await pagou(d1, naVirada, {
      pagoEm: br('2026-11-01T00:00'),
      periodoAte: br('2026-12-01T00:00'),
    })
    expect(await limiteDeChamadas(d1, naVirada, br('2026-11-30T23:59'))).toBe(
      CHAMADAS_POR_MES_ANTIGAS,
    )
    expect(await limiteDeChamadas(d1, naVirada, br('2026-12-01T00:00'))).toBe(CHAMADAS_POR_MES)
  })

  it('o uso do mês mostra o limite da conta: 300 usadas ainda deixam buscar', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    await pagou(d1, conta, { pagoEm: ANTES, periodoAte: FIM })
    await buscou(d1, conta, DEPOIS - 1, 300)
    expect(await usoDoMes(d1, conta, DEPOIS)).toMatchObject({
      nivel: 'livre',
      usadas: 300,
      limite: 600,
      restantes: 300,
      percentual: 50,
      podeBuscar: true,
    })
    // Com o limite passado por quem chama, vale o passado.
    expect((await usoDoMes(d1, conta, DEPOIS, 300)).podeBuscar).toBe(false)
  })

  it('assinante novo, pagamento reembolsado, pendente ou que falhou ficam com 300', async () => {
    const d1 = bancoDeTeste()
    const nova = await criarContaDeTeste(d1, 'cota')
    await pagou(d1, nova, { pagoEm: CORTE_DA_COTA_ANTIGA, periodoAte: FIM + 3 * DIA_MS })
    expect(await limiteDeChamadas(d1, nova, DEPOIS)).toBe(CHAMADAS_POR_MES)

    for (const estado of ['reembolsado', 'pendente', 'falhou'] as const) {
      const conta = await criarContaDeTeste(d1, 'cota')
      await pagou(d1, conta, { pagoEm: ANTES, periodoAte: FIM, estado })
      expect(await limiteDeChamadas(d1, conta, DEPOIS)).toBe(CHAMADAS_POR_MES)
      await buscou(d1, conta, DEPOIS - 1, 300)
      expect((await usoDoMes(d1, conta, DEPOIS)).podeBuscar).toBe(false)
    }

    const semPagamento = await criarContaDeTeste(d1, 'cota')
    expect(await limiteDeChamadas(d1, semPagamento, DEPOIS)).toBe(CHAMADAS_POR_MES)
  })

  it('pagamento antigo sem período gravado vale 30 dias a partir do pagamento', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    await pagou(d1, conta, { pagoEm: ANTES, periodoAte: null })
    const fimPresumido = ANTES + PERIODO_PRESUMIDO_MS
    expect(await limiteDeChamadas(d1, conta, fimPresumido - 1)).toBe(CHAMADAS_POR_MES_ANTIGAS)
    // O período presumido acabou no meio do mês: a cota antiga vai até o dia 1º seguinte.
    expect(await limiteDeChamadas(d1, conta, mesDaCota(fimPresumido).fim - 1)).toBe(
      CHAMADAS_POR_MES_ANTIGAS,
    )
    expect(await limiteDeChamadas(d1, conta, mesDaCota(fimPresumido).fim)).toBe(CHAMADAS_POR_MES)
  })

  it('a conta do fundador segue sem cota, com ou sem pagamento antigo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'fundador')
    await daConta(d1, conta).atualizar(contas, { papel: 'fundador' })
    await pagou(d1, conta, { pagoEm: ANTES, periodoAte: FIM })
    await buscou(d1, conta, DEPOIS - 1, 900)
    expect(await usoDoMes(d1, conta, DEPOIS)).toMatchObject({
      nivel: 'ilimitada',
      limite: null,
      podeBuscar: true,
    })
  })
})

// Fase 1 da rampa: a busca trava com três dias de envio na fila.
const LIMITE_DO_ESTOQUE = 30 * DIAS_DE_ESTOQUE

describe('estoque de leads com campanha arquivada', () => {
  async function contaComCampanha(quantos: number) {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'estoque')
    const leads = await criarLeads(d1, conta, quantos)
    const campanhas = repositorioDeCampanhas(d1, conta)
    const { campanha } = await campanhas.criar(
      { nome: 'Salões', estilo: 'direto', leadIds: leads.map((l) => l.id) },
      Date.now(),
    )
    return { d1, conta, leads, campanhas, campanha }
  }

  it('arquivar a campanha libera a busca: as empresas saem do estoque', async () => {
    const { d1, conta, campanhas, campanha } = await contaComCampanha(LIMITE_DO_ESTOQUE)
    expect(await estoqueDaConta(d1, conta)).toMatchObject({
      travada: true,
      naFila: LIMITE_DO_ESTOQUE,
      emBuscas: 0,
    })
    await campanhas.arquivar(campanha.id, Date.now())
    expect(await estoqueDaConta(d1, conta)).toMatchObject({
      travada: false,
      naFila: 0,
      emBuscas: 0,
      total: 0,
    })
  })

  it('a empresa de campanha arquivada volta a contar na fila ao entrar em outra campanha', async () => {
    const { d1, conta, leads, campanhas, campanha } = await contaComCampanha(LIMITE_DO_ESTOQUE)
    await campanhas.arquivar(campanha.id, Date.now())
    await campanhas.criar(
      { nome: 'Salões de novo', estilo: 'direto', leadIds: leads.map((l) => l.id) },
      Date.now(),
    )
    expect(await estoqueDaConta(d1, conta)).toMatchObject({
      travada: true,
      naFila: LIMITE_DO_ESTOQUE,
      emBuscas: 0,
    })
  })

  it('lead cancelado por outro motivo ou já abordado não volta ao estoque', async () => {
    const { d1, conta, leads, campanhas, campanha } = await contaComCampanha(LIMITE_DO_ESTOQUE)
    const escopo = daConta(d1, conta)
    await escopo.atualizar(filaDeEnvio, { estado: 'cancelado', motivoDoCancelamento: 'reservado' })
    await repositorioDeLeads(d1, conta).marcarAbordado(leads[0].id, Date.now())
    await campanhas.arquivar(campanha.id, Date.now())
    expect(await estoqueDaConta(d1, conta)).toMatchObject({
      travada: false,
      naFila: 0,
      emBuscas: 0,
    })
  })
})

describe('estoque somado entre os vendedores', () => {
  it('soma o ritmo dos vendedores ativos e libera quando um vendedor conectado tem menos de 1 dia de fila', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'estoque')
    const leads = await criarLeads(d1, conta, LIMITE_DO_ESTOQUE * 2)
    await repositorioDeCampanhas(d1, conta).criar(
      { nome: 'Salões', estilo: 'direto', leadIds: leads.map((l) => l.id) },
      Date.now(),
    )
    expect(await estoqueDaConta(d1, conta)).toMatchObject({ travada: true, ritmo: 30 })

    const adicional = await criarAdicional(d1, conta, { criadoEm: Date.now() })
    // Desconectado, ele só soma o ritmo: 180 empresas para 60 por dia ainda trava.
    expect(await estoqueDaConta(d1, conta)).toMatchObject({ travada: true, ritmo: 60 })
    const conexoes = repositorioDeConexoes(d1, conta, adicional)
    await conexoes.registrar({ instancia: 'pj-closer-adicional-1' }, Date.now())
    await conexoes.registrarEstado({ estado: 'conectada' }, Date.now())
    // Conectado e com a fila vazia: a busca libera para ele não ficar parado.
    expect(await estoqueDaConta(d1, conta)).toMatchObject({ travada: false, ritmo: 60 })
  })
})

testarIsolamento('cota de busca', {
  async semear(d1, contaA) {
    await buscou(d1, contaA, br('2026-11-10T10:00'), 3)
    await pagou(d1, contaA, {
      pagoEm: CORTE_DA_COTA_ANTIGA - DIA_MS,
      periodoAte: CORTE_DA_COTA_ANTIGA + 60 * DIA_MS,
    })
  },
  tentativas: {
    'contar as chamadas de A': (d1, contaB) => chamadasNoMes(d1, contaB, AGORA),
    'ver o uso de A': async (d1, contaB) => (await usoDoMes(d1, contaB, AGORA)).usadas,
    'ganhar o limite antigo de A': async (d1, contaB) =>
      (await limiteDeChamadas(d1, contaB, CORTE_DA_COTA_ANTIGA + DIA_MS)) ===
      CHAMADAS_POR_MES_ANTIGAS,
  },
})

describe('cota única da conta com vendedores adicionais', () => {
  it('cada adicional em vigor no mês soma 90 chamadas no Google e 100 buscas na Receita, até o fim do mês', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    // A vaga liberada só vale com a conta em acesso: trial dado pelo fundador até fevereiro.
    await daConta(d1, conta).atualizar(contas, { trialAte: br('2027-02-01T00:00') })
    const dez = br('2026-12-10T10:00')
    expect(await limiteDeChamadas(d1, conta, dez)).toBe(CHAMADAS_POR_MES)
    expect((await cotaDaReceita(d1, conta, dez)).limite).toBe(COTA_MENSAL_DA_RECEITA)

    // Um pago em 05/12 (período até 05/01) e um liberado que o fundador encerrou em 20/12.
    await criarAdicional(d1, conta, {
      criadoEm: br('2026-12-05T10:00'),
      pagoEm: br('2026-12-05T10:00'),
      periodoAte: br('2027-01-05T10:00'),
    })
    expect(await limiteDeChamadas(d1, conta, dez)).toBe(CHAMADAS_POR_MES + CHAMADAS_POR_ADICIONAL)
    await criarAdicional(d1, conta, {
      origem: 'liberada',
      criadoEm: br('2026-12-06T10:00'),
      estado: 'encerrado',
      encerradoEm: br('2026-12-20T10:00'),
    })
    const comDois = await usoDoMes(d1, conta, br('2026-12-31T23:00'))
    expect(comDois.limite).toBe(480)
    expect(buscasDoLimite(comDois)).toBe(160)
    const receita = await cotaDaReceita(d1, conta, br('2026-12-31T23:00'))
    expect(receita.limite).toBe(300)
    expect(mensagemDeCotaDaReceitaEsgotada(receita, dez)).toContain('as 300 buscas')

    // Virou o mês: o encerrado sai; o pago ainda tem período em janeiro.
    expect(await limiteDeChamadas(d1, conta, br('2027-01-01T00:00'))).toBe(390)
    expect((await cotaDaReceita(d1, conta, br('2027-01-01T00:00'))).limite).toBe(200)
    expect(await limiteDeChamadas(d1, conta, br('2027-02-01T00:00'))).toBe(CHAMADAS_POR_MES)
  })
})

describe('o triplo de buscas no Completo (seção 20)', () => {
  it('triplica a parte da assinatura do Completo pago com a chave ligada ou não, e volta na descida', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cota')
    const dez = br('2026-12-10T10:00')
    await pagou(d1, conta, { pagoEm: dez, periodoAte: dez + 30 * DIA_MS })
    // Essencial com a chave desligada (sem a linha): como hoje.
    expect(await limiteDeChamadas(d1, conta, dez)).toBe(CHAMADAS_POR_MES)
    expect((await cotaDaReceita(d1, conta, dez)).limite).toBe(COTA_MENSAL_DA_RECEITA)
    await daConta(d1, conta).atualizar(assinaturas, {
      plano: 'crescimento',
      descidaDoPlanoEm: br('2027-01-09T10:00'),
      iniciadaEm: dez,
      periodoAte: br('2027-01-09T10:00'),
    })
    // O plano gravado vale sempre: desligar a chave não tira o benefício de quem paga o Completo.
    expect(await limiteDeChamadas(d1, conta, dez)).toBe(900)
    expect((await cotaDaReceita(d1, conta, dez)).limite).toBe(300)

    await global(d1).inserir(configuracoes, { chave: 'planos', valor: 'ligado', atualizadoEm: dez })
    expect(await limiteDeChamadas(d1, conta, dez)).toBe(900)
    expect((await cotaDaReceita(d1, conta, dez)).limite).toBe(300)
    // Depois da descida marcada, o Essencial.
    expect(await limiteDeChamadas(d1, conta, br('2027-01-09T10:00'))).toBe(CHAMADAS_POR_MES)
  })
})
