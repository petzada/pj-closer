// Motivos de saída (`motivos_de_saida`, issue #118): por que o cliente cancelou ou pediu reembolso.
//
// Quem chama:
// - cancelamento (`POST /api/assinatura/cancelamento`): `repositorioDeMotivos(...).registrar`;
// - reembolso do painel (`POST /api/admin/contas/<id>/reembolso`): o mesmo, com origem `reembolso`;
// - painel (`GET /api/admin/motivos-de-saida`): `contarMotivosDeSaida`.
//
// Guarda só o código do motivo e o comentário livre opcional, limpo de e-mail e telefone e cortado
// em `TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA`. Nada aqui pode impedir o cancelamento: quem chama
// grava depois da ação e engole a falha.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, gte, isNotNull, sql, type SQL } from 'drizzle-orm'
import {
  MOTIVOS_DE_SAIDA,
  TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA,
  type MotivoDeSaida,
  type OrigemDoMotivoDeSaida,
} from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { mascarar } from '../../../sentry/opcoes'
import { daConta, entreContas, type Linha } from '../../dono'
import { motivosDeSaida } from '../../esquema'

export type MotivoDeSaidaRegistrado = Linha<typeof motivosDeSaida>

export function ehMotivoDeSaida(valor: unknown): valor is MotivoDeSaida {
  return typeof valor === 'string' && (MOTIVOS_DE_SAIDA as readonly string[]).includes(valor)
}

/**
 * Limpa o comentário: sem e-mail, telefone ou consulta de URL, e no máximo
 * `TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA` caracteres (o resto é cortado). Vazio vira `null`.
 */
export function comentarioLimpo(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  // Corta antes de limpar (o texto pode chegar enorme pela API) e de novo depois: o `mascarar` põe
  // "…" no que passa de 500, e esse corte final o tira sem mexer numa reticência do próprio texto.
  const limpo = mascarar(valor.trim().slice(0, 2 * TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA))
    .slice(0, TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA)
    .trim()
  return limpo || null
}

export function repositorioDeMotivos(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  return {
    /**
     * Grava a resposta. Sem motivo e sem comentário, não grava nada (o cliente pulou) e devolve
     * `null`. Comentário sem motivo escolhido conta como `outro`.
     */
    async registrar(dados: {
      origem: OrigemDoMotivoDeSaida
      motivo?: unknown
      comentario?: unknown
      agora: Instante
    }): Promise<MotivoDeSaidaRegistrado | null> {
      const comentario = comentarioLimpo(dados.comentario)
      const motivo = ehMotivoDeSaida(dados.motivo) ? dados.motivo : comentario ? 'outro' : null
      if (motivo === null) return null
      const [linha] = await escopo
        .inserir(motivosDeSaida, {
          id: crypto.randomUUID(),
          origem: dados.origem,
          motivo,
          comentario,
          criadoEm: dados.agora,
        })
        .returning()
      return linha ?? null
    },

    /** As respostas da conta, da mais recente para a mais antiga. */
    async listar(): Promise<MotivoDeSaidaRegistrado[]> {
      return escopo.selecionar(motivosDeSaida).orderBy(desc(motivosDeSaida.criadoEm))
    },
  }
}

/** Conta de cliente: nem a do fundador nem uma de teste (como nos números do painel). */
const DE_CLIENTE = sql`exists (select 1 from contas cl where cl.id = ${motivosDeSaida.contaId}
  and cl.papel <> 'fundador' and cl.teste = 0)`

export interface ContagemDeMotivos {
  desde: Instante
  /**
   * Quantas contas deram cada motivo, por origem, da mais comum para a menos comum. Conta contas
   * distintas: a mesma conta repetindo o pedido não infla o número.
   */
  totais: { origem: OrigemDoMotivoDeSaida; motivo: MotivoDeSaida; total: number }[]
  /** Os comentários livres mais recentes, sem a conta. */
  comentarios: {
    origem: OrigemDoMotivoDeSaida
    motivo: MotivoDeSaida
    comentario: string
    em: Instante
  }[]
}

/** Quantos comentários recentes a consulta devolve. */
export const COMENTARIOS_NA_CONSULTA = 50

/**
 * Consulta do painel: conta os motivos de saída desde `desde`, sem a conta do fundador e as de
 * teste, e traz os últimos comentários livres.
 *
 * Retenção: a linha sai em cascata quando o expurgo apaga a conta cancelada (no mínimo 30 dias
 * depois do cancelamento). Períodos de até 30 dias estão completos; mais longos perdem
 * cancelamentos antigos (os reembolsos ficam, porque conta estornada não é apagada).
 */
export async function contarMotivosDeSaida(
  d1: D1Database,
  desde: Instante,
): Promise<ContagemDeMotivos> {
  const escopo = entreContas(d1, 'painel administrativo: contar os motivos de saída')
  const noPeriodo = and(gte(motivosDeSaida.criadoEm, desde), DE_CLIENTE) as SQL
  const total = sql<number>`count(distinct ${motivosDeSaida.contaId})`.mapWith(Number)
  const totais = await escopo
    .selecionarCampos(
      { origem: motivosDeSaida.origem, motivo: motivosDeSaida.motivo, total },
      motivosDeSaida,
      noPeriodo,
    )
    .groupBy(motivosDeSaida.origem, motivosDeSaida.motivo)
    .orderBy(desc(total), motivosDeSaida.origem, motivosDeSaida.motivo)
  const comentarios = await escopo
    .selecionarCampos(
      {
        origem: motivosDeSaida.origem,
        motivo: motivosDeSaida.motivo,
        comentario: motivosDeSaida.comentario,
        em: motivosDeSaida.criadoEm,
      },
      motivosDeSaida,
      and(noPeriodo, isNotNull(motivosDeSaida.comentario)) as SQL,
    )
    .orderBy(desc(motivosDeSaida.criadoEm))
    .limit(COMENTARIOS_NA_CONSULTA)
  return {
    desde,
    totais,
    comentarios: comentarios.map((c) => ({ ...c, comentario: c.comentario ?? '' })),
  }
}
