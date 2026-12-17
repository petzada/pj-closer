// Os planos (estrutura da base): preços de tabela, capacidades, subida no meio do ciclo,
// descida no fim do período e o plano que vale numa data. Funções puras; quem grava é
// `shared/db/repos/assinaturas` e quem diz se a chave está ligada é
// `shared/db/repos/assinaturas/planos.ts`.
//
// TODO(E9): dublê herdado do Garimpo. Desde a S1 (#104) o plano gravado é um dos da fase A
// (`inicial`, `crescimento`, `escala`), mas a troca de plano daqui (subida no meio do ciclo, descida
// no fim do período, preços, cota e textos) continua a dos dois planos herdados: `inicial` faz o
// papel do antigo Essencial e `crescimento` o do antigo Completo, com os preços herdados. O `escala`
// só entra pelo checkout da fase A (`shared/pagamento/checkout.ts`), com o preço do RF50; a troca de
// plano herdada não sobe nem desce para ele. Os preços do PJ Closer estão em
// `./planos-da-fase-a.ts` (E9.1). Quem sobe paga a tabela do plano de cima; quem desce volta ao preço
// de antes da subida.
import type { CicloDaAssinatura, PlanoDaAssinatura } from '../contratos/assinatura'
import { DIA_MS, type Instante } from '../contratos/tempo'
import { PRECO_ANUAL_CENTAVOS } from './anual'
import { TABELA_DOS_PLANOS } from './planos-da-fase-a'
import { avancarNoTempo, situacaoDaAssinatura, type DadosDaAssinatura } from './estados'
import { comTetoDoPrecoVigente } from './plano'

export { PLANOS_DA_ASSINATURA, type PlanoDaAssinatura } from '../contratos/assinatura'

/**
 * Os planos da troca de plano herdada (`/assinar`, subida e descida): o de baixo (antigo Essencial)
 * e o de cima (antigo Completo). O `escala` fica fora até o E9 refazer a troca.
 */
export const PLANOS_DA_TROCA_HERDADA = [
  'inicial',
  'crescimento',
] as const satisfies readonly PlanoDaAssinatura[]
export type PlanoDaTrocaHerdada = (typeof PLANOS_DA_TROCA_HERDADA)[number]

// ---------------------------------------------------------------------------------------------
// Preços
// ---------------------------------------------------------------------------------------------

/** Essencial mensal: R$ 47,90 (seção 21; era R$ 67,99 na seção 20). */
export const PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS = 4_790
/** Essencial anual: R$ 383,20 ("paga 8, leva 12"), o mesmo do plano anual (`PRECO_ANUAL_CENTAVOS`). */
export const PRECO_DO_ESSENCIAL_ANUAL_CENTAVOS = PRECO_ANUAL_CENTAVOS
/** Completo mensal: R$ 97, o mesmo para todos (seção 21). Sem promoção do painel. */
export const PRECO_DO_COMPLETO_MENSAL_CENTAVOS = 9_700
/** Completo anual: R$ 776 ("paga 8, leva 12"). */
export const PRECO_DO_COMPLETO_ANUAL_CENTAVOS = 77_600

/** Preço de tabela de cada plano e ciclo, em centavos. */
export const PRECOS_DOS_PLANOS: Record<PlanoDaAssinatura, Record<CicloDaAssinatura, number>> = {
  inicial: {
    mensal: PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS,
    anual: PRECO_DO_ESSENCIAL_ANUAL_CENTAVOS,
  },
  crescimento: {
    mensal: PRECO_DO_COMPLETO_MENSAL_CENTAVOS,
    anual: PRECO_DO_COMPLETO_ANUAL_CENTAVOS,
  },
  // TODO(E9): só para a tabela herdada compilar. O preço do Escala é o de `./planos-da-fase-a.ts`;
  // a fase A não tem anual (RF53, fase B), e a troca herdada nunca vende o Escala.
  escala: {
    mensal: TABELA_DOS_PLANOS.escala.precoCentavos,
    anual: TABELA_DOS_PLANOS.escala.precoCentavos,
  },
}

/**
 * A diferença entre as tabelas do mensal: R$ 49,10. Só texto de venda (a base do suporte); a
 * subida cobra a tabela do Completo menos o preço que a pessoa paga hoje (`acrescimoDaSubida`).
 */
export const ACRESCIMO_DO_COMPLETO_MENSAL_CENTAVOS =
  PRECO_DO_COMPLETO_MENSAL_CENTAVOS - PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS
/** A diferença entre as tabelas do anual: R$ 392,80. Só texto de venda, como a do mensal. */
export const ACRESCIMO_DO_COMPLETO_ANUAL_CENTAVOS =
  PRECO_DO_COMPLETO_ANUAL_CENTAVOS - PRECO_DO_ESSENCIAL_ANUAL_CENTAVOS

/** A diferença entre as tabelas no ciclo (texto de venda; a conta da subida é `acrescimoDaSubida`). */
export function acrescimoDoCompleto(ciclo: CicloDaAssinatura): number {
  return ciclo === 'anual'
    ? ACRESCIMO_DO_COMPLETO_ANUAL_CENTAVOS
    : ACRESCIMO_DO_COMPLETO_MENSAL_CENTAVOS
}

/**
 * Quanto a subida acrescenta ao preço recorrente de quem paga `precoDeHojeCentavos` (seção 21): a
 * tabela do Completo no ciclo menos o preço de hoje, nunca negativo. Quem paga R$ 44,10 sobe
 * R$ 52,90; quem paga R$ 67,99, R$ 29,01.
 */
export function acrescimoDaSubida(precoDeHojeCentavos: number, ciclo: CicloDaAssinatura): number {
  return Math.max(0, PRECOS_DOS_PLANOS.crescimento[ciclo] - precoDeHojeCentavos)
}

/**
 * O teto do preço lido de quem já assina, pelo plano: no Completo mensal, a tabela do Completo
 * (R$ 97, fixo para todos desde 11/12/2026; quem subiu antes com o travado mais R$ 51,91 passa a ser
 * cobrado no máximo R$ 97). No Essencial mensal o teto continua o preço único de R$ 97
 * (`comTetoDoPrecoVigente`): quem já assina não muda de preço até a migração da faixa (seção 21).
 * No anual o preço do ano passa como está.
 */
export function comTetoDoPrecoDoPlano(
  precoCentavos: number,
  ciclo: CicloDaAssinatura = 'mensal',
  plano: PlanoDaAssinatura = 'inicial',
): number {
  if (plano === 'crescimento' && ciclo === 'mensal') {
    return Math.min(precoCentavos, PRECO_DO_COMPLETO_MENSAL_CENTAVOS)
  }
  // O Escala não tem teto herdado: vale o preço gravado (RF50).
  if (plano === 'escala') return precoCentavos
  return comTetoDoPrecoVigente(precoCentavos, ciclo)
}

/**
 * O teto do Essencial de quem assina agora ou volta (seção 21): a tabela do ciclo (R$ 47,90 no
 * mensal). Vale para quem volta (vencida ou encerrada: o último valor pago, no máximo isto) e para
 * quem desce do Completo. Não vale para o assinante ativo do Essencial, que segue no preço gravado.
 */
export function comTetoDoEssencialNovo(
  precoCentavos: number,
  ciclo: CicloDaAssinatura = 'mensal',
): number {
  return Math.min(precoCentavos, PRECOS_DOS_PLANOS.inicial[ciclo])
}

/**
 * A promoção do painel vale neste plano? Só no Essencial (decisão de 09/12/2026): o Completo é
 * sempre o de tabela (e no anual nenhum desconto vale, seção 17).
 */
export function promocaoValeNoPlano(plano: PlanoDaAssinatura): boolean {
  return plano === 'inicial'
}

/**
 * Preço de quem assina agora o plano no ciclo. No Essencial mensal, quem chama passa o preço
 * vigente (com a promoção do painel, se houver), com o teto da tabela: o Essencial de quem assina
 * agora nunca passa de R$ 47,90 (uma promoção acima disso no painel não cobra mais que a página
 * mostra). Sem o vigente, vale a tabela. Os outros são de tabela. Só para assinatura nova: o preço
 * travado de quem já assina não passa por aqui.
 */
export function precoDoPlano(
  plano: PlanoDaAssinatura,
  ciclo: CicloDaAssinatura,
  essencialMensalVigenteCentavos?: number,
): number {
  if (plano === 'inicial' && ciclo === 'mensal' && essencialMensalVigenteCentavos !== undefined) {
    return Math.min(essencialMensalVigenteCentavos, PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS)
  }
  return PRECOS_DOS_PLANOS[plano][ciclo]
}

// ---------------------------------------------------------------------------------------------
// Capacidades
// ---------------------------------------------------------------------------------------------

export interface CapacidadesDoPlano {
  /**
   * Quantas vezes a cota de buscas (Google Maps e Recém-abertas) do plano é multiplicada. No
   * Completo, o triplo (decisão do fundador de 10/12/2026): 300 buscas no Google e 300 nas
   * Recém-abertas por mês.
   */
  multiplicadorDeBusca: number
  /** Parcelas máximas no cartão do anual. */
  parcelasMaximasDoAnual: number
}

export const CAPACIDADES_DOS_PLANOS: Record<PlanoDaAssinatura, CapacidadesDoPlano> = {
  inicial: {
    multiplicadorDeBusca: 1,
    parcelasMaximasDoAnual: 3,
  },
  crescimento: {
    multiplicadorDeBusca: 3,
    // Até 3x, como o Essencial (decisão do fundador, 09/12/2026; no lugar dos 6x).
    parcelasMaximasDoAnual: 3,
  },
  // TODO(E9): neutro, só para compilar. A cota do Escala na fase A vem de `./planos-da-fase-a.ts`
  // (empresas por mês), não do multiplicador herdado; e não há anual na fase A.
  escala: {
    multiplicadorDeBusca: 1,
    parcelasMaximasDoAnual: 1,
  },
}

export function capacidadesDoPlano(plano: PlanoDaAssinatura): CapacidadesDoPlano {
  return CAPACIDADES_DOS_PLANOS[plano]
}

// ---------------------------------------------------------------------------------------------
// Plano que vale numa data
// ---------------------------------------------------------------------------------------------

/** O que estas regras leem do plano gravado na assinatura. */
export interface PlanoGravado {
  /** Ausente ou nulo = Essencial (linhas de antes da seção 20). */
  plano?: PlanoDaAssinatura | null
  /**
   * Quando o Completo deixa (ou deixou) de valer. No Completo, a descida marcada para o fim do
   * período. No Essencial, o registro de quando o Completo acabou (o início da saída dos sites);
   * nulo em quem nunca saiu do Completo.
   */
  descidaDoPlanoEm?: Instante | null
  /** O preço travado de antes da subida (volta na descida). Nulo em quem não subiu. */
  precoAntesDoCompletoCentavos?: number | null
}

/**
 * O plano que vale em `data`: o gravado, salvo descida do Completo marcada para até `data` (aí o
 * Essencial). Não olha a chave `configuracoes.planos`: quem lê a assinatura confere a chave antes
 * (`planoDaConta`).
 */
export function planoEm(a: PlanoGravado, data: Instante): PlanoDaAssinatura {
  const plano = a.plano ?? 'inicial'
  if (plano === 'crescimento' && a.descidaDoPlanoEm != null && data >= a.descidaDoPlanoEm) {
    return 'inicial'
  }
  return plano
}

/**
 * O Completo vale agora, pago e em dia? Plano Completo em `agora` (`planoEm`), assinatura paga
 * alguma vez, ativa ou em nova tentativa (depois de `avancarNoTempo`), fora da conta isenta. Reserva
 * não paga, teste grátis, vencida e encerrada não. Não olha a chave `configuracoes.planos`: quem lê
 * do banco confere antes.
 */
export function completoEmVigor(a: DadosDaAssinatura & PlanoGravado, agora: Instante): boolean {
  if (a.meio === 'isenta' || planoEm(a, agora) !== 'crescimento') return false
  const atual = avancarNoTempo(a, agora).assinatura
  if (atual.iniciadaEm === null) return false
  const situacao = situacaoDaAssinatura(atual)
  return situacao === 'ativa' || situacao === 'em_tentativa'
}

/**
 * O preço da cobrança que vence em `data`: com a descida já valendo nela e ainda não aplicada, o
 * de depois de descer (`precoDepoisDeDescer`); senão o gravado. Sempre com o teto do plano que vale
 * na data (`comTetoDoPrecoDoPlano`).
 */
export function precoNaData(
  a: PlanoGravado & { precoCentavos: number; ciclo?: CicloDaAssinatura },
  data: Instante,
): number {
  const ciclo = a.ciclo ?? 'mensal'
  const plano = planoEm(a, data)
  const preco =
    a.plano === 'crescimento' && plano === 'inicial'
      ? precoDepoisDeDescer(ciclo, a.precoAntesDoCompletoCentavos)
      : a.precoCentavos
  return comTetoDoPrecoDoPlano(preco, ciclo, plano)
}

// ---------------------------------------------------------------------------------------------
// Subida para o Completo
// ---------------------------------------------------------------------------------------------

export type MotivoParaNaoSubir =
  /** Sem assinatura, ou vencida/encerrada: assina o Completo direto, sem subida. */
  | 'sem_assinatura_em_dia'
  /** Conta do fundador (isenta): não paga plano. */
  | 'isenta'
  /** Reserva que nunca foi paga. */
  | 'aguardando_pagamento'
  /** Renovação recusada (em nova tentativa): paga antes de subir. */
  | 'renovacao_recusada'
  /** Há cobrança aberta sem resposta (Pix ou cartão processando). */
  | 'pagamento_pendente'
  /** Cancelamento pedido: a assinatura acaba no fim do período. */
  | 'cancelada'
  /**
   * Pix Automático: a recorrência cobra sempre o mesmo valor, então subir pede autorizar um Pix novo
   * com o valor cheio (seção 20). Fica para a task de cobrança; até lá, recusa.
   */
  | 'pix_precisa_de_autorizacao_nova'
  /** Já é Completo (com descida marcada, desfaz a descida em vez de subir). */
  | 'ja_completo'
  /**
   * Falta menos de um dia para a próxima cobrança (`MINIMO_DE_PERIODO_PARA_SUBIR_MS`): a diferença
   * poderia ser confirmada depois da renovação. Sobe depois dela.
   */
  | 'menos_de_um_dia'
  /**
   * Só na confirmação da diferença já paga: o período que ela cobria acabou ou mudou (renovação
   * paga, em nova tentativa ou aberta). A subida não é gravada e o valor é devolvido.
   */
  | 'periodo_mudou'

/**
 * Por que a subida não abre, na entrada (tela e cobrança): as regras da assinatura, a chave
 * `planos` desligada (só a venda depende dela) e o valor abaixo do mínimo.
 */
export type MotivoDaSubidaNegada = MotivoParaNaoSubir | 'planos_desligados' | 'abaixo_do_minimo'

export type DecisaoDaSubida = { pode: true } | { pode: false; motivo: MotivoParaNaoSubir }

/** Período mínimo pela frente para abrir a subida: 24 horas. */
export const MINIMO_DE_PERIODO_PARA_SUBIR_MS = DIA_MS

/**
 * Pode subir para o Completo agora? Só com a assinatura ativa e paga, sem cancelamento pedido, sem
 * cobrança pendente, sem renovação recusada e com ao menos 24 horas de período pela frente (seção
 * 20, "Subir no meio do ciclo"). Não olha a chave `planos` (quem abre a venda confere antes).
 *
 * `confirmacao`: a diferença já foi paga e cobre o período que termina em `periodoAte`. Ela só vale
 * dentro desse período: com ele acabado (`agora >= periodoAte`, inclusive em nova tentativa do
 * mesmo período) ou trocado (renovação paga), recusa com `periodo_mudou`, pelo lado seguro: a
 * renovação já foi ou será cobrada pelo plano de antes, e subir agora faria a próxima cobrança
 * recusar o pagamento por plano diferente. Quem chama passa em `cobrancaPendente` só a mensalidade
 * aberta (a renovação em curso), não a própria diferença. O mínimo de 24 horas é só da entrada.
 */
export function podeSubirParaOCompleto(
  a: (DadosDaAssinatura & PlanoGravado) | null,
  agora: Instante,
  cobrancaPendente: boolean,
  confirmacao?: { periodoAte: Instante | null },
): DecisaoDaSubida {
  if (!a) return { pode: false, motivo: 'sem_assinatura_em_dia' }
  if (a.meio === 'isenta') return { pode: false, motivo: 'isenta' }
  if (
    confirmacao !== undefined &&
    (confirmacao.periodoAte === null ||
      agora >= confirmacao.periodoAte ||
      a.periodoAte !== confirmacao.periodoAte)
  ) {
    return { pode: false, motivo: 'periodo_mudou' }
  }
  const atual = avancarNoTempo(a, agora).assinatura
  const situacao = situacaoDaAssinatura(atual)
  if (situacao === 'aguardando_pagamento') return { pode: false, motivo: 'aguardando_pagamento' }
  if (situacao === 'em_tentativa') return { pode: false, motivo: 'renovacao_recusada' }
  if (situacao !== 'ativa') {
    return { pode: false, motivo: 'sem_assinatura_em_dia' }
  }
  if (atual.canceladaEm !== null) return { pode: false, motivo: 'cancelada' }
  // O plano que vale agora: a descida vencida (ainda não aplicada) já é o Essencial.
  if (planoEm(a, agora) === 'crescimento') return { pode: false, motivo: 'ja_completo' }
  if (a.meio === 'pix_automatico') return { pode: false, motivo: 'pix_precisa_de_autorizacao_nova' }
  if (cobrancaPendente) return { pode: false, motivo: 'pagamento_pendente' }
  if (
    confirmacao === undefined &&
    (atual.periodoAte === null || atual.periodoAte - agora < MINIMO_DE_PERIODO_PARA_SUBIR_MS)
  ) {
    return { pode: false, motivo: 'menos_de_um_dia' }
  }
  return { pode: true }
}

/**
 * O preço recorrente depois de subir (seção 21): a tabela do Completo no ciclo (R$ 97 no mensal,
 * R$ 776 no anual), seja qual for o preço travado. O travado fica guardado para a descida
 * (`precoAntesDoCompletoCentavos`); acabou o "preço travado + acréscimo" da seção 20.
 */
export function precoDepoisDeSubir(ciclo: CicloDaAssinatura): number {
  return PRECOS_DOS_PLANOS.crescimento[ciclo]
}

/** Dias de um ciclo mensal na conta proporcional da subida. */
export const DIAS_DO_CICLO_MENSAL = 30
/**
 * Dias de um ciclo anual na conta proporcional da subida: 365 fixos, mesmo no período que passa
 * por um 29/02 (aí os dias que faltam param em 365 e o valor não passa do acréscimo cheio).
 */
export const DIAS_DO_CICLO_ANUAL = 365

/** Os dias do ciclo na conta proporcional (30 no mensal, 365 no anual). */
export function diasDoCiclo(ciclo: CicloDaAssinatura): number {
  return ciclo === 'anual' ? DIAS_DO_CICLO_ANUAL : DIAS_DO_CICLO_MENSAL
}

/**
 * Dias inteiros que faltam até `ate`, arredondados para cima (falta 1 hora = 1 dia). Zero se `ate`
 * já passou.
 */
export function diasQueFaltam(ate: Instante, agora: Instante): number {
  return Math.max(0, Math.ceil((ate - agora) / DIA_MS))
}

/**
 * Os dias que a conta proporcional da subida conta: os que faltam até `periodoAte` (para cima),
 * no máximo os dias do ciclo (`diasDoCiclo`). Zero sem período ou com ele acabado.
 */
export function diasContadosNaSubida(
  a: { ciclo?: CicloDaAssinatura; periodoAte: Instante | null },
  agora: Instante,
): number {
  if (a.periodoAte === null) return 0
  return Math.min(diasDoCiclo(a.ciclo ?? 'mensal'), diasQueFaltam(a.periodoAte, agora))
}

/**
 * `n` meses depois de `instante`, no mesmo dia e horário (UTC), sempre contados da data original
 * (31/01 mais 2 meses é 31/03, não 28/03). Sem esse dia no mês de chegada, vale o último dia dele.
 */
export function somarMeses(instante: Instante, n: number): Instante {
  const data = new Date(instante)
  const dia = data.getUTCDate()
  const alvo = new Date(instante)
  alvo.setUTCDate(1)
  alvo.setUTCMonth(alvo.getUTCMonth() + n)
  const ultimoDia = new Date(
    Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0),
  ).getUTCDate()
  alvo.setUTCDate(Math.min(dia, ultimoDia))
  return alvo.getTime()
}

/**
 * Meses que faltam até `ate`, arredondados para cima: o menor `n` com `agora` mais `n` meses
 * (`somarMeses`, da data original, sem encadear) em `ate` ou depois. Zero se `ate` já passou;
 * nunca mais que 12. É a regra por meses dos Termos de 09/12, que vira teto no anual.
 */
export function mesesQueFaltam(ate: Instante, agora: Instante): number {
  let meses = 0
  while (meses < 12 && somarMeses(agora, meses) < ate) meses += 1
  return meses
}

/**
 * Menor valor que a subida cobra no cartão (seção 20). A AbacatePay não documenta um mínimo para a
 * cobrança no cartão; R$ 1,00 é uma suposição prudente, a confirmar com o provedor (decisão do
 * fundador). Abaixo disto ficam quem não tem mais tempo de período (R$ 0) e o anual com 1 dia
 * só (R$ 0,70): aí a subida é recusada e a pessoa sobe na renovação. O mensal cobra ao menos
 * R$ 1,73 (1 dia).
 */
export const VALOR_MINIMO_DA_SUBIDA_CENTAVOS = 100

/**
 * Quanto cobrar na hora ao subir (seção 21, com o arredondamento da seção 20): a diferença entre a
 * tabela do Completo e o preço que a pessoa paga hoje no ciclo (`acrescimoDaSubida`), proporcional
 * aos dias que faltam do período pago (`periodoAte`, que é a próxima cobrança), com os dias
 * arredondados para cima e no máximo os do ciclo (`diasContadosNaSubida`).
 *
 * - Mensal: `arredondar(diferença × dias ÷ 30)` (mês de 31 dias não passa da diferença cheia).
 * - Anual: o MENOR entre `arredondar(diferença × dias ÷ 365)` e a regra por meses dos Termos,
 *   `arredondar(diferença × meses ÷ 12)` com os meses arredondados para cima (`mesesQueFaltam`).
 *
 * Piso: 0 quando o período já acabou (`periodoAte` no passado ou nulo), caso que
 * `podeSubirParaOCompleto` já barra, e quando o preço de hoje já é o do Completo (diferença zero):
 * aí a subida fica abaixo do mínimo e é recusada. Teto: a diferença cheia do ciclo.
 */
export function valorDaSubidaAgora(
  a: { ciclo?: CicloDaAssinatura; periodoAte: Instante | null; precoCentavos: number },
  agora: Instante,
): number {
  const ciclo = a.ciclo ?? 'mensal'
  const diferenca = acrescimoDaSubida(a.precoCentavos, ciclo)
  const dias = diasContadosNaSubida(a, agora)
  const porDia = Math.round((diferenca * dias) / diasDoCiclo(ciclo))
  if (ciclo !== 'anual' || a.periodoAte === null) return porDia
  const porMes = Math.round((diferenca * mesesQueFaltam(a.periodoAte, agora)) / 12)
  return Math.min(porDia, porMes)
}

// ---------------------------------------------------------------------------------------------
// Descida para o Essencial
// ---------------------------------------------------------------------------------------------

export type DecisaoDaDescida =
  | { pode: true; descidaEm: Instante }
  | {
      pode: false
      /**
       * `assinatura_nao_permite` (sem assinatura ativa e em dia, ou com cancelamento pedido) vem
       * do repositório, que confere a assinatura antes. Descer não depende da chave `planos`.
       */
      motivo:
        | 'nao_e_completo'
        | 'ja_marcada'
        | 'sem_periodo'
        /** O período pago já acabou (a renovação está em curso): desce depois que ela sair. */
        | 'periodo_vencido'
        /** Há cobrança aberta sem resposta (a renovação do Completo pode estar sendo paga). */
        | 'pagamento_pendente'
        | 'assinatura_nao_permite'
        /**
         * Pix Automático: a recorrência cobra sempre o mesmo valor (o do Completo) e a Woovi não
         * permite baixá-lo com segurança. Descer pede trocar o meio (cartão) ou uma task própria.
         */
        | 'pix_automatico'
    }

/**
 * Descer para o Essencial vale no fim do período pago (seção 20): o Completo segue até a próxima
 * cobrança, que já sai com o preço do Essencial. Daí em diante, a saída de sites da seção 19.
 * Recusa com o período já vencido ou com cobrança pendente: a renovação do Completo pode estar
 * sendo paga, e descer no meio dela faria a pessoa pagar o Completo por um período do Essencial.
 */
export function marcarDescida(
  a: PlanoGravado & { periodoAte: Instante | null },
  agora: Instante,
  cobrancaPendente: boolean,
): DecisaoDaDescida {
  if ((a.plano ?? 'inicial') !== 'crescimento') return { pode: false, motivo: 'nao_e_completo' }
  if (a.descidaDoPlanoEm != null) return { pode: false, motivo: 'ja_marcada' }
  if (a.periodoAte === null) return { pode: false, motivo: 'sem_periodo' }
  if (a.periodoAte <= agora) return { pode: false, motivo: 'periodo_vencido' }
  if (cobrancaPendente) return { pode: false, motivo: 'pagamento_pendente' }
  return { pode: true, descidaEm: a.periodoAte }
}

/**
 * O preço recorrente depois de descer (seção 21): o preço travado de antes da subida
 * (`precoAntesDoCompletoCentavos`), com o teto do Essencial de tabela (R$ 47,90 no mensal, R$ 383,20
 * no anual; `comTetoDoEssencialNovo`). Sem ele (quem assinou o Completo direto ou veio da cortesia
 * de 11/12/2026 sem preço guardado), a tabela do Essencial no ciclo.
 */
export function precoDepoisDeDescer(
  ciclo: CicloDaAssinatura,
  precoAntesDoCompletoCentavos?: number | null,
): number {
  if (precoAntesDoCompletoCentavos != null) {
    return comTetoDoEssencialNovo(precoAntesDoCompletoCentavos, ciclo)
  }
  return PRECOS_DOS_PLANOS.inicial[ciclo]
}
