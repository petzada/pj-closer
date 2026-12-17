// Detecção de contador (RF11): telefone ou e-mail repetido em muitas empresas é, quase sempre, do
// escritório de contabilidade que abriu a empresa, não do dono. O lead com esse contato ganha a
// marca (`leads.contador_marcado_em`) e, se ainda não foi abordado, a validação `contador`. Tirar
// da fila e da cota quem tem essa validação é de quem monta a fila e conta a cota (E4, ver #24):
// hoje a fila ainda não lê a marca.
//
// O limite (quantas empresas diferentes com o mesmo contato) é configurável em `configuracoes`
// (`shared/db/repos/base/contador.ts`); o padrão é o mesmo da carga herdada da Receita, que já
// tira da base os telefones de contador (R3.4).
//
// A repetição é contada em duas fontes, e vale a maior:
// - a própria lista que está entrando (busca, planilha): `contatos`;
// - a base inteira da Receita, pelo contrato `ContagemDeContatosNaBase`. A base dividida com o
//   Garimpo não tem índice por telefone nem e-mail: a leitura real chega com a base própria
//   (issue `serial` #113); até lá, os testes usam o dublê de `./testes/contagem-em-memoria`.
import { telefoneDeComparacao } from '../db/repos/protecao/protecao'
import { MINIMO_DE_EMPRESAS_DO_CONTADOR } from '../receita/carga/regras'

/** Chave em `configuracoes` com o limite (texto com o número). */
export const CHAVE_DO_LIMITE_DO_CONTADOR = 'contador_minimo_de_empresas'
export const LIMITE_PADRAO_DO_CONTADOR = MINIMO_DE_EMPRESAS_DO_CONTADOR
/** Com menos de 2 toda empresa seria contador; acima de 100 a marca quase nunca aparece. */
export const LIMITE_MINIMO_DO_CONTADOR = 2
export const LIMITE_MAXIMO_DO_CONTADOR = 100

/** O limite lido de `configuracoes`; valor ausente ou fora da faixa vira o padrão. */
export function limiteDoContadorValido(bruto: string | null | undefined): number {
  const numero = Number(bruto)
  if (
    bruto === null ||
    bruto === undefined ||
    !Number.isInteger(numero) ||
    numero < LIMITE_MINIMO_DO_CONTADOR ||
    numero > LIMITE_MAXIMO_DO_CONTADOR
  ) {
    return LIMITE_PADRAO_DO_CONTADOR
  }
  return numero
}

/** Um contato de uma empresa da lista. `empresa`: o CNPJ ou, sem ele, o `lugar_id`. */
export interface ContatoDeEmpresa {
  empresa: string
  telefone?: string | null
  email?: string | null
}

/** Quantas empresas diferentes da base têm cada contato. Contato sem nenhuma fica fora do mapa. */
export interface ContagemDeContatosNaBase {
  empresasPorTelefone(telefones: string[]): Promise<Map<string, number>>
  empresasPorEmail(emails: string[]): Promise<Map<string, number>>
}

/** Os contatos de contador achados. */
export interface ContatosDeContador {
  telefones: string[]
  emails: string[]
}

/**
 * Telefone no formato de comparação do projeto (`telefoneDeComparacao`: só dígitos, com DDI 55 e o
 * nono dígito no celular), o mesmo de `leads.telefone`. Vazio vira `null`.
 */
export function telefoneDoContato(bruto: string | null | undefined): string | null {
  if (!bruto || !/\d/.test(bruto)) return null
  return telefoneDeComparacao(bruto) || null
}

/** E-mail minúsculo e sem espaços; sem `@` vira `null`. */
export function emailDoContato(bruto: string | null | undefined): string | null {
  const email = (bruto ?? '').trim().toLowerCase()
  return email.includes('@') ? email : null
}

function empresasPorChave(
  contatos: ContatoDeEmpresa[],
  chave: (contato: ContatoDeEmpresa) => string | null,
): Map<string, Set<string>> {
  const mapa = new Map<string, Set<string>>()
  for (const contato of contatos) {
    const valor = chave(contato)
    if (!valor) continue
    let empresas = mapa.get(valor)
    if (!empresas) mapa.set(valor, (empresas = new Set()))
    empresas.add(contato.empresa)
  }
  return mapa
}

function acimaDoLimite(
  naLista: Map<string, Set<string>>,
  naBase: Map<string, number>,
  limite: number,
): string[] {
  return [...naLista.keys()]
    .filter((valor) => Math.max(naLista.get(valor)!.size, naBase.get(valor) ?? 0) >= limite)
    .sort()
}

/**
 * Os telefones e e-mails da lista que aparecem em `limite` empresas diferentes ou mais, na própria
 * lista ou na base. A mesma empresa com o contato repetido conta uma vez. Sem `base`, só a lista.
 */
export async function detectarContadores(
  contatos: ContatoDeEmpresa[],
  limite: number,
  base?: ContagemDeContatosNaBase,
): Promise<ContatosDeContador> {
  const porTelefone = empresasPorChave(contatos, (c) => telefoneDoContato(c.telefone))
  const porEmail = empresasPorChave(contatos, (c) => emailDoContato(c.email))
  const [naBasePorTelefone, naBasePorEmail] = base
    ? await Promise.all([
        porTelefone.size > 0
          ? base.empresasPorTelefone([...porTelefone.keys()])
          : new Map<string, number>(),
        porEmail.size > 0 ? base.empresasPorEmail([...porEmail.keys()]) : new Map<string, number>(),
      ])
    : [new Map<string, number>(), new Map<string, number>()]
  return {
    telefones: acimaDoLimite(porTelefone, naBasePorTelefone, limite),
    emails: acimaDoLimite(porEmail, naBasePorEmail, limite),
  }
}

/** O contato da empresa é de contador. */
export function ehContatoDeContador(
  contato: Pick<ContatoDeEmpresa, 'telefone' | 'email'>,
  contadores: ContatosDeContador,
): boolean {
  const telefone = telefoneDoContato(contato.telefone)
  const email = emailDoContato(contato.email)
  return (
    (telefone !== null && contadores.telefones.includes(telefone)) ||
    (email !== null && contadores.emails.includes(email))
  )
}

/** Texto da marca na lista de empresas (a tela usa quando `contadorMarcadoEm` não é nulo). */
export const MARCA_DE_CONTADOR = {
  rotulo: 'Provável contador',
  explicacao:
    'O telefone ou o e-mail desta empresa aparece em muitas outras. Costuma ser do escritório de contabilidade, não do dono.',
} as const
