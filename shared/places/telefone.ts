// Telefones da busca: celular ou fixo brasileiro, com DDD. Muitos negócios usam o WhatsApp Business
// no número fixo, então o filtro de formato da busca não exige celular. A regra do celular continua
// sendo a oficial (`shared/regras/telefone.ts`); aqui ela é estendida para o fixo e para o campo do
// Google que traz mais de um número.
//
// Formato gravado e comparado: só dígitos, com DDI. Celular: `55` + DDD + 9 dígitos (13). Fixo:
// `55` + DDD + 8 dígitos começando em 2 a 5 (12).
import { DDDS_DO_BRASIL, normalizarCelular } from '../regras/telefone'

export type TipoDeTelefone = 'celular' | 'fixo'

/**
 * Normaliza um telefone brasileiro (celular ou fixo) para o formato do banco, ou `null` se não for
 * um número brasileiro completo. Aceita com ou sem `+55`, com pontuação e com o zero de discagem.
 * Número com DDI de outro país fica de fora mesmo que os dígitos pareçam brasileiros. Celular
 * antigo, escrito sem o nono dígito (8 dígitos começando em 6 a 9), ganha o 9.
 */
export function normalizarTelefone(entrada: string): string | null {
  const bruto = entrada.trim()
  if (bruto.startsWith('+') && !bruto.replace(/[^\d+]/g, '').startsWith('+55')) return null
  const celular = normalizarCelular(bruto)
  if (celular) return celular

  let digitos = bruto.replace(/\D/g, '')
  if (digitos.length === 12 && digitos.startsWith('55')) digitos = digitos.slice(2)
  else if (digitos.length === 11 && digitos.startsWith('0')) digitos = digitos.slice(1)
  if (digitos.length !== 10) return null

  const ddd = digitos.slice(0, 2)
  if (!DDDS_DO_BRASIL.has(ddd)) return null
  const primeiro = digitos[2]
  if (primeiro >= '2' && primeiro <= '5') return `55${digitos}`
  if (primeiro >= '6') return normalizarCelular(`${ddd}9${digitos.slice(2)}`)
  return null
}

/** Tipo de um telefone já normalizado por `normalizarTelefone`. */
export function tipoDoTelefone(normalizado: string): TipoDeTelefone {
  return normalizado.length === 13 ? 'celular' : 'fixo'
}

// Separadores entre dois números no mesmo campo: barra, ponto e vírgula, vírgula, barra vertical,
// quebra de linha, "ou", "e", ou um novo "+" de DDI.
const SEPARADORES = /[/;,|\n]+|\s+(?:ou|e)\s+|(?=\+)/i

/**
 * Todos os telefones brasileiros de um campo de telefone, normalizados e sem repetir, na ordem em
 * que aparecem. O Google informa um telefone por lugar, mas o campo às vezes traz dois números
 * juntos (`+55 11 3333-4444 / +55 11 98765-4321`). Um trecho sem DDD (`3333-4444 / 3333-5555`)
 * herda o DDD do número anterior.
 */
export function extrairTelefones(campo: string | null | undefined): string[] {
  if (!campo) return []
  const achados: string[] = []
  let dddAnterior: string | null = null
  for (const trecho of campo.split(SEPARADORES)) {
    if (!trecho || !/\d/.test(trecho)) continue
    let numero = normalizarTelefone(trecho)
    if (!numero && dddAnterior && !trecho.trim().startsWith('+')) {
      const digitos = trecho.replace(/\D/g, '')
      if (digitos.length === 8 || digitos.length === 9) {
        numero = normalizarTelefone(`${dddAnterior}${digitos}`)
      }
    }
    if (!numero) continue
    dddAnterior = numero.slice(2, 4)
    if (!achados.includes(numero)) achados.push(numero)
  }
  return achados
}

/** Telefone normalizado como se escreve: `(11) 98765-4321` ou `(11) 3333-4444`. */
export function formatarTelefone(normalizado: string): string {
  const digitos = normalizado.replace(/\D/g, '')
  const nacional = digitos.length > 11 && digitos.startsWith('55') ? digitos.slice(2) : digitos
  if (nacional.length !== 10 && nacional.length !== 11) return normalizado
  const corte = nacional.length - 4
  return `(${nacional.slice(0, 2)}) ${nacional.slice(2, corte)}-${nacional.slice(corte)}`
}
