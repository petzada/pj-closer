// Painel de suporte do /admin (decisão do fundador, 25/11/2026): as conversas do suporte ao vivo de
// todas as contas, para o fundador acompanhar e responder. Leitura entre contas (painel
// administrativo, previsto no AGENTS.md); toda escrita passa por `repositorioDeSuporte` com a conta
// da conversa, lida aqui no servidor.
//
// Lido / não lido: não lida é a conversa que o fundador nunca abriu no painel ou que tem mensagem
// do cliente mais nova que a leitura (`lida_pelo_fundador_em`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, gte, inArray, max, ne, or } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import {
  DIAS_DAS_ENCERRADAS_NO_PAINEL,
  situacaoNoPainel,
  type ConversaNoPainel,
  type DetalheDaConversaNoPainel,
  type SituacaoNoPainel,
} from '../../../contratos/suporte'
import { entreContas, global } from '../../dono'
import { conversasDeSuporte, mensagensDeSuporte, usuarios } from '../../esquema'
import { repositorioDeSuporte, type ConversaDeSuporte } from './suporte'

const MOTIVO = 'painel administrativo: conversas do suporte ao vivo de todas as contas'
const DIA_MS = 24 * 60 * 60 * 1000
/** Teto de linhas da lista (as abertas mais as encerradas dos últimos 7 dias). */
const LIMITE_DA_LISTA = 300

/** Ordem dos grupos: esperando você no topo, depois as abertas, depois as encerradas. */
const GRUPO: Record<SituacaoNoPainel, number> = {
  esperando_voce: 0,
  com_bot: 1,
  voce_no_comando: 1,
  encerrada: 2,
}

export function estaNaoLida(lidaEm: number | null, ultimaDoClienteEm: number | null): boolean {
  if (lidaEm === null) return true
  return ultimaDoClienteEm !== null && ultimaDoClienteEm > lidaEm
}

/** Horário da última mensagem do cliente em cada conversa pedida. */
async function ultimasDoCliente(
  d1: D1Database,
  ids: readonly string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const linhas = await entreContas(d1, MOTIVO)
    .selecionarCampos(
      { conversaId: mensagensDeSuporte.conversaId, ultima: max(mensagensDeSuporte.criadoEm) },
      mensagensDeSuporte,
      and(
        inArray(mensagensDeSuporte.conversaId, [...ids]),
        eq(mensagensDeSuporte.autor, 'cliente'),
      ),
    )
    .groupBy(mensagensDeSuporte.conversaId)
  return new Map(linhas.flatMap((l) => (l.ultima === null ? [] : [[l.conversaId, l.ultima]])))
}

async function pessoas(
  d1: D1Database,
  ids: readonly string[],
): Promise<Map<string, { nome: string; email: string }>> {
  const unicos = [...new Set(ids)]
  if (unicos.length === 0) return new Map()
  const linhas = await global(d1).selecionarCampos(
    { id: usuarios.id, nome: usuarios.nome, email: usuarios.email },
    usuarios,
    inArray(usuarios.id, unicos),
  )
  return new Map(linhas.map((l) => [l.id, { nome: l.nome, email: l.email }]))
}

function naLista(
  conversa: ConversaDeSuporte,
  nome: string | null,
  ultimaDoClienteEm: number | null,
): ConversaNoPainel {
  return {
    id: conversa.id,
    contaId: conversa.contaId,
    nomeDoCliente: nome,
    situacao: situacaoNoPainel(conversa),
    pagina: conversa.pagina,
    caso: conversa.caso,
    criadoEm: conversa.criadoEm,
    ultimaMensagemEm: conversa.ultimaMensagemEm,
    ultimaDoClienteEm,
    encerradaEm: conversa.encerradaEm,
    nota: conversa.nota,
    resolvido: conversa.resolvido,
    naoLida: estaNaoLida(conversa.lidaPeloFundadorEm, ultimaDoClienteEm),
  }
}

/**
 * A lista do painel: as conversas abertas e as encerradas dos últimos
 * `DIAS_DAS_ENCERRADAS_NO_PAINEL` dias. Ordem: esperando você, depois com o bot e você no comando,
 * depois as encerradas; dentro de cada grupo, da última mensagem mais recente para a mais antiga.
 */
export async function conversasNoPainel(
  d1: D1Database,
  agora: number,
): Promise<{ itens: ConversaNoPainel[]; naoLidas: number }> {
  const desde = agora - DIAS_DAS_ENCERRADAS_NO_PAINEL * DIA_MS
  const linhas = await entreContas(d1, MOTIVO)
    .selecionar(
      conversasDeSuporte,
      or(ne(conversasDeSuporte.estado, 'encerrada'), gte(conversasDeSuporte.encerradaEm, desde)),
    )
    .orderBy(desc(conversasDeSuporte.ultimaMensagemEm), desc(conversasDeSuporte.id))
    .limit(LIMITE_DA_LISTA)
  const ids = linhas.map((c) => c.id)
  const [ultimas, nomes] = await Promise.all([
    ultimasDoCliente(d1, ids),
    pessoas(
      d1,
      linhas.map((c) => c.contaId),
    ),
  ])
  const itens = linhas
    .map((c) => naLista(c, nomes.get(c.contaId)?.nome ?? null, ultimas.get(c.id) ?? null))
    .sort(
      (a, b) =>
        GRUPO[a.situacao] - GRUPO[b.situacao] ||
        b.ultimaMensagemEm - a.ultimaMensagemEm ||
        (a.id < b.id ? 1 : -1),
    )
  return { itens, naoLidas: itens.filter((c) => c.naoLida).length }
}

/** A conta dona da conversa, lida no servidor: é ela que as escritas do painel usam. */
export async function contaDaConversa(d1: D1Database, conversaId: string): Promise<IdConta | null> {
  const [linha] = await entreContas(d1, MOTIVO)
    .selecionarCampos(
      { contaId: conversasDeSuporte.contaId },
      conversasDeSuporte,
      eq(conversasDeSuporte.id, conversaId),
    )
    .limit(1)
  return linha?.contaId ?? null
}

/** A conversa inteira como o painel mostra (todas as autorias, inclusive o sistema). */
export async function detalheNoPainel(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
): Promise<DetalheDaConversaNoPainel | null> {
  const repo = repositorioDeSuporte(d1, contaId)
  const conversa = await repo.obter(conversaId)
  if (!conversa) return null
  const [mensagens, nomes] = await Promise.all([
    repo.mensagens(conversaId, 500),
    pessoas(d1, [contaId]),
  ])
  const doCliente = mensagens.filter((m) => m.autor === 'cliente').at(-1)?.criadoEm ?? null
  const pessoa = nomes.get(contaId)
  return {
    ...naLista(conversa, pessoa?.nome ?? null, doCliente),
    emailDoCliente: pessoa?.email ?? null,
    estado: conversa.estado,
    motivoDoFim: conversa.motivoDoFim,
    motivoDoCaso: conversa.motivoDoCaso,
    perguntaDoCaso: conversa.perguntaDoCaso,
    comentario: conversa.comentario,
    mensagens: mensagens.map((m) => ({
      id: m.id,
      autor: m.autor,
      texto: m.texto,
      criadoEm: m.criadoEm,
    })),
  }
}
