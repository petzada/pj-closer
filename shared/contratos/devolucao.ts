// Devoluções de Pix feitas à mão pelo fundador (`devolucoes_de_pix`).

/**
 * De onde vem uma devolução de Pix feita à mão pelo fundador (`devolucoes_de_pix.origem`). A Woovi
 * cobra sempre o valor da recorrência; desconto em Pix Automático vira devolução. É a fila única
 * das devoluções: uma lista em Alertas e um só "Já devolvi".
 * - `desconto_de_permanencia`: os 30% de uma parcela de quem aceitou ficar no cancelamento. A
 *   `referencia` é a parcela em `descontos_de_permanencia`; a pendência mora só aqui.
 */
export const ORIGENS_DA_DEVOLUCAO_DE_PIX = ['desconto_de_permanencia'] as const
export type OrigemDaDevolucaoDePix = (typeof ORIGENS_DA_DEVOLUCAO_DE_PIX)[number]

/**
 * - `aguardando_parcela`: a parcela a devolver ainda não foi paga.
 * - `a_devolver`: parcela paga; falta o fundador devolver e marcar "Já devolvi".
 * - `devolvida`: o fundador marcou (ou a Woovi confirmou a devolução parcial desse Pix).
 * - `cancelada`: o pagamento foi reembolsado inteiro antes; não há o que devolver.
 */
export const ESTADOS_DA_DEVOLUCAO_DE_PIX = [
  'aguardando_parcela',
  'a_devolver',
  'devolvida',
  'cancelada',
] as const
export type EstadoDaDevolucaoDePix = (typeof ESTADOS_DA_DEVOLUCAO_DE_PIX)[number]

/**
 * Como a devolução foi feita: `manual` ("Já devolvi", o fundador devolveu no painel da Woovi),
 * `pela_woovi` (botão "Devolver pela Woovi" do painel da plataforma) ou `aviso_da_woovi` (o aviso da
 * devolução fechou a pendência sozinho).
 */
export const FORMAS_DA_DEVOLUCAO_DE_PIX = ['manual', 'pela_woovi', 'aviso_da_woovi'] as const
export type FormaDaDevolucaoDePix = (typeof FORMAS_DA_DEVOLUCAO_DE_PIX)[number]
