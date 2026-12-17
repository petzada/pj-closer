// Ponto de entrada do envio de e-mail. O resto do código usa a interface `ProvedorDeEmail`
// (`shared/contratos/email.ts`) e pega a implementação por `provedorDeEmailDoAmbiente(env)`.
import type { AmbienteComum } from '../contratos/ambiente'
import { ErroDoEmail, type ProvedorDeEmail } from '../contratos/email'
import { criarProvedorMillionSend } from './millionsend'

export { criarProvedorMillionSend, URL_DA_MILLIONSEND } from './millionsend'
export { enviarEmailsPendentes, type ResumoDoEnvio } from './envio'
export { montarEmail, montarEmailDeTeste, montarAlertaDoAgendador } from './textos'
export { montarEmailDeRecuperacao, linkDeDescadastro } from './recuperacao'

/**
 * O provedor de e-mail configurado no Worker. Sem a chave ou sem o remetente, lança `ErroDoEmail`
 * com `sem_configuracao` e uma mensagem clara (quem chama trata: o e-mail é melhor-esforço).
 */
export function provedorDeEmailDoAmbiente(
  ambiente: Pick<AmbienteComum, 'MILLIONSEND_API_KEY' | 'EMAIL_REMETENTE'>,
): ProvedorDeEmail {
  const apiKey = ambiente.MILLIONSEND_API_KEY?.trim()
  if (!apiKey) {
    throw new ErroDoEmail(
      'sem_configuracao',
      'E-mail desligado: falta o segredo MILLIONSEND_API_KEY no Worker.',
    )
  }
  const remetente = ambiente.EMAIL_REMETENTE?.trim()
  if (!remetente) {
    throw new ErroDoEmail(
      'sem_configuracao',
      'E-mail desligado: falta a variável EMAIL_REMETENTE no Worker.',
    )
  }
  return criarProvedorMillionSend({ apiKey, remetente })
}
