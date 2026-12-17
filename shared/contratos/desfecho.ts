// Desfechos: a reunião que o agente marca e o resultado que o responsável registra (RF32 a RF34,
// RF39 a RF41, RF75). Donos: E6 (agenda: cria, confirma, lembra, no-show) e E7 (responsáveis:
// roleta, ficha, resultado). Tabela `desfechos` (M0.3).
//
// Interface E7 → E8 e E9 ("registro do resultado"): o E7 grava o `RegistroDoResultado` pelo
// repositório de desfechos (colunas `resultado`, `motivo_da_reuniao_ruim`, `motivo_da_perda`,
// `resultado_em`, `resultado_por`) e publica `desfecho.resultado_marcado` (`./eventos`) só com o
// `desfechoId` e o `resultadoEm`. O E8 (webhook) e o E9 (garantia) releem o desfecho no banco.
// Dublê para teste: `filaDeTeste` e `resultadoDeTeste` em `./dubles`.
//
// Interface E7 → E5 e E6 ("roleta", RF39): `Roleta.proximosResponsaveis` dá a ordem de preferência
// dos responsáveis para um lead. Dublê: `roletaDeTeste`.
import type { Instante } from './tempo'
import type { IdUsuarioDaConta } from './usuarios-da-conta'

/** Fase A: reunião. Orçamento na fase B, venda no chat na C. */
export const TIPOS_DE_DESFECHO = ['reuniao'] as const
export type TipoDeDesfecho = (typeof TIPOS_DE_DESFECHO)[number]

/**
 * Ciclo da reunião até a hora marcada. `sem_responsavel`: a roleta não achou ninguém (RF39).
 * `encerrado`: já tem resultado. O resultado (`aconteceu`, `nao_apareceu`...) fica à parte, em
 * `RESULTADOS_DO_DESFECHO`.
 */
export const ESTADOS_DO_DESFECHO = [
  'marcado',
  'confirmado',
  'remarcado',
  'cancelado',
  'sem_responsavel',
  'encerrado',
] as const
export type EstadoDoDesfecho = (typeof ESTADOS_DO_DESFECHO)[number]

/**
 * Estados em que o desfecho ainda está aberto: no máximo um aberto por conversa (índice único
 * parcial `desfechos_conversa_aberto_uq`). Para remarcar, a anterior sai de aberta no mesmo lote.
 */
export const ESTADOS_ABERTOS_DO_DESFECHO = [
  'marcado',
  'confirmado',
  'remarcado',
  'sem_responsavel',
] as const satisfies readonly EstadoDoDesfecho[]

/** O que o responsável marca depois da reunião (RF41). */
export const RESULTADOS_DO_DESFECHO = [
  'aconteceu',
  'nao_apareceu',
  'reuniao_ruim',
  'proposta',
  'fechou',
  'perdeu',
] as const
export type ResultadoDoDesfecho = (typeof RESULTADOS_DO_DESFECHO)[number]

/** Motivo obrigatório da reunião ruim (RF75). Reunião ruim não conta no painel nem na garantia. */
export const MOTIVOS_DA_REUNIAO_RUIM = [
  'nao_decide',
  'fora_do_perfil',
  'sem_necessidade',
  'sem_orcamento',
  'outro',
] as const
export type MotivoDaReuniaoRuim = (typeof MOTIVOS_DA_REUNIAO_RUIM)[number]

/** Os dois lembretes da reunião (RF33). */
export const LEMBRETES_DA_REUNIAO = ['24h', '1h'] as const
export type LembreteDaReuniao = (typeof LEMBRETES_DA_REUNIAO)[number]

/**
 * Tentativas de recuperar o no-show (RF34): a 1ª de 5 a 10 minutos depois do horário perdido, a
 * 2ª 48 horas depois.
 */
export const TENTATIVAS_DE_NO_SHOW = [1, 2] as const
export type TentativaDeNoShow = (typeof TENTATIVAS_DE_NO_SHOW)[number]

/** O resultado como o E7 grava (RF41, RF75); os nomes seguem as colunas de `desfechos`. */
export type RegistroDoResultado = {
  desfechoId: string
  resultadoPor: IdUsuarioDaConta
  resultadoEm: Instante
} & (
  | { resultado: 'aconteceu' | 'nao_apareceu' | 'proposta' | 'fechou' }
  | { resultado: 'reuniao_ruim'; motivoDaReuniaoRuim: MotivoDaReuniaoRuim }
  | { resultado: 'perdeu'; motivoDaPerda: string }
)

/** O que a roleta sabe do lead para filtrar por região e segmento (RF39). */
export interface LeadParaRoleta {
  leadId: string
  /** Sigla da UF e código de município da Receita, quando conhecidos. */
  uf: string | null
  municipio: string | null
  /** CNAE principal, só dígitos. */
  cnae: string | null
}

/**
 * Interface E7 → E5 e E6 (RF39). A implementação nasce presa a uma conta. Devolve os responsáveis
 * ativos que as regras da roleta aceitam para o lead, na ORDEM DE PREFERÊNCIA (o rodízio decide
 * quem vem primeiro). Só leitura: o rodízio avança quando o desfecho é gravado com o responsável,
 * não aqui, então repetir a consulta é seguro. Lista vazia: ninguém disponível (o desfecho fica
 * `sem_responsavel` e o gestor é avisado).
 */
export interface Roleta {
  proximosResponsaveis(lead: LeadParaRoleta): Promise<IdUsuarioDaConta[]>
}
