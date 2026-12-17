// Marcas do fundador na fila "Para fazer" do painel novo (`design/telas/admin-novo.html`, quadro
// 01): "Já conferi" numa recorrência do Pix não confirmada e "Já devolvi" num pagamento para
// devolver à mão. A marca mora em `configuracoes` (sem migration), uma chave por linha da fila, com
// quem marcou e quando; a linha marcada sai da fila na hora (as consultas da fila e dos alertas
// pulam a chave já no SQL, para a marcada não ocupar o teto no lugar de outra).
//
// Repetir o toque não muda nada: a primeira marca fica (quem e quando), e a segunda devolve
// `ja_marcada`. A ação entra no histórico do painel (`acoes_administrativas`, tipos
// `conferir_pix_nao_confirmado` e `registrar_devolucao_a_mao`) no mesmo lote da marca, e só quando
// a marca é nova.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, like, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { entreContas, global } from '../../dono'
import { acoesAdministrativas, assinaturas, avisosRecebidos, configuracoes } from '../../esquema'
import { PREFIXO_DE_REEMBOLSO_MANUAL } from './admin'

const MOTIVO = 'painel administrativo: marca do fundador numa linha da fila "Para fazer"'

/** Prefixo da chave em `configuracoes` de cada marca, seguido do id da linha. */
export const PREFIXO_DA_MARCA = {
  /** "Já conferi": seguido do id da assinatura (a reserva do Pix Automático). */
  pix_nao_confirmado: 'fila_pix_conferido:',
  /** "Já devolvi": seguido do id do aviso em `avisos_recebidos`. */
  devolver_a_mao: 'fila_devolvido_a_mao:',
} as const

export type LinhaMarcavel =
  { tipo: 'pix_nao_confirmado'; assinaturaId: string } | { tipo: 'devolver_a_mao'; avisoId: string }

/** O que fica gravado no valor da chave. */
export interface MarcaDaFila {
  autor: IdConta
  marcadaEm: Instante
}

export type ResultadoDaMarca =
  { ok: true; marca: MarcaDaFila } | { ok: false; motivo: 'nao_encontrada' | 'ja_marcada' }

function chaveDa(linha: LinhaMarcavel): string {
  return linha.tipo === 'pix_nao_confirmado'
    ? PREFIXO_DA_MARCA.pix_nao_confirmado + linha.assinaturaId
    : PREFIXO_DA_MARCA.devolver_a_mao + linha.avisoId
}

/**
 * Condição para a consulta da fila: a linha cujo id é `id` não tem a marca `tipo`. Vai dentro do
 * `where`, para a marcada nem entrar no teto da consulta.
 */
export function semMarca(tipo: LinhaMarcavel['tipo'], id: SQLWrapper): SQL {
  return sql`not exists (select 1 from ${configuracoes} where ${configuracoes.chave} = ${PREFIXO_DA_MARCA[tipo]} || ${id})`
}

/** O que a auditoria grava da linha: a conta (quando dá para saber) e o que identifica a linha. */
interface LinhaAchada {
  contaAlvo: string | null
  detalhe: Record<string, unknown>
}

/**
 * A linha existe e é do tipo que a marca diz (para não gravar chave de coisa nenhuma); `null` se
 * não existe.
 */
async function acharLinha(d1: D1Database, linha: LinhaMarcavel): Promise<LinhaAchada | null> {
  if (linha.tipo === 'pix_nao_confirmado') {
    const [achada] = await entreContas(d1, MOTIVO)
      .selecionarCampos(
        { contaId: assinaturas.contaId, idNoProvedor: assinaturas.idNoProvedor },
        assinaturas,
        and(eq(assinaturas.id, linha.assinaturaId), eq(assinaturas.meio, 'pix_automatico')),
      )
      .limit(1)
    if (!achada) return null
    return {
      contaAlvo: achada.contaId,
      detalhe: { assinaturaId: linha.assinaturaId, idDaRecorrencia: achada.idNoProvedor },
    }
  }
  const [achado] = await global(d1)
    .selecionarCampos(
      { provedor: avisosRecebidos.provedor, idNoProvedor: avisosRecebidos.idNoProvedor },
      avisosRecebidos,
      and(
        eq(avisosRecebidos.id, linha.avisoId),
        eq(avisosRecebidos.estado, 'ignorado'),
        like(avisosRecebidos.erro, `${PREFIXO_DE_REEMBOLSO_MANUAL}%`),
      ),
    )
    .limit(1)
  if (!achado) return null
  // A conta que pagou nem sempre se sabe (pagamento "sem conta"): o aviso identifica a devolução.
  return {
    contaAlvo: null,
    detalhe: { avisoId: linha.avisoId, provedor: achado.provedor, idDoAviso: achado.idNoProvedor },
  }
}

/**
 * Marca uma linha da fila ("Já conferi" ou "Já devolvi"). `autor` é sempre a conta do fundador da
 * sessão. Sem conferir de novo na Woovi: a marca só registra o que o fundador diz ter feito.
 */
export async function marcarLinhaDaFila(
  d1: D1Database,
  linha: LinhaMarcavel,
  autor: IdConta,
  agora: Instante,
): Promise<ResultadoDaMarca> {
  const achada = await acharLinha(d1, linha)
  if (!achada) return { ok: false, motivo: 'nao_encontrada' }
  const marca: MarcaDaFila = { autor, marcadaEm: agora }
  const chave = chaveDa(linha)
  // Auditoria e marca no mesmo lote, as duas só se a chave ainda não existe: a auditoria vem antes
  // (quando o lote chega nela, a marca ainda não entrou), e dois toques juntos gravam uma vez cada.
  const marcaNova = sql`not exists (select 1 from ${configuracoes} where ${configuracoes.chave} = ${chave})`
  const escopo = global(d1)
  const [, entrou] = await escopo.lote([
    escopo.inserirNoLoteSe(
      acoesAdministrativas,
      {
        id: crypto.randomUUID(),
        tipo:
          linha.tipo === 'pix_nao_confirmado'
            ? 'conferir_pix_nao_confirmado'
            : 'registrar_devolucao_a_mao',
        contaAlvo: achada.contaAlvo,
        telefone: null,
        detalhe: achada.detalhe,
        autor,
        criadoEm: agora,
      },
      marcaNova,
    ),
    escopo
      .inserirNoLoteSe(
        configuracoes,
        { chave, valor: JSON.stringify(marca), atualizadoEm: agora },
        marcaNova,
      )
      .returning({ chave: configuracoes.chave }),
  ])
  if ((entrou as unknown[]).length === 0) return { ok: false, motivo: 'ja_marcada' }
  return { ok: true, marca }
}

/** A marca da linha, ou `null` se ainda não foi marcada. */
export async function marcaDaLinha(
  d1: D1Database,
  linha: LinhaMarcavel,
): Promise<MarcaDaFila | null> {
  const [achada] = await global(d1)
    .selecionarCampos(
      { valor: configuracoes.valor },
      configuracoes,
      eq(configuracoes.chave, chaveDa(linha)),
    )
    .limit(1)
  return achada ? (JSON.parse(achada.valor) as MarcaDaFila) : null
}
