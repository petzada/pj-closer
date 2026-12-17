// Onboarding da fase A (RF4, RF5, RF64, RF65). Dono: E2 (Onboarding). As etapas gravadas em
// `contas.onboarding_etapa` ficam em `ETAPAS_DO_ONBOARDING` (`./conta`).
//
// Interface E5 → E2: `SimuladorDeConversa` gera a conversa simulada (RF65), que nada envia. Dublê
// para teste: `simuladorDeConversaDeTeste` em `./dubles`.
import type { EmpresaDaAmostra } from './base'
import type { IdVendedor } from './vendedor'

/**
 * Os 7 quadros do onboarding da fase A, na ordem do mockup aprovado (`design/telas/onboarding.html`):
 * CNPJ, site, perfil gerado, amostra e WhatsApp, conversa simulada, conexões e plano e pagamento.
 */
export const QUADROS_DO_ONBOARDING = [
  'cnpj',
  'site',
  'perfil',
  'amostra',
  'simulacao',
  'conexoes',
  'pagamento',
] as const
export type QuadroDoOnboarding = (typeof QUADROS_DO_ONBOARDING)[number]

/** Uma fala da conversa simulada. Nada disso é enviado (RF65). */
export interface FalaSimulada {
  autor: 'agente' | 'lead'
  texto: string
}

/** O que tem teto por IP e por dia antes do pagamento (RF4, seção 8). Tabela `uso_por_ip`. */
export const ITENS_DE_USO_POR_IP = ['leitura_de_site', 'redacao', 'simulacao'] as const
export type ItemDeUsoPorIp = (typeof ITENS_DE_USO_POR_IP)[number]

export interface PedidoDeSimulacao {
  /** Agente cujo perfil (identidade, base aprovada, perguntas, temas proibidos) a conversa usa. */
  vendedorId: IdVendedor
  /** Empresa real da amostra (RF65). */
  empresa: EmpresaDaAmostra
  /** 1 na primeira; sobe a cada "Outra variação". */
  variacao: number
}

export interface ConversaSimulada {
  falas: FalaSimulada[]
}

/**
 * Interface E5 → E2 (RF65). A implementação nasce presa a uma conta. Não envia nada, não grava
 * mensagem e não consome a cota de envios; o teto por IP e por dia é do E2 (`uso_por_ip`).
 */
export interface SimuladorDeConversa {
  simular(pedido: PedidoDeSimulacao): Promise<ConversaSimulada>
}
