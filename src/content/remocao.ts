// Página pública de remoção (RF60): os textos. Mockup aprovado: `design/telas/remocao.html`.
//
// Decisões do fundador (revisão do E10.2): o texto só promete o que acontece. O bloqueio vale na
// hora e a pessoa guarda o protocolo; não há confirmação posterior nem e-mail. O pedido por CNPJ
// só tira a empresa das buscas novas: para parar as mensagens é preciso informar o WhatsApp.

export const REMOCAO = {
  titulo: 'Remover meus dados',
  descricao:
    'Informe o seu WhatsApp e ele não recebe mais mensagens de nenhuma empresa que usa o PJ Closer.',
  descricaoDaPagina:
    'Peça para sair da lista: o bloqueio vale na hora para todas as empresas que usam o PJ Closer.',
  rotuloDoContato: 'WhatsApp ou CNPJ',
  ajudaDoContato:
    'Com o CNPJ, a empresa só sai das buscas novas. Para parar as mensagens, informe o WhatsApp.',
  botao: 'Remover',
  botaoEnviando: 'Removendo',
  prazo: 'O bloqueio vale na hora. Guarde o protocolo.',
  pedidoRecebido: 'Pedido recebido.',
  pronto: 'Pronto',
  comoTratamos: 'Como tratamos os dados',
  informarWhatsapp: 'Informar o WhatsApp',
  naoEnviado: 'O pedido não foi enviado.',
  tenteDeNovo: 'Tente de novo.',
  botaoTentarDeNovo: 'Tentar de novo',
} as const

/** "Como tratamos os dados": a política de privacidade, até a página de Segurança e LGPD (#64). */
export const ROTA_DE_COMO_TRATAMOS = '/privacidade'

export const ERROS_DA_REMOCAO = {
  vazio: 'Digite o WhatsApp com o DDD ou o CNPJ.',
  telefone: 'Faltam números. Digite com o DDD.',
  cnpj: 'Esse CNPJ não confere. Veja se os 14 números estão certos.',
  muitosPedidos: 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.',
} as const

/**
 * A frase da confirmação. É a mesma para quem estava e para quem não estava na base: a página
 * nunca diz se o número ou a empresa já era conhecido (critério de aceite do RF60).
 *
 * O CNPJ só sai das buscas novas: quem já tem o contato da empresa ainda pode escrever, e por isso
 * a frase pede o WhatsApp. Nada de "você não recebe mais mensagens" para CNPJ.
 */
export function fraseDaConfirmacao(tipo: 'telefone' | 'cnpj', formatado: string): string {
  if (tipo === 'telefone') {
    return `O número ${formatado} entrou na lista de bloqueio. O bloqueio vale na hora. Guarde o protocolo.`
  }
  return `O CNPJ ${formatado} saiu das buscas novas de todas as empresas que usam o PJ Closer. Para parar as mensagens, informe também o WhatsApp. Guarde o protocolo.`
}
