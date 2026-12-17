// Decisor pelo QSA (RF10): o sócio-administrador do quadro de sócios da Receita dá o nome usado na
// personalização da abordagem. Sem sócio-administrador, vale o primeiro sócio pessoa física; sem
// nenhum, a empresa segue sem nome (a abordagem não inventa um).
//
// O QSA vem do arquivo Socios da Receita (dado público). A base dividida com o Garimpo ainda não
// traz os sócios (a carga fica do lado dele): até a tabela chegar pela issue `serial`, a leitura é
// o contrato `QsaDaBase` e os testes usam o dublê de `./testes/qsa-em-memoria`. A regra da escolha
// fica aqui e não muda quando a tabela chegar.
import type { Instante } from '../contratos/tempo'

/** Identificador de sócio do arquivo Socios: 1 pessoa jurídica, 2 pessoa física, 3 estrangeiro. */
export const TIPOS_DE_SOCIO = ['pessoa_juridica', 'pessoa_fisica', 'estrangeiro'] as const
export type TipoDeSocio = (typeof TIPOS_DE_SOCIO)[number]

/** Código de qualificação do sócio-administrador na tabela de qualificações da Receita. */
export const QUALIFICACAO_SOCIO_ADMINISTRADOR = '49'

/**
 * Qualificações de sócio mais comuns (tabela de qualificações da Receita), para a ficha e a
 * personalização. Código fora da lista: `Sócio`.
 */
export const NOMES_DAS_QUALIFICACOES: Record<string, string> = {
  '05': 'Administrador',
  '08': 'Conselheiro de Administração',
  '10': 'Diretor',
  '16': 'Presidente',
  '17': 'Procurador',
  '22': 'Sócio',
  '28': 'Sócio-Gerente',
  '37': 'Sócio Pessoa Jurídica Domiciliado no Exterior',
  '38': 'Sócio Pessoa Física Residente no Exterior',
  '49': 'Sócio-Administrador',
  '54': 'Fundador',
  '65': 'Titular Pessoa Física Residente ou Domiciliado no Brasil',
}

/** Uma linha do QSA de uma empresa, como a base guarda. */
export interface SocioDoQsa {
  /** Nome como a Receita publica (em geral, maiúsculas). */
  nome: string
  tipo: TipoDeSocio
  /** Código de qualificação da Receita, só dígitos com dois algarismos (`49`). */
  qualificacao: string
  /** Data de entrada na sociedade. `null`: não informada. */
  entradaEm: Instante | null
}

/** O decisor escolhido: o que vai para `leads.decisor_nome` e `leads.decisor_qualificacao`. */
export interface Decisor {
  /** Nome completo, com caixa de nome próprio ("Maria da Silva"). */
  nome: string
  /** Primeiro nome, para a abertura ("Maria"). */
  primeiroNome: string
  /** Qualificação por extenso ("Sócio-Administrador"). */
  qualificacao: string
}

/** Leitura do QSA na base. A chave do mapa é o CNPJ pedido (14 caracteres). */
export interface QsaDaBase {
  /** Os sócios de cada CNPJ, na ordem do arquivo. CNPJ sem sócios fica fora do mapa. */
  sociosPorCnpjs(cnpjs: string[]): Promise<Map<string, SocioDoQsa[]>>
}

const MINUSCULAS = new Set(['da', 'das', 'de', 'do', 'dos', 'e', "d'"])

/** "MARIA DA SILVA" → "Maria da Silva". Tira números, CPF mascarado e pontuação solta. */
export function nomeDePessoa(bruto: string): string {
  return bruto
    .replace(/[^\p{L}\s'-]/gu, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((palavra) => /\p{L}/u.test(palavra))
    .map((palavra, i) =>
      i > 0 && MINUSCULAS.has(palavra)
        ? palavra
        : palavra.replace(
            /(^|[-'])(\p{L})/gu,
            (_, antes: string, letra: string) => `${antes}${letra.toUpperCase()}`,
          ),
    )
    .join(' ')
}

/** O primeiro nome de um nome de pessoa já limpo. */
export function primeiroNome(nome: string): string {
  return nome.split(' ')[0] ?? ''
}

/** Mais antigo primeiro; sem data, depois dos datados; empate, a ordem do arquivo. */
function porEntrada(socios: SocioDoQsa[]): SocioDoQsa[] {
  return socios
    .map((socio, ordem) => ({ socio, ordem }))
    .sort(
      (a, b) =>
        (a.socio.entradaEm ?? Number.POSITIVE_INFINITY) -
          (b.socio.entradaEm ?? Number.POSITIVE_INFINITY) || a.ordem - b.ordem,
    )
    .map(({ socio }) => socio)
}

/**
 * O decisor da empresa (RF10): o sócio-administrador pessoa física; sem ele, o primeiro sócio
 * pessoa física (o de entrada mais antiga); sem nenhum, `null`. O sócio pessoa jurídica nunca é o
 * decisor (o nome é de empresa, não de gente), nem o de nome que não sobra depois da limpeza.
 */
export function escolherDecisor(socios: SocioDoQsa[]): Decisor | null {
  const pessoas = porEntrada(socios)
    .filter((socio) => socio.tipo === 'pessoa_fisica')
    .map((socio) => ({ socio, nome: nomeDePessoa(socio.nome) }))
    .filter(({ nome }) => nome.length > 0)
  const escolhido =
    pessoas.find(({ socio }) => socio.qualificacao === QUALIFICACAO_SOCIO_ADMINISTRADOR) ??
    pessoas[0]
  if (!escolhido) return null
  return {
    nome: escolhido.nome,
    primeiroNome: primeiroNome(escolhido.nome),
    qualificacao: NOMES_DAS_QUALIFICACOES[escolhido.socio.qualificacao] ?? 'Sócio',
  }
}

/** O decisor de cada CNPJ pedido (`null` quando não há). Uma leitura do QSA para a lista toda. */
export async function decisoresPorCnpjs(
  qsa: QsaDaBase,
  cnpjs: string[],
): Promise<Map<string, Decisor | null>> {
  const unicos = [...new Set(cnpjs)]
  const socios = unicos.length > 0 ? await qsa.sociosPorCnpjs(unicos) : new Map()
  return new Map(unicos.map((cnpj) => [cnpj, escolherDecisor(socios.get(cnpj) ?? [])]))
}
