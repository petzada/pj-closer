// Clientes atuais da conta (RF13; mockup `design/telas/clientes-atuais.html`): o que cada rota
// faz, sem a sessão. A rota (`route.ts`) só liga a sessão; os testes chamam estas funções direto.
//
// A planilha é lida no navegador; aqui chegam só as linhas com as colunas ligadas, que são
// conferidas de novo (`separarClientesAtuais`), porque o navegador pode mentir.
import { z } from 'zod'
import {
  LIMITES_DOS_CLIENTES_ATUAIS,
  MAXIMO_DE_CLIENTES_POR_IMPORTACAO,
  separarClientesAtuais,
  type MotivoDoClienteDeFora,
} from '@shared/base/clientes-atuais'
import {
  importarClientesAtuais,
  paginaDeClientesAtuais,
  removerClienteAtual,
} from '@shared/db/repos/base/clientes-atuais'
import { erro, lerCorpo } from '../../busca/comum'
import type { Contexto } from '../../busca/tratadores'

/** Um cliente na lista da tela. */
export interface ClienteAtualNaLista {
  id: string
  nome: string
  cnpj: string | null
  telefone: string | null
  criadoEm: number
}

/** `GET /api/importacao/clientes-atuais?busca=&inicio=` (`inicio`: quantos a tela já tem). */
export interface ListaDeClientesAtuais {
  clientes: ClienteAtualNaLista[]
  total: number
  achados: number
  /** Há mais páginas depois desta. */
  temMais: boolean
}

/** `POST /api/importacao/clientes-atuais`: o que entrou e o que ficou de fora. */
export interface ResultadoDosClientesAtuais {
  /** Clientes aceitos nesta planilha (novos ou que completaram um que já estava na lista). */
  aceitos: number
  deFora: { linha: number; motivo: MotivoDoClienteDeFora }[]
}

const LINHA_ESTRANHA = 'Não entendemos uma das linhas da planilha. Escolha o arquivo de novo.'

function celula(limite: number) {
  return z.string(LINHA_ESTRANHA).max(limite, LINHA_ESTRANHA).nullish()
}

const esquemaDoCorpo = z.object(
  {
    linhas: z
      .array(
        z.object({
          linha: z.number(LINHA_ESTRANHA).int(LINHA_ESTRANHA).min(1, LINHA_ESTRANHA),
          nome: celula(LIMITES_DOS_CLIENTES_ATUAIS.nome),
          cnpj: celula(LIMITES_DOS_CLIENTES_ATUAIS.cnpj),
          telefone: celula(LIMITES_DOS_CLIENTES_ATUAIS.telefone),
          email: celula(LIMITES_DOS_CLIENTES_ATUAIS.email),
        }),
        LINHA_ESTRANHA,
      )
      .min(1, 'A planilha não tem nenhuma linha com cliente.')
      .max(
        MAXIMO_DE_CLIENTES_POR_IMPORTACAO,
        `O limite é ${MAXIMO_DE_CLIENTES_POR_IMPORTACAO.toLocaleString('pt-BR')} linhas por vez. Divida a planilha e suba uma parte de cada vez.`,
      ),
  },
  LINHA_ESTRANHA,
)
export type CorpoDosClientesAtuais = z.input<typeof esquemaDoCorpo>

export async function listarClientesAtuais(requisicao: Request, { d1, contaId }: Contexto) {
  const parametros = new URL(requisicao.url).searchParams
  const lido = Number.parseInt(parametros.get('inicio') ?? '0', 10)
  const busca = (parametros.get('busca') ?? '').slice(0, 100)
  const inicio = Number.isFinite(lido) && lido > 0 ? Math.min(lido, 1_000_000) : 0
  const { clientes, total, achados } = await paginaDeClientesAtuais(d1, contaId, {
    busca,
    inicio,
  })
  const lista: ListaDeClientesAtuais = {
    clientes: clientes.map(({ id, nome, cnpj, telefone, criadoEm }) => ({
      id,
      nome,
      cnpj,
      telefone,
      criadoEm,
    })),
    total,
    achados,
    temMais: inicio + clientes.length < achados,
  }
  return Response.json(lista)
}

export async function importarOsClientesAtuais(requisicao: Request, { d1, contaId }: Contexto) {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDoCorpo)
  if (falha) return falha
  const { clientes, deFora } = separarClientesAtuais(dados.linhas)
  if (clientes.length === 0) {
    return erro(
      'Nenhuma linha tem um CNPJ válido ou um telefone do Brasil. Confira as colunas escolhidas.',
      400,
      'sem_clientes',
    )
  }
  await importarClientesAtuais(d1, contaId, clientes, Date.now())
  const resultado: ResultadoDosClientesAtuais = { aceitos: clientes.length, deFora }
  return Response.json(resultado, { status: 201 })
}

const esquemaDaRemocao = z.object({ id: z.string('Escolha o cliente.').min(1).max(100) })

export async function removerOClienteAtual(requisicao: Request, { d1, contaId }: Contexto) {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDaRemocao)
  if (falha) return falha
  if (!(await removerClienteAtual(d1, contaId, dados.id))) {
    return erro('Este cliente já não está na lista.', 404, 'nao_encontrado')
  }
  return Response.json({ ok: true })
}
