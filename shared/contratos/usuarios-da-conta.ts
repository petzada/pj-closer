// Usuários da conta e papéis (RF1, RF2, RF3). Dono: E1 (Conta e papéis). Tabela
// `usuarios_da_conta` (M0.3).
import type { IdConta } from './conta'

/** Identificador de `usuarios_da_conta.id`. O gestor dono da conta tem o mesmo id da conta. */
export type IdUsuarioDaConta = string & { readonly __marca: 'IdUsuarioDaConta' }

/** Marca um texto como identificador de usuário da conta. Use só com valor do banco ou conferido. */
export function idUsuarioDaConta(valor: string): IdUsuarioDaConta {
  if (!valor) throw new Error('Identificador de usuário da conta vazio.')
  return valor as IdUsuarioDaConta
}

/** O usuário que nasceu com a conta (o gestor que a criou) tem o mesmo id da conta. */
export function gestorPrincipalDa(contaId: IdConta): IdUsuarioDaConta {
  return idUsuarioDaConta(contaId)
}

/** `gestor` configura e vê tudo; `responsavel` vê e conduz só o que é dele (RF2). */
export const PAPEIS_NA_CONTA = ['gestor', 'responsavel'] as const
export type PapelNaConta = (typeof PAPEIS_NA_CONTA)[number]

/** `convidado`: convite enviado, sem login ainda (RF3). `removido`: fica como histórico. */
export const ESTADOS_DO_USUARIO_DA_CONTA = ['convidado', 'ativo', 'removido'] as const
export type EstadoDoUsuarioDaConta = (typeof ESTADOS_DO_USUARIO_DA_CONTA)[number]
