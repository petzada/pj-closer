// Exclusão da conta pelo próprio usuário (decisões do fundador, 08/12/2026, tema 11 de
// `docs/prd.md`). O pedido grava `contas.exclusao_pedida_em` e o expurgo
// apaga tudo quando vence o prazo para desistir (`PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS`). Ficam só os registros de cobrança (sem dono e sem dado pessoal) e
// a marca contra novo teste grátis, as duas em tabelas globais.
import { DIA_MS } from './tempo'

/** Palavra que o usuário digita para confirmar a exclusão (tema 11, item 1). */
export const CONFIRMACAO_DA_EXCLUSAO = 'EXCLUIR'

/**
 * Prazo para desistir da exclusão (decisão do fundador, 14/12/2026): durante ele a conta fica
 * guardada, sem envios e sem acesso; quem entra de novo vê a data do apagamento e pode manter a
 * conta (`/entrar`). Vencido o prazo, o expurgo apaga tudo na rodada seguinte.
 */
export const PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS = 7 * DIA_MS

/** Quando a conta com exclusão pedida em `pedidaEm` passa a poder ser apagada. */
export function apagamentoDaExclusao(pedidaEm: number): number {
  return pedidaEm + PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS
}

/**
 * De que cobrança veio o registro (`registros_de_cobranca.tipo`): assinatura (`pagamentos`) ou
 * vendedor adicional (`pagamentos_de_adicionais`).
 */
export const TIPOS_DO_REGISTRO_DE_COBRANCA = ['assinatura', 'adicional'] as const
export type TipoDoRegistroDeCobranca = (typeof TIPOS_DO_REGISTRO_DE_COBRANCA)[number]

/**
 * Guarda dos registros de cobrança: 5 anos (prazo legal, Política de Privacidade), contados de
 * quando o expurgo copia. 1827 dias cobre cinco anos com até dois anos bissextos.
 */
export const GUARDA_DOS_REGISTROS_DE_COBRANCA_MS = 1827 * DIA_MS

/**
 * O que a marca contra novo teste grátis guarda (`marcas_de_teste_gratis.tipo`): o hash do e-mail
 * do login ou do WhatsApp pessoal (só dígitos, com DDI). Nunca o valor em claro.
 */
export const TIPOS_DA_MARCA_DE_TESTE_GRATIS = ['email', 'whatsapp'] as const
export type TipoDaMarcaDeTesteGratis = (typeof TIPOS_DA_MARCA_DE_TESTE_GRATIS)[number]

/** Validade da marca contra novo teste grátis: 12 meses (365 dias) da exclusão. */
export const VALIDADE_DA_MARCA_DE_TESTE_GRATIS_MS = 365 * DIA_MS
