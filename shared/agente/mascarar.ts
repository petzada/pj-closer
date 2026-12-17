// Mascaragem de documentos pessoais e dados sensíveis antes de qualquer texto ir ao provedor de IA
// (`docs/prd.md`, seção 5). Vale só para o que vai ao modelo: o banco e a tela do
// usuário continuam com o texto original.
//
// Função pura, por padrões. Falso positivo é preferível a vazamento: na dúvida, mascara. O que ela
// cobre e o que fica de fora está no fim deste arquivo (`COBERTURA_DA_MASCARAGEM`).

/** Rótulos que substituem o dado no texto enviado ao modelo. */
export const ROTULOS_DA_MASCARAGEM = {
  cpf: '[CPF oculto]',
  rg: '[RG oculto]',
  cnh: '[CNH oculta]',
  cartao: '[cartão oculto]',
  codigoDoCartao: '[código do cartão oculto]',
  agencia: '[agência oculta]',
  conta: '[conta oculta]',
  pix: '[chave Pix oculta]',
  senha: '[senha oculta]',
  saude: '[dado de saúde oculto]',
  numero: '[número oculto]',
} as const

const R = ROTULOS_DA_MASCARAGEM

/** Dígitos verificadores do CPF conferem. */
export function cpfValido(digitos: string): boolean {
  if (!/^\d{11}$/.test(digitos) || /^(\d)\1{10}$/.test(digitos)) return false
  const dv = (fim: number) => {
    let soma = 0
    for (let i = 0; i < fim; i += 1) soma += Number(digitos[i]) * (fim + 1 - i)
    const resto = (soma * 10) % 11
    return resto === 10 ? 0 : resto
  }
  return dv(9) === Number(digitos[9]) && dv(10) === Number(digitos[10])
}

/** Parece celular brasileiro (DDD + 9 + 8 dígitos), com ou sem o 55 na frente. */
function pareceCelular(digitos: string): boolean {
  const local = digitos.length === 13 && digitos.startsWith('55') ? digitos.slice(2) : digitos
  return /^[1-9][1-9]9\d{8}$/.test(local)
}

// Palavras que anunciam o dado. `\s*[:=-]?\s*` aceita "CPF: 123", "cpf 123", "CPF=123".
const SEP = String.raw`\.?\s*(?:[:=\-–]|é|eh|e|n[ºo°.]*)?\s*`

/** Palavra-chave seguida do valor: mascara só o valor, mantendo a palavra (o modelo entende o assunto). */
function aposPalavra(
  texto: string,
  palavras: string,
  valor: string,
  rotulo: string,
  flags = 'giu',
): string {
  // `(?<!\[)` e `(?!\[)`: não pega a palavra dentro de um rótulo já aplicado ("[senha oculta]")
  // nem um rótulo como valor (mascarar de novo não muda nada).
  const padrao = new RegExp(
    String.raw`((?<!\[)\b(?:${palavras})\b${SEP})((?!\[)(?:${valor}))`,
    flags,
  )
  return texto.replace(padrao, (_, antes: string) => `${antes}${rotulo}`)
}

const EMAIL = String.raw`[\p{L}\p{N}._%+\-]+@[\p{L}\p{N}.\-]+\.[\p{L}]{2,}`
const TELEFONE = String.raw`(?:\+?55\s*)?\(?\d{2}\)?\s*9?\s*\d{4}[\s.\-]?\d{4}`
const CPF_FORMATADO = String.raw`\d{3}\.\d{3}\.\d{3}[\-–.]\d{2}`
const UUID = String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`

const CONDICOES_DE_SAUDE = [
  'hiv',
  'aids',
  'soropositiv[oa]',
  'c[âa]ncer',
  'tumor',
  'leucemia',
  'diabetes',
  'diab[ée]tic[oa]',
  'depress[ãa]o',
  'depressiv[oa]',
  'ansiedade',
  'transtorno[\\p{L}\\s]{0,30}',
  'esquizofrenia',
  'bipolar(?:idade)?',
  'autismo',
  'autista',
  'tdah',
  'epilepsia',
  'hepatite\\s*[a-e]?',
  'tuberculose',
  's[íi]filis',
  'hansen[íi]ase',
  'alzheimer',
  'parkinson',
  'avc',
  'infarto',
  'cardiopatia',
  'gravidez',
  'gr[áa]vida',
  'dependência qu[íi]mica',
  'alcoolismo',
]

/**
 * Troca por rótulos os dados pessoais e sensíveis que aparecem no texto. Pura e idempotente
 * (mascarar duas vezes dá o mesmo resultado).
 */
export function mascararDadosSensiveis(texto: string): string {
  if (!texto) return texto
  let saida = texto

  // 1. Senhas: "senha: abc123", "minha senha é xyz", "password 123". Mascara o resto da palavra.
  saida = aposPalavra(
    saida,
    'senhas?|password|passwd|pin|c[óo]digo de acesso|token',
    String.raw`[^\s,;]+`,
    R.senha,
  )

  // 2. Chave Pix apresentada como chave: o que vier depois de "pix"/"chave" (e-mail, telefone,
  //    CPF, CNPJ ou chave aleatória).
  saida = saida.replace(
    new RegExp(
      String.raw`((?<!\[)\b(?:chave(?:\s+(?:do\s+)?pix)?|pix)\b(?:\s+(?:[ée]|eh|no|é o|é a|:|=|-))*\s*:?\s*)(${EMAIL}|${UUID}|${CPF_FORMATADO}|\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}|\d{11,14}|${TELEFONE})`,
      'giu',
    ),
    (_, antes: string) => `${antes}${R.pix}`,
  )
  // Chave aleatória do Pix solta no texto.
  saida = saida.replace(new RegExp(UUID, 'giu'), R.pix)

  // 3. Código de segurança e validade do cartão.
  saida = aposPalavra(
    saida,
    'cvv|cvc|c[óo]digo de seguran[çc]a',
    String.raw`\d{3,4}`,
    R.codigoDoCartao,
  )

  // 4. Número de cartão: 13 a 19 dígitos, juntos ou em grupos (4 4 4 4).
  saida = saida.replace(/\b\d(?:[ .\-]?\d){12,18}\b/g, (achado) => {
    const digitos = achado.replace(/\D/g, '')
    if (digitos.length < 13 || digitos.length > 19) return achado
    // Telefone com DDI e DDD (13 dígitos que parecem celular) não é cartão.
    if (pareceCelular(digitos)) return achado
    return R.cartao
  })

  // 5. Dados bancários: agência e conta com número.
  saida = aposPalavra(saida, 'ag[êe]ncia|ag\\.?', String.raw`\d{3,5}(?:[\-–]\s?[\dxX])?`, R.agencia)
  saida = aposPalavra(
    saida,
    'conta(?:\\s+(?:corrente|poupan[çc]a|banc[áa]ria|salário))?|c/c|cc|conta-corrente',
    String.raw`\d[\d.]{2,14}(?:[\-–]\s?[\dxX])?`,
    R.conta,
  )

  // 6. CNH e RG anunciados pela palavra.
  saida = aposPalavra(
    saida,
    'cnh|carteira de motorista|habilita[çc][ãa]o|registro da cnh',
    String.raw`\d[\d.\- ]{7,13}\d`,
    R.cnh,
  )
  saida = aposPalavra(
    saida,
    'rg|identidade|registro geral',
    String.raw`[\dxX][\dxX.\- ]{4,14}[\dxX]`,
    R.rg,
  )
  // RG no formato mais comum (12.345.678-9), mesmo sem a palavra.
  saida = saida.replace(/\b\d{1,2}\.\d{3}\.\d{3}[-–][\dxX]\b/g, R.rg)

  // 7. CPF: formatado sempre; com a palavra, em qualquer formato.
  saida = aposPalavra(saida, 'cpf', String.raw`\d[\d.\-– ]{9,13}\d`, R.cpf)
  saida = saida.replace(/\b\d{3}\.?\d{3}\.?\d{3}[-–]\d{2}\b/g, R.cpf)
  saida = saida.replace(/\b\d{3}\.\d{3}\.\d{3}\.?\d{2}\b/g, R.cpf)
  // 11 dígitos juntos: CPF, CNH ou telefone. Só fica como está o que parece celular e não é um CPF
  // válido (o bot não precisa de nenhum dos outros).
  saida = saida.replace(/\b\d{11}\b/g, (digitos) =>
    pareceCelular(digitos) && !cpfValido(digitos) ? digitos : cpfValido(digitos) ? R.cpf : R.numero,
  )
  // 9 a 10 dígitos juntos, ou 12 (RG, CNH antiga, conta): números longos que não são telefone.
  saida = saida.replace(/\b\d{9,10}\b|\b\d{12}\b/g, (digitos) => {
    if (/^[1-9][1-9]\d{8}$/.test(digitos)) return digitos // telefone fixo ou celular sem o 9 com DDD
    if (/^9\d{8}$/.test(digitos)) return digitos // celular sem DDD
    return R.numero
  })

  // 8. Saúde: CID e condições ditas em primeira pessoa ("tenho diabetes", "sou soropositivo").
  saida = saida.replace(/\bCID(?:[\s-]?10)?\s*:?\s*[A-TV-Z]\d{2}(?:\.\d{1,2})?\b/gi, R.saude)
  const condicoes = CONDICOES_DE_SAUDE.join('|')
  saida = saida.replace(
    new RegExp(
      String.raw`(\b(?:tenho|tive|tem|teve|estou com|t[ôo] com|sofro de|sofre de|sou portador[a]? de|[ée] portador[a]? de|fui diagnosticad[oa] com|foi diagnosticad[oa] com|diagn[óo]stico de|tratamento (?:de|para|contra)|fa[çz]o tratamento (?:de|para|contra)|sou|estou|t[ôo])\s+(?:um[a]?\s+|de\s+)?)(?:${condicoes})\b`,
      'giu',
    ),
    (_, antes: string) => `${antes}${R.saude}`,
  )

  return saida
}

/** O que a mascaragem cobre e o que fica de fora (relatório e documentação). */
export const COBERTURA_DA_MASCARAGEM = {
  cobre: [
    'CPF formatado, com a palavra "CPF" ou em 11 dígitos juntos (só não mascara 11 dígitos que parecem celular e não são CPF válido)',
    'RG no formato 12.345.678-9 ou depois da palavra "RG"/"identidade"',
    'CNH depois da palavra "CNH"/"habilitação"/"carteira de motorista"; números longos soltos',
    'número de cartão (13 a 19 dígitos, juntos ou em grupos) e código de segurança (CVV)',
    'agência e conta bancária acompanhadas do número',
    'chave Pix depois de "pix"/"chave" (e-mail, telefone, CPF, CNPJ, chave aleatória) e chave aleatória solta',
    'senha, PIN e token depois da palavra',
    'CID e condição de saúde dita com "tenho", "estou com", "sou portador de", "fui diagnosticado com"',
  ],
  naoCobre: [
    'telefone e e-mail fora de contexto de Pix (o bot pode precisar deles na conversa)',
    'endereço, data de nascimento e nome de pessoas',
    'dado de saúde descrito sem os padrões acima (por exemplo, em frase indireta)',
    'documento escrito por extenso ou com erros de digitação que quebrem o padrão',
    'dados dentro de imagem ou de áudio não transcrito (não vão ao modelo como texto)',
  ],
} as const
