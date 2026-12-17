// Painel administrativo: os números dos assinantes e o custo real por cliente. Só lê. Fica fora de
// `admin.ts` de propósito: a tela tem página própria.
//
// Quem entra: contas de cliente (nem a do fundador nem as de teste) que já pagaram ao menos uma vez
// e não estão isentas.
//
// O painel lê poucas contas (as pagantes), então as regras rodam aqui, sobre as linhas, com teto.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { PRECO_ANUAL_CENTAVOS } from '../../../assinatura/anual'
import { comTetoDoPrecoDoPlano } from '../../../assinatura/planos'
import type {
  CicloDaAssinatura,
  EstadoDaAssinatura,
  EstadoDoPagamento,
  PlanoDaAssinatura,
} from '../../../contratos/assinatura'
import { ORIGENS_DO_LEAD, type OrigemDoLead } from '../../../contratos/receita'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import type { ItemDeUso, UsoDoMes } from '../../../contratos/uso'
import {
  CAMBIO_PADRAO,
  CHAVE_DO_CAMBIO,
  CAMBIO_MAXIMO,
  CAMBIO_MINIMO,
  custoDoMes,
  lerCambio,
  limitesDoMes,
  type RubricaDoCusto,
} from '../../../custo/precos'
import { entreContas, global } from '../../dono'
import {
  assinaturas,
  configuracoes,
  conexoes,
  conversas,
  eventosDeSaude,
  leads,
  pagamentos,
  usoPorMes,
} from '../../esquema'
import { assinantesPagantes } from '../assinaturas/assinaturas'

const MOTIVO =
  'painel administrativo: grupos de preço (Black Friday e preço de sempre) e custo por cliente'

/** Teto de linhas lidas por consulta. Passou disto, a tela avisa que os números estão cortados. */
export const LIMITE_DE_LINHAS_DOS_GRUPOS = 5_000

/** Conta de cliente (nem a do fundador nem de teste), pela coluna `conta_id` de `tabela`. */
function deCliente(tabela: string) {
  return sql.raw(`exists (select 1 from contas cl where cl.id = ${tabela}.conta_id
    and cl.papel <> 'fundador' and cl.teste = 0)`)
}

/**
 * Quanto a assinatura vale por mês no MRR (seção 17): no mensal, o preço gravado com o teto do
 * vigente (como na cobrança); no anual, o preço gravado do ano dividido por 12 (R$ 342 → R$ 28,50).
 * A mesma regra de `assinantesPagantes`, que faz a conta no SQL.
 */
export function mensalDaAssinatura(
  precoCentavos: number,
  ciclo: CicloDaAssinatura,
  plano: PlanoDaAssinatura = 'essencial',
): number {
  return ciclo === 'anual'
    ? Math.round(precoCentavos / 12)
    : comTetoDoPrecoDoPlano(precoCentavos, ciclo, plano)
}

/** Cancelou: pela tela da conta (`contas.cancelada_em`) ou na assinatura. */
function cancelouSql() {
  return sql<number>`case when ${assinaturas.canceladaEm} is not null or exists (
    select 1 from contas cc where cc.id = ${assinaturas.contaId} and cc.cancelada_em is not null)
    then 1 else 0 end`
}

export interface NumerosDoGrupo {
  /** Contas que já pagaram ao menos uma vez neste grupo. */
  assinaram: number
  /**
   * Pagantes agora (ativa, ou em nova tentativa depois de já ter pago) que vão renovar: a
   * cancelada no período pago fica de fora, como na visão geral.
   */
  pagantes: number
  /** Soma do preço mensal desses pagantes (o anual por 12), em centavos. */
  mrrCentavos: number
  /**
   * Renovação no segundo mês: entre as contas que já chegaram à data da segunda cobrança (fim do
   * primeiro período pago), quantas tiveram um segundo pagamento confirmado e não reembolsado.
   * `taxa` é `null` sem nenhuma conta nessa data.
   */
  renovacao: { chegaram: number; renovaram: number; taxa: number | null }
  /** Contas do grupo que cancelaram (pela tela da conta ou na assinatura). */
  cancelamentos: number
  /** Contas do grupo com algum pagamento reembolsado, e o total devolvido. */
  reembolsos: number
  reembolsadoCentavos: number
  /**
   * Custo e receita médios no mês escolhido, entre as contas do grupo com período pago dentro do
   * mês. Receita: o valor pago de fato no mês (o último pagamento confirmado, sem reembolso, cujo
   * período toca o mês; 0 se o único foi reembolsado). No anual, o preço do ano dividido por 12 (o
   * pagamento cobre 12 meses; sem o acréscimo do parcelado). Margem: receita menos custo.
   */
  mes: {
    clientes: number
    custoMedioCentavos: number | null
    receitaMediaCentavos: number | null
    margemCentavos: number | null
  }
}

export interface ComparacaoDosGrupos {
  /** Mês de Brasília (`AAAA-MM`) do custo. */
  mes: string
  /** Reais por dólar em uso; `padrao` quando o painel ainda não gravou um. */
  cambio: { valor: number; padrao: boolean; minimo: number; maximo: number }
  /** MRR de todos os pagantes, como na visão geral. */
  total: { pagantes: number; mrrCentavos: number }
  assinantes: NumerosDoGrupo
  /** Custo do mês em todas as contas de cliente, pagantes ou não (onboarding, prévia, trial). */
  custoDoMes: {
    totalCentavos: number
    contas: number
    porRubrica: Partial<Record<RubricaDoCusto, number>>
    /** Parte do total que veio de contas sem período pago no mês. */
    deQuemNaoPagouCentavos: number
  }
  /** Alguma consulta bateu no teto de linhas: os números podem estar incompletos. */
  cortado: boolean
}

interface AssinaturaLida {
  contaId: string
  estado: EstadoDaAssinatura
  ciclo: CicloDaAssinatura
  plano: PlanoDaAssinatura
  precoCentavos: number
  iniciadaEm: Instante | null
  canceladaEm: Instante | null
  cancelou: number
}

interface PagamentoLido {
  contaId: string
  estado: EstadoDoPagamento
  ciclo: CicloDaAssinatura
  valorCentavos: number
  periodoDe: Instante | null
  periodoAte: Instante | null
  pagoEm: Instante | null
  criadoEm: Instante
}

/**
 * Pagante que vai renovar: a mesma regra de `assinantesPagantes` (`paganteSql` sem a cancelada),
 * sem a isenta.
 */
function pagante(a: AssinaturaLida): boolean {
  if (a.canceladaEm !== null) return false
  return a.estado === 'ativa' || (a.estado === 'em_tentativa' && a.iniciadaEm !== null)
}

/**
 * Receita da conta no mês: o último pagamento confirmado cujo período toca o mês, ou 0. Pagamento
 * do anual entra pelo preço do ano (`precoAnualCentavos`, o gravado) dividido por 12.
 */
export function receitaNoMes(
  pagos: readonly PagamentoLido[],
  inicio: Instante,
  fim: Instante,
  precoAnualCentavos: number = PRECO_ANUAL_CENTAVOS,
): number {
  const quando = (p: PagamentoLido) => p.pagoEm ?? p.criadoEm
  const [ultimo] = pagos
    .filter((p) => p.estado === 'pago' && tocaOMes(p, inicio, fim))
    .sort((a, b) => quando(b) - quando(a))
  if (!ultimo) return 0
  return ultimo.ciclo === 'anual' ? Math.round(precoAnualCentavos / 12) : ultimo.valorCentavos
}

/** Período pago (de um pagamento pago ou reembolsado) que toca o mês. */
function tocaOMes(p: PagamentoLido, inicio: Instante, fim: Instante): boolean {
  const de = p.periodoDe ?? p.pagoEm ?? p.criadoEm
  const ate = p.periodoAte ?? de + 30 * DIA_MS
  return de < fim && ate > inicio
}

/** Renovação no segundo mês de uma conta, ou `null` se ela não chegou à data da segunda cobrança. */
export function renovouNoSegundoMes(
  pagos: readonly PagamentoLido[],
  agora: Instante,
): boolean | null {
  const quando = (p: PagamentoLido) => p.pagoEm ?? p.criadoEm
  const ordem = [...pagos].sort((a, b) => quando(a) - quando(b))
  const primeiro = ordem[0]
  if (!primeiro) return null
  const segundaCobranca = primeiro.periodoAte ?? quando(primeiro) + 30 * DIA_MS
  if (segundaCobranca > agora) return null
  return ordem.slice(1).some((p) => p.estado === 'pago')
}

function media(soma: number, quantos: number): number | null {
  return quantos > 0 ? Math.round(soma / quantos) : null
}

/** Câmbio em uso: o gravado no painel ou o padrão. */
export async function cambioEmUso(d1: D1Database): Promise<{ valor: number; padrao: boolean }> {
  const linha = await global(d1).primeiro(configuracoes, eq(configuracoes.chave, CHAVE_DO_CAMBIO))
  const lido = lerCambio(linha?.valor)
  return lido === null ? { valor: CAMBIO_PADRAO, padrao: true } : { valor: lido, padrao: false }
}

/** Grava o câmbio (reais por dólar). Devolve `false` se o valor estiver fora da faixa. */
export async function gravarCambio(
  d1: D1Database,
  valor: number,
  agora: Instante,
): Promise<boolean> {
  const texto = String(valor)
  if (lerCambio(texto) === null) return false
  await global(d1)
    .inserir(configuracoes, { chave: CHAVE_DO_CAMBIO, valor: texto, atualizadoEm: agora })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor: texto, atualizadoEm: agora } })
  return true
}

/** Os números dos dois grupos e o custo do mês `mes` (`AAAA-MM`). */
export async function compararGrupos(
  d1: D1Database,
  agora: Instante,
  mes: string,
): Promise<ComparacaoDosGrupos> {
  const escopo = entreContas(d1, MOTIVO)
  const { inicio, fim } = limitesDoMes(mes)
  const teto = LIMITE_DE_LINHAS_DOS_GRUPOS

  const [lidas, pagos, usos, comConexao, cambio, total] = await Promise.all([
    escopo
      .selecionarCampos(
        {
          contaId: assinaturas.contaId,
          estado: assinaturas.estado,
          ciclo: assinaturas.ciclo,
          plano: assinaturas.plano,
          precoCentavos: assinaturas.precoCentavos,
          iniciadaEm: assinaturas.iniciadaEm,
          canceladaEm: assinaturas.canceladaEm,
          cancelou: cancelouSql(),
        },
        assinaturas,
        and(sql`${assinaturas.meio} <> 'isenta'`, deCliente('assinaturas')),
      )
      .limit(teto) as Promise<AssinaturaLida[]>,
    escopo
      .selecionarCampos(
        {
          contaId: pagamentos.contaId,
          estado: pagamentos.estado,
          ciclo: pagamentos.ciclo,
          valorCentavos: pagamentos.valorCentavos,
          periodoDe: pagamentos.periodoDe,
          periodoAte: pagamentos.periodoAte,
          pagoEm: pagamentos.pagoEm,
          criadoEm: pagamentos.criadoEm,
        },
        pagamentos,
        and(
          inArray(pagamentos.estado, ['pago', 'reembolsado']),
          // A diferença da subida ao Completo (seção 20) não é mensalidade nem renovação.
          eq(pagamentos.tipo, 'mensalidade'),
          deCliente('pagamentos'),
        ),
      )
      .limit(teto) as Promise<PagamentoLido[]>,
    escopo
      .selecionarCampos(
        {
          contaId: usoPorMes.contaId,
          item: usoPorMes.item,
          chamadas: usoPorMes.chamadas,
          tokensEntrada: usoPorMes.tokensEntrada,
          tokensEmCache: usoPorMes.tokensEmCache,
          tokensSaida: usoPorMes.tokensSaida,
          quantidade: usoPorMes.quantidade,
        },
        usoPorMes,
        and(eq(usoPorMes.mes, mes), deCliente('uso_por_mes')),
      )
      .limit(teto),
    // Conexão que existiu em algum momento do mês: o WhatsMiau cobra a vaga, conectada ou não. Uma
    // por vendedor (seção 16).
    escopo
      .selecionarCampos(
        {
          contaId: sql<string>`distinct ${conexoes.contaId}`,
          vendedorId: sql<string>`${conexoes.vendedorId}`,
        },
        conexoes,
        and(
          sql`${conexoes.criadoEm} < ${fim}`,
          sql`(${conexoes.removidaEm} is null or ${conexoes.removidaEm} >= ${inicio})`,
          deCliente('conexoes'),
        ),
      )
      .limit(teto),
    cambioEmUso(d1),
    assinantesPagantes(d1),
  ])
  const cortado = [lidas, pagos, usos, comConexao].some((linhas) => linhas.length >= teto)

  // Custo de cada conta no mês.
  const usosPorConta = new Map<string, UsoDoMes[]>()
  for (const { contaId, ...uso } of usos) {
    const lista = usosPorConta.get(contaId) ?? []
    lista.push({ ...uso, item: uso.item as ItemDeUso })
    usosPorConta.set(contaId, lista)
  }
  const conectadas = new Map<string, number>()
  for (const { contaId } of comConexao) conectadas.set(contaId, (conectadas.get(contaId) ?? 0) + 1)
  const custoPorConta = new Map<string, number>()
  const porRubrica: Partial<Record<RubricaDoCusto, number>> = {}
  let custoTotal = 0
  for (const contaId of new Set([...usosPorConta.keys(), ...conectadas.keys()])) {
    const custo = custoDoMes({
      usos: usosPorConta.get(contaId) ?? [],
      vendedoresComConexao: conectadas.get(contaId) ?? 0,
      cambio: cambio.valor,
    })
    custoPorConta.set(contaId, custo.totalCentavos)
    custoTotal += custo.totalCentavos
    for (const [rubrica, centavos] of Object.entries(custo.porRubrica)) {
      const chave = rubrica as RubricaDoCusto
      porRubrica[chave] = (porRubrica[chave] ?? 0) + (centavos ?? 0)
    }
  }

  const pagosPorConta = new Map<string, PagamentoLido[]>()
  for (const p of pagos) {
    const lista = pagosPorConta.get(p.contaId) ?? []
    lista.push(p)
    pagosPorConta.set(p.contaId, lista)
  }

  const vazio = (): NumerosDoGrupo => ({
    assinaram: 0,
    pagantes: 0,
    mrrCentavos: 0,
    renovacao: { chegaram: 0, renovaram: 0, taxa: null },
    cancelamentos: 0,
    reembolsos: 0,
    reembolsadoCentavos: 0,
    mes: {
      clientes: 0,
      custoMedioCentavos: null,
      receitaMediaCentavos: null,
      margemCentavos: null,
    },
  })
  const g = vazio()
  const somas = { custo: 0, receita: 0 }
  let custoDeQuemPagou = 0

  for (const a of lidas) {
    const daConta = pagosPorConta.get(a.contaId) ?? []
    if (!daConta.length) continue // reservou e nunca pagou: fora
    g.assinaram += 1
    if (pagante(a)) {
      g.pagantes += 1
      g.mrrCentavos += mensalDaAssinatura(a.precoCentavos, a.ciclo, a.plano)
    }
    const renovou = renovouNoSegundoMes(daConta, agora)
    if (renovou !== null) {
      g.renovacao.chegaram += 1
      if (renovou) g.renovacao.renovaram += 1
    }
    if (a.cancelou) g.cancelamentos += 1
    const devolvidos = daConta.filter((p) => p.estado === 'reembolsado')
    if (devolvidos.length) {
      g.reembolsos += 1
      g.reembolsadoCentavos += devolvidos.reduce((s, p) => s + p.valorCentavos, 0)
    }
    if (daConta.some((p) => tocaOMes(p, inicio, fim))) {
      const custo = custoPorConta.get(a.contaId) ?? 0
      g.mes.clientes += 1
      somas.custo += custo
      somas.receita += receitaNoMes(
        daConta,
        inicio,
        fim,
        a.ciclo === 'anual' ? a.precoCentavos : PRECO_ANUAL_CENTAVOS,
      )
      custoDeQuemPagou += custo
    }
  }

  const { chegaram, renovaram } = g.renovacao
  g.renovacao.taxa = chegaram > 0 ? renovaram / chegaram : null
  const custoMedio = media(somas.custo, g.mes.clientes)
  const receitaMedia = media(somas.receita, g.mes.clientes)
  g.mes = {
    clientes: g.mes.clientes,
    custoMedioCentavos: custoMedio,
    receitaMediaCentavos: receitaMedia,
    margemCentavos: custoMedio !== null && receitaMedia !== null ? receitaMedia - custoMedio : null,
  }

  return {
    mes,
    cambio: { ...cambio, minimo: CAMBIO_MINIMO, maximo: CAMBIO_MAXIMO },
    total: { pagantes: total.quantidade, mrrCentavos: total.mrrCentavos },
    assinantes: g,
    custoDoMes: {
      totalCentavos: Math.round(custoTotal),
      contas: custoPorConta.size,
      porRubrica,
      deQuemNaoPagouCentavos: Math.max(0, Math.round(custoTotal - custoDeQuemPagou)),
    },
    cortado,
  }
}

// ---------------------------------------------------------------------------------------------
// Resposta e recusa por fonte do lead (R4.7)
// ---------------------------------------------------------------------------------------------

export interface MovimentoDaFonte {
  abordagens: number
  respostas: number
  recusas: number
  /** Respostas ÷ abordagens; `null` sem abordagem. */
  taxaDeResposta: number | null
  /** Recusas ÷ abordagens, como a taxa de recusa da visão geral; `null` sem abordagem. */
  taxaDeRecusa: number | null
}

export type MovimentoPorFonte = Record<OrigemDoLead, MovimentoDaFonte>

/**
 * Abordagens, respostas e recusas do mês `mes` (`AAAA-MM`), separadas pela fonte do lead
 * (`leads.origem`). As mesmas definições do "Movimento" da visão geral: os eventos de saúde
 * (`abordagem`, `resposta`, `recusa`) em toda a plataforma, sem contas de teste, cada um no mês
 * em que aconteceu. O lead sai da conversa do evento (ou do `leadId` gravado na abordagem); evento
 * sem lead (conversa externa, lead já apagado) fica de fora.
 */
export async function movimentoPorFonte(d1: D1Database, mes: string): Promise<MovimentoPorFonte> {
  const { inicio, fim } = limitesDoMes(mes)
  const leadDoEvento = sql`coalesce(${conversas.leadId}, json_extract(${eventosDeSaude.detalhe}, '$.leadId'))`
  const linhas = await entreContas(
    d1,
    'painel administrativo: resposta e recusa por fonte do lead (Google ou Receita)',
  )
    .selecionarCampos(
      { origem: leads.origem, tipo: eventosDeSaude.tipo, total: sql<number>`count(*)` },
      eventosDeSaude,
      and(
        inArray(eventosDeSaude.tipo, ['abordagem', 'resposta', 'recusa']),
        gte(eventosDeSaude.criadoEm, inicio),
        lt(eventosDeSaude.criadoEm, fim),
        sql.raw(`not exists (select 1 from contas ct where ct.id = eventos_de_saude.conta_id
          and ct.teste = 1)`),
      ),
    )
    .leftJoin(conversas, eq(conversas.id, eventosDeSaude.conversaId))
    .innerJoin(leads, and(eq(leads.id, leadDoEvento), eq(leads.contaId, eventosDeSaude.contaId)))
    .groupBy(leads.origem, eventosDeSaude.tipo)

  const contar = (origem: OrigemDoLead, tipo: string) =>
    Number(linhas.find((l) => l.origem === origem && l.tipo === tipo)?.total ?? 0)
  const taxa = (parte: number, todo: number) => (todo > 0 ? parte / todo : null)
  return Object.fromEntries(
    ORIGENS_DO_LEAD.map((origem) => {
      const abordagens = contar(origem, 'abordagem')
      const respostas = contar(origem, 'resposta')
      const recusas = contar(origem, 'recusa')
      return [
        origem,
        {
          abordagens,
          respostas,
          recusas,
          taxaDeResposta: taxa(respostas, abordagens),
          taxaDeRecusa: taxa(recusas, abordagens),
        },
      ]
    }),
  ) as MovimentoPorFonte
}
