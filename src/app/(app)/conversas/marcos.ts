// Onde entra, no meio das mensagens, o marco de que a conversa passou a ser do usuário. A tela não
// recebe o horário da passagem: o ponto sai da ordem das mensagens. Função pura.
import type { MensagemDaTela } from './tipos'

/**
 * O índice da mensagem antes da qual o marco aparece (`mensagens.length` = depois da última), ou
 * `null` quando o PJ Closer nunca escreveu nesta conversa (não houve o que passar).
 *
 * O PJ Closer se cala ao passar a conversa: o marco fica depois da última mensagem dele e do que a
 * empresa escreveu em seguida, antes da primeira resposta do usuário.
 */
export function pontoEmQuePassou(
  mensagens: readonly Pick<MensagemDaTela, 'autor'>[],
): number | null {
  const ultimaDoPjCloser = mensagens.findLastIndex((mensagem) => mensagem.autor === 'bot')
  if (ultimaDoPjCloser === -1) return null
  const primeiraDoUsuario = mensagens.findIndex(
    (mensagem, indice) =>
      indice > ultimaDoPjCloser &&
      (mensagem.autor === 'usuario_plataforma' || mensagem.autor === 'usuario_aparelho'),
  )
  return primeiraDoUsuario === -1 ? mensagens.length : primeiraDoUsuario
}
