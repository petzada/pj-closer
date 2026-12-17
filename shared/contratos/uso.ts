// Uso real que custa dinheiro, por conta e mês de Brasília (decisão do fundador, 25/11/2026;
// `docs/prd.md`, seção 6). Quem grava é `shared/db/repos/uso`; quem converte em reais
// é `shared/custo`.

/**
 * O que é medido. Cada item tem um preço em `shared/custo/precos.ts`.
 * - `ia_haiku`, `ia_deepseek_flash`: tokens do modelo; `ia_deepseek_flash_pico` é a DeepSeek no
 *   horário de pico, que custa o dobro (o preço é decidido na hora da chamada, por isso é outro item).
 * - `maps_text_search`: chamadas cobradas ao Text Search do Google (busca e prévia do onboarding).
 * - `transcricao`: segundos de áudio transcritos pelo Whisper (estimados pelo tamanho do arquivo).
 *
 * A conexão do WhatsApp (custo fixo por mês) não é gravada aqui: sai de `conexoes`.
 */
export const ITENS_DE_USO = [
  'ia_haiku',
  'ia_deepseek_flash',
  'ia_deepseek_flash_pico',
  'maps_text_search',
  'transcricao',
] as const
export type ItemDeUso = (typeof ITENS_DE_USO)[number]

/**
 * O que tem teto por dia por conta (`uso_por_dia`, dia de Brasília `AAAA-MM-DD`; melhorias do
 * feedback, tema 3, item 4, e tema 9, item 4). Contagem de pedidos, não de custo: o custo de IA de
 * cada pedido entra em `uso_por_mes` como qualquer outro.
 * - `teste_do_vendedor`: mensagens que o usuário manda no "Testar meu vendedor";
 * - `abertura_do_teste`: aberturas geradas no "Testar meu vendedor" (a primeira mensagem do
 *   vendedor, que não gasta as mensagens do usuário, mas também chama a IA);
 * - `previa_de_mensagem`: prévias geradas pela IA no "Ver mensagem" da fila (texto salvo e
 *   mensagem própria que sai sem IA não contam);
 * - `simulacao`: conversas simuladas do onboarding da fase A (RF65);
 * - `leitura_de_site`: leituras do site no onboarding da fase A (RF4);
 * - `convite_da_equipe`: convites e reenvios de convite da equipe (E1), cada um um e-mail.
 *
 * A unidade gasta num pedido em que a IA falhou é devolvida (`devolver`).
 */
export const ITENS_DE_USO_POR_DIA = [
  'teste_do_vendedor',
  'abertura_do_teste',
  'previa_de_mensagem',
  'simulacao',
  'leitura_de_site',
  'convite_da_equipe',
] as const
export type ItemDeUsoPorDia = (typeof ITENS_DE_USO_POR_DIA)[number]

/** Mensagens do usuário no "Testar meu vendedor" por dia, por conta. */
export const TETO_DO_TESTE_DO_VENDEDOR_POR_DIA = 30
/** Aberturas do "Testar meu vendedor" por dia, por conta (teto próprio, fora das mensagens). */
export const TETO_DE_ABERTURAS_DO_TESTE_POR_DIA = 30
/** Prévias de mensagem da fila por dia, por conta. */
export const TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA = 30
/**
 * Conversas simuladas do onboarding por dia, por conta (RF65), além do teto por IP
 * (`ITENS_DE_USO_POR_IP`). Valor provisório da M0.4: o E2.4 calibra (issue serial).
 */
export const TETO_DE_SIMULACOES_POR_DIA = 20
/**
 * Leituras do site no onboarding por dia, por conta (RF4), além do teto por IP. Valor provisório da
 * M0.4: o E2.1 calibra (issue serial).
 */
export const TETO_DE_LEITURAS_DE_SITE_POR_DIA = 10
/** Convites da equipe por dia, por conta, contando os reenvios (E1). */
export const TETO_DE_CONVITES_POR_DIA = 20
/** Teto diário de cada item, por conta. */
export const TETOS_DE_USO_POR_DIA: Record<ItemDeUsoPorDia, number> = {
  teste_do_vendedor: TETO_DO_TESTE_DO_VENDEDOR_POR_DIA,
  abertura_do_teste: TETO_DE_ABERTURAS_DO_TESTE_POR_DIA,
  previa_de_mensagem: TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA,
  simulacao: TETO_DE_SIMULACOES_POR_DIA,
  leitura_de_site: TETO_DE_LEITURAS_DE_SITE_POR_DIA,
  convite_da_equipe: TETO_DE_CONVITES_POR_DIA,
}

/** Um acréscimo de uso. Campos ausentes valem zero. */
export interface UsoMedido {
  item: ItemDeUso
  /** Pedidos: chamadas ao modelo na IA, buscas no Maps (cada uma com até 3 chamadas cobradas), áudios na transcrição. */
  chamadas?: number
  /** Tokens de entrada (incluindo os lidos do cache). Só IA. */
  tokensEntrada?: number
  /** Tokens de entrada lidos do cache. Só IA. */
  tokensEmCache?: number
  tokensSaida?: number
  /** Unidade própria do item: chamadas cobradas no Maps, segundos de áudio na transcrição. */
  quantidade?: number
}

/** O uso de uma conta num mês, por item (como fica gravado). */
export interface UsoDoMes {
  item: ItemDeUso
  chamadas: number
  tokensEntrada: number
  tokensEmCache: number
  tokensSaida: number
  quantidade: number
}
