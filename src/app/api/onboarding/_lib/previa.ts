// Prévia do onboarding (busca grátis, entrega 2 de 26/11/2026): é a primeira coisa que a pessoa faz.
// Ela diz o nicho e a cidade e vê até 6 empresas reais, que viram `leads` da conta e montam a
// campanha no fim do onboarding. Até 3 páginas do Google, parando quando já há 6 empresas. Sem
// verificar WhatsApp (isso exige o número conectado): só o formato do telefone, com celulares antes
// dos fixos. Sem busca gravada (não gasta a cota) e sem reserva. A primeira mensagem para a empresa
// mais bem avaliada é escrita na etapa do estilo. A prévia fica em JSON junto das respostas da
// entrevista (`PREVIA_DO_ONBOARDING`). Arquivo puro: a tela e a rota usam os mesmos tipos e regras.
//
// Fonte (RF5, R4.10): com a chave `receita_ligada`, a pessoa escolhe entre o Google e as empresas
// recém-abertas da Receita. A prévia da Receita lê a base dos últimos 90 dias
// (`shared/receita/busca/previa.ts`), também sem verificar WhatsApp e sem gastar cota.
import type { ClassificacaoDeSite } from '@shared/contratos/busca'
import type { Atividade, FonteDaBusca, Municipio, PorteDaReceita } from '@shared/contratos/receita'
import { PREVIA_DO_ONBOARDING } from './rascunho'

/** Empresas mostradas na tela (e postas na campanha), no máximo. */
export const EMPRESAS_NA_PREVIA = 6
/** Abaixo disto a tela explica e oferece a segunda tentativa. */
export const MINIMO_DE_EMPRESAS_NA_PREVIA = 5
/** Páginas do Google por busca da prévia (até 60 lugares, no máximo 3 chamadas cobradas). */
export const PAGINAS_DA_PREVIA = 3
/** Primeiras mensagens que a etapa do estilo pode pedir à IA (trocar de estilo pede outra). */
export const MENSAGENS_DA_PREVIA = 6
/** Buscas por conta. A segunda só vale se a primeira não achou empresa para abordar. */
export const TENTATIVAS_DA_PREVIA = 2
export const TAMANHO_MAXIMO_DO_CAMPO = 80
/**
 * Por quanto tempo uma busca tomada e não terminada barra outro pedido da mesma conta. Folga sobre
 * o pior caso de um pedido (10 s do Google mais 25 s da IA). Passado isso, o pedido é dado como
 * perdido: a tentativa continua gasta, mas deixa de barrar.
 */
export const PREVIA_EM_ANDAMENTO_MS = 2 * 60_000

export interface EmpresaDaPrevia {
  nome: string
  categoria: string | null
  site: ClassificacaoDeSite
  avaliacoes: number
  /** Nota média no Google; ausente nas prévias de antes de 26/11/2026. */
  nota?: number | null
  /** O lead gravado para esta empresa; ausente nas prévias de antes de 26/11/2026. */
  leadId?: string
  /** `receita` na empresa da prévia da Receita; ausente nas do Google. */
  origem?: 'receita'
  /** Data de abertura (só Receita). */
  abertaEm?: number
  porte?: PorteDaReceita
  /** Primeiro nome do titular (só MEI e empresário individual, da Receita). */
  primeiroNomeTitular?: string | null
}

export interface PreviaDoOnboarding {
  /** De onde vieram as empresas. Ausente nas prévias de antes da Receita: Google. */
  fonte?: FonteDaBusca
  /** Tipo de empresa buscado, como o usuário digitou. */
  nicho: string
  /** Nome da cidade (o que a tela mostra). */
  cidade: string
  /** A cidade escolhida no campo de cidade ou CEP; ausente nas prévias com cidade digitada. */
  municipio?: Municipio | null
  /** Atividades (CNAEs) usadas na prévia da Receita. */
  atividades?: Atividade[]
  /** Lugares abertos que o Google devolveu na página. */
  encontradas: number
  /** Dessas, quantas não têm site próprio (sem site ou só rede social). */
  semSite: number
  /** Sem site próprio, com telefone e livres (fora de bloqueio e de reserva): as abordáveis. */
  paraAbordar: number
  /** As primeiras abordáveis, sem site antes de só rede social e as mais avaliadas antes. */
  empresas: EmpresaDaPrevia[]
  /** A primeira mensagem para `empresas[0]`, ou `null` enquanto não foi escrita. */
  mensagem: { empresa: string; texto: string; estilo?: string } | null
  /** Mensagens pedidas à IA na etapa do estilo (até `MENSAGENS_DA_PREVIA`). */
  mensagensGeradas?: number
  /** Buscas feitas (1 ou 2). Conta a busca em andamento: a tentativa é tomada antes do Google. */
  tentativas: number
  /** O usuário seguiu sem a prévia (o Google falhou ou nada foi encontrado). */
  pulada: boolean
  criadaEm: number
  /**
   * Até quando as `empresas` ficam reservadas para a conta. Só as prévias feitas em 18/11/2026
   * têm (naquele dia a prévia reservava por 7 dias); desde então a prévia não reserva e grava
   * `null`. Ausente nas prévias mais antigas.
   */
  reservadaAte?: number | null
  /**
   * Quando a busca em andamento tomou a tentativa. Sai na gravação do resultado. Presente, a
   * prévia ainda não tem o resultado dessa busca (ver `previaEmAndamento`).
   */
  buscandoDesde?: number | null
}

/** A prévia guardada nas respostas, ou `null` (ausente ou ilegível). */
export function lerPrevia(
  respostas: Record<string, string> | undefined,
): PreviaDoOnboarding | null {
  const bruto = respostas?.[PREVIA_DO_ONBOARDING]
  if (!bruto) return null
  try {
    const previa = JSON.parse(bruto) as PreviaDoOnboarding
    return typeof previa === 'object' && previa !== null && typeof previa.tentativas === 'number'
      ? previa
      : null
  } catch {
    return null
  }
}

/** A prévia achou empresas para abordar. */
export function previaComResultado(previa: PreviaDoOnboarding | null): boolean {
  return Boolean(previa && previa.empresas.length > 0)
}

/** Fim da reserva das empresas da prévia, enquanto ela ainda vale; senão `null`. */
export function reservaDaPrevia(previa: PreviaDoOnboarding | null, agora: number): number | null {
  const ate = previa?.reservadaAte
  return previaComResultado(previa) && typeof ate === 'number' && ate > agora ? ate : null
}

/** O que as telas de quem ainda não assina mostram da prévia: o que já foi achado para a conta. */
export interface ResumoDaPrevia {
  nicho: string
  cidade: string
  empresas: EmpresaDaPrevia[]
  /** Fim da reserva das empresas, ou `null` se ela já venceu (ou nunca existiu). */
  reservadaAte: number | null
}

/** O resumo da prévia que deu resultado, ou `null`. */
export function resumoDaPrevia(
  previa: PreviaDoOnboarding | null,
  agora: number,
): ResumoDaPrevia | null {
  if (!previa || !previaComResultado(previa)) return null
  return {
    nicho: previa.nicho,
    cidade: previa.cidade,
    empresas: previa.empresas,
    reservadaAte: reservaDaPrevia(previa, agora),
  }
}

/** Há uma busca desta conta rodando agora (tomada há menos de `PREVIA_EM_ANDAMENTO_MS`). */
export function previaEmAndamento(previa: PreviaDoOnboarding | null, agora: number): boolean {
  const desde = previa?.buscandoDesde
  return typeof desde === 'number' && agora - desde < PREVIA_EM_ANDAMENTO_MS
}

/**
 * Ainda pode buscar: nunca buscou, ou buscou e achou menos que o mínimo, e sobrou tentativa (a
 * segunda só vale quando a primeira não bastou).
 */
export function podeBuscarAPrevia(previa: PreviaDoOnboarding | null): boolean {
  if (!previa) return true
  return (
    previa.empresas.length < MINIMO_DE_EMPRESAS_NA_PREVIA &&
    previa.tentativas < TENTATIVAS_DA_PREVIA
  )
}
