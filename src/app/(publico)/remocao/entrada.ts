// Lê o que a pessoa digitou na página de remoção: um WhatsApp (celular ou fixo, com DDD) ou um
// CNPJ, e o e-mail opcional. Regras puras; quem grava é `pedido.ts`.
import { normalizarTelefone } from '@shared/places/telefone'
import { ERROS_DA_REMOCAO } from '@/content/remocao'

export type Contato =
  | { tipo: 'telefone'; valor: string; formatado: string }
  | { tipo: 'cnpj'; valor: string; formatado: string }

export type Leitura<T> = { ok: true; valor: T } | { ok: false; mensagem: string }

/** Confere os dois dígitos verificadores de um CNPJ de 14 dígitos. */
export function cnpjConfere(digitos: string): boolean {
  if (!/^\d{14}$/.test(digitos) || /^(\d)\1{13}$/.test(digitos)) return false
  const verificador = (tamanho: number) => {
    let soma = 0
    for (let i = 0; i < tamanho; i += 1) {
      const peso = ((tamanho - 1 - i) % 8) + 2
      soma += Number(digitos[i]) * peso
    }
    const resto = soma % 11
    return resto < 2 ? 0 : 11 - resto
  }
  return verificador(12) === Number(digitos[12]) && verificador(13) === Number(digitos[13])
}

function telefoneFormatado(normalizado: string): string {
  const ddd = normalizado.slice(2, 4)
  const numero = normalizado.slice(4)
  return `(${ddd}) ${numero.slice(0, numero.length - 4)}-${numero.slice(-4)}`
}

function cnpjFormatado(d: string): string {
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

/** WhatsApp ou CNPJ. Com 14 dígitos é CNPJ; com menos, telefone com DDD. */
export function lerContato(entrada: string): Leitura<Contato> {
  const texto = entrada.trim().slice(0, 40)
  const digitos = texto.replace(/\D/g, '')
  if (!digitos) return { ok: false, mensagem: ERROS_DA_REMOCAO.vazio }

  if (digitos.length === 14) {
    if (!cnpjConfere(digitos)) return { ok: false, mensagem: ERROS_DA_REMOCAO.cnpj }
    return { ok: true, valor: { tipo: 'cnpj', valor: digitos, formatado: cnpjFormatado(digitos) } }
  }

  const telefone = normalizarTelefone(texto)
  if (!telefone) return { ok: false, mensagem: ERROS_DA_REMOCAO.telefone }
  return {
    ok: true,
    valor: { tipo: 'telefone', valor: telefone, formatado: telefoneFormatado(telefone) },
  }
}

/** E-mail opcional: vazio vale (`null`); preenchido precisa ter cara de e-mail. */
export function lerEmail(entrada: string): Leitura<string | null> {
  const texto = entrada.trim().toLowerCase()
  if (!texto) return { ok: true, valor: null }
  if (texto.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(texto)) {
    return { ok: false, mensagem: ERROS_DA_REMOCAO.email }
  }
  return { ok: true, valor: texto }
}
