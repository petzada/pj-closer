// Limite por saúde das mensagens iniciadas por dia, contagem do dia e recuperação depois de pausa.

import type { RitmoDeEnvio, TipoDeEnvio } from '../contratos/campanha'
import type { Instante } from '../contratos/tempo'
import { diaEmBrasilia, diasDeCalendarioEntre } from './brasilia'

export interface ContagemDeSaude {
  limitePorSaude: number
  /** Positivo para dias saudáveis, negativo para dias não saudáveis. */
  diasSeguidos: number
  ultimaAvaliacaoEm: Instante | null
}

/**
 * Limite de mensagens iniciadas hoje: o menor entre o limite por saúde (nunca acima de
 * `TETO_POR_SAUDE`), o reduzido da volta de uma pausa e o ritmo escolhido pelo usuário.
 */
export function limiteAtualPorSaude(
  estado?: {
    limitePorSaude: number
    limiteReduzido: number | null
    ritmoDeEnvio?: RitmoDeEnvio | null
  } | null,
): number {
  const teto = Math.min(TETO_POR_SAUDE, estado?.limitePorSaude ?? LIMITE_INICIAL_POR_SAUDE)
  return Math.min(teto, estado?.limiteReduzido ?? teto, limiteDoRitmo(estado?.ritmoDeEnvio))
}

/** Teto de cada ritmo escolhido pelo usuário (decisão do fundador, 08/12/2026). */
export const LIMITE_DO_RITMO: Record<RitmoDeEnvio, number> = {
  automatico: Number.POSITIVE_INFINITY,
  equilibrado: 25,
  cuidadoso: 15,
}

/** Teto do ritmo escolhido; sem escolha, o Automático (sem teto próprio). */
export function limiteDoRitmo(ritmo?: RitmoDeEnvio | null): number {
  return LIMITE_DO_RITMO[ritmo ?? 'automatico']
}

/**
 * Queda sem volta do número (decisão do fundador, 08/12/2026): tira 10 do limite por saúde, até o
 * mínimo, e zera a sequência de dias, como três dias não saudáveis.
 */
export function reduzirPorQueda<T extends Pick<ContagemDeSaude, 'limitePorSaude' | 'diasSeguidos'>>(
  estado: T,
): Pick<ContagemDeSaude, 'limitePorSaude' | 'diasSeguidos'> {
  return {
    limitePorSaude: Math.max(
      LIMITE_INICIAL_POR_SAUDE,
      Math.min(TETO_POR_SAUDE, estado.limitePorSaude) - PASSO_DO_LIMITE,
    ),
    diasSeguidos: 0,
  }
}

/** Avalia um dia encerrado. Uma lacuna no calendário interrompe a sequência. */
export function contarDiaDeSaude(
  estado: ContagemDeSaude,
  diaAvaliado: Instante,
  saudavel: boolean,
): ContagemDeSaude {
  const distancia =
    estado.ultimaAvaliacaoEm === null
      ? 1
      : diasDeCalendarioEntre(estado.ultimaAvaliacaoEm, diaAvaliado)
  if (distancia <= 0) return estado
  const sentido = saudavel ? 1 : -1
  const continua = distancia === 1 && Math.sign(estado.diasSeguidos) === sentido
  const dias = continua ? estado.diasSeguidos + sentido : sentido
  const muda = Math.abs(dias) === 3
  return {
    limitePorSaude: muda
      ? Math.min(
          TETO_POR_SAUDE,
          Math.max(
            LIMITE_INICIAL_POR_SAUDE,
            Math.min(TETO_POR_SAUDE, estado.limitePorSaude) + sentido * PASSO_DO_LIMITE,
          ),
        )
      : estado.limitePorSaude,
    diasSeguidos: muda ? 0 : dias,
    ultimaAvaliacaoEm: diaAvaliado,
  }
}

/** Limite com que toda sessão nova começa, e o mínimo depois de dias não saudáveis. */
export const LIMITE_INICIAL_POR_SAUDE = 30
/**
 * Teto do limite por saúde. Era 50 até 08/12/2026: com as retomadas fora do limite, o número
 * chegava a 75 mensagens iniciadas por dia, e metade dos vendedores no 50 estava com o número caído.
 */
export const TETO_POR_SAUDE = 40
/** Quanto o limite sobe ou desce de cada vez. */
export const PASSO_DO_LIMITE = 10

/**
 * Depois da pausa automática, a cada dia de calendário sem nova pausa o limite reduzido sobe esta
 * fração do limite por saúde (arredondada para cima), até voltar ao limite cheio. Com 10%, a volta
 * da metade ao limite cheio leva cerca de 5 dias.
 */
export const FRACAO_DE_RECUPERACAO_POR_DIA = 0.1

// ---------------------------------------------------------------------------------------------
// O que conta no limite
// ---------------------------------------------------------------------------------------------

/** Toda mensagem do bot: as que ele inicia (fila de envio) e as respostas a quem já conversa. */
export type MensagemDoBot = TipoDeEnvio | 'resposta'

/**
 * Toda mensagem que o bot inicia conta no limite diário: abordagem, acompanhamento e retomada
 * (decisão do fundador, 08/12/2026, que substitui a de 23/11/2026). Só a resposta a quem já
 * conversa fica de fora. As retomadas têm ainda um teto próprio, de um terço do limite
 * (`tetoDeRetomadasNoDia`), para não tomar o dia das abordagens.
 */
export function contaNoLimiteDiario(tipo: MensagemDoBot): boolean {
  return tipo !== 'resposta'
}

/** Mesmo formato de `estados_de_envio_dos_vendedores.iniciadas_no_dia` e `dia_da_contagem`. */
export interface ContagemDoDia {
  iniciadasNoDia: number
  /** AAAA-MM-DD em Brasília. `null` = nunca contou. */
  diaDaContagem: string | null
}

/** Mensagens iniciadas no dia (de Brasília) de `instante`. Outro dia = zero (virada de dia). */
export function iniciadasNoDia(contagem: ContagemDoDia, instante: Instante): number {
  return contagem.diaDaContagem === diaEmBrasilia(instante) ? contagem.iniciadasNoDia : 0
}

/** Contagem depois de enviar uma mensagem em `instante`. Respostas não mexem na contagem. */
export function registrarMensagem(
  contagem: ContagemDoDia,
  tipo: MensagemDoBot,
  instante: Instante,
): ContagemDoDia {
  if (!contaNoLimiteDiario(tipo)) return contagem
  return {
    iniciadasNoDia: iniciadasNoDia(contagem, instante) + 1,
    diaDaContagem: diaEmBrasilia(instante),
  }
}

/** Ainda cabe mais uma mensagem iniciada no dia de `instante`? */
export function cabeNoLimite(contagem: ContagemDoDia, limite: number, instante: Instante): boolean {
  return iniciadasNoDia(contagem, instante) < limite
}

// ---------------------------------------------------------------------------------------------
// Pausa e recuperação
// ---------------------------------------------------------------------------------------------

/**
 * Limite reduzido ao retomar depois de uma pausa automática: metade do limite que valia (o por
 * saúde, ou o reduzido se a conta já se recuperava de outra pausa), arredondada para cima, mínimo 1.
 */
export function limiteReduzidoAposPausa(limiteAtual: number): number {
  return Math.max(1, Math.ceil(limiteAtual / 2))
}

/**
 * Limite reduzido depois de `dias` de calendário desde a volta da pausa, partindo do limite com que
 * os envios voltaram. Devolve `null` quando chega ao limite por saúde (recuperação concluída).
 */
export function limiteRecuperado(
  limitePorSaude: number,
  inicial: number,
  dias: number,
): number | null {
  const passo = Math.ceil(limitePorSaude * FRACAO_DE_RECUPERACAO_POR_DIA)
  const novo = inicial + passo * Math.max(0, dias)
  return novo >= limitePorSaude ? null : novo
}
