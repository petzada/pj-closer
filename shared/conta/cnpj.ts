// CNPJ da conta (RF1, E1.1): leitura do que a pessoa digitou e conferência dos dígitos
// verificadores, também do CNPJ alfanumérico (a partir de jul/2026). Regras puras, sem banco.

/** CNPJ só com os 14 caracteres (dígitos e, nos alfanuméricos, letras maiúsculas). */
export type Cnpj = string & { readonly __marca: 'Cnpj' }

/** Os 12 primeiros caracteres podem ter letras; os dois verificadores são sempre dígitos. */
const FORMATO = /^[0-9A-Z]{12}\d{2}$/

/**
 * Dígito verificador de uma base: cada caractere vale o código ASCII menos 48 (o dígito vale ele
 * mesmo; `A` vale 17), com os pesos de 2 a 9 da direita para a esquerda.
 */
function digitoVerificador(base: string): number {
  let soma = 0
  for (let i = 0; i < base.length; i++) {
    soma += (base.charCodeAt(base.length - 1 - i) - 48) * ((i % 8) + 2)
  }
  const resto = soma % 11
  return resto < 2 ? 0 : 11 - resto
}

/** Os dois dígitos verificadores de um CNPJ já sem pontuação conferem. */
function digitosConferem(cnpj: string): boolean {
  // Todos os caracteres iguais (00000000000000) fecham a conta, mas não são CNPJ.
  if (/^(.)\1{13}$/.test(cnpj)) return false
  const primeiro = digitoVerificador(cnpj.slice(0, 12))
  const segundo = digitoVerificador(cnpj.slice(0, 12) + primeiro)
  return cnpj.slice(12) === `${primeiro}${segundo}`
}

/**
 * O CNPJ que a pessoa digitou, sem pontuação e em maiúsculas, ou `null` se não for um CNPJ válido
 * (tamanho, caracteres ou dígitos verificadores errados). Aceita a máscara (`00.000.000/0001-00`),
 * espaços e letras minúsculas.
 */
export function lerCnpj(texto: string | null | undefined): Cnpj | null {
  if (typeof texto !== 'string') return null
  const limpo = texto.toUpperCase().replace(/[\s./-]/g, '')
  if (!FORMATO.test(limpo)) return null
  return digitosConferem(limpo) ? (limpo as Cnpj) : null
}

/** `00.000.000/0001-00`, para exibir. Devolve o texto como veio se não tiver 14 caracteres. */
export function formatarCnpj(cnpj: string): string {
  if (cnpj.length !== 14) return cnpj
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
}
