import type { Municipio } from '@shared/contratos/receita'

/** "Santo André / SP": como a cidade aparece no campo, nas escolhas e no ganho. */
export function nomeDaCidade(cidade: Pick<Municipio, 'nome' | 'uf'>): string {
  return `${cidade.nome} / ${cidade.uf}`
}

const NUMERO = new Intl.NumberFormat('pt-BR')

/** 18420 → "18.420". */
export function formatarNumero(numero: number): string {
  return NUMERO.format(numero)
}

/** Só os dígitos do CEP, no máximo 8. */
export function digitosDoCep(texto: string): string {
  return texto.replace(/\D/g, '').slice(0, 8)
}

/** "09010000" → "09010-000" (aceita o CEP pela metade, enquanto a pessoa digita). */
export function formatarCep(texto: string): string {
  const digitos = digitosDoCep(texto)
  return digitos.length > 5 ? `${digitos.slice(0, 5)}-${digitos.slice(5)}` : digitos
}
