// Recusa explícita do lead, conferida por regra fixa (sem modelo).
//
// A lista de bloqueio é global e permanente: o número sai do alcance de todas as contas
// (`docs/prd.md`, seção 4). Por isso ela só pode nascer da recusa do PRÓPRIO lead,
// nunca só da decisão do modelo, que lê também o que a conta escreveu (anotações, perfil,
// mensagens da pessoa responsável). Quando o modelo decide encerrar, o bloqueio global só vale se
// alguma mensagem do lead tiver um destes sinais; sem eles, a conversa encerra só na conta.
import type { MensagemDoHistorico } from '../contratos/agente'

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Mensagem inteira que já é um pedido para parar ("PARE", "sair", "stop", "pare por favor"). */
const MENSAGEM_DE_SAIDA =
  /^(pare|para|parar|parem|sair|sai|stop|chega|nao|dispenso)( por favor| pf| pfv| obrigad[oa])?$/

/** Fim de frase ou um reforço: separa "não quero" (recusa) de "não quero site caro". */
const FECHO = '( nao| nada| mais| obrigad[oa]| por favor| pf| pfv| disso| isso|$)'

/** Expressões de recusa ou de pedido para parar, já normalizadas (sem acento, minúsculas). */
const SINAIS_DE_RECUSA = [
  /\b(nao|n) (tenho|temos|tem) (nenhum |mais )?interesse\b/,
  /\bsem interesse\b/,
  /\b(nao|n) (estou|to|tou|estamos|tamo|sou|somos) (mais )?interessad[oa]s?\b/,
  /\b(nao|n) (me |nos )?interessa\b/,
  /^(nao|n) obrigad[oa]/,
  /\b(nao|n) obrigad[oa]$/,
  new RegExp(`\\b(nao|n) (quero|queremos|preciso|precisamos|precisa)${FECHO}`),
  /\b(nao|n) (quero|queremos) (receber|mensage|msg|contato|saber|ser incomodad)/,
  /\bagora nao$/,
  /\bdispenso\b/,
  /\b(nao|n) (me |nos )?(mande|manda|mandem|envie|envia|enviem)( mais| nada| mensage| msg|$)/,
  /\b(nao|n) (me |nos )?(chame|chama|chamem|procure|procura|procurem|contate|contata|contatem)\b/,
  /\b(nao|n) (me|nos) (ligue|liga|liguem)\b/,
  /\b(nao|n) (entre|entra|entrem) (mais )?em contato\b/,
  /\b(pare|para|parem|parar) de (me |nos )?(mandar|enviar|chamar|procurar|incomodar|encher|escrever)\b/,
  /\b(pare|para|parem) com isso\b/,
  /\b(nao|n) (me |nos )?(incomode|incomoda|incomodem|perturbe|perturba)\b/,
  /\b(tira|tire|tirem|remova|remove|removam|exclua|exclui|excluam|apague|apaga)\b.*\b(lista|numero|contato|cadastro)\b/,
  /\b(me|nos) (tira|tire|remova|remove|exclua|exclui|apague|apaga)( daqui| dai|$)/,
  /\bdescadastr/,
  /\bspam\b/,
  /\b(vou|vamos|irei) (te |lhe |voce |vcs? )?(denunciar|bloquear)\b/,
  /\b(denuncio|denunciei|denunciando|bloqueei|bloqueando|bloqueio)\b/,
  /\bsai fora\b/,
]

/** O texto pede para parar ou recusa o contato, por regra fixa. */
export function pedeParaParar(texto: string): boolean {
  const limpo = normalizar(texto)
  if (!limpo) return false
  if (MENSAGEM_DE_SAIDA.test(limpo)) return true
  return SINAIS_DE_RECUSA.some((sinal) => sinal.test(limpo))
}

/** Alguma mensagem do próprio lead (texto ou áudio transcrito) recusa o contato. */
export function leadRecusouExplicitamente(historico: readonly MensagemDoHistorico[]): boolean {
  return historico.some((m) => m.autor === 'lead' && m.texto !== null && pedeParaParar(m.texto))
}

/**
 * Sinais de irritação ou desconfiança do lead, já normalizados. Não põem ninguém na lista global
 * (essa segue só com `pedeParaParar`): servem para a recusa contar na pausa de proteção do número,
 * porque é desse lead que vem a denúncia.
 */
const SINAIS_DE_IRRITACAO = [
  /\bgolpe\b/,
  /\bgolpista/,
  /\bquem (te |lhe |vos )?(passou|deu|forneceu) (o |esse |este |meu |nosso )?(numero|contato|telefone)\b/,
  /\bonde (voce |vc |vcs )?(pegou|conseguiu|achou) (o |esse |este |meu |nosso )?(numero|contato|telefone)\b/,
  /\b(me|nos) (deixa|deixe|deixem) em paz\b/,
  /\b(encher|enchendo) (o )?saco\b/,
  /\b(que )?(saco|chatice|inconveniente|invasao|abuso)\b/,
  /\b(procon|lgpd|policia)\b/,
  /\b(porra|caralho|merda|pqp|vsf|vtnc|fdp|otario|idiota|imbecil|babaca|palhaco|cuzao|arrombado)\b/,
  /\bvai (se )?(fuder|foder|ferrar|catar coquinho)\b/,
  /\bvai (tomar|toma) no\b/,
]

/** Alguma mensagem do próprio lead tem sinal de irritação ou desconfiança. */
export function leadSeIrritou(historico: readonly MensagemDoHistorico[]): boolean {
  return historico.some(
    (m) =>
      m.autor === 'lead' &&
      m.texto !== null &&
      SINAIS_DE_IRRITACAO.some((sinal) => sinal.test(normalizar(m.texto ?? ''))),
  )
}

/**
 * Pedidos para não ser mais contatado, já normalizados: subconjunto de `SINAIS_DE_RECUSA` sem a
 * recusa da oferta ("não tenho interesse", "não preciso", "agora não").
 */
const SINAIS_DE_PEDIDO_PARA_PARAR = [
  /^(pare|para|parar|parem|sair|sai|stop|chega)( por favor| pf| pfv| obrigad[oa])?$/,
  /\b(nao|n) (quero|queremos) (receber|mensage|msg|contato|ser incomodad)/,
  /\b(nao|n) (me |nos )?(mande|manda|mandem|envie|envia|enviem)( mais| nada| mensage| msg|$)/,
  /\b(nao|n) (me |nos )?(chame|chama|chamem|procure|procura|procurem|contate|contata|contatem)\b/,
  /\b(nao|n) (me|nos) (ligue|liga|liguem)\b/,
  /\b(nao|n) (entre|entra|entrem) (mais )?em contato\b/,
  /\b(pare|para|parem|parar) de (me |nos )?(mandar|enviar|chamar|procurar|incomodar|encher|escrever)\b/,
  /\b(pare|para|parem) com isso\b/,
  /\b(nao|n) (me |nos )?(incomode|incomoda|incomodem|perturbe|perturba)\b/,
  /\b(tira|tire|tirem|remova|remove|removam|exclua|exclui|excluam|apague|apaga)\b.*\b(lista|numero|contato|cadastro)\b/,
  /\b(me|nos) (tira|tire|remova|remove|exclua|exclui|apague|apaga)( daqui| dai|$)/,
  /\bdescadastr/,
  /\bspam\b/,
  /\b(vou|vamos|irei) (te |lhe |voce |vcs? )?(denunciar|bloquear)\b/,
  /\b(denuncio|denunciei|denunciando|bloqueei|bloqueando|bloqueio)\b/,
  /\bsai fora\b/,
]

/**
 * O lead pediu para não ser mais contatado ou se irritou. Nesses casos a conversa encerra sem
 * despedida: qualquer mensagem a mais só piora. Recusa educada da oferta não entra aqui.
 */
export function leadNaoQuerMaisContato(historico: readonly MensagemDoHistorico[]): boolean {
  if (leadSeIrritou(historico)) return true
  return historico.some(
    (m) =>
      m.autor === 'lead' &&
      m.texto !== null &&
      SINAIS_DE_PEDIDO_PARA_PARAR.some((sinal) => sinal.test(normalizar(m.texto ?? ''))),
  )
}
