// Página pública de remoção (RF60): os textos. Mockup aprovado: `design/telas/remocao.html`.
// O prazo da confirmação é "até 48 horas" (decisão do fundador); o bloqueio vale na hora.

export const REMOCAO = {
  titulo: 'Remover meus dados',
  descricao: 'Você não recebe mais mensagens de nenhuma empresa que usa o PJ Closer.',
  descricaoDaPagina:
    'Peça para sair da lista: o bloqueio vale na hora para todas as empresas que usam o PJ Closer.',
  rotuloDoContato: 'WhatsApp ou CNPJ',
  rotuloDoEmail: 'E-mail para a confirmação',
  opcional: '(opcional)',
  exemploDeEmail: 'voce@exemplo.com.br',
  botao: 'Remover',
  botaoEnviando: 'Removendo',
  prazo: 'O bloqueio vale na hora. A confirmação chega em até 48 horas.',
  pedidoRecebido: 'Pedido recebido.',
  pronto: 'Pronto',
  comoTratamos: 'Como tratamos os dados',
  naoEnviado: 'O pedido não foi enviado.',
  tenteDeNovo: 'Tente de novo.',
  botaoTentarDeNovo: 'Tentar de novo',
} as const

export const ERROS_DA_REMOCAO = {
  vazio: 'Digite o WhatsApp com o DDD ou o CNPJ.',
  telefone: 'Faltam números. Digite com o DDD.',
  cnpj: 'Esse CNPJ não confere. Veja se os 14 números estão certos.',
  email: 'Esse e-mail não parece certo. Corrija ou deixe em branco.',
  muitosPedidos: 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.',
} as const

/**
 * A frase da confirmação. É a mesma para quem estava e para quem não estava na base: a página
 * nunca diz se o número ou a empresa já era conhecido (critério de aceite do RF60).
 */
export function fraseDaConfirmacao(tipo: 'telefone' | 'cnpj', formatado: string): string {
  const oQue = tipo === 'telefone' ? `O número ${formatado}` : `O CNPJ ${formatado}`
  return `${oQue} entrou na lista de bloqueio. A confirmação chega em até 48 horas.`
}
