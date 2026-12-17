// Repositório do painel administrativo (T49). É o único lugar onde o painel lê dados de várias
// contas: cada consulta entre contas declara o motivo, é paginada e tem limite.
//
// O que o painel NÃO lê, por regra de produto: o conteúdo das conversas (mensagens, prévias,
// anotações, resumos de passagem), o perfil de oferta dos clientes e o corpo dos avisos do
// WhatsApp (que carrega mensagens). Dos avisos de pagamento para devolver à mão sai só o resumo
// que os provedores de pagamento gravam (identificadores e valor, sem dado do pagador). Do perfil de
// oferta, o funil do onboarding só confere se cada passo foi preenchido, dentro da consulta. Daqui só
// saem números e estados. Nenhuma função deste arquivo escreve: as ações do painel e a auditoria
// delas ficam em `acoes.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lt,
  max,
  sql,
  type SQL,
} from 'drizzle-orm'
import {
  CONEXOES_CONTRATADAS,
  INSTANCIAS_DE_OUTROS_PROJETOS,
  avancarNoTempo,
  comTetoDoPrecoDoPlano,
  situacaoDaAssinatura,
} from '../../../assinatura'
import type { PlanoNoPainel } from '../../../contratos/admin'
import type { CicloDaAssinatura, PlanoDaAssinatura } from '../../../contratos/assinatura'
import type { SituacaoDaVerificacao } from '../../../contratos/busca'
import type {
  EstadoDaCampanha,
  FaseDaRampa,
  MotivoDeBloqueio,
  MotivoDePausa,
} from '../../../contratos/campanha'
import {
  idConta,
  type EtapaDoOnboarding,
  type IdConta,
  type OrigemDaConta,
} from '../../../contratos/conta'
import {
  MODULOS_DO_MOTOR,
  type EstadoDoAviso,
  type NomeDoModulo,
  type ProvedorDeAviso,
} from '../../../contratos/eventos'
import { ESTAGIOS_DO_FUNIL, type EstagioDoFunil } from '../../../contratos/funil'
import {
  PASSOS_DO_FUNIL_DO_ONBOARDING,
  analisarFunil,
  inicioDoPeriodo,
  type FunilDoOnboarding,
  type PassoDoFunilDoOnboarding,
  type PeriodoDoFunil,
} from '../../../contratos/funil-do-onboarding'
import { PERGUNTAS_DA_ENTREVISTA } from '../../../agente/entrevista'
import { DIA_MS, MINUTO_MS, type Instante } from '../../../contratos/tempo'
import {
  ESTADOS_QUE_OCUPAM_VAGA,
  MAXIMO_DE_ADICIONAIS,
  vendedorPrincipalDa,
  type EstadoDoAdicional,
  type EstadoDoVendedor,
  type OrigemDoAdicional,
  type PapelDoVendedor,
} from '../../../contratos/vendedor'
import { avancarAdicional } from '../../../assinatura/adicional'
import type { EstadoDaConexao } from '../../../contratos/whatsapp'
import { diaEmBrasilia, meiaNoiteDeBrasilia } from '../../../regras/brasilia'
import { limiteAtualPorSaude } from '../../../regras/rampa'
import { daConta, entreContas, global } from '../../dono'
import {
  assinaturas,
  avisosRecebidos,
  bloqueios,
  buscas,
  conexoes,
  configuracoes,
  contas,
  conversas,
  estadosDeEnvioDosVendedores,
  eventosDeSaude,
  pagamentos,
  pagamentosDeAdicionais,
  rotinas,
  usuarios,
  vendedores,
} from '../../esquema'
import { repositorioDeAdicionais } from '../adicionais/adicionais'
import {
  adicionaisCanceladosDesde,
  adicionaisPagantes,
  dadosDoAdicional,
  receitaDoPeriodo,
} from '../adicionais/cobranca'
import { repositorioDeVendedores } from '../vendedores/vendedores'
import {
  assinantesPagantes,
  dadosDaAssinatura,
  repositorioDeAssinaturas,
  saidasDoPeriodo,
  type AssinantesPagantes,
  type ResumoDaAssinatura,
} from '../assinaturas/assinaturas'
import { repositorioDeCampanhas, type AndamentoDaCampanha } from '../campanhas/campanhas'
import { devolucoesPendentes, type DevolucaoNoPainel } from '../devolucoes/devolucoes'
import { CHAVE_DOS_AVISOS_REVISADOS } from './acoes'
import { apagarDepoisDoTrialEm, pedidoQueVoltaSemAIsencao } from './fim-do-trial'
import { semMarca } from './marcas-da-fila'
import { mesEmBrasilia } from '../leads/leads'
import { telefoneDeComparacao } from '../protecao/protecao'
import {
  DURACAO_DA_PAUSA_MS,
  PAUSAS_DE_PROTECAO,
  ehPausaDeProtecao,
  faseValida,
  resumoDeSaude,
  type ResumoDeSaude,
} from '../saude/saude'

// ---------------------------------------------------------------------------------------------
// Limites e regras do painel
// ---------------------------------------------------------------------------------------------

export const ITENS_POR_PAGINA = 25
/** Teto de qualquer listagem do painel. Fica abaixo dos 100 parâmetros por consulta do D1. */
export const LIMITE_MAXIMO = 50

/** Os alertas olham para trás até aqui; o que é mais antigo já não é "aberto". */
export const JANELA_DOS_ALERTAS_MS = 7 * DIA_MS
/** Aviso ainda em `recebido` depois disto está parado: a fila não o entregou ao motor. */
export const AVISO_PARADO_NO_PAINEL_MS = 5 * MINUTO_MS
/** Erro de rotina continua em alerta por este tempo, mesmo que a execução seguinte tenha passado. */
export const ERRO_DE_ROTINA_RECENTE_MS = DIA_MS
/** No máximo quantas linhas cada grupo de alertas traz. */
export const LIMITE_POR_ALERTA = 50
/**
 * Pagamento para devolver à mão fica em alerta por mais tempo que os outros avisos: é dinheiro de
 * alguém. Não há como marcar "devolvido"; o alerta sai sozinho depois deste prazo.
 */
export const JANELA_DOS_REEMBOLSOS_MS = 30 * DIA_MS
/** Como começa o motivo do aviso de pagamento que pede devolução manual (`shared/pagamento`). */
export const PREFIXO_DE_REEMBOLSO_MANUAL = 'reembolso manual'
/** Provedores de pagamento, entre os que mandam avisos. */
export const PROVEDORES_DE_PAGAMENTO_NOS_AVISOS = ['abacatepay', 'woovi'] as const

/**
 * De quantos em quantos minutos cada rotina do motor roda. Espelha `ROTINAS` de
 * `motor/src/registro.ts` (o teste deste repositório falha se os dois divergirem).
 */
export const INTERVALO_DAS_ROTINAS_MIN: Partial<Record<NomeDoModulo, number>> = {
  campanha: 1,
  avisos: 5,
  passagem: 5,
  saude: 5,
  cobranca: 60,
  manutencao: 60,
  email: 1,
  recuperacao: 5,
  alertas: 1,
  suporte: 1,
  triagem: 5,
  conversa: 1,
  agenda: 1,
  desfechos: 5,
  webhooks: 1,
  garantia: 60,
}

/** Rotina atrasada: passou de dois intervalos, mais uma folga pela precisão do gatilho. */
export function atrasoToleradoMs(intervaloMin: number): number {
  return 2 * intervaloMin * MINUTO_MS + 2 * MINUTO_MS
}

/**
 * A lista de contas mostra o estado de envio do vendedor principal (uma linha por conta). Os
 * vendedores adicionais aparecem na ficha da conta e, com o nome, no alerta de pausa de proteção.
 */
const doPrincipal = (): SQL =>
  sql`${estadosDeEnvioDosVendedores.vendedorId} = ${estadosDeEnvioDosVendedores.contaId}`

/** Conta de cliente: nem a do fundador nem uma de teste. */
const DE_CLIENTE = sql`(${contas.papel} <> 'fundador' and ${contas.teste} = 0)`

/** A linha de `tabela` (com `conta_id`) é de uma conta de cliente. */
function deCliente(tabela: string): SQL {
  return sql.raw(`exists (select 1 from contas cl where cl.id = ${tabela}.conta_id
    and cl.papel <> 'fundador' and cl.teste = 0)`)
}

/** A linha de `tabela` (com `conta_id`) não é de uma conta de teste. */
function foraDeTeste(tabela: string): SQL {
  return sql.raw(`not exists (select 1 from contas ct where ct.id = ${tabela}.conta_id
    and ct.teste = 1)`)
}

const JA_PAGOU_SQL = `exists (select 1 from pagamentos p where p.assinatura_id = a.id
    and p.estado in ('pago', 'reembolsado'))`
const RESERVA_NO_PRAZO_SQL = `(a.estado in ('pendente', 'em_tentativa')
    and (a.nova_tentativa_em is null or a.nova_tentativa_em > {agora}))`
/** Reserva aguardando o primeiro pagamento, ainda no prazo. */
const AGUARDANDO_SQL = `(a.meio <> 'isenta' and a.iniciada_em is null
  and not ${JA_PAGOU_SQL} and ${RESERVA_NO_PRAZO_SQL})`
/** Nunca pagou e a reserva já não vale (expirou ou foi desfeita). */
const DESISTIU_SQL = `(a.meio <> 'isenta' and a.iniciada_em is null
  and not ${JA_PAGOU_SQL} and not ${RESERVA_NO_PRAZO_SQL})`
/** Pagante que vai renovar: a cancelada no período pago fica de fora, como no MRR. */
const PAGANTE_SQL = `(a.meio <> 'isenta' and a.cancelada_em is null and (a.estado = 'ativa'
  or (a.estado = 'em_tentativa' and a.iniciada_em is not null)))`
/** Já pagou e hoje não paga: venceu, encerrou ou foi estornada. */
const SAIU_SQL = `(a.meio <> 'isenta' and a.iniciada_em is not null
  and a.estado not in ('ativa', 'em_tentativa'))`

function comAssinatura(condicao: string, agora: Instante): SQL {
  const texto = condicao.replaceAll('{agora}', String(Math.trunc(agora)))
  return sql.raw(`exists (select 1 from assinaturas a where a.conta_id = contas.id and ${texto})`)
}

/** Condição em `contas` para cada filtro da lista. */
export function condicaoDoFiltro(filtro: FiltroDeConta, agora: Instante): SQL | undefined {
  switch (filtro) {
    case 'todas':
      return undefined
    case 'pagantes':
      return comAssinatura(PAGANTE_SQL, agora)
    case 'aguardando_pagamento':
      return comAssinatura(AGUARDANDO_SQL, agora)
    case 'desistiu':
      return comAssinatura(DESISTIU_SQL, agora)
    case 'sem_assinatura':
      return sql.raw(`(contas.papel <> 'fundador'
        and not exists (select 1 from assinaturas a where a.conta_id = contas.id))`)
    case 'sairam':
      return comAssinatura(SAIU_SQL, agora)
    case 'canceladas':
      return sql`${contas.canceladaEm} is not null`
    case 'isentas':
      return sql.raw(`(contas.papel = 'fundador' or exists (select 1 from assinaturas a
        where a.conta_id = contas.id and a.meio = 'isenta'))`)
    case 'trial':
      return gt(contas.trialAte, agora)
    case 'teste':
      return eq(contas.teste, true)
  }
}

const MOTIVO = {
  visaoGeral: 'painel administrativo: totais da plataforma (contas, capacidade e movimento)',
  alertas: 'painel administrativo: alertas abertos em todas as contas',
  contas: 'painel administrativo: lista de contas com o estado de cada número',
  funilDoOnboarding: 'painel administrativo: quantas contas chegaram a cada passo do onboarding',
  busca: 'painel administrativo: busca de contas por nome ou e-mail em todas as contas',
} as const

/** Tamanho máximo do termo da busca de contas. */
export const TAMANHO_DO_TERMO_DE_BUSCA = 100

/** O termo da busca de contas: sem espaços nas pontas, numa linha só, com teto de tamanho. */
export function termoDeBusca(termo: unknown): string {
  if (typeof termo !== 'string') return ''
  return termo.replace(/\s+/g, ' ').trim().slice(0, TAMANHO_DO_TERMO_DE_BUSCA)
}

/**
 * O que marca cada passo do funil do onboarding, sobre a linha de `contas`. Só existência e
 * marcas de tempo: a consulta devolve contagens, nunca o conteúdo das respostas nem da prévia.
 * Cada passo é contado junto com todos os anteriores (`funilDoOnboarding`), então quem pagou
 * primeiro (Black Friday) só entra em "Pagou" depois de passar pela prévia.
 *
 * O perfil lido é o do vendedor principal (`perfis_dos_vendedores`, com o id da conta): o
 * onboarding é só dele, e o perfil de um vendedor adicional não conta como passo do cadastro.
 */
const PREVIA_SQL = `json_extract(po.respostas, '$._previa')`
const OBRIGATORIAS_SQL = PERGUNTAS_DA_ENTREVISTA.filter((p) => p.obrigatoria)
  .map((p) => `trim(coalesce(json_extract(po.respostas, '$.${p.id}'), '')) <> ''`)
  .join(' and ')
/** Informou o contato no fluxo antigo (antes de 18/11/2026) ou já passou dele. */
const CONTATO_ANTIGO_SQL = `(contas.whatsapp_pessoal is not null
  or contas.onboarding_etapa in ('conexao', 'busca'))`
export const MARCA_DO_PASSO_DO_FUNIL: Record<PassoDoFunilDoOnboarding, string> = {
  cadastro: '1 = 1',
  termos: `exists (select 1 from aceites ac where ac.conta_id = contas.id and ac.tipo = 'termos')`,
  perguntas: `exists (select 1 from perfis_dos_vendedores po where po.vendedor_id = contas.id
    and ${OBRIGATORIAS_SQL})`,
  perfil: `exists (select 1 from perfis_dos_vendedores po where po.vendedor_id = contas.id
    and po.revisado_em is not null)`,
  // O preço é opcional (#613): o começo em conversa grava o estilo padrão sem preço.
  estilos: `exists (select 1 from perfis_dos_vendedores po where po.vendedor_id = contas.id
    and json_array_length(po.estilos) > 0)`,
  // Fez a prévia (com resultado ou seguiu sem ela) ou passou dela: quem concluiu antes da prévia
  // existir, ou informou o contato no fluxo antigo, não volta a ela.
  previa: `(contas.onboarding_etapa = 'concluido' or ${CONTATO_ANTIGO_SQL}
    or exists (select 1 from perfis_dos_vendedores po where po.vendedor_id = contas.id
      and json_valid(${PREVIA_SQL}) and (json_extract(${PREVIA_SQL}, '$.pulada') = 1
        or (json_array_length(${PREVIA_SQL}, '$.empresas') > 0
          and json_type(${PREVIA_SQL}, '$.mensagem') = 'object'))))`,
  // A página `/assinar` registrou a visita, ou a conta abriu uma assinatura (antes da medição).
  pagamento: `(exists (select 1 from passos_do_pagamento pp where pp.conta_id = contas.id)
    or exists (select 1 from assinaturas a where a.conta_id = contas.id and a.meio <> 'isenta'))`,
  pagou: `exists (select 1 from assinaturas a where a.conta_id = contas.id and a.meio <> 'isenta'
    and (a.iniciada_em is not null or exists (select 1 from pagamentos p
      where p.assinatura_id = a.id and p.estado in ('pago', 'reembolsado'))))`,
  conexao: `exists (select 1 from conexoes x where x.conta_id = contas.id
    and x.conectada_em is not null)`,
  contato: `(exists (select 1 from vendedores v where v.id = contas.id
    and v.contato_confirmado_em is not null) or ${CONTATO_ANTIGO_SQL})`,
}

export interface Pagina {
  pagina: number
  limite: number
}

export interface Paginado<T> {
  itens: T[]
  total: number
  pagina: number
  limite: number
  paginas: number
}

/** Página e limite sempre dentro dos tetos, venha o que vier da URL. */
export function paginaValida(pedido: { pagina?: unknown; limite?: unknown } = {}): Pagina {
  const inteiro = (valor: unknown, padrao: number) => {
    const numero = Math.trunc(Number(valor))
    return Number.isFinite(numero) && numero >= 1 ? numero : padrao
  }
  return {
    pagina: Math.min(inteiro(pedido.pagina, 1), 10_000),
    limite: Math.min(inteiro(pedido.limite, ITENS_POR_PAGINA), LIMITE_MAXIMO),
  }
}

/**
 * O plano para a ficha e as listas (seção 17): o preço do ciclo (no mensal, com o teto do plano,
 * como na cobrança: no Completo, R$ 97, seção 21) e as parcelas do último pagamento do
 * anual (1 no mensal ou sem pagamento).
 */
function planoNoPainel(
  a: { ciclo?: CicloDaAssinatura; plano?: PlanoDaAssinatura; precoCentavos: number },
  parcelasDoAnual: number | undefined,
): PlanoNoPainel {
  const ciclo = a.ciclo ?? 'mensal'
  return {
    ciclo,
    precoCentavos: comTetoDoPrecoDoPlano(a.precoCentavos, ciclo, a.plano),
    parcelas: ciclo === 'anual' ? (parcelasDoAnual ?? 1) : 1,
  }
}

function paginado<T>(itens: T[], total: number, { pagina, limite }: Pagina): Paginado<T> {
  return { itens, total, pagina, limite, paginas: Math.max(1, Math.ceil(total / limite)) }
}

// ---------------------------------------------------------------------------------------------
// Tipos do que o painel mostra
// ---------------------------------------------------------------------------------------------

export interface Movimento {
  abordagens: number
  respostas: number
  recusas: number
}

/**
 * Números da visão geral. Contas, funil, pagantes e o mês contam só clientes: sem a conta do
 * fundador e sem as contas marcadas como teste.
 */
export interface VisaoGeral {
  contas: {
    total: number
    concluiramCadastro: number
    comNumeroConectado: number
    /** Com trial dado pelo fundador em curso. */
    emTrial: number
  }
  /** Do cadastro ao número conectado, em contas (cada etapa conta quem chegou nela alguma vez). */
  funil: {
    cadastros: number
    concluiramCadastro: number
    /** Abriram o pagamento em `/assinar` (reservaram), pagando ou não. */
    abriramAssinatura: number
    /** Pagaram ao menos uma vez. */
    pagaram: number
    /** Já tiveram o número conectado alguma vez. */
    conectaram: number
  }
  /**
   * Assinantes pagantes agora (ativa, ou em nova tentativa depois de já ter pago) e o MRR. A
   * quantidade é por conta; o MRR soma também os vendedores adicionais pagos e sem cancelamento
   * (`adicionais`, à parte; a vaga liberada pelo fundador fica fora).
   */
  pagantes: AssinantesPagantes & { adicionais: { quantidade: number; mrrCentavos: number } }
  /** Tudo o que entrou no mês (assinaturas e vendedores adicionais), sem os reembolsados. */
  receitaDoMesCentavos: number
  /**
   * Churn desde o dia 1º do mês, em Brasília. `saidas`: contas já pagas que cancelaram no mês por
   * qualquer caminho (tela, reembolso, banco). `base`: quem pagou em algum momento do mês, os
   * pagantes de agora mais as saídas. `taxa`: saídas ÷ base (`null` sem base). `perdidoCentavos`:
   * o valor mensal que as saídas pagavam.
   */
  churn: {
    saidas: number
    base: number
    taxa: number | null
    perdidoCentavos: number
    /** Vendedores adicionais já pagos cancelados no mês, à parte (o churn é por conta). */
    adicionaisCancelados: number
  }
  /** Conexões do WhatsMiau: as que existem no provedor (de qualquer conta) e as contratadas. */
  conexoes: { noProvedor: number; conectadas: number; contratadas: number }
  /** Desde a meia-noite de Brasília (sem contas de teste). */
  hoje: Movimento
  seteDias: Movimento
}

export type SituacaoDaRotina = 'ok' | 'erro' | 'erro_recente' | 'atrasada' | 'nunca_rodou'

export interface RotinaDoMotor {
  modulo: NomeDoModulo
  /** `null`: o módulo não tem rotina periódica (só trata eventos da fila). */
  intervaloMin: number | null
  ultimaExecucaoEm: Instante | null
  duracaoMs: number | null
  ultimoErro: string | null
  ultimoErroEm: Instante | null
  situacao: SituacaoDaRotina
}

export interface BuscaEmAlerta {
  id: string
  contaId: IdConta
  conta: string
  nicho: string
  cidade: string
  verificacao: SituacaoDaVerificacao
  numerosVerificados: number
  /** Resultados que ficaram para a campanha (com WhatsApp, entre os verificados). */
  resultadosAproveitaveis: number
  criadoEm: Instante
}

/** Uma lista do painel limitada a `LIMITE_POR_ALERTA` linhas, com o total de verdade. */
export interface ListaComTotal<T> {
  total: number
  itens: T[]
}

/** Avisos do provedor parados ou com falha, de um provedor e um tipo. */
export interface AvisosAgrupados {
  provedor: ProvedorDeAviso
  tipo: string | null
  problema: 'parado' | 'falhou'
  quantidade: number
  /** O mais antigo do grupo. */
  desde: Instante
  /** O mais novo do grupo. */
  ultimoEm: Instante
}

/** "Para acompanhar": o que não pede ação agora, só contagem e lista (decisões do painel novo). */
export interface ParaAcompanhar {
  /** Soma dos três grupos (cada um pelo total de verdade, não pelas linhas trazidas). */
  total: number
  numeros: ListaComTotal<ConexaoEmAlerta>
  pausas: ListaComTotal<PausaEmAlerta>
  buscas: ListaComTotal<BuscaEmAlerta>
}

export type ProblemaDoAviso = 'parado' | 'falhou' | 'instancia_desconhecida'

export interface AvisoEmAlerta {
  id: string
  problema: ProblemaDoAviso
  provedor: ProvedorDeAviso
  instancia: string | null
  tipo: string | null
  estado: EstadoDoAviso
  tentativas: number
  erro: string | null
  recebidoEm: Instante
}

export interface ConexaoEmAlerta {
  contaId: IdConta
  conta: string
  estado: EstadoDaConexao
  motivoDaQueda: string | null
  desde: Instante | null
}

export interface PausaEmAlerta {
  contaId: IdConta
  conta: string
  vendedorId: string
  /** Nome do vendedor adicional em pausa; `null` no principal. */
  vendedor: string | null
  motivo: MotivoDePausa
  pausadoEm: Instante | null
  fimPrevisto: Instante | null
}

/** Aviso de pagamento que o motor não aplicou e pede devolução do dinheiro à mão. */
export interface ReembolsoManual {
  id: string
  provedor: ProvedorDeAviso
  /** Evento do provedor (por exemplo `PIX_AUTOMATIC_COBR_COMPLETED`). */
  tipo: string | null
  /** Por que o pagamento não foi aplicado (começa com "reembolso manual"). */
  motivo: string
  valorCentavos: number | null
  /** Cobrança ou parcela no provedor: é por ela que se acha o pagamento no painel do provedor. */
  idDaCobranca: string | null
  /** Recorrência (Pix Automático) a que a parcela pertence, quando há. */
  idDaRecorrencia: string | null
  /** Chave do aviso no provedor. */
  idDoAviso: string
  /** Conta que pagou, quando dá para saber pela assinatura ou pelo pagamento registrado. */
  contaId: IdConta | null
  conta: string | null
  recebidoEm: Instante
}

export interface Alertas {
  total: number
  /**
   * Devoluções de Pix para o fundador fazer pela Woovi, de todas as origens (fila única
   * `devolucoes_de_pix`): o desconto de permanência de uma parcela, o presente de 50% do amigo
   * indicado e o mês grátis de quem indicou. Só as que já podem ser devolvidas (o Pix caiu).
   */
  devolucoesDePix: DevolucaoNoPainel[]
  /** Pagamentos para devolver à mão, dos últimos 30 dias. */
  reembolsos: ReembolsoManual[]
  buscas: BuscaEmAlerta[]
  rotinas: RotinaDoMotor[]
  avisos: {
    parados: number
    comFalha: number
    deInstanciaDesconhecida: number
    recentes: AvisoEmAlerta[]
  }
  conexoes: ConexaoEmAlerta[]
  pausas: PausaEmAlerta[]
}

/** Os grupos dos alertas, na ordem da tela. A soma deles é o `total` dos alertas. */
export const GRUPOS_DE_ALERTA = [
  'devolucoes_de_pix',
  'reembolsos',
  'buscas',
  'rotinas',
  'avisos',
  'conexoes',
  'pausas',
] as const
export type GrupoDeAlerta = (typeof GRUPOS_DE_ALERTA)[number]

export const ROTULO_DO_GRUPO_DE_ALERTA: Record<GrupoDeAlerta, string> = {
  devolucoes_de_pix: 'Devoluções de Pix',
  reembolsos: 'Pagamentos para devolver',
  buscas: 'Buscas com verificação ruim',
  rotinas: 'Rotinas do motor',
  avisos: 'Avisos do provedor',
  conexoes: 'Números banidos ou caídos',
  pausas: 'Contas em pausa de proteção',
}

/**
 * Quantos alertas há em cada grupo, na ordem da tela. O `total` dos alertas é a soma destes: as
 * devoluções de Pix entram como grupo próprio (antes ficavam no total e fora da lista por grupo).
 */
export function gruposDosAlertas(
  alertas: Omit<Alertas, 'total'>,
): { grupo: GrupoDeAlerta; rotulo: string; total: number }[] {
  const totais: Record<GrupoDeAlerta, number> = {
    devolucoes_de_pix: alertas.devolucoesDePix.length,
    reembolsos: alertas.reembolsos.length,
    buscas: alertas.buscas.length,
    rotinas: alertas.rotinas.length,
    avisos:
      alertas.avisos.parados + alertas.avisos.comFalha + alertas.avisos.deInstanciaDesconhecida,
    conexoes: alertas.conexoes.length,
    pausas: alertas.pausas.length,
  }
  return GRUPOS_DE_ALERTA.map((grupo) => ({
    grupo,
    rotulo: ROTULO_DO_GRUPO_DE_ALERTA[grupo],
    total: totais[grupo],
  }))
}

/** Filtros da lista de contas, pela situação da assinatura (e as contas de teste). */
export const FILTROS_DE_CONTA = [
  'todas',
  'pagantes',
  'aguardando_pagamento',
  'desistiu',
  'sem_assinatura',
  'sairam',
  'canceladas',
  'isentas',
  'trial',
  'teste',
] as const
export type FiltroDeConta = (typeof FILTROS_DE_CONTA)[number]

/** Situação da assinatura na lista: a do resumo, mais quem abriu o pagamento e desistiu. */
export type SituacaoNaLista = ResumoDaAssinatura['situacao'] | 'desistiu' | 'trial'

export interface ContaNaLista {
  contaId: IdConta
  nome: string
  email: string
  papel: string
  /** Conta de teste: fora de todos os números do painel. */
  teste: boolean
  /** Fim do trial dado pelo fundador (em curso ou já acabado). `null`: nunca teve. */
  trialAte: Instante | null
  etapaDoOnboarding: EtapaDoOnboarding
  /** `null`: a conta nunca conectou um número (ou removeu o que tinha). */
  estadoDoNumero: EstadoDaConexao | null
  /** `null` quando a conta não pode enviar agora (sem assinatura em dia ou sem número conectado). */
  fase: FaseDaRampa | null
  limiteDeHoje: number | null
  pausa: { motivo: MotivoDePausa | null; desde: Instante | null } | null
  ultimaAtividadeEm: Instante | null
  /** Chamadas ao Google no mês corrente (é por chamada que o Google cobra). */
  chamadasAoMapsNoMes: number
  buscasNoMes: number
  canceladaEm: Instante | null
  criadoEm: Instante
  /** De onde veio a primeira visita (UTM). `null`: conta sem origem gravada. */
  origem: OrigemDaConta | null
  /** Situação da assinatura agora, com os prazos já aplicados. */
  assinatura: SituacaoNaLista
  /**
   * Ciclo, preço e parcelas da assinatura (seção 17). `null`: sem assinatura, isenta ou reserva
   * que nunca foi paga.
   */
  plano: PlanoNoPainel | null
}

/** Cobrança da conta, para conferir no detalhe se e quanto ela pagou. */
export interface CobrancaNoPainel {
  situacao: SituacaoNaLista
  meio: string | null
  precoCentavos: number | null
  /** Ciclo, preço e parcelas (seção 17). `null`: sem assinatura ou isenta. */
  plano: PlanoNoPainel | null
  /** Marca do antigo preço de fundador (até 29/11/2026; só histórico). */
  fundador: boolean
  iniciadaEm: Instante | null
  periodoAte: Instante | null
  novaTentativaEm: Instante | null
  garantia: { prazoAte: Instante; vigente: boolean } | null
  /** Fim do trial dado pelo fundador, ou `null` se nunca teve. */
  trialAte: Instante | null
  /**
   * Conta isenta que tinha pedido o cancelamento: o pedido que volta se a isenção sair (#397), com
   * a data de apagamento contada de agora. `null`: nada volta.
   */
  pedidoQueVoltaSemAIsencao: { canceladaEm: Instante; apagarEm: Instante } | null
  pagamentos: {
    id: string
    estado: string
    meio: string
    /** Valor cobrado; no anual parcelado, o total das parcelas (com o acréscimo). */
    valorCentavos: number
    ciclo: CicloDaAssinatura
    /** Parcelas no cartão (1 a 3 no anual; 1 no mensal). */
    parcelas: number
    criadoEm: Instante
    pagoEm: Instante | null
    reembolsadoEm: Instante | null
  }[]
}

export interface CampanhaNoPainel {
  id: string
  nome: string
  estado: EstadoDaCampanha
  andamento: AndamentoDaCampanha
  criadoEm: Instante
}

/** Um vendedor da conta na ficha: o número dele e, no adicional, a vaga e a cobrança. */
export interface VendedorNoPainel {
  id: string
  nome: string
  papel: PapelDoVendedor
  estado: EstadoDoVendedor
  /** Vendedor encerrado e já apagado: fica só como histórico. */
  apagadoEm: Instante | null
  /** A conexão viva dele; `null` sem conexão. */
  numero: { estado: EstadoDaConexao; numero: string | null } | null
  /** A vaga do adicional, com os prazos aplicados até agora; `null` no principal. */
  adicional: {
    id: string
    origem: OrigemDoAdicional
    estado: EstadoDoAdicional
    canceladoEm: Instante | null
    precoCentavos: number
    meio: string | null
    periodoAte: Instante | null
    proximaCobrancaEm: Instante | null
    novaTentativaEm: Instante | null
    criadoEm: Instante
    /** Ocupa uma das 2 vagas de adicional agora. */
    ocupaVaga: boolean
    /** O último pagamento, se ainda dá para devolver (pago e não reembolsado). */
    ultimoPagamento: { valorCentavos: number; meio: string; pagoEm: Instante | null } | null
  } | null
}

export interface PagamentoDeAdicionalNoPainel {
  id: string
  vendedor: { nome: string; apagado: boolean }
  estado: string
  meio: string
  valorCentavos: number
  criadoEm: Instante
  /** Identificador da cobrança no provedor, para achar no painel dele. */
  idNoProvedor: string | null
}

export interface DetalheDaConta {
  conta: ContaNaLista
  cobranca: CobrancaNoPainel
  /** O principal primeiro, depois os adicionais por ordem de criação (inclusive os encerrados). */
  vendedores: VendedorNoPainel[]
  vagas: {
    /** Adicionais que ocupam vaga agora, contra o teto (`MAXIMO_DE_ADICIONAIS`). */
    ocupadas: number
    teto: number
    /** Dos que ocupam vaga: pagos e liberados pelo fundador. */
    pagos: number
    liberados: number
    /** Soma mensal dos pagos que vão renovar, em centavos. */
    mensalCentavos: number
    /** Adicionais que somam à cota de buscas neste mês (seção 16). */
    naCotaDoMes: number
  }
  /** Pagamentos dos adicionais, do mais recente ao mais antigo (separados dos da assinatura). */
  pagamentosDeAdicionais: PagamentoDeAdicionalNoPainel[]
  numero: {
    estado: EstadoDaConexao
    numero: string | null
    conectadaEm: Instante | null
    desconectadaEm: Instante | null
    motivoDaQueda: string | null
  } | null
  envio: { iniciadasHoje: number; proximoEnvioEm: Instante | null; ultimoEnvioEm: Instante | null }
  saude: ResumoDeSaude
  campanhas: CampanhaNoPainel[]
  /** Conversas por estágio do funil, mais as que o bot não iniciou (`externas`). */
  conversas: { porEstagio: Record<EstagioDoFunil, number>; externas: number; total: number }
}

export interface BloqueioNoPainel {
  telefone: string
  motivo: MotivoDeBloqueio
  criadoEm: Instante
}

// ---------------------------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------------------------

type LinhaDeRotina = typeof rotinas.$inferSelect

/** Situação de uma rotina no instante `agora`. A mais grave vence. */
export function situacaoDaRotina(
  linha: Pick<LinhaDeRotina, 'ultimaExecucaoEm' | 'ultimoErroEm'> | null,
  intervaloMin: number | null,
  agora: Instante,
): SituacaoDaRotina {
  if (!linha) return intervaloMin === null ? 'ok' : 'nunca_rodou'
  if (intervaloMin !== null && agora - linha.ultimaExecucaoEm > atrasoToleradoMs(intervaloMin))
    return 'atrasada'
  if (linha.ultimoErroEm !== null) {
    // O motor grava o erro e a execução com o mesmo instante: iguais = a última execução falhou.
    if (linha.ultimoErroEm >= linha.ultimaExecucaoEm) return 'erro'
    if (agora - linha.ultimoErroEm <= ERRO_DE_ROTINA_RECENTE_MS) return 'erro_recente'
  }
  return 'ok'
}

/** Texto não vazio de um campo do resumo gravado pelo provedor de pagamento. */
function campoDeTexto(corpo: unknown, ...campos: string[]): string | null {
  if (!corpo || typeof corpo !== 'object') return null
  for (const campo of campos) {
    const valor = (corpo as Record<string, unknown>)[campo]
    if (typeof valor === 'string' && valor.trim()) return valor.trim().slice(0, 200)
  }
  return null
}

function centavosDoResumo(corpo: unknown): number | null {
  if (!corpo || typeof corpo !== 'object') return null
  const valor = (corpo as Record<string, unknown>).valorCentavos
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 ? valor : null
}

function problemaDoAviso(estado: EstadoDoAviso): ProblemaDoAviso {
  if (estado === 'falhou') return 'falhou'
  return estado === 'ignorado' ? 'instancia_desconhecida' : 'parado'
}

// ---------------------------------------------------------------------------------------------
// Repositório
// ---------------------------------------------------------------------------------------------

export function repositorioAdmin(d1: D1Database) {
  const plataforma = global(d1)

  /** Nome de exibição das contas pedidas (no máximo `LIMITE_MAXIMO` por chamada). */
  async function nomesDasContas(ids: readonly string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(ids)].slice(0, LIMITE_MAXIMO)
    if (unicos.length === 0) return new Map()
    const linhas = await plataforma.selecionarCampos(
      { id: usuarios.id, nome: usuarios.nome },
      usuarios,
      inArray(usuarios.id, unicos),
    )
    return new Map(linhas.map((l) => [l.id, l.nome]))
  }

  async function motor(agora: Instante): Promise<RotinaDoMotor[]> {
    const linhas = await plataforma.selecionar(rotinas).limit(MODULOS_DO_MOTOR.length)
    const porModulo = new Map(linhas.map((l) => [l.modulo, l]))
    return MODULOS_DO_MOTOR.map((modulo) => {
      const linha = porModulo.get(modulo) ?? null
      const intervaloMin = INTERVALO_DAS_ROTINAS_MIN[modulo] ?? null
      return {
        modulo,
        intervaloMin,
        ultimaExecucaoEm: linha?.ultimaExecucaoEm ?? null,
        duracaoMs: linha?.duracaoMs ?? null,
        ultimoErro: linha?.ultimoErro ?? null,
        ultimoErroEm: linha?.ultimoErroEm ?? null,
        situacao: situacaoDaRotina(linha, intervaloMin, agora),
      }
    })
  }

  /** Monta as linhas da lista de contas a partir das contas já escolhidas (uma página). */
  async function comOsDados(
    linhas: (typeof contas.$inferSelect)[],
    agora: Instante,
  ): Promise<ContaNaLista[]> {
    const ids = linhas.map((l) => l.contaId)
    if (ids.length === 0) return []
    const escopo = entreContas(d1, MOTIVO.contas)
    const mes = mesEmBrasilia(agora)
    const noMes = sql`${buscas.criadoEm} >= ${mes.inicio} and ${buscas.criadoEm} < ${mes.fim}`

    const [pessoas, numeros, envios, uso, mensagens, cobrancas, parcelasPagas] = await Promise.all([
      plataforma.selecionarCampos(
        { id: usuarios.id, nome: usuarios.nome, email: usuarios.email },
        usuarios,
        inArray(usuarios.id, ids),
      ),
      escopo.selecionarCampos(
        { contaId: conexoes.contaId, estado: conexoes.estado },
        conexoes,
        and(inArray(conexoes.contaId, ids), isNull(conexoes.removidaEm)),
      ),
      escopo.selecionar(
        estadosDeEnvioDosVendedores,
        and(inArray(estadosDeEnvioDosVendedores.contaId, ids), doPrincipal()),
      ),
      escopo
        .selecionarCampos(
          {
            contaId: buscas.contaId,
            ultima: max(buscas.criadoEm),
            buscasNoMes: sql<number>`coalesce(sum(case when ${noMes} then 1 else 0 end), 0)`,
            chamadasNoMes: sql<number>`coalesce(sum(case when ${noMes} then ${buscas.chamadasAoMaps} else 0 end), 0)`,
          },
          buscas,
          inArray(buscas.contaId, ids),
        )
        .groupBy(buscas.contaId),
      escopo
        .selecionarCampos(
          { contaId: conversas.contaId, ultima: max(conversas.ultimaMensagemEm) },
          conversas,
          inArray(conversas.contaId, ids),
        )
        .groupBy(conversas.contaId),
      escopo.selecionar(assinaturas, inArray(assinaturas.contaId, ids)),
      // Parcelas do último pagamento do anual de cada conta (o mensal é sempre 1x).
      escopo
        .selecionarCampos(
          {
            contaId: pagamentos.contaId,
            parcelas: pagamentos.parcelas,
            quando: sql<number>`coalesce(${pagamentos.pagoEm}, ${pagamentos.criadoEm})`,
          },
          pagamentos,
          and(
            inArray(pagamentos.contaId, ids),
            eq(pagamentos.ciclo, 'anual'),
            inArray(pagamentos.estado, ['pago', 'reembolsado']),
            eq(pagamentos.tipo, 'mensalidade'),
          ),
        )
        .orderBy(sql`coalesce(${pagamentos.pagoEm}, ${pagamentos.criadoEm})`),
    ])

    const cobranca = new Map(cobrancas.map((a) => [a.contaId, a]))
    // Em ordem do mais antigo ao mais novo: o último que entra no mapa é o mais recente.
    const parcelasDoAnual = new Map(parcelasPagas.map((p) => [p.contaId, p.parcelas]))
    const plano = (conta: typeof contas.$inferSelect, situacao: SituacaoNaLista) => {
      const a = cobranca.get(conta.contaId)
      if (!a || situacao === 'isenta' || situacao === 'desistiu') return null
      if (a.iniciadaEm === null && situacao !== 'ativa' && situacao !== 'em_tentativa') return null
      return planoNoPainel(a, parcelasDoAnual.get(conta.contaId))
    }
    const situacao = (conta: typeof contas.$inferSelect): SituacaoNaLista => {
      const a = cobranca.get(conta.contaId)
      const emTrial = conta.trialAte !== null && conta.trialAte > agora
      if (conta.papel === 'fundador' || a?.meio === 'isenta') return 'isenta'
      if (!a) return emTrial ? 'trial' : 'sem_assinatura'
      const atual = avancarNoTempo(dadosDaAssinatura(a), agora).assinatura
      const agoraEsta = situacaoDaAssinatura(atual)
      // Trial em curso vale mais que uma reserva ou assinatura que não está em dia.
      if (agoraEsta !== 'ativa' && agoraEsta !== 'em_tentativa' && emTrial) return 'trial'
      // Reserva que expirou ou foi desfeita sem nunca ter sido paga: não é um cliente que saiu.
      if (agoraEsta === 'encerrada' && atual.iniciadaEm === null) return 'desistiu'
      return agoraEsta
    }
    const pessoa = new Map(pessoas.map((p) => [p.id, p]))
    const numero = new Map(numeros.map((n) => [n.contaId, n.estado]))
    const envio = new Map(envios.map((e) => [e.contaId, e]))
    const busca = new Map(uso.map((u) => [u.contaId, u]))
    const mensagem = new Map(mensagens.map((m) => [m.contaId, m.ultima]))

    return linhas.map((conta) => {
      const estado = envio.get(conta.contaId)
      const assinatura = situacao(conta)
      const estadoDoNumero = numero.get(conta.contaId) ?? null
      // Fase e limite só fazem sentido para quem pode enviar: assinatura em dia e número conectado.
      const podeEnviar =
        (assinatura === 'isenta' ||
          assinatura === 'ativa' ||
          assinatura === 'em_tentativa' ||
          assinatura === 'trial') &&
        estadoDoNumero === 'conectada'
      const fase = podeEnviar ? faseValida(estado?.faseDaRampa ?? 1) : null
      const marcos = [
        estado?.ultimoEnvioEm,
        busca.get(conta.contaId)?.ultima,
        mensagem.get(conta.contaId),
      ].filter((m): m is number => typeof m === 'number')
      return {
        contaId: conta.contaId,
        nome: pessoa.get(conta.contaId)?.nome ?? '(sem nome)',
        email: pessoa.get(conta.contaId)?.email ?? '',
        papel: conta.papel,
        teste: conta.teste,
        trialAte: conta.trialAte,
        etapaDoOnboarding: conta.onboardingEtapa,
        estadoDoNumero,
        fase,
        limiteDeHoje: fase === null ? null : limiteAtualPorSaude(estado),
        pausa: estado?.pausado
          ? { motivo: estado.motivoDaPausa ?? null, desde: estado.pausadoEm }
          : null,
        ultimaAtividadeEm: marcos.length ? Math.max(...marcos) : null,
        chamadasAoMapsNoMes: Number(busca.get(conta.contaId)?.chamadasNoMes ?? 0),
        buscasNoMes: Number(busca.get(conta.contaId)?.buscasNoMes ?? 0),
        canceladaEm: conta.canceladaEm,
        criadoEm: conta.criadoEm,
        origem: conta.origem,
        assinatura,
        plano: plano(conta, assinatura),
      }
    })
  }

  /** Avisos que o fundador já marcou como revisados (até este instante) saem dos alertas. */
  async function revisadosAte(): Promise<Instante> {
    const revisados = await plataforma.primeiro(
      configuracoes,
      eq(configuracoes.chave, CHAVE_DOS_AVISOS_REVISADOS),
    )
    return revisados ? Number(revisados.valor) || 0 : 0
  }

  /** Condições dos avisos do provedor em alerta, já sem os revisados. */
  function condicoesDosAvisos(agora: Instante, revisados: Instante) {
    const recente = and(
      gte(avisosRecebidos.recebidoEm, agora - JANELA_DOS_ALERTAS_MS),
      gt(avisosRecebidos.recebidoEm, revisados),
    )
    return {
      parado: and(
        eq(avisosRecebidos.estado, 'recebido'),
        recente,
        lt(avisosRecebidos.recebidoEm, agora - AVISO_PARADO_NO_PAINEL_MS),
      ),
      comFalha: and(eq(avisosRecebidos.estado, 'falhou'), recente),
      deInstanciaDesconhecida: and(
        eq(avisosRecebidos.estado, 'ignorado'),
        recente,
        like(avisosRecebidos.erro, 'instância desconhecida%'),
      ),
    }
  }

  /** Avisos do provedor parados, com falha ou de instância desconhecida (sem o corpo). */
  async function avisosEmAlerta(agora: Instante): Promise<Alertas['avisos']> {
    const { parado, comFalha, deInstanciaDesconhecida } = condicoesDosAvisos(
      agora,
      await revisadosAte(),
    )
    // Sem o corpo do aviso: ele carrega o conteúdo das mensagens.
    const camposDoAviso = {
      id: avisosRecebidos.id,
      provedor: avisosRecebidos.provedor,
      instancia: avisosRecebidos.instancia,
      tipo: avisosRecebidos.tipo,
      estado: avisosRecebidos.estado,
      tentativas: avisosRecebidos.tentativas,
      erro: avisosRecebidos.erro,
      recebidoEm: avisosRecebidos.recebidoEm,
    }
    const avisosCom = (onde: ReturnType<typeof and>) =>
      plataforma
        .selecionarCampos(camposDoAviso, avisosRecebidos, onde)
        .orderBy(desc(avisosRecebidos.recebidoEm))
        .limit(LIMITE_POR_ALERTA)
    const [nParados, nComFalha, nDesconhecida, parados, comFalhas, desconhecidos] =
      await Promise.all([
        plataforma.contar(avisosRecebidos, parado),
        plataforma.contar(avisosRecebidos, comFalha),
        plataforma.contar(avisosRecebidos, deInstanciaDesconhecida),
        avisosCom(parado),
        avisosCom(comFalha),
        avisosCom(deInstanciaDesconhecida),
      ])
    return {
      parados: nParados,
      comFalha: nComFalha,
      deInstanciaDesconhecida: nDesconhecida,
      recentes: [...parados, ...comFalhas, ...desconhecidos]
        .map((a) => ({ ...a, problema: problemaDoAviso(a.estado) }))
        .sort((a, b) => b.recebidoEm - a.recebidoEm)
        .slice(0, LIMITE_POR_ALERTA),
    }
  }

  /**
   * Avisos parados ou com falha agrupados por provedor, tipo e problema: quantos e desde quando
   * (o mais antigo) e até quando (o mais novo). Para a fila "Para fazer", uma linha por grupo.
   */
  async function avisosAgrupados(agora: Instante): Promise<AvisosAgrupados[]> {
    const { parado, comFalha } = condicoesDosAvisos(agora, await revisadosAte())
    const agrupar = (onde: ReturnType<typeof and>) =>
      plataforma
        .selecionarCampos(
          {
            provedor: avisosRecebidos.provedor,
            tipo: avisosRecebidos.tipo,
            quantidade: count(),
            desde: sql<number>`min(${avisosRecebidos.recebidoEm})`,
            ultimoEm: max(avisosRecebidos.recebidoEm),
          },
          avisosRecebidos,
          onde,
        )
        .groupBy(avisosRecebidos.provedor, avisosRecebidos.tipo)
        .limit(LIMITE_POR_ALERTA)
    const [parados, comFalhas] = await Promise.all([agrupar(parado), agrupar(comFalha)])
    const linha =
      (problema: 'parado' | 'falhou') =>
      (g: (typeof parados)[number]): AvisosAgrupados => ({
        provedor: g.provedor,
        tipo: g.tipo,
        problema,
        quantidade: Number(g.quantidade),
        desde: Number(g.desde),
        ultimoEm: Number(g.ultimoEm ?? g.desde),
      })
    return [...parados.map(linha('parado')), ...comFalhas.map(linha('falhou'))]
  }

  /**
   * Pagamentos que o motor não aplicou e pedem devolução à mão, dos últimos 30 dias, do mais novo
   * para o mais antigo, com a conta que pagou quando dá para saber. Os que o fundador já marcou
   * com "Já devolvi" (`marcas-da-fila.ts`) não entram.
   */
  async function reembolsosManuais(agora: Instante): Promise<ReembolsoManual[]> {
    const escopo = entreContas(d1, MOTIVO.alertas)
    // Com o corpo: nos avisos de pagamento ele é só o resumo (identificadores e valor).
    const avisosParaDevolver = await plataforma
      .selecionar(
        avisosRecebidos,
        and(
          eq(avisosRecebidos.estado, 'ignorado'),
          inArray(avisosRecebidos.provedor, [...PROVEDORES_DE_PAGAMENTO_NOS_AVISOS]),
          like(avisosRecebidos.erro, `${PREFIXO_DE_REEMBOLSO_MANUAL}%`),
          gte(avisosRecebidos.recebidoEm, agora - JANELA_DOS_REEMBOLSOS_MS),
          // "Já devolvi" do fundador na fila do painel novo: sai na hora (`marcas-da-fila.ts`).
          semMarca('devolver_a_mao', avisosRecebidos.id),
        ),
      )
      .orderBy(desc(avisosRecebidos.recebidoEm))
      .limit(LIMITE_POR_ALERTA)
    if (avisosParaDevolver.length === 0) return []

    // Quem pagou: pela recorrência vinculada à assinatura ou pela parcela registrada como
    // pagamento. Pagamento "sem conta" fica sem dono mesmo: resolve-se pelo painel do provedor.
    const pendentes = avisosParaDevolver.map((a) => ({
      aviso: a,
      idDaCobranca: campoDeTexto(a.corpo, 'idParcela', 'cobrancaId'),
      idDaRecorrencia: campoDeTexto(a.corpo, 'idRecorrencia'),
    }))
    const semRepetir = (ids: (string | null)[]) => [
      ...new Set(ids.filter((id): id is string => id !== null)),
    ]
    const recorrencias = semRepetir(pendentes.map((p) => p.idDaRecorrencia))
    const cobrancas = semRepetir(pendentes.map((p) => p.idDaCobranca))
    const [donosPelaAssinatura, donosPeloPagamento] = await Promise.all([
      recorrencias.length
        ? escopo.selecionarCampos(
            {
              contaId: assinaturas.contaId,
              provedor: assinaturas.provedor,
              idNoProvedor: assinaturas.idNoProvedor,
            },
            assinaturas,
            inArray(assinaturas.idNoProvedor, recorrencias),
          )
        : [],
      cobrancas.length
        ? escopo.selecionarCampos(
            {
              contaId: pagamentos.contaId,
              provedor: pagamentos.provedor,
              idNoProvedor: pagamentos.idNoProvedor,
            },
            pagamentos,
            inArray(pagamentos.idNoProvedor, cobrancas),
          )
        : [],
    ])
    const donoDe = (p: (typeof pendentes)[number]) =>
      donosPelaAssinatura.find(
        (d) => d.provedor === p.aviso.provedor && d.idNoProvedor === p.idDaRecorrencia,
      )?.contaId ??
      donosPeloPagamento.find(
        (d) => d.provedor === p.aviso.provedor && d.idNoProvedor === p.idDaCobranca,
      )?.contaId ??
      null
    const comDono = pendentes.map((p) => ({ ...p, contaId: donoDe(p) }))
    const nomes = await nomesDasContas(comDono.flatMap((r) => (r.contaId ? [r.contaId] : [])))
    return comDono.map(({ aviso, idDaCobranca, idDaRecorrencia, contaId }) => ({
      id: aviso.id,
      provedor: aviso.provedor,
      tipo: aviso.tipo,
      motivo: aviso.erro ?? PREFIXO_DE_REEMBOLSO_MANUAL,
      valorCentavos: centavosDoResumo(aviso.corpo),
      idDaCobranca,
      idDaRecorrencia,
      idDoAviso: aviso.idNoProvedor,
      contaId,
      conta: contaId ? (nomes.get(contaId) ?? '(conta)') : null,
      recebidoEm: aviso.recebidoEm,
    }))
  }

  /** Buscas com a verificação de WhatsApp em `anomalia` ou `falhou` nos últimos 7 dias. */
  async function buscasEmAlerta(agora: Instante): Promise<ListaComTotal<BuscaEmAlerta>> {
    const escopo = entreContas(d1, MOTIVO.alertas)
    const onde = and(
      inArray(buscas.verificacao, ['anomalia', 'falhou']),
      gte(buscas.criadoEm, agora - JANELA_DOS_ALERTAS_MS),
    )
    const [total, linhas] = await Promise.all([
      escopo.contar(buscas, onde),
      escopo
        .selecionarCampos(
          {
            id: buscas.id,
            contaId: buscas.contaId,
            nicho: buscas.nicho,
            cidade: buscas.cidade,
            verificacao: buscas.verificacao,
            numerosVerificados: buscas.numerosVerificados,
            resultadosAproveitaveis: buscas.resultadosAproveitaveis,
            criadoEm: buscas.criadoEm,
          },
          buscas,
          onde,
        )
        .orderBy(desc(buscas.criadoEm))
        .limit(LIMITE_POR_ALERTA),
    ])
    const nomes = await nomesDasContas(linhas.map((b) => b.contaId))
    return {
      total,
      itens: linhas.map((b) => ({ ...b, conta: nomes.get(b.contaId) ?? '(conta)' })),
    }
  }

  /** Números vivos banidos ou desconectados, do mais recente ao mais antigo. */
  async function numerosEmAlerta(): Promise<ListaComTotal<ConexaoEmAlerta>> {
    const escopo = entreContas(d1, MOTIVO.alertas)
    const onde = and(
      isNull(conexoes.removidaEm),
      inArray(conexoes.estado, ['banida', 'desconectada']),
    )
    const [total, linhas] = await Promise.all([
      escopo.contar(conexoes, onde),
      escopo
        .selecionarCampos(
          {
            contaId: conexoes.contaId,
            estado: conexoes.estado,
            motivoDaQueda: conexoes.motivoDaQueda,
            desconectadaEm: conexoes.desconectadaEm,
            atualizadoEm: conexoes.atualizadoEm,
          },
          conexoes,
          onde,
        )
        .orderBy(desc(conexoes.atualizadoEm))
        .limit(LIMITE_POR_ALERTA),
    ])
    const nomes = await nomesDasContas(linhas.map((c) => c.contaId))
    return {
      total,
      itens: linhas.map((c) => ({
        contaId: c.contaId,
        conta: nomes.get(c.contaId) ?? '(conta)',
        estado: c.estado,
        motivoDaQueda: c.motivoDaQueda,
        desde: c.desconectadaEm ?? c.atualizadoEm,
      })),
    }
  }

  /** Vendedores em pausa de proteção (de todas as contas), da pausa mais recente à mais antiga. */
  async function pausasDeProtecao(): Promise<ListaComTotal<PausaEmAlerta>> {
    const escopo = entreContas(d1, MOTIVO.alertas)
    // Todos os vendedores da conta: a pausa de proteção é por número (seção 16).
    const onde = and(
      eq(estadosDeEnvioDosVendedores.pausado, true),
      inArray(estadosDeEnvioDosVendedores.motivoDaPausa, [...PAUSAS_DE_PROTECAO]),
    )
    const [total, pausadas] = await Promise.all([
      escopo.contar(estadosDeEnvioDosVendedores, onde),
      escopo
        .selecionarCampos(
          {
            contaId: estadosDeEnvioDosVendedores.contaId,
            vendedorId: estadosDeEnvioDosVendedores.vendedorId,
            motivo: estadosDeEnvioDosVendedores.motivoDaPausa,
            pausadoEm: estadosDeEnvioDosVendedores.pausadoEm,
          },
          estadosDeEnvioDosVendedores,
          onde,
        )
        .orderBy(desc(estadosDeEnvioDosVendedores.pausadoEm))
        .limit(LIMITE_POR_ALERTA),
    ])
    // Nome dos vendedores adicionais em pausa (o principal tem o id da conta e fica sem nome).
    const adicionaisEmPausa = pausadas.flatMap((p) =>
      p.vendedorId !== vendedorPrincipalDa(p.contaId) ? [p.vendedorId] : [],
    )
    const [nomesDosVendedores, nomes] = await Promise.all([
      adicionaisEmPausa.length
        ? escopo
            .selecionarCampos(
              { id: vendedores.id, nome: vendedores.nome },
              vendedores,
              inArray(vendedores.id, adicionaisEmPausa),
            )
            .then((linhas) => new Map(linhas.map((v) => [v.id as string, v.nome])))
        : new Map<string, string>(),
      nomesDasContas(pausadas.map((p) => p.contaId)),
    ])
    return {
      total,
      itens: pausadas.flatMap((p) =>
        p.motivo
          ? [
              {
                contaId: p.contaId,
                conta: nomes.get(p.contaId) ?? '(conta)',
                vendedorId: p.vendedorId,
                vendedor:
                  p.vendedorId === vendedorPrincipalDa(p.contaId)
                    ? null
                    : (nomesDosVendedores.get(p.vendedorId) ?? '(vendedor)'),
                motivo: p.motivo,
                pausadoEm: p.pausadoEm,
                fimPrevisto:
                  ehPausaDeProtecao(p.motivo) && p.pausadoEm !== null
                    ? p.pausadoEm + DURACAO_DA_PAUSA_MS
                    : null,
              },
            ]
          : [],
      ),
    }
  }

  const repo = {
    /**
     * Totais da plataforma: clientes, funil, pagantes e MRR, lote de fundador, churn do mês, conexões do
     * WhatsMiau e o movimento de hoje e de 7 dias.
     */
    async visaoGeral(agora: Instante): Promise<VisaoGeral> {
      const escopo = entreContas(d1, MOTIVO.visaoGeral)
      const hoje = meiaNoiteDeBrasilia(agora)
      const inicioDoMes = mesEmBrasilia(agora).inicio
      const viva = isNull(conexoes.removidaEm)
      const pagou = sql`(${assinaturas.meio} <> 'isenta' and (${assinaturas.iniciadaEm} is not null
        or exists (select 1 from pagamentos p where p.assinatura_id = ${assinaturas.id}
          and p.estado in ('pago', 'reembolsado'))))`
      const [
        total,
        concluidas,
        conectadas,
        abriram,
        pagaram,
        conectaram,
        noProvedor,
        conectadasNoProvedor,
        pagantes,
        saidas,
        movimento,
        emTrial,
      ] = await Promise.all([
        escopo.contar(contas, DE_CLIENTE),
        escopo.contar(contas, and(DE_CLIENTE, eq(contas.onboardingEtapa, 'concluido'))),
        escopo.contar(conexoes, and(viva, eq(conexoes.estado, 'conectada'), deCliente('conexoes'))),
        escopo.contar(
          assinaturas,
          and(sql`${assinaturas.meio} <> 'isenta'`, deCliente('assinaturas')),
        ),
        escopo.contar(assinaturas, and(pagou, deCliente('assinaturas'))),
        escopo
          .selecionarCampos(
            { total: sql<number>`count(distinct ${conexoes.contaId})` },
            conexoes,
            and(sql`${conexoes.conectadaEm} is not null`, deCliente('conexoes')),
          )
          .then(([linha]) => Number(linha?.total ?? 0)),
        escopo.contar(conexoes, viva),
        escopo.contar(conexoes, and(viva, eq(conexoes.estado, 'conectada'))),
        assinantesPagantes(d1),
        saidasDoPeriodo(d1, inicioDoMes),
        // Filtro por tipo e data em todas as contas: é o que `eventos_de_saude_tipo_idx` atende.
        escopo
          .selecionarCampos(
            {
              tipo: eventosDeSaude.tipo,
              hoje: sql<number>`coalesce(sum(case when ${eventosDeSaude.criadoEm} >= ${hoje} then 1 else 0 end), 0)`,
              seteDias: count(),
            },
            eventosDeSaude,
            and(
              inArray(eventosDeSaude.tipo, ['abordagem', 'resposta', 'recusa']),
              gte(eventosDeSaude.criadoEm, agora - 7 * DIA_MS),
              foraDeTeste('eventos_de_saude'),
            ),
          )
          .groupBy(eventosDeSaude.tipo),
        escopo.contar(contas, and(DE_CLIENTE, gt(contas.trialAte, agora))),
      ])
      const [doAdicional, adicionaisCancelados, receitaDoMesCentavos] = await Promise.all([
        adicionaisPagantes(d1),
        adicionaisCanceladosDesde(d1, inicioDoMes),
        receitaDoPeriodo(d1, inicioDoMes),
      ])
      const de = (tipo: string, campo: 'hoje' | 'seteDias') =>
        Number(movimento.find((m) => m.tipo === tipo)?.[campo] ?? 0)
      const periodo = (campo: 'hoje' | 'seteDias'): Movimento => ({
        abordagens: de('abordagem', campo),
        respostas: de('resposta', campo),
        recusas: de('recusa', campo),
      })
      return {
        contas: {
          total,
          concluiramCadastro: concluidas,
          comNumeroConectado: conectadas,
          emTrial,
        },
        funil: {
          cadastros: total,
          concluiramCadastro: concluidas,
          abriramAssinatura: abriram,
          pagaram,
          conectaram,
        },
        pagantes: {
          ...pagantes,
          mrrCentavos: pagantes.mrrCentavos + doAdicional.mrrCentavos,
          adicionais: doAdicional,
        },
        receitaDoMesCentavos,
        churn: {
          saidas: saidas.quantidade,
          base: pagantes.quantidade + saidas.quantidade,
          taxa:
            pagantes.quantidade + saidas.quantidade > 0
              ? saidas.quantidade / (pagantes.quantidade + saidas.quantidade)
              : null,
          perdidoCentavos: saidas.valorCentavos,
          adicionaisCancelados,
        },
        conexoes: {
          noProvedor,
          conectadas: conectadasNoProvedor,
          contratadas: CONEXOES_CONTRATADAS - INSTANCIAS_DE_OUTROS_PROJETOS,
        },
        hoje: periodo('hoje'),
        seteDias: periodo('seteDias'),
      }
    },

    /**
     * Funil do onboarding: das contas de cliente cadastradas no período (sem a do fundador e sem
     * as de teste), quantas chegaram a cada passo, contando só quem passou por todos os anteriores.
     * Uma consulta só, que devolve as contagens.
     */
    async funilDoOnboarding(periodo: PeriodoDoFunil, agora: Instante): Promise<FunilDoOnboarding> {
      const desde = inicioDoPeriodo(periodo, agora)
      const campos = Object.fromEntries(
        PASSOS_DO_FUNIL_DO_ONBOARDING.map((passo, i) => {
          const marcas = PASSOS_DO_FUNIL_DO_ONBOARDING.slice(0, i + 1)
            .map((anterior) => `(${MARCA_DO_PASSO_DO_FUNIL[anterior]})`)
            .join(' and ')
          return [
            passo,
            sql<number>`coalesce(sum(case when ${sql.raw(marcas)} then 1 else 0 end), 0)`,
          ]
        }),
      ) as Record<PassoDoFunilDoOnboarding, SQL<number>>
      const [linha] = await entreContas(d1, MOTIVO.funilDoOnboarding).selecionarCampos(
        campos,
        contas,
        and(DE_CLIENTE, desde === null ? undefined : gte(contas.criadoEm, desde)),
      )
      const contagens = Object.fromEntries(
        PASSOS_DO_FUNIL_DO_ONBOARDING.map((passo) => [passo, Number(linha?.[passo] ?? 0)]),
      ) as Record<PassoDoFunilDoOnboarding, number>
      return analisarFunil(periodo, contagens)
    },

    /**
     * Alertas abertos: buscas com a verificação de WhatsApp em `anomalia` ou `falhou`, rotina do
     * motor com erro ou atrasada, avisos do provedor parados, com falha ou ignorados por instância
     * desconhecida, conexões banidas ou caídas, contas em pausa de proteção e pagamentos que o
     * motor não aplicou e pedem devolução à mão.
     */
    async alertas(agora: Instante): Promise<Alertas> {
      const [devolucoesDePix, reembolsos, buscasRuins, rotinasDoMotor, avisos, numeros, pausas] =
        await Promise.all([
          devolucoesPendentes(d1, { estados: ['a_devolver'] }),
          reembolsosManuais(agora),
          buscasEmAlerta(agora),
          motor(agora),
          avisosEmAlerta(agora),
          numerosEmAlerta(),
          pausasDeProtecao(),
        ])
      const semTotal: Omit<Alertas, 'total'> = {
        devolucoesDePix,
        reembolsos,
        buscas: buscasRuins.itens,
        rotinas: rotinasDoMotor.filter((r) => r.situacao !== 'ok'),
        avisos,
        conexoes: numeros.itens,
        pausas: pausas.itens,
      }
      return {
        total: gruposDosAlertas(semTotal).reduce((soma, g) => soma + g.total, 0),
        ...semTotal,
      }
    },

    /**
     * "Para acompanhar" do painel: números banidos ou caídos, contas em pausa de proteção e buscas
     * com a verificação ruim nos últimos 7 dias. Nada aqui pede ação agora: só o total de cada
     * grupo e as linhas (no máximo `LIMITE_POR_ALERTA` por grupo), com o caminho para a conta.
     */
    async paraAcompanhar(agora: Instante): Promise<ParaAcompanhar> {
      const [numeros, pausas, buscasRuins] = await Promise.all([
        numerosEmAlerta(),
        pausasDeProtecao(),
        buscasEmAlerta(agora),
      ])
      return {
        total: numeros.total + pausas.total + buscasRuins.total,
        numeros,
        pausas,
        buscas: buscasRuins,
      }
    },

    reembolsosManuais,
    avisosEmAlerta,
    avisosAgrupados,

    /** Contas da plataforma, da mais nova para a mais antiga, com o filtro pedido. */
    async listarContas(
      pedido: Partial<Pagina>,
      agora: Instante,
      filtro: FiltroDeConta = 'todas',
    ): Promise<Paginado<ContaNaLista>> {
      const pagina = paginaValida(pedido)
      const escopo = entreContas(d1, MOTIVO.contas)
      const condicao = condicaoDoFiltro(filtro, agora)
      const [total, linhas] = await Promise.all([
        escopo.contar(contas, condicao),
        escopo
          .selecionar(contas, condicao)
          .orderBy(desc(contas.criadoEm), desc(contas.contaId))
          .limit(pagina.limite)
          .offset((pagina.pagina - 1) * pagina.limite),
      ])
      return paginado(await comOsDados(linhas, agora), total, pagina)
    },

    /**
     * Busca de contas por nome ou e-mail (parte do texto, sem diferença de maiúsculas nas letras
     * sem acento), em todas as contas, também as canceladas e as de teste: a busca não esconde a
     * conta atrás de um filtro. Da mais nova para a mais antiga, paginada como a lista. Termo
     * vazio não busca nada.
     */
    async buscarContas(
      termo: string,
      pedido: Partial<Pagina>,
      agora: Instante,
    ): Promise<Paginado<ContaNaLista>> {
      const pagina = paginaValida(pedido)
      const texto = termoDeBusca(termo)
      if (!texto) return paginado([], 0, pagina)
      const padrao = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      const condicao = sql`exists (select 1 from "user" u where u.id = ${contas.contaId}
        and (u.name like ${padrao} escape '\\' or u.email like ${padrao} escape '\\'))`
      const escopo = entreContas(d1, MOTIVO.busca)
      const [total, linhas] = await Promise.all([
        escopo.contar(contas, condicao),
        escopo
          .selecionar(contas, condicao)
          .orderBy(desc(contas.criadoEm), desc(contas.contaId))
          .limit(pagina.limite)
          .offset((pagina.pagina - 1) * pagina.limite),
      ])
      return paginado(await comOsDados(linhas, agora), total, pagina)
    },

    /**
     * Uma conta em números e estados: saúde do número, campanhas com o andamento e conversas por
     * estágio. Lê pela porta da própria conta (`daConta`): nada de outra conta entra aqui.
     * `null` se a conta não existe.
     */
    async detalheDaConta(id: string, agora: Instante): Promise<DetalheDaConta | null> {
      if (!id) return null
      const contaId = idConta(id)
      const escopo = daConta(d1, contaId)
      const linha = await escopo.primeiro(contas)
      if (!linha) return null

      const cobrancaDaConta = repositorioDeAssinaturas(d1, contaId)
      const adicionaisDaConta = repositorioDeAdicionais(d1, contaId)
      const [doVendedor, vagasDaConta, vivas, pagosDeAdicionais, naCotaDoMes] = await Promise.all([
        repositorioDeVendedores(d1, contaId).listar(),
        adicionaisDaConta.listar(),
        escopo.selecionar(conexoes, isNull(conexoes.removidaEm)),
        escopo
          .selecionar(pagamentosDeAdicionais)
          .orderBy(desc(pagamentosDeAdicionais.criadoEm), desc(pagamentosDeAdicionais.id))
          .limit(LIMITE_MAXIMO),
        adicionaisDaConta.emVigorNoMes(agora),
      ])
      const [[conta], numero, envio, saude, lista, estagios, resumo, historico] = await Promise.all(
        [
          comOsDados([linha], agora),
          escopo.primeiro(
            conexoes,
            and(
              isNull(conexoes.removidaEm),
              eq(conexoes.vendedorId, vendedorPrincipalDa(contaId)),
            ) as SQL,
          ),
          escopo.primeiro(
            estadosDeEnvioDosVendedores,
            eq(estadosDeEnvioDosVendedores.vendedorId, vendedorPrincipalDa(contaId)),
          ),
          resumoDeSaude(d1, contaId, vendedorPrincipalDa(contaId), agora),
          repositorioDeCampanhas(d1, contaId).listar({ incluirArquivadas: true }),
          escopo
            .selecionarCampos({ estagio: conversas.estagio, total: count() }, conversas)
            .groupBy(conversas.estagio),
          cobrancaDaConta.resumo(agora),
          cobrancaDaConta.historico(),
        ],
      )
      if (!conta) return null
      const a = resumo.assinatura
      const pedidoQueVolta =
        a?.meio === 'isenta' ? await pedidoQueVoltaSemAIsencao(d1, contaId) : null

      const porEstagio = Object.fromEntries(ESTAGIOS_DO_FUNIL.map((e) => [e, 0])) as Record<
        EstagioDoFunil,
        number
      >
      let externas = 0
      for (const { estagio, total } of estagios) {
        if (estagio) porEstagio[estagio] = total
        else externas += total
      }
      const hoje = diaEmBrasilia(agora)

      // Vendedores: a conexão viva de cada um e a vaga do adicional com os prazos aplicados (o
      // banco pode estar até uma hora atrás).
      const conexaoDe = new Map(vivas.map((c) => [c.vendedorId, c] as const))
      const vagaDe = new Map(vagasDaConta.map((v) => [v.vendedorId, v] as const))
      const nomeDaVaga = new Map(
        vagasDaConta.map((v) => {
          const dono = doVendedor.find((x) => x.id === v.vendedorId)
          return [
            v.id,
            { nome: dono?.nome ?? 'Vendedor', apagado: dono ? dono.apagadoEm !== null : true },
          ] as const
        }),
      )
      const vendedoresNoPainel: VendedorNoPainel[] = doVendedor.map((v) => {
        const vaga = vagaDe.get(v.id)
        const viva = conexaoDe.get(v.id)
        const atual = vaga ? avancarAdicional(dadosDoAdicional(vaga), agora).adicional : null
        // O mais recente que foi pago: se já foi devolvido, não há o que reembolsar de novo.
        const ultimo = vaga
          ? pagosDeAdicionais.find(
              (p) => p.adicionalId === vaga.id && ['pago', 'reembolsado'].includes(p.estado),
            )
          : undefined
        return {
          id: v.id,
          nome: v.nome,
          papel: v.papel,
          estado: v.estado,
          apagadoEm: v.apagadoEm,
          numero: viva ? { estado: viva.estado, numero: viva.numero } : null,
          adicional:
            vaga && atual
              ? {
                  id: vaga.id,
                  origem: vaga.origem,
                  estado: atual.estado,
                  canceladoEm: atual.canceladoEm,
                  precoCentavos: vaga.precoCentavos,
                  meio: vaga.meio,
                  periodoAte: atual.periodoAte,
                  proximaCobrancaEm: atual.proximaCobrancaEm,
                  novaTentativaEm: atual.novaTentativaEm,
                  criadoEm: vaga.criadoEm,
                  ocupaVaga: (ESTADOS_QUE_OCUPAM_VAGA as readonly string[]).includes(atual.estado),
                  ultimoPagamento:
                    ultimo?.estado === 'pago'
                      ? {
                          valorCentavos: ultimo.valorCentavos,
                          meio: ultimo.meio,
                          pagoEm: ultimo.pagoEm,
                        }
                      : null,
                }
              : null,
        }
      })
      const ocupando = vendedoresNoPainel.flatMap((v) =>
        v.adicional?.ocupaVaga ? [v.adicional] : [],
      )
      const pagos = ocupando.filter((a) => a.origem === 'paga')

      return {
        conta,
        vendedores: vendedoresNoPainel,
        vagas: {
          ocupadas: ocupando.length,
          teto: MAXIMO_DE_ADICIONAIS,
          pagos: pagos.length,
          liberados: ocupando.length - pagos.length,
          mensalCentavos: pagos
            .filter((a) => a.canceladoEm === null && a.estado !== 'pendente')
            .reduce((soma, a) => soma + a.precoCentavos, 0),
          naCotaDoMes,
        },
        pagamentosDeAdicionais: pagosDeAdicionais.map((p) => ({
          id: p.id,
          vendedor: nomeDaVaga.get(p.adicionalId) ?? { nome: 'Vendedor', apagado: true },
          estado: p.estado,
          meio: p.meio,
          valorCentavos: p.valorCentavos,
          criadoEm: p.criadoEm,
          idNoProvedor: p.idNoProvedor,
        })),
        cobranca: {
          situacao: conta.assinatura,
          meio: a?.meio ?? null,
          precoCentavos: a && a.meio !== 'isenta' ? a.precoCentavos : null,
          plano:
            a && a.meio !== 'isenta'
              ? planoNoPainel(
                  a,
                  // A diferença da subida ao Completo (sempre 1x) não diz as parcelas do anual.
                  historico.find(
                    (p) =>
                      p.ciclo === 'anual' &&
                      p.tipo === 'mensalidade' &&
                      (p.estado === 'pago' || p.estado === 'reembolsado'),
                  )?.parcelas,
                )
              : null,
          fundador: a?.fundador ?? false,
          iniciadaEm: a?.iniciadaEm ?? null,
          periodoAte: a?.periodoAte ?? null,
          novaTentativaEm: a?.novaTentativaEm ?? null,
          garantia: resumo.garantia,
          trialAte: linha.trialAte,
          pedidoQueVoltaSemAIsencao:
            pedidoQueVolta === null
              ? null
              : { canceladaEm: pedidoQueVolta, apagarEm: apagarDepoisDoTrialEm(agora) },
          pagamentos: historico.map((p) => ({
            id: p.id,
            estado: p.estado,
            meio: p.meio,
            valorCentavos: p.valorCentavos,
            ciclo: p.ciclo,
            parcelas: p.parcelas,
            criadoEm: p.criadoEm,
            pagoEm: p.pagoEm,
            reembolsadoEm: p.reembolsadoEm,
          })),
        },
        numero: numero
          ? {
              estado: numero.estado,
              numero: numero.numero,
              conectadaEm: numero.conectadaEm,
              desconectadaEm: numero.desconectadaEm,
              motivoDaQueda: numero.motivoDaQueda,
            }
          : null,
        envio: {
          iniciadasHoje: envio?.diaDaContagem === hoje ? envio.iniciadasNoDia : 0,
          proximoEnvioEm: envio?.proximoEnvioEm ?? null,
          ultimoEnvioEm: envio?.ultimoEnvioEm ?? null,
        },
        saude,
        // Só nome, estado e números: o estilo e o público da campanha ficam de fora.
        campanhas: lista.map((c) => ({
          id: c.id,
          nome: c.nome,
          estado: c.estado,
          andamento: c.andamento,
          criadoEm: c.criadoEm,
        })),
        conversas: {
          porEstagio,
          externas,
          total: externas + Object.values(porEstagio).reduce((a, b) => a + b, 0),
        },
      }
    },

    /**
     * Consulta um número na lista de bloqueio global, no mesmo formato de comparação da busca e do
     * envio. Não devolve a conta que gerou o bloqueio.
     */
    async consultarBloqueio(telefone: string): Promise<BloqueioNoPainel | null> {
      const chave = telefoneDeComparacao(telefone)
      if (!chave) return null
      const linha = await plataforma.primeiro(bloqueios, eq(bloqueios.telefone, chave))
      return linha
        ? { telefone: linha.telefone, motivo: linha.motivo, criadoEm: linha.criadoEm }
        : null
    },

    /** Bloqueios do mais recente ao mais antigo, com motivo e data (sem a conta de origem). */
    async bloqueiosRecentes(pedido: Partial<Pagina> = {}): Promise<Paginado<BloqueioNoPainel>> {
      const pagina = paginaValida(pedido)
      const [total, itens] = await Promise.all([
        plataforma.contar(bloqueios),
        plataforma
          .selecionarCampos(
            {
              telefone: bloqueios.telefone,
              motivo: bloqueios.motivo,
              criadoEm: bloqueios.criadoEm,
            },
            bloqueios,
          )
          .orderBy(desc(bloqueios.criadoEm), desc(bloqueios.telefone))
          .limit(pagina.limite)
          .offset((pagina.pagina - 1) * pagina.limite),
      ])
      return paginado(itens, total, pagina)
    },

    /** Última execução, duração e erro de cada módulo do motor. */
    motor,
  }
  return repo
}

export type RepositorioAdmin = ReturnType<typeof repositorioAdmin>
