// Vendedores da conta (decisões, seção 16). Cada vendedor tem WhatsApp, agente (perfil de oferta),
// campanhas, fila, ritmo e horário próprios. Toda conta tem o vendedor principal, que vem com a
// assinatura e tem o MESMO identificador da conta; até 4 adicionais (`MAXIMO_DE_ADICIONAIS`) são comprados à parte
// (`adicionais`) ou liberados pelo fundador.
import type { IdConta } from './conta'
import type { TrilhaDeOferta } from './oferta'

/** Identificador de vendedor. Texto com marca, para não ser confundido com o da conta. */
export type IdVendedor = string & { readonly __marca: 'IdVendedor' }

/** Marca um texto como identificador de vendedor. Use só com valor vindo do banco ou conferido. */
export function idVendedor(valor: string): IdVendedor {
  if (!valor) throw new Error('Identificador de vendedor vazio.')
  return valor as IdVendedor
}

/**
 * O vendedor principal da conta. Tem o mesmo identificador da conta (a migration 0044 criou um para
 * cada conta, e `garantirConta` cria o da conta nova), então não precisa de consulta.
 */
export function vendedorPrincipalDa(contaId: IdConta): IdVendedor {
  return idVendedor(contaId)
}

export const PAPEIS_DO_VENDEDOR = ['principal', 'adicional'] as const
/** `principal`: vem com a assinatura e nunca é removido. `adicional`: até `MAXIMO_DE_ADICIONAIS`. */
export type PapelDoVendedor = (typeof PAPEIS_DO_VENDEDOR)[number]

export const ESTADOS_DO_VENDEDOR = ['criando', 'ativo', 'encerrado'] as const
/**
 * `criando`: o adicional foi comprado e a pessoa ainda está montando o agente. `ativo`: em uso.
 * `encerrado`: o agendador parou e a fila foi cancelada (fim do período do adicional, vencimento ou
 * reembolso). A linha nunca é apagada: `apagado_em` marca quando o perfil e as conversas sem
 * abordagem saíram; as conversas abordadas ficam como histórico.
 */
export type EstadoDoVendedor = (typeof ESTADOS_DO_VENDEDOR)[number]

/**
 * Máximo de agentes (vendedores) além do principal por conta: 4, para a conta chegar aos 5 agentes
 * do Escala (RF50).
 */
export const MAXIMO_DE_ADICIONAIS = 4

/**
 * Preço do vendedor adicional para quem contrata agora: R$ 29,90 (seção 21; era R$ 37, seção 16).
 * Fica travado na compra (`adicionais.preco_centavos`): quem já paga R$ 37 continua em R$ 37.
 */
export const PRECO_DO_ADICIONAL_CENTAVOS = 2_990

/** Nome do vendedor sem trilha que diga o que ele vende. A pessoa troca na página do vendedor. */
export const NOME_DO_VENDEDOR_PADRAO = 'Meu vendedor'

/**
 * Nome automático do vendedor pela trilha da oferta: os nomes das trilhas no onboarding, menos
 * "Outra oferta", que não diz nada e vira o padrão. Sem trilha: o padrão.
 */
export function nomeDoVendedorPelaTrilha(trilha: TrilhaDeOferta | null | undefined): string {
  if (trilha === 'sites') return 'Sites e sistemas'
  if (trilha === 'marketing') return 'Marketing digital'
  return NOME_DO_VENDEDOR_PADRAO
}

// ---------------------------------------------------------------------------------------------
// Adicional: a vaga do vendedor adicional e a cobrança dela (isolada da assinatura).
// ---------------------------------------------------------------------------------------------

export const ORIGENS_DO_ADICIONAL = ['paga', 'liberada'] as const
/** `paga`: comprada pela pessoa (R$ 37/mês). `liberada`: vaga sem cobrança dada pelo fundador. */
export type OrigemDoAdicional = (typeof ORIGENS_DO_ADICIONAL)[number]

export const ESTADOS_DO_ADICIONAL = [
  'pendente',
  'ativo',
  'em_tentativa',
  'vencido',
  'encerrado',
] as const
/**
 * `pendente`: compra aberta, 24 h para pagar (já conta para o teto). `ativo`: pago (ou liberado).
 * `em_tentativa`: a renovação falhou e há nova tentativa; o vendedor continua enviando.
 * `vencido`: 3 dias para ler e responder. `encerrado`: fim. O cancelamento é uma marca à parte
 * (`cancelado_em`): o adicional cancelado segue até o fim do período pago.
 */
export type EstadoDoAdicional = (typeof ESTADOS_DO_ADICIONAL)[number]

/** Estados que ocupam vaga no teto de adicionais por conta (`MAXIMO_DE_ADICIONAIS`). */
export const ESTADOS_QUE_OCUPAM_VAGA = [
  'pendente',
  'ativo',
  'em_tentativa',
  'vencido',
] as const satisfies readonly EstadoDoAdicional[]
