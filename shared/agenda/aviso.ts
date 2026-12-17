// Aviso ao responsável de que a agenda do Google caiu (E6.1): sem ela, ele não recebe reuniões
// (RF39: a roleta passa ao próximo) até reconectar.
import type { PapelNaConta } from '../contratos/usuarios-da-conta'

/** Onde cada papel reconecta: o passo da agenda do responsável; a equipe, para o gestor. */
export function caminhoParaReconectar(papel: PapelNaConta): string {
  return papel === 'responsavel' ? '/convite/agenda' : '/equipe'
}

export function textoDoAvisoDeAgendaCaida(dados: { email: string | null; link: string }): string {
  return [
    '*📅 Sua agenda do Google desconectou*',
    `O PJ Closer não consegue mais ver os horários livres${dados.email ? ` de ${dados.email}` : ''}.`,
    'Até você reconectar, as reuniões vão para outra pessoa da equipe.',
    '',
    `Reconectar: ${dados.link}`,
  ].join('\n')
}
