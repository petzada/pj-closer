// Texto de reserva do aviso de passagem, sem IA. Fica num módulo à parte para `decisao.ts` usá-lo
// sem importar `aviso-de-passagem.ts`, que importa da decisão (o ciclo deixava constantes sem valor
// na carga dos módulos).

/** Texto de reserva, sem IA: o modelo falhou nas regras duas vezes, ou o assunto é tema proibido. */
export function avisoDePassagemPadrao(): string {
  return 'Obrigado pela mensagem! Vou ver isso com atenção e continuo a conversa com você por aqui.'
}
