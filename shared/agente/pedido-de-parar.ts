// Pedido claro de parar, por regra fixa (sem modelo): a mensagem INTEIRA do lead é o pedido.
//
// Quem casa aqui tem a conversa encerrada sem a IA opinar (`motor/src/avisos/responder.ts`), então
// a regra é estreita de propósito: lista fechada e curta de formas, ancorada no início e no fim da
// mensagem. Nada de trecho solto no meio de uma frase: "o cliente vê o preço e sai fora", "não
// precisa parar de mandar mensagem" e "para de mandar mensagem nesse número, fala com o dono" não
// casam. Na dúvida NÃO casa: o modelo continua existindo para os casos ambíguos e pode encerrar.
//
// Esta regra gera o bloqueio global (RF31, E5.5): é o próprio lead pedindo para parar, com todas as
// letras, que é o que a lista de bloqueio (permanente, vale para todas as contas) exige. Fora dela,
// segue o gatilho de sempre: o modelo decide encerrar E a regra larga (`pedeParaParar`, em
// `recusa.ts`) casa. Os padrões daqui são próprios; nada é compartilhado com a regra larga.

/** Mensagem com mais palavras que isto nunca é "só um pedido de parar". */
export const MAXIMO_DE_PALAVRAS_DO_PEDIDO = 8

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Saudação ou cortesia curta, que pode vir antes ou depois do pedido. Sem "ok" e parecidos: eles
 * mudam o sentido ("ok, pare" pode ser a resposta a outra coisa).
 */
const CORTESIA =
  '(?:oi|ola|bom dia|boa tarde|boa noite|por favor|por gentileza|pf|pfv|obrigad[oa]|obg)'
const CORTESIA_NO_INICIO = new RegExp(`^${CORTESIA}(?: |$)`)
const CORTESIA_NO_FIM = new RegExp(`(?:^| )${CORTESIA}$`)

/**
 * "Não, pare": o "não" enfático separado por pontuação. É conferido ANTES de normalizar, porque a
 * pontuação some na normalização e "não, pare" ficaria igual a "não pare" (que é o contrário).
 */
const NAO_ENFATICO = /^\s*n[ãa]o\s*[,.;:!-]+\s*/i

const MENSAGENS = '(?:mensagem|mensagens|msg|msgs)'
const MANDAR = '(?:me |nos )?(?:mandar|enviar)'
const RETIRAR = '(?:tira|tire|remove|remova)'
const DA_LISTA = '(?:da|dessa|desta|da sua|de sua) lista'

/**
 * As formas aceitas, cada uma valendo só como a mensagem inteira. Ficam de fora, de propósito, as
 * que são ambíguas mesmo sozinhas: "para" (preposição, ou "para!" de brincadeira), "chega", "para
 * com isso", "sai fora" e a preferência de canal ("não quero receber mensagem", sem "mais"). Essas
 * seguem para o modelo.
 */
const FORMAS = new RegExp(
  `^(?:${[
    'pare|parem',
    `(?:pare|para|parem) de ${MANDAR}(?: (?:mais )?${MENSAGENS})?`,
    `pode parar de ${MANDAR}(?: (?:mais )?${MENSAGENS})?`,
    `ja (?:falei|disse|pedi) (?:pra|para) parar(?: de ${MANDAR}(?: (?:mais )?${MENSAGENS})?)?`,
    `nao quero mais receber (?:mais )?${MENSAGENS}`,
    `nao quero receber mais ${MENSAGENS}`,
    `nao (?:me |nos )?(?:mande|manda|mandem|envie|envia|enviem) mais ${MENSAGENS}`,
    'nao (?:me |nos )(?:chame|chama|chamem) mais',
    `me ${RETIRAR} ${DA_LISTA}`,
    `${RETIRAR} (?:o )?meu (?:numero|contato|telefone) ${DA_LISTA}`,
    'me (?:deixa|deixe|deixem) em paz',
  ].join('|')})$`,
)

/**
 * A mensagem inteira (uma bolha) é um pedido claro de parar? Pergunta nunca é ("por que você não
 * me manda mais mensagens?"), mensagem longa nunca é, e o que sobra depois de tirar a saudação e a
 * cortesia das pontas precisa ser exatamente uma das formas da lista.
 */
export function pedidoClaroDeParar(texto: string): boolean {
  // A pergunta é conferida antes de normalizar: a pontuação some depois.
  if (texto.includes('?')) return false
  let limpo = normalizar(texto.replace(NAO_ENFATICO, ''))
  if (!limpo || limpo.split(' ').length > MAXIMO_DE_PALAVRAS_DO_PEDIDO) return false
  for (let antes = ''; antes !== limpo;) {
    antes = limpo
    limpo = limpo.replace(CORTESIA_NO_INICIO, '').replace(CORTESIA_NO_FIM, '').trim()
  }
  return FORMAS.test(limpo)
}
