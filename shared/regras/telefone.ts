// Filtro de celular brasileiro, sem consulta: DDD válido + nove dígitos começando em 9.
// Telefone fixo, número estrangeiro ou incompleto não passa.

/** DDDs em uso no Brasil (Anatel). */
export const DDDS_DO_BRASIL: ReadonlySet<string> = new Set([
  '11', '12', '13', '14', '15', '16', '17', '18', '19',
  '21', '22', '24', '27', '28',
  '31', '32', '33', '34', '35', '37', '38',
  '41', '42', '43', '44', '45', '46', '47', '48', '49',
  '51', '53', '54', '55',
  '61', '62', '63', '64', '65', '66', '67', '68', '69',
  '71', '73', '74', '75', '77', '79',
  '81', '82', '83', '84', '85', '86', '87', '88', '89',
  '91', '92', '93', '94', '95', '96', '97', '98', '99',
]) // prettier-ignore

/** Estado de cada DDD, pelo primeiro dígito ou pelo DDD inteiro quando a dezena tem mais de um. */
const UF_DO_DDD: Readonly<Record<string, string>> = {
  1: 'SP', 2: 'RJ', 27: 'ES', 28: 'ES', 3: 'MG', 4: 'PR', 47: 'SC', 48: 'SC', 49: 'SC', 5: 'RS',
  61: 'GO', 62: 'GO', 63: 'TO', 64: 'GO', 65: 'MT', 66: 'MT', 67: 'MS', 68: 'AC', 69: 'RO',
  7: 'BA', 79: 'SE', 81: 'PE', 82: 'AL', 83: 'PB', 84: 'RN', 85: 'CE', 86: 'PI', 87: 'PE',
  88: 'CE', 89: 'PI', 91: 'PA', 92: 'AM', 93: 'PA', 94: 'PA', 95: 'RR', 96: 'AP', 97: 'AM',
  98: 'MA', 99: 'MA',
} // prettier-ignore

/**
 * Sigla do estado do telefone (com DDI 55), ou `null` se o DDD não existe. O 61 atende o Distrito
 * Federal e o entorno em Goiás: a única cidade do DF é Brasília, então a cidade decide.
 */
export function ufDoTelefone(telefone: string, cidade: string): string | null {
  const ddd = telefone.slice(2, 4)
  if (!telefone.startsWith('55') || !DDDS_DO_BRASIL.has(ddd)) return null
  if (ddd === '61' && /^bras[ií]lia\b/i.test(cidade.trim())) return 'DF'
  return UF_DO_DDD[ddd] ?? UF_DO_DDD[ddd[0]] ?? null
}

/**
 * Normaliza um celular brasileiro para o formato gravado no banco e usado no envio: só dígitos,
 * com DDI (`55` + DDD + 9 dígitos, 13 no total). Aceita com ou sem `+55`, com pontuação, espaços
 * e o zero de discagem antes do DDD. Devolve `null` se não for celular brasileiro.
 */
export function normalizarCelular(entrada: string): string | null {
  let digitos = entrada.replace(/\D/g, '')
  if (digitos.length === 13 && digitos.startsWith('55')) digitos = digitos.slice(2)
  else if (digitos.length === 12 && digitos.startsWith('0')) digitos = digitos.slice(1)
  if (digitos.length !== 11) return null

  const ddd = digitos.slice(0, 2)
  if (!DDDS_DO_BRASIL.has(ddd) || digitos[2] !== '9') return null
  return `55${digitos}`
}

export function ehCelularBrasileiro(entrada: string): boolean {
  return normalizarCelular(entrada) !== null
}
