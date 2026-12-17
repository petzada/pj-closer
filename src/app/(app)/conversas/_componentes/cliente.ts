// Chamadas do navegador às rotas de `/api/conversas` e `/api/funil`. O erro já vem com a frase que
// a rota escreveu para a tela. Recusa de acesso com destino (a assinatura venceu de vez, faltam os
// termos novos) leva a pessoa ao destino em vez de virar erro.
import { emAberto, sairParaODestinoDaRecusa } from '@/components/base/recusa'

import type { FiltroDaLista } from '../endereco'
import type { CursorDaLista } from '../tipos'

export type { FiltroDaLista }

const SEM_INTERNET = 'Não conseguimos falar com o PJ Closer. Confira sua internet e tente de novo.'
const ERRO_GENERICO = 'Algo deu errado do nosso lado. Tente de novo em instantes.'

export class ErroDaTela extends Error {
  constructor(
    mensagem: string,
    public readonly status: number,
  ) {
    super(mensagem)
    this.name = 'ErroDaTela'
  }
}

async function pedir<T>(url: string, opcoes?: RequestInit): Promise<T> {
  let resposta: Response
  try {
    resposta = await fetch(url, opcoes)
  } catch {
    throw new ErroDaTela(SEM_INTERNET, 0)
  }
  const corpo: unknown = await resposta.json().catch(() => null)
  if (!resposta.ok) {
    if (sairParaODestinoDaRecusa(resposta.status, corpo)) return emAberto<T>()
    const mensagem =
      corpo && typeof corpo === 'object' && 'erro' in corpo && typeof corpo.erro === 'string'
        ? corpo.erro
        : ERRO_GENERICO
    throw new ErroDaTela(mensagem, resposta.status)
  }
  // Toda rota daqui responde com JSON. Corpo ilegível numa resposta certa (a conexão caiu no meio
  // da leitura, uma página no lugar do JSON) é falha: devolver `null` quebrava a tela que lê o dado.
  if (corpo === null) throw new ErroDaTela(SEM_INTERNET, resposta.status)
  return corpo as T
}

/** Leitura (usada pelo swr). */
export function buscar<T>(url: string): Promise<T> {
  return pedir<T>(url)
}

/** Ação do usuário (POST com JSON). */
export function enviar<T>(url: string, corpo?: unknown): Promise<T> {
  return pedir<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo ?? {}),
  })
}

export function mensagemDoErro(erro: unknown): string {
  return erro instanceof ErroDaTela ? erro.message : ERRO_GENERICO
}

/** Endereço de uma página da lista (`cursor` = onde a anterior parou). Serve também de chave do swr. */
export function urlDaLista(
  filtro: FiltroDaLista,
  cursor: CursorDaLista | null,
  vendedor: string | null = null,
): string {
  const parametros = new URLSearchParams({ aba: filtro.aba })
  if (vendedor) parametros.set('vendedor', vendedor)
  if (filtro.aba === 'abordadas') {
    if (filtro.estagio) parametros.set('estagio', filtro.estagio)
    if (filtro.precisa) parametros.set('precisa', '1')
  }
  if (cursor !== null) {
    parametros.set('antesDe', String(cursor.antesDe))
    parametros.set('depoisDe', cursor.depoisDe)
  }
  return `/api/conversas?${parametros}`
}

export const urlDaConversa = (id: string) => `/api/conversas/${encodeURIComponent(id)}`
export const URL_DO_QUADRO = '/api/funil'
