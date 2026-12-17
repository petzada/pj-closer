// Trilha da oferta da conta (decisões, seção 13: oferta livre e trilhas). Fica no perfil de oferta
// (`perfis_dos_vendedores`), ao lado do que a pessoa vende.

/**
 * Trilha escolhida no onboarding. `sites`: "Sites e sistemas" (a original). `marketing`:
 * "Marketing digital". `outra`: "Outra oferta" (genérica; cobre produto físico e o resto).
 */
export const TRILHAS_DE_OFERTA = ['sites', 'marketing', 'outra'] as const
export type TrilhaDeOferta = (typeof TRILHAS_DE_OFERTA)[number]

/** Conta sem trilha gravada (criada antes das trilhas, ou que ainda não escolheu) vale `sites`. */
export const TRILHA_PADRAO: TrilhaDeOferta = 'sites'

/** A trilha que vale para a conta: a gravada ou, sem trilha, a padrão. */
export function trilhaDaOferta(gravada: TrilhaDeOferta | null | undefined): TrilhaDeOferta {
  return gravada ?? TRILHA_PADRAO
}

export function ehTrilhaDeOferta(valor: unknown): valor is TrilhaDeOferta {
  return typeof valor === 'string' && (TRILHAS_DE_OFERTA as readonly string[]).includes(valor)
}
