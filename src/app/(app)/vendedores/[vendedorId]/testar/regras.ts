// Regras da tela "Testar meu vendedor" (melhorias do feedback, tema 3, item 4), sem nada de
// navegador: o que a conversa de teste mostra, o que volta ao servidor como histórico e o que o
// vendedor "faria" vira que peças da conversa. A conversa mora só no estado da tela.
import type {
  MensagemDoTeste,
  RespostaDoVendedorNoTeste,
} from '@shared/contratos/teste-do-vendedor'
import { LIMITE_DA_MENSAGEM_DO_TESTE } from '@shared/contratos/teste-do-vendedor'
import type { MotivoDaPassagem } from '@shared/contratos/funil'

/** O endereço da tela do teste de um vendedor. */
export function caminhoDoTeste(vendedorId: string): string {
  return `/vendedores/${encodeURIComponent(vendedorId)}/testar`
}

/** Uma peça da conversa de teste, na ordem em que aparece. */
export type ItemDoTeste =
  | {
      tipo: 'fala'
      id: number
      autor: MensagemDoTeste['autor']
      texto: string
      /** Só nas falas do usuário: `enviando` até o vendedor responder; `falhou` se não respondeu. */
      estado: 'ok' | 'enviando' | 'falhou'
    }
  /** "Aqui eu te chamaria": o vendedor passaria a conversa ao usuário. */
  | { tipo: 'passagem'; id: number; motivo: MotivoDaPassagem; resumo: string }
  /** Recusa ou irritação: o vendedor se despede e para. */
  | { tipo: 'encerramento'; id: number }
  /** Pareceu mensagem automática: o vendedor não responderia. */
  | { tipo: 'espera'; id: number }

/**
 * O histórico que volta ao servidor: só as falas que valeram. A fala que não foi respondida fica
 * na tela (para tentar de novo), mas não entra na conversa; os marcos nunca entram.
 */
export function historicoDoPedido(itens: readonly ItemDoTeste[]): MensagemDoTeste[] {
  return itens.flatMap((item) =>
    item.tipo === 'fala' && item.estado === 'ok' ? [{ autor: item.autor, texto: item.texto }] : [],
  )
}

/**
 * O que o vendedor faria, em peças da conversa: a fala que a empresa receberia (se houver) vem
 * antes do marco, como na conversa de verdade.
 */
export function itensDaResposta(
  resposta: RespostaDoVendedorNoTeste,
  proximoId: number,
): ItemDoTeste[] {
  const fala = (texto: string | null): ItemDoTeste[] =>
    texto?.trim()
      ? [{ tipo: 'fala', id: proximoId, autor: 'vendedor', texto: texto.trim(), estado: 'ok' }]
      : []
  switch (resposta.tipo) {
    case 'respondeu':
      return fala(resposta.texto)
    case 'passaria':
      return [
        ...fala(resposta.fala),
        { tipo: 'passagem', id: proximoId + 1, motivo: resposta.motivo, resumo: resposta.resumo },
      ]
    case 'encerraria':
      return [...fala(resposta.despedida), { tipo: 'encerramento', id: proximoId + 1 }]
    case 'aguardaria':
      return [{ tipo: 'espera', id: proximoId + 1 }]
  }
}

/** Os três campos da empresa de exemplo, como a pessoa digitou. */
export interface CamposDaEmpresa {
  nome: string
  nicho: string
  cidade: string
}

export const EMPRESA_EM_BRANCO: CamposDaEmpresa = { nome: '', nicho: '', cidade: '' }

/**
 * A empresa que vai no pedido da abertura: só os campos preenchidos (o servidor completa o resto
 * com o exemplo); `null` quando a pessoa não escolheu nada.
 */
export function empresaDoPedido(campos: CamposDaEmpresa): Partial<CamposDaEmpresa> | null {
  const preenchidos = Object.entries(campos)
    .map(([campo, valor]) => [campo, valor.trim()] as const)
    .filter(([, valor]) => valor !== '')
  return preenchidos.length ? Object.fromEntries(preenchidos) : null
}

/** A partir de quantos caracteres a contagem aparece embaixo do campo. */
const INICIO_DA_CONTAGEM = LIMITE_DA_MENSAGEM_DO_TESTE - 100

/** "962 de 1000", só quando a mensagem chega perto do limite; antes disso, nada. */
export function contagemDaMensagem(texto: string): string | null {
  if (texto.length < INICIO_DA_CONTAGEM) return null
  return `${texto.length} de ${LIMITE_DA_MENSAGEM_DO_TESTE}`
}
