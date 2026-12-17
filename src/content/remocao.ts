// Página pública de remoção (RF60): os textos. Mockup aprovado: `design/telas/remocao.html`.
//
// Decisões do fundador e das duas revisões jurídicas do E10.2: o texto só promete o que o
// PJ Closer faz. O bloqueio vale na hora, dentro do PJ Closer, e a pessoa guarda o protocolo; não
// há confirmação posterior nem e-mail. O pedido por CNPJ só tira a empresa das buscas novas e NÃO
// bloqueia mensagens: para isso é preciso informar o WhatsApp. Mudou texto aqui: duas revisões
// independentes de IA antes do merge (AGENTS.md, "Jurídico").

export const REMOCAO = {
  titulo: 'Parar de receber mensagens',
  descricao:
    'Informe o seu WhatsApp e o PJ Closer deixa de enviar mensagens automáticas a ele, por qualquer empresa que use o PJ Closer.',
  descricaoDaPagina:
    'Peça o bloqueio do seu WhatsApp: o PJ Closer deixa de enviar mensagens automáticas a ele, por qualquer empresa que use o PJ Closer.',
  rotuloDoContato: 'WhatsApp ou CNPJ',
  ajudaDoContato:
    'Se informar o CNPJ, a empresa deixa de aparecer nas buscas novas da base da Receita Federal no PJ Closer, mas isso não bloqueia mensagens. Para parar as mensagens, informe o número de WhatsApp que as recebe.',
  botao: 'Bloquear',
  botaoEnviando: 'Bloqueando',
  prazo: 'O bloqueio vale na hora. Guarde o protocolo.',
  pedidoRecebido: 'Pedido recebido.',
  pronto: 'Pronto',
  copiar: 'Copiar protocolo',
  copiado: 'Protocolo copiado',
  comoTratamos: 'Como tratamos os dados',
  cnpjNaoBloqueia: 'Isso não bloqueia mensagens',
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
 * a frase diz que isso não bloqueia mensagens e pede o WhatsApp.
 */
export function fraseDaConfirmacao(tipo: 'telefone' | 'cnpj', formatado: string): string {
  if (tipo === 'telefone') {
    return `O número ${formatado} entrou na lista de bloqueio do PJ Closer. A partir de agora, o PJ Closer não envia mais mensagens automáticas a ele, por nenhuma empresa. Guarde o protocolo.`
  }
  return `O CNPJ ${formatado} deixa de aparecer nas buscas novas da base da Receita Federal no PJ Closer. A empresa ainda pode receber mensagens, inclusive em números achados no Google Maps ou enviados pelas empresas clientes: para parar, informe o número de WhatsApp que as recebe. Guarde o protocolo.`
}

/**
 * O bloco de informações abaixo do formulário e da confirmação. Onde `comContato` é verdadeiro, a
 * página acrescenta o contato de privacidade de `src/content/legal/empresa.ts` depois do texto; onde
 * `comEmpresa` é verdadeiro, também quem responde pelo PJ Closer e o encarregado.
 */
export const INFORMACOES_DA_REMOCAO = [
  {
    titulo: 'O que este pedido faz',
    paragrafos: [
      'Guardamos o número ou o CNPJ e a data do pedido só para manter o bloqueio.',
      'O pedido não apaga dados que as empresas clientes já guardaram.',
      'Uma empresa ainda pode falar com você fora do PJ Closer.',
      // TODO(E5): hoje o usuário do cliente ainda consegue escrever à mão pela caixa de entrada.
      // Quando o envio manual a número bloqueado também for barrado, esta frase sai e o texto do
      // telefone volta a ser absoluto ("mensagens", sem "automáticas"), com nova revisão jurídica.
      'Uma pessoa da empresa que já conversava com você ainda pode responder pelo PJ Closer.',
    ],
    comContato: false,
    comEmpresa: false,
  },
  {
    titulo: 'De onde vêm os dados',
    paragrafos: [
      'Vêm de dados públicos de empresas (Receita Federal, Google Maps e o site da empresa) ou de listas enviadas pelas próprias empresas clientes, e são tratados sob legítimo interesse.',
    ],
    comContato: false,
    comEmpresa: false,
  },
  {
    titulo: 'Outros direitos',
    paragrafos: [
      'Para confirmar se temos dados seus, ter acesso, corrigir, pedir a eliminação ou saber com quem foram compartilhados, escreva para o contato de privacidade informando o número ou o CNPJ (e o protocolo, se tiver).',
      'A empresa que falou com você também decide como usa os dados que ela mesma guardou. Para isso, fale com ela diretamente; se não souber quem é, escreva para o contato de privacidade e ajudamos a identificar.',
    ],
    comContato: true,
    comEmpresa: true,
  },
  {
    titulo: 'Pedido por engano',
    paragrafos: [
      'Qualquer pessoa pode pedir o bloqueio de um número. Se o bloqueio foi por engano ou você é o titular e quer voltar a receber mensagens, escreva para o contato de privacidade com o protocolo e o número; podemos pedir uma confirmação de que o número é seu antes de desfazer.',
    ],
    comContato: true,
    comEmpresa: false,
  },
] as const

export const ROTULOS_DO_CONTATO = {
  privacidade: 'Contato de privacidade',
  /** Quem responde pelo PJ Closer (os dados de `empresa.ts`). */
  responsavel: 'Quem responde pelo PJ Closer',
  encarregado: 'Encarregado pelos dados',
} as const
