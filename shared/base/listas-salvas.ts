// Listas salvas (RF9): um conjunto de filtros com nome, que a conta guarda para refazer a busca
// sem montar tudo de novo. A lista guarda os filtros, não as empresas: aberta de novo, traz o que
// a base tiver naquele mês, já sem as suprimidas e as ocultas.
//
// O esquema da fase A (M0.3) ainda não tem a tabela das listas: até a issue `serial` que a cria
// chegar, o repositório é um contrato (`RepositorioDeListasSalvas`) e os testes usam o dublê em
// memória de `./testes/listas-em-memoria`. As regras (nome, limite, filtros válidos) ficam aqui e
// não mudam quando a tabela chegar.
import type { IcpDoAgente } from '../contratos/agentes'
import type { Instante } from '../contratos/tempo'
import { icpValido } from './filtros'

export interface ListaSalva {
  id: string
  /** Nome que a pessoa deu, já limpo (2 a 60 caracteres). */
  nome: string
  /** Os filtros, no formato do ICP do agente (`IcpDoAgente`), validados. */
  filtros: IcpDoAgente
  criadaEm: Instante
  atualizadaEm: Instante
}

/** Repositório das listas de uma conta. Nasce preso à conta (a conta sai da sessão). */
export interface RepositorioDeListasSalvas {
  /** Todas as listas da conta, da mais recente para a mais antiga (por `atualizadaEm`). */
  listar(): Promise<ListaSalva[]>
  obter(id: string): Promise<ListaSalva | null>
  inserir(lista: Omit<ListaSalva, 'id'>): Promise<ListaSalva>
  /** `null` se a lista não é da conta. */
  alterar(
    id: string,
    campos: Partial<Pick<ListaSalva, 'nome' | 'filtros'>> & { atualizadaEm: Instante },
  ): Promise<ListaSalva | null>
  /** `false` se a lista não é da conta. */
  apagar(id: string): Promise<boolean>
}

export const TAMANHO_MINIMO_DO_NOME_DA_LISTA = 2
export const TAMANHO_MAXIMO_DO_NOME_DA_LISTA = 60
/** Listas por conta. */
export const MAXIMO_DE_LISTAS_SALVAS = 30

export const ERROS_DA_LISTA_SALVA = [
  'nome_invalido',
  'nome_repetido',
  'filtros_invalidos',
  'limite_de_listas',
  'lista_nao_encontrada',
] as const
export type ErroDaListaSalva = (typeof ERROS_DA_LISTA_SALVA)[number]

export const MENSAGENS_DA_LISTA_SALVA: Record<ErroDaListaSalva, string> = {
  nome_invalido: `Dê um nome de ${TAMANHO_MINIMO_DO_NOME_DA_LISTA} a ${TAMANHO_MAXIMO_DO_NOME_DA_LISTA} caracteres à lista.`,
  nome_repetido: 'Já existe uma lista com esse nome.',
  filtros_invalidos: 'Confira os filtros da lista: escolha ao menos uma atividade e um porte.',
  limite_de_listas: `Você já tem ${MAXIMO_DE_LISTAS_SALVAS} listas salvas. Apague uma para salvar outra.`,
  lista_nao_encontrada: 'Não encontramos esta lista.',
}

export type ResultadoDaListaSalva =
  { ok: true; lista: ListaSalva } | { ok: false; erro: ErroDaListaSalva; mensagem: string }

function falha(erro: ErroDaListaSalva): ResultadoDaListaSalva {
  return { ok: false, erro, mensagem: MENSAGENS_DA_LISTA_SALVA[erro] }
}

/** O nome limpo (espaços juntados), ou `null` fora do tamanho. */
export function nomeDeListaValido(bruto: unknown): string | null {
  if (typeof bruto !== 'string') return null
  const nome = bruto.trim().replace(/\s+/g, ' ')
  return nome.length >= TAMANHO_MINIMO_DO_NOME_DA_LISTA &&
    nome.length <= TAMANHO_MAXIMO_DO_NOME_DA_LISTA
    ? nome
    : null
}

/** Chave para comparar nomes: sem acento e sem caixa ("Clínicas SP" = "clinicas sp"). */
export function chaveDoNome(nome: string): string {
  return nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function nomeEmUso(listas: ListaSalva[], nome: string, fora?: string): boolean {
  const chave = chaveDoNome(nome)
  return listas.some((lista) => lista.id !== fora && chaveDoNome(lista.nome) === chave)
}

/** Salva uma lista nova com os filtros. */
export async function salvarLista(
  repo: RepositorioDeListasSalvas,
  pedido: { nome: unknown; filtros: unknown },
  agora: Instante,
): Promise<ResultadoDaListaSalva> {
  const nome = nomeDeListaValido(pedido.nome)
  if (!nome) return falha('nome_invalido')
  const filtros = icpValido(pedido.filtros)
  if (!filtros) return falha('filtros_invalidos')
  const listas = await repo.listar()
  if (nomeEmUso(listas, nome)) return falha('nome_repetido')
  if (listas.length >= MAXIMO_DE_LISTAS_SALVAS) return falha('limite_de_listas')
  const lista = await repo.inserir({ nome, filtros, criadaEm: agora, atualizadaEm: agora })
  return { ok: true, lista }
}

/** Troca o nome, os filtros ou os dois. O que não vier fica como está. */
export async function alterarLista(
  repo: RepositorioDeListasSalvas,
  id: string,
  pedido: { nome?: unknown; filtros?: unknown },
  agora: Instante,
): Promise<ResultadoDaListaSalva> {
  const campos: Partial<Pick<ListaSalva, 'nome' | 'filtros'>> = {}
  if (pedido.nome !== undefined) {
    const nome = nomeDeListaValido(pedido.nome)
    if (!nome) return falha('nome_invalido')
    campos.nome = nome
  }
  if (pedido.filtros !== undefined) {
    const filtros = icpValido(pedido.filtros)
    if (!filtros) return falha('filtros_invalidos')
    campos.filtros = filtros
  }
  const listas = await repo.listar()
  if (!listas.some((lista) => lista.id === id)) return falha('lista_nao_encontrada')
  if (campos.nome && nomeEmUso(listas, campos.nome, id)) return falha('nome_repetido')
  const lista = await repo.alterar(id, { ...campos, atualizadaEm: agora })
  return lista ? { ok: true, lista } : falha('lista_nao_encontrada')
}

/** Apaga a lista. Repetir é seguro: a segunda vez responde `lista_nao_encontrada`. */
export async function apagarLista(
  repo: RepositorioDeListasSalvas,
  id: string,
): Promise<{ ok: true } | { ok: false; erro: 'lista_nao_encontrada'; mensagem: string }> {
  if (await repo.apagar(id)) return { ok: true }
  return {
    ok: false,
    erro: 'lista_nao_encontrada',
    mensagem: MENSAGENS_DA_LISTA_SALVA.lista_nao_encontrada,
  }
}
