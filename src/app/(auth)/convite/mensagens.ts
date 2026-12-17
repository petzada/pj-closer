// O que a tela de entrada diz depois do link do convite (RF3, E1.3). O motivo vai na URL
// (`/entrar?motivo=convite-<resultado>`), nunca o token nem o e-mail.
import type { ResultadoDoAceite } from '@shared/conta/equipe'

export const MENSAGEM_DO_ACEITE: Record<ResultadoDoAceite, string> = {
  aceito: 'Convite aceito. Você já faz parte da equipe.',
  invalido: 'Esse convite não vale mais. Peça ao gestor um convite novo.',
  vencido: 'Esse convite venceu (ele vale 7 dias). Peça ao gestor para reenviar.',
  outro_email: 'Esse convite foi enviado para outro e-mail. Entre com o Google desse e-mail.',
  login_em_outra_conta:
    'Esse login já está em outra conta do PJ Closer. Entre com outro e-mail do Google para aceitar.',
  email_nao_verificado:
    'O Google não confirmou o e-mail desse login. Entre com a conta Google do e-mail que recebeu o convite.',
  login_com_conta:
    'Esse login já tem uma conta no PJ Closer. Entre com outro e-mail do Google para aceitar.',
}

const PREFIXO = 'convite-'

/** O motivo da URL para o resultado do aceite. */
export function motivoDoAceite(resultado: ResultadoDoAceite): string {
  return `${PREFIXO}${resultado}`
}

/** O resultado do aceite lido do motivo da URL, ou `null`. */
export function aceiteDoMotivo(motivo: string | string[] | undefined): ResultadoDoAceite | null {
  const valor = Array.isArray(motivo) ? motivo[0] : motivo
  if (!valor?.startsWith(PREFIXO)) return null
  const resultado = valor.slice(PREFIXO.length)
  return resultado in MENSAGEM_DO_ACEITE ? (resultado as ResultadoDoAceite) : null
}
