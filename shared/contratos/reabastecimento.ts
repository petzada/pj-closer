// Reabastecimento automático da fila (issue #675, decisão do fundador de 15/12/2026). Quando a fila
// de um vendedor tem menos de 1 dia de envio, o motor repete a busca do nicho da campanha: primeiro
// esgota a cidade escolhida (em blocos do mapa), depois as cidades vizinhas mais próximas, dentro da
// cota da conta. Quando o automático não resolve, a pessoa recebe o aviso de fila acabando.
// Regras puras em `shared/cotas/reabastecimento.ts`; tabela `reabastecimentos_das_campanhas`.

/** Ponto no mapa (graus). */
export interface Coordenada {
  latitude: number
  longitude: number
}

/** Retângulo do mapa: canto sudoeste (`baixo`) e nordeste (`alto`). */
export interface Retangulo {
  baixo: Coordenada
  alto: Coordenada
}

/** Bloco da cidade ainda por buscar; `nivel` 1 = um quarto da cidade, 2 = um dezesseis avos. */
export interface BlocoDaCidade extends Retangulo {
  nivel: number
}

/**
 * Onde o reabastecimento da campanha está:
 * - `localizar`: ainda não achou a cidade no mapa (a primeira passada acha);
 * - `cidade`: buscando nos blocos da cidade escolhida;
 * - `vizinhas`: a cidade acabou; buscando nas vizinhas, da mais próxima para a mais distante;
 * - `esgotado`: a cidade e as vizinhas acabaram.
 */
export const ETAPAS_DO_REABASTECIMENTO = ['localizar', 'cidade', 'vizinhas', 'esgotado'] as const
export type EtapaDoReabastecimento = (typeof ETAPAS_DO_REABASTECIMENTO)[number]

/** Plano do reabastecimento da campanha, guardado como JSON. */
export interface PlanoDoReabastecimento {
  etapa: EtapaDoReabastecimento
  /** Sigla do estado da cidade (do Google), para a busca nas vizinhas. */
  uf: string | null
  /** Nome do município como o Google escreve: o bloco só aceita empresa dele. */
  municipio: string | null
  /** Blocos da cidade ainda por buscar, na ordem. */
  blocos: BlocoDaCidade[]
  /** Centro da cidade, de onde as vizinhas são contadas. `null` antes de localizar. */
  centro: Coordenada | null
  /** As vizinhas já foram procuradas (mesmo que nenhuma tenha vindo). */
  vizinhasProcuradas: boolean
  /** Vizinhas ainda por buscar, da mais próxima para a mais distante. */
  vizinhas: string[]
}

/**
 * Como foi a última tentativa: `ok` (buscou), `sem_cota` (a cota do mês, menos a reserva da busca
 * manual, não cobre uma busca), `sem_empresas` (a cidade e as vizinhas acabaram) ou `falhou` (o
 * Google não respondeu; espera crescente antes da próxima).
 */
export const SITUACOES_DO_REABASTECIMENTO = ['ok', 'sem_cota', 'sem_empresas', 'falhou'] as const
export type SituacaoDoReabastecimento = (typeof SITUACOES_DO_REABASTECIMENTO)[number]

/**
 * Por que o automático não resolve a fila acabando (o motivo do aviso): desligado em todas as
 * campanhas ativas do vendedor, sem cota no mês ou sem empresas novas na cidade e nas vizinhas.
 */
/**
 * Por que a fila acaba sem o automático resolver: `desligado`, `sem_cota`, `sem_empresas`,
 * `empresas_novas` (só campanhas de empresas novas, que não têm busca automática) e `estoque` (a
 * trava de estoque: há empresas achadas e fora de campanha).
 */
export const MOTIVOS_DA_FILA_ACABANDO = [
  'desligado',
  'sem_cota',
  'sem_empresas',
  'empresas_novas',
  'estoque',
] as const
export type MotivoDaFilaAcabando = (typeof MOTIVOS_DA_FILA_ACABANDO)[number]

export function ehMotivoDaFilaAcabando(valor: unknown): valor is MotivoDaFilaAcabando {
  return (MOTIVOS_DA_FILA_ACABANDO as readonly unknown[]).includes(valor)
}
