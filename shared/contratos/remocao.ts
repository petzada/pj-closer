// Página pública de remoção (RF60). Dono: E10 (Página pública e LGPD, E10.2). Tabela global
// `pedidos_de_remocao` (M0.3); o bloqueio vai para `bloqueios` e `cnpjs_suprimidos`.

/** Pedido da página pública de remoção: o bloqueio vale na hora; a confirmação, em até 48 h. */
export const ESTADOS_DO_PEDIDO_DE_REMOCAO = ['recebido', 'confirmado'] as const
export type EstadoDoPedidoDeRemocao = (typeof ESTADOS_DO_PEDIDO_DE_REMOCAO)[number]
