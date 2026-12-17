// O que o convidado lê quando o convite não pode ser aceito (RF3, E1.3; `equipe.html`, quadros 11
// e 12). A rota do botão devolve a frase junto com o resultado.
import type { ResultadoDoAceite } from '@shared/conta/equipe'
import type { PapelNaConta } from '@shared/contratos/usuarios-da-conta'

/**
 * Depois do aceite: o responsável passa pelos passos (WhatsApp e agenda); o gestor vai direto ao
 * início (decisão do fundador; WhatsApp e agenda ficam opcionais na Conta).
 */
export const DESTINO_DO_ACEITE: Record<PapelNaConta, string> = {
  responsavel: '/convite/boas-vindas',
  gestor: '/inicio',
}

export const MENSAGEM_DO_ACEITE: Record<ResultadoDoAceite, string> = {
  aceito: 'Convite aceito. Você já faz parte da equipe.',
  invalido: 'O link venceu ou já foi usado. Peça um convite novo a quem chamou você para a equipe.',
  vencido: 'O link venceu ou já foi usado. Peça um convite novo a quem chamou você para a equipe.',
  outro_email: 'Entre com a conta Google do e-mail que recebeu o convite.',
  email_nao_verificado:
    'O Google não confirmou o e-mail desse login. Entre com a conta Google do e-mail que recebeu o convite.',
  login_em_outra_conta:
    'Esse login já está na equipe de outra conta do PJ Closer. Entre com outra conta Google para aceitar.',
  login_com_conta:
    'Esse login já tem uma conta própria no PJ Closer. Entre com outra conta Google para aceitar.',
}
