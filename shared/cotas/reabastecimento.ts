// Regras puras do reabastecimento automático da fila e do aviso de fila acabando (issue #675,
// decisão do fundador de 15/12/2026). O motor (`motor/src/campanha/reabastecimento.ts`) lê o banco
// e chama estas funções; nada aqui toca no banco nem no Google.
//
// - Gatilho: a fila do vendedor (abordagens esperando nas campanhas ativas) tem menos de 1 dia de
//   envio no ritmo de hoje.
// - Ordem: primeiro esgota a cidade escolhida, em blocos do mapa (um quarto da cidade; o bloco que
//   volta cheio se divide de novo, até um dezesseis avos), depois as cidades vizinhas, da mais
//   próxima para a mais distante.
// - Travas: a cota do mês menos a reserva da busca manual, o teto diário de buscas automáticas por
//   conta, uma busca por vendedor por passada, um número máximo de buscas por passada e a espera
//   crescente depois de falha do Google (sem laço de repetição).
// - Aviso: só quando o automático não resolve (desligado, sem cota ou sem empresas), no máximo um a
//   cada 2 dias por vendedor e só em horário comercial.
import { PAGINAS_POR_BUSCA } from '../contratos/busca'
import { mesDaCota } from './busca'
import type {
  BlocoDaCidade,
  MotivoDaFilaAcabando,
  PlanoDoReabastecimento,
  Retangulo,
  SituacaoDoReabastecimento,
} from '../contratos/reabastecimento'
import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../contratos/tempo'
import { horarioDeBrasilia } from '../regras/brasilia'

/** De quantos em quantos minutos o motor procura filas curtas para reabastecer. */
export const MINUTOS_ENTRE_PASSADAS = 10
/** Minuto (dentro do intervalo) em que a passada roda, longe dos minutos cheios. */
export const MINUTO_DA_PASSADA = 3
/** Buscas automáticas por passada, somando todas as contas: espalha o custo e o tempo da rotina. */
export const BUSCAS_POR_PASSADA = 4
/** Teto diário de buscas automáticas por conta (dia de Brasília). */
export const TETO_DIARIO_DE_BUSCAS = 2
/**
 * Parte da cota do mês que o automático nunca usa: fica para a busca que a pessoa faz na mão.
 * Vale o maior entre o número fixo e a fração do limite.
 */
export const RESERVA_DA_BUSCA_MANUAL = 30
export const FRACAO_DA_RESERVA_MANUAL = 0.1
/** Esperas depois de falhas seguidas do Google; a partir da última, repete a última. */
export const ESPERAS_DEPOIS_DE_FALHA_MS = [HORA_MS, 4 * HORA_MS, DIA_MS] as const
/** Nível máximo de divisão dos blocos da cidade (2 = até 16 blocos). */
export const NIVEL_MAXIMO_DO_BLOCO = 2
/** Empresas da própria cidade que um bloco cheio precisa ter trazido para ser dividido. */
export const MINIMO_PARA_DIVIDIR = 20
/** Vizinhas buscadas, no máximo, depois de a cidade acabar. */
export const MAXIMO_DE_VIZINHAS = 10
/** Raio, em metros, em que as vizinhas são procuradas. */
export const RAIO_DAS_VIZINHAS_M = 25_000
/** Reserva da passada vencida (a passada anterior caiu no meio). */
export const VALIDADE_DA_RESERVA_MS = 10 * MINUTO_MS
/** Horas de Brasília em que o motor reabastece (das 7h às 21h, todos os dias). */
export const HORARIO_DO_REABASTECIMENTO = { inicio: 7 * 60, fim: 21 * 60 } as const

/** Intervalo mínimo entre dois avisos de fila acabando do mesmo vendedor. */
export const INTERVALO_ENTRE_AVISOS_MS = 2 * DIA_MS
/** De quantos em quantos minutos a passada do aviso roda (no mesmo minuto da do reabastecimento). */
export const MINUTOS_ENTRE_PASSADAS_DO_AVISO = 30
/**
 * Avisos por passada, somando todas as contas: o primeiro deploy não dispara uma rajada (com cerca
 * de 50 contas, os avisos se espalham por umas 2 horas e meia).
 */
export const AVISOS_POR_PASSADA = 10
/** Horário comercial dos avisos: de segunda a sexta, das 9h às 18h de Brasília. */
export const HORARIO_DOS_AVISOS = { dias: [1, 2, 3, 4, 5], inicio: 9 * 60, fim: 18 * 60 } as const

/** Esta é a passada do reabastecimento (e do aviso) neste minuto? */
export function ehMinutoDaPassada(agora: Instante): boolean {
  return Math.floor(agora / MINUTO_MS) % MINUTOS_ENTRE_PASSADAS === MINUTO_DA_PASSADA
}

/** Esta é também a passada do aviso (a cada 30 minutos)? */
export function ehMinutoDoAviso(agora: Instante): boolean {
  return Math.floor(agora / MINUTO_MS) % MINUTOS_ENTRE_PASSADAS_DO_AVISO === MINUTO_DA_PASSADA
}

/** O motor reabastece neste horário? */
export function dentroDoHorarioDoReabastecimento(agora: Instante): boolean {
  const { minutosDoDia } = horarioDeBrasilia(agora)
  return (
    minutosDoDia >= HORARIO_DO_REABASTECIMENTO.inicio &&
    minutosDoDia < HORARIO_DO_REABASTECIMENTO.fim
  )
}

/** O aviso de fila acabando pode sair neste horário? */
export function dentroDoHorarioDosAvisos(agora: Instante): boolean {
  const { diaDaSemana, minutosDoDia } = horarioDeBrasilia(agora)
  return (
    (HORARIO_DOS_AVISOS.dias as readonly number[]).includes(diaDaSemana) &&
    minutosDoDia >= HORARIO_DOS_AVISOS.inicio &&
    minutosDoDia < HORARIO_DOS_AVISOS.fim
  )
}

/** A fila do vendedor tem menos de 1 dia de envio no ritmo de hoje. */
export function filaCurta(naFila: number, ritmo: number): boolean {
  return Math.max(0, Math.floor(naFila)) < Math.max(1, Math.floor(ritmo))
}

/** Limite que a reserva da busca automática usa: o da conta menos a parte da busca manual. */
export function limiteDoAutomatico(limite: number): number {
  const reserva = Math.max(RESERVA_DA_BUSCA_MANUAL, Math.ceil(limite * FRACAO_DA_RESERVA_MANUAL))
  return Math.max(0, limite - reserva)
}

/** Espera antes da próxima tentativa depois de `falhas` falhas seguidas do Google (1 ou mais). */
export function esperaDepoisDeFalha(falhas: number): number {
  const indice = Math.min(Math.max(1, falhas), ESPERAS_DEPOIS_DE_FALHA_MS.length) - 1
  return ESPERAS_DEPOIS_DE_FALHA_MS[indice]
}

export function planoInicial(): PlanoDoReabastecimento {
  return {
    etapa: 'localizar',
    uf: null,
    municipio: null,
    blocos: [],
    centro: null,
    vizinhasProcuradas: false,
    vizinhas: [],
  }
}

/** Divide o retângulo em quatro (sudoeste, sudeste, noroeste, nordeste), no nível pedido. */
export function dividirRetangulo(r: Retangulo, nivel: number): BlocoDaCidade[] {
  const meioLat = (r.baixo.latitude + r.alto.latitude) / 2
  const meioLng = (r.baixo.longitude + r.alto.longitude) / 2
  const bloco = (bLat: number, bLng: number, aLat: number, aLng: number): BlocoDaCidade => ({
    baixo: { latitude: bLat, longitude: bLng },
    alto: { latitude: aLat, longitude: aLng },
    nivel,
  })
  return [
    bloco(r.baixo.latitude, r.baixo.longitude, meioLat, meioLng),
    bloco(r.baixo.latitude, meioLng, meioLat, r.alto.longitude),
    bloco(meioLat, r.baixo.longitude, r.alto.latitude, meioLng),
    bloco(meioLat, meioLng, r.alto.latitude, r.alto.longitude),
  ]
}

/**
 * Do bloco com o meio mais perto do centro da cidade para o mais longe. O retângulo do Google passa
 * dos limites do município: os cantos são zona rural ou a cidade ao lado, e começar por eles gasta as
 * buscas do dia quase sem achar empresa (visto com o Google real em 15/12/2026).
 */
function doCentroParaFora(
  blocos: BlocoDaCidade[],
  centro: PlanoDoReabastecimento['centro'],
): BlocoDaCidade[] {
  if (!centro) return blocos
  // Um grau de longitude encurta longe do equador: sem isso, a ordem erra no sul do país.
  const escala = Math.cos((centro.latitude * Math.PI) / 180)
  const distancia = ({ baixo, alto }: BlocoDaCidade) =>
    Math.hypot(
      (baixo.latitude + alto.latitude) / 2 - centro.latitude,
      ((baixo.longitude + alto.longitude) / 2 - centro.longitude) * escala,
    )
  return [...blocos].sort((a, b) => distancia(a) - distancia(b))
}

/** A cidade foi achada no mapa: o plano passa a buscar nos quatro blocos dela, do centro para fora. */
export function planoLocalizado(
  plano: PlanoDoReabastecimento,
  cidade: {
    retangulo: Retangulo
    centro: PlanoDoReabastecimento['centro']
    uf: string
    municipio: string
  },
): PlanoDoReabastecimento {
  return {
    ...plano,
    etapa: 'cidade',
    uf: cidade.uf,
    municipio: cidade.municipio,
    centro: cidade.centro,
    blocos: doCentroParaFora(dividirRetangulo(cidade.retangulo, 1), cidade.centro),
  }
}

/**
 * A cidade não foi achada no mapa (nome que o Google não reconhece): não há blocos nem centro para
 * as vizinhas. Sem eles o automático não tem o que buscar: esgotado.
 */
export function planoSemCidade(plano: PlanoDoReabastecimento): PlanoDoReabastecimento {
  return { ...plano, etapa: 'esgotado', blocos: [], vizinhas: [], vizinhasProcuradas: true }
}

/** O próximo passo do plano, sem mudar nada. `null` quando acabou. */
export type PassoDoReabastecimento =
  | { tipo: 'localizar' }
  | { tipo: 'bloco'; bloco: BlocoDaCidade }
  | { tipo: 'procurar_vizinhas' }
  | { tipo: 'vizinha'; cidade: string }

export function proximoPasso(plano: PlanoDoReabastecimento): PassoDoReabastecimento | null {
  if (plano.etapa === 'esgotado') return null
  if (plano.etapa === 'localizar') return { tipo: 'localizar' }
  if (plano.etapa === 'cidade' && plano.blocos.length > 0) {
    return { tipo: 'bloco', bloco: plano.blocos[0] }
  }
  if (!plano.vizinhasProcuradas) return plano.centro ? { tipo: 'procurar_vizinhas' } : null
  const vizinha = plano.vizinhas[0]
  return vizinha ? { tipo: 'vizinha', cidade: vizinha } : null
}

/**
 * O plano depois da busca de um bloco: o bloco sai; se voltou cheio (o Google tinha a última página,
 * então há mais lugares do que a busca traz) e ainda pode dividir, os quatro pedaços entram no
 * começo, para esgotar a mesma área antes de passar adiante. Sem blocos, a etapa passa às vizinhas.
 */
export function planoDepoisDoBloco(
  plano: PlanoDoReabastecimento,
  cheio: boolean,
): PlanoDoReabastecimento {
  const [bloco, ...resto] = plano.blocos
  if (!bloco) return { ...plano, etapa: 'vizinhas' }
  const dividir = cheio && bloco.nivel < NIVEL_MAXIMO_DO_BLOCO
  const blocos = dividir
    ? [...doCentroParaFora(dividirRetangulo(bloco, bloco.nivel + 1), plano.centro), ...resto]
    : resto
  return { ...plano, blocos, etapa: blocos.length > 0 ? 'cidade' : 'vizinhas' }
}

/**
 * O bloco voltou cheio: o Google entregou todas as páginas que a busca pede, e pelo menos uma página
 * inteira (20) era da própria cidade. Cheio de empresas da cidade ao lado não conta: dividir só
 * gastaria mais buscas na mesma divisa.
 */
export function blocoCheio(chamadasAoMaps: number, empresasDaCidade: number): boolean {
  return chamadasAoMaps >= PAGINAS_POR_BUSCA && empresasDaCidade >= MINIMO_PARA_DIVIDIR
}

/**
 * As vizinhas foram procuradas: guarda até `MAXIMO_DE_VIZINHAS`, sem a própria cidade e sem
 * repetir nome (o Google devolve da mais próxima para a mais distante). Sem nenhuma: esgotado.
 */
export function planoComVizinhas(
  plano: PlanoDoReabastecimento,
  cidade: string,
  encontradas: string[],
): PlanoDoReabastecimento {
  const propria = normalizar(cidade)
  const vistas = new Set<string>([propria, normalizar(plano.municipio ?? cidade)])
  const vizinhas: string[] = []
  for (const nome of encontradas) {
    const chave = normalizar(nome)
    if (!chave || vistas.has(chave)) continue
    vistas.add(chave)
    vizinhas.push(nome.trim())
    if (vizinhas.length >= MAXIMO_DE_VIZINHAS) break
  }
  return {
    ...plano,
    etapa: vizinhas.length > 0 ? 'vizinhas' : 'esgotado',
    vizinhasProcuradas: true,
    vizinhas,
  }
}

/** O plano depois da busca numa vizinha: ela sai; sem mais nenhuma, esgotado. */
export function planoDepoisDaVizinha(plano: PlanoDoReabastecimento): PlanoDoReabastecimento {
  const vizinhas = plano.vizinhas.slice(1)
  return { ...plano, vizinhas, etapa: vizinhas.length > 0 ? 'vizinhas' : 'esgotado' }
}

/** A parte da cidade antes da vírgula, sem acento e em minúsculas ("São Paulo, SP" → "sao paulo"). */
function normalizar(nome: string): string {
  return nome.split(',')[0].normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()
}

/** O que se sabe das campanhas ativas de busca de um vendedor com a fila curta. */
export interface CampanhaParaOAviso {
  reabastecer: boolean
  /** Situação do reabastecimento da campanha (`null`: ainda não passou nenhuma vez). */
  situacao: SituacaoDoReabastecimento | null
  /** Campanha de empresas novas (Receita): não tem busca automática. */
  empresasNovas: boolean
}

/** A campanha de busca pode ter a busca automática? (nunca a de empresas novas nem sem cidade) */
export function aceitaBuscaAutomatica(campanha: {
  origem: string
  fonte: string | null
  nicho: string | null
  cidade: string | null
}): boolean {
  return (
    campanha.origem === 'busca' &&
    campanha.fonte !== 'receita' &&
    Boolean(campanha.nicho?.trim()) &&
    Boolean(campanha.cidade?.trim())
  )
}

/**
 * A situação que ainda vale: o `sem_cota` gravado num mês da cota que já passou volta a ser
 * `null` (a cota renovou; a próxima passada busca de novo).
 */
export function situacaoVigente(
  situacao: SituacaoDoReabastecimento | null,
  gravadaEm: Instante | null,
  agora: Instante,
): SituacaoDoReabastecimento | null {
  if (situacao !== 'sem_cota') return situacao
  return gravadaEm !== null && gravadaEm >= mesDaCota(agora).inicio ? situacao : null
}

/**
 * Por que o automático não resolve a fila curta do vendedor, ou `null` se ele ainda resolve
 * (alguma campanha ligada que ainda busca, ou o Google falhou: o problema é nosso e a espera tenta
 * de novo). Com campanhas de tipos diferentes, vale o motivo em que há algo a fazer:
 * - `estoque`: a trava de estoque segura toda busca; o que há para fazer é pôr em campanha as
 *   empresas já achadas (passa na frente de todos);
 * - só campanhas de empresas novas (sem busca automática): `empresas_novas`;
 * - entre as do Google (as de empresas novas não contam): desligada em todas, `desligado`; alguma
 *   ligada sem cota, `sem_cota` (a cota é da conta: uma sem cota quer dizer todas); todas as
 *   ligadas sem empresas, `sem_empresas`.
 */
export function motivoDaFilaAcabando(
  campanhas: readonly CampanhaParaOAviso[],
  { estoqueTravado = false }: { estoqueTravado?: boolean } = {},
): MotivoDaFilaAcabando | null {
  if (campanhas.length === 0) return null
  if (estoqueTravado) return 'estoque'
  const doGoogle = campanhas.filter((c) => !c.empresasNovas)
  if (doGoogle.length === 0) return 'empresas_novas'
  const ligadas = doGoogle.filter((c) => c.reabastecer)
  if (ligadas.length === 0) return 'desligado'
  if (ligadas.some((c) => c.situacao === 'sem_cota')) return 'sem_cota'
  if (ligadas.every((c) => c.situacao === 'sem_empresas')) return 'sem_empresas'
  return null
}

/** O vendedor pode receber um aviso de fila acabando agora (o último foi há 2 dias ou mais)? */
export function podeAvisarDeNovo(ultimoAvisoEm: Instante | null, agora: Instante): boolean {
  return ultimoAvisoEm === null || agora - ultimoAvisoEm >= INTERVALO_ENTRE_AVISOS_MS
}
