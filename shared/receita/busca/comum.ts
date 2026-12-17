// Peças comuns da busca da Receita: o erro com código do contrato, a validação dos filtros e o
// nome exibido da empresa (R6.5). Regras puras, sem banco.
import {
  JANELAS_DE_ABERTURA,
  MAXIMO_DE_CNAES_POR_BUSCA,
  PORTES_DA_RECEITA,
  type ErroDaReceita,
  type FiltrosDaReceita,
  type JanelaDeAbertura,
  type PorteDaReceita,
} from '../../contratos/receita'

/** Falha da busca da Receita, com o código e a mensagem do contrato (`RespostaDeErroDaReceita`). */
export class ErroDaBuscaDaReceita extends Error {
  constructor(
    public readonly codigo: ErroDaReceita,
    mensagem: string,
  ) {
    super(mensagem)
    this.name = 'ErroDaBuscaDaReceita'
  }
}

export const MENSAGENS_DA_RECEITA = {
  desligada: 'A busca de empresas novas ainda não está disponível.',
  filtros_invalidos: 'Confira o ramo, a cidade, o período de abertura e os portes da busca.',
  busca_nao_encontrada: 'Não encontramos esta busca.',
  sem_conexao:
    'Conecte o seu número de WhatsApp antes de buscar. É por ele que conferimos quais empresas têm WhatsApp.',
} as const satisfies Partial<Record<ErroDaReceita, string>>

export const TAMANHO_MAXIMO_DO_NICHO = 80

/** O nicho limpo (2 a 80 caracteres), ou `null`. */
export function nichoValido(bruto: unknown): string | null {
  if (typeof bruto !== 'string') return null
  const nicho = bruto.trim().replace(/\s+/g, ' ')
  return nicho.length >= 2 && nicho.length <= TAMANHO_MAXIMO_DO_NICHO ? nicho : null
}

const SO_DIGITOS = /^\d{1,7}$/

/** Lista de CNAEs válida: de 1 a 6, só dígitos, sem repetir. `null` se não serve. */
export function cnaesValidos(bruto: unknown): string[] | null {
  if (!Array.isArray(bruto)) return null
  const lista = [...new Set(bruto)]
  if (lista.length === 0 || lista.length > MAXIMO_DE_CNAES_POR_BUSCA) return null
  if (!lista.every((cnae) => typeof cnae === 'string' && SO_DIGITOS.test(cnae))) return null
  return lista as string[]
}

/** Código de município válido (só dígitos), ou `null`. */
export function municipioValido(bruto: unknown): string | null {
  return typeof bruto === 'string' && /^\d{1,7}$/.test(bruto) ? bruto : null
}

/** Portes válidos, sem repetir, na ordem do contrato. Vazio ou com valor estranho: `null`. */
export function portesValidos(bruto: unknown): PorteDaReceita[] | null {
  if (!Array.isArray(bruto) || bruto.length === 0) return null
  if (!bruto.every((porte) => (PORTES_DA_RECEITA as readonly unknown[]).includes(porte))) {
    return null
  }
  return PORTES_DA_RECEITA.filter((porte) => bruto.includes(porte))
}

/** Os filtros de uma busca, validados e normalizados, ou `null`. */
export function filtrosValidos(bruto: unknown): FiltrosDaReceita | null {
  if (!bruto || typeof bruto !== 'object') return null
  const dados = bruto as Record<string, unknown>
  const cnaes = cnaesValidos(dados.cnaes)
  const municipio = municipioValido(dados.municipio)
  const portes = portesValidos(dados.portes)
  const janela = dados.janelaDias
  if (dados.fonte !== undefined && dados.fonte !== 'receita') return null
  if (!cnaes || !municipio || !portes) return null
  if (!(JANELAS_DE_ABERTURA as readonly unknown[]).includes(janela)) return null
  return { fonte: 'receita', cnaes, municipio, janelaDias: janela as JanelaDeAbertura, portes }
}

// ---------------------------------------------------------------------------------------------
// Nome exibido (R6.5)
// ---------------------------------------------------------------------------------------------

const MINUSCULAS = new Set([
  'a',
  'as',
  'o',
  'os',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'em',
  'na',
  'no',
])
const SIGLAS = new Set(['LTDA', 'ME', 'EPP', 'EIRELI', 'SA', 'S/A', 'S.A.', 'SLU', 'MEI', 'CIA'])

/** "MARIA DA SILVA" → "Maria da Silva". Texto que já vem em caixa mista fica como está. */
function capitalizar(texto: string): string {
  if (texto !== texto.toUpperCase()) return texto
  return texto
    .toLowerCase()
    .split(' ')
    .map((palavra, i) => {
      if (SIGLAS.has(palavra.toUpperCase())) return palavra.toUpperCase()
      if (i > 0 && MINUSCULAS.has(palavra)) return palavra
      return palavra.charAt(0).toUpperCase() + palavra.slice(1)
    })
    .join(' ')
}

/** Razão social sem CPF, sem números e sem pontuação solta. */
export function razaoSocialLimpa(razaoSocial: string): string {
  const semNumeros = razaoSocial.replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, ' ').replace(/\d+/g, ' ')
  // Pedaços que sobraram só com pontuação (". .", "-") saem; o resto fica como veio.
  const palavras = semNumeros.split(/\s+/).filter((palavra) => /[\p{L}]/u.test(palavra))
  return capitalizar(palavras.join(' ').trim())
}

/**
 * Nome que a tela e o bot usam (R6.5): o nome fantasia; sem ele, a razão social limpa. No MEI sem
 * nome fantasia, com a marca "(MEI)".
 */
export function nomeExibido(empresa: {
  nomeFantasia: string | null
  razaoSocial: string
  mei: boolean
}): string {
  const fantasia = empresa.nomeFantasia?.trim().replace(/\s+/g, ' ')
  if (fantasia) return capitalizar(fantasia)
  const limpa = razaoSocialLimpa(empresa.razaoSocial) || 'Empresa sem nome'
  return empresa.mei ? `${limpa} (MEI)` : limpa
}
