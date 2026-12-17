// Ativação de quem pagou (entrega 4.5, 26/11/2026): a situação de envio de cada pagante, para os
// e-mails de ativação (motor, módulo `recuperacao`), o cartão "Pagantes sem envio" do painel
// administrativo e o resumo diário ao fundador pelo Telegram. Regras puras em
// `shared/assinatura/ativacao.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, count, eq, inArray, isNotNull, isNull, min, ne, sql } from 'drizzle-orm'
import {
  motivoSemEnvio,
  type MotivoSemEnvio,
  type SituacaoDoPagante,
} from '../../../assinatura/ativacao'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { entreContas, global } from '../../dono'
import {
  assinaturas,
  campanhas,
  conexoes,
  contas,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  pagamentos,
  usuarios,
} from '../../esquema'

export interface PaganteSemEnvio {
  contaId: IdConta
  nome: string
  email: string
  primeiroPagoEm: Instante
  motivo: MotivoSemEnvio
}

export interface PaganteComSituacao {
  contaId: IdConta
  situacao: SituacaoDoPagante
}

const MOTIVO = 'ativação de quem pagou: e-mails, painel e resumo ao fundador'

/** Os pagantes de agora (assinatura ativa ou em nova tentativa, sem isenção) e a situação de envio. */
export async function situacaoDosPagantes(
  d1: D1Database,
  opcoes: { contaId?: IdConta } = {},
): Promise<PaganteComSituacao[]> {
  const banco = entreContas(d1, MOTIVO)
  const pagantes = await banco
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(
        eq(contas.papel, 'cliente'),
        eq(contas.teste, false),
        isNull(contas.canceladaEm),
        isNull(contas.apagarEm),
        inArray(assinaturas.estado, ['ativa', 'em_tentativa']),
        ne(assinaturas.meio, 'isenta'),
        opcoes.contaId ? eq(contas.contaId, opcoes.contaId) : undefined,
      ),
    )
    .innerJoin(assinaturas, eq(assinaturas.contaId, contas.contaId))
  const ids = [...new Set(pagantes.map((p) => p.contaId))]
  if (ids.length === 0) return []

  const resultados: PaganteComSituacao[] = []
  for (let i = 0; i < ids.length; i += 90) {
    const parte = ids.slice(i, i + 90)
    const [pagos, vivas, conectou, envio, ativas, fila] = await Promise.all([
      banco
        .selecionarCampos(
          { contaId: pagamentos.contaId, primeiro: min(pagamentos.pagoEm) },
          pagamentos,
          and(
            inArray(pagamentos.contaId, parte),
            inArray(pagamentos.estado, ['pago', 'reembolsado']),
            isNotNull(pagamentos.pagoEm),
          ),
        )
        .groupBy(pagamentos.contaId),
      banco.selecionarCampos(
        { contaId: conexoes.contaId, estado: conexoes.estado },
        conexoes,
        and(inArray(conexoes.contaId, parte), isNull(conexoes.removidaEm)),
      ),
      banco
        .selecionarCampos(
          { contaId: conexoes.contaId, primeira: min(conexoes.conectadaEm) },
          conexoes,
          and(inArray(conexoes.contaId, parte), isNotNull(conexoes.conectadaEm)),
        )
        .groupBy(conexoes.contaId),
      banco.selecionarCampos(
        {
          contaId: estadosDeEnvioDosVendedores.contaId,
          pausado: estadosDeEnvioDosVendedores.pausado,
          ultimoEnvioEm: estadosDeEnvioDosVendedores.ultimoEnvioEm,
        },
        estadosDeEnvioDosVendedores,
        and(
          inArray(estadosDeEnvioDosVendedores.contaId, parte),
          // Até a V2 o painel mostra o vendedor principal (o único da conta).
          sql`${estadosDeEnvioDosVendedores.vendedorId} = ${estadosDeEnvioDosVendedores.contaId}`,
        ),
      ),
      banco
        .selecionarCampos(
          { contaId: campanhas.contaId, total: count() },
          campanhas,
          and(inArray(campanhas.contaId, parte), eq(campanhas.estado, 'ativa')),
        )
        .groupBy(campanhas.contaId),
      banco
        .selecionarCampos(
          { contaId: filaDeEnvio.contaId, total: count() },
          filaDeEnvio,
          and(
            inArray(filaDeEnvio.contaId, parte),
            eq(filaDeEnvio.tipo, 'abordagem'),
            eq(filaDeEnvio.estado, 'pendente'),
            eq(campanhas.estado, 'ativa'),
          ),
        )
        .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
        .groupBy(filaDeEnvio.contaId),
    ])
    const mapa = <T extends { contaId: string }>(linhas: T[]) =>
      new Map(linhas.map((linha) => [linha.contaId, linha]))
    const [mPagos, mVivas, mConectou, mEnvio, mAtivas, mFila] = [
      mapa(pagos),
      mapa(vivas),
      mapa(conectou),
      mapa(envio),
      mapa(ativas),
      mapa(fila),
    ]
    for (const contaId of parte) {
      const primeiro = Number(mPagos.get(contaId)?.primeiro)
      if (!Number.isFinite(primeiro)) continue
      const conectouEm = Number(mConectou.get(contaId)?.primeira)
      resultados.push({
        contaId,
        situacao: {
          primeiroPagoEm: primeiro,
          conexao: mVivas.get(contaId)?.estado ?? null,
          conectouEm: Number.isFinite(conectouEm) ? conectouEm : null,
          pausado: mEnvio.get(contaId)?.pausado ?? false,
          campanhasAtivas: mAtivas.get(contaId)?.total ?? 0,
          naFila: mFila.get(contaId)?.total ?? 0,
          ultimoEnvioEm: mEnvio.get(contaId)?.ultimoEnvioEm ?? null,
        },
      })
    }
  }
  return resultados
}

/** Pagantes que não estão enviando, com o motivo, do pagamento mais antigo ao mais novo. */
export async function pagantesSemEnvio(
  d1: D1Database,
  agora: Instante,
): Promise<PaganteSemEnvio[]> {
  const situacoes = await situacaoDosPagantes(d1)
  const parados = situacoes.flatMap(({ contaId, situacao }) => {
    const motivo = motivoSemEnvio(situacao, agora)
    return motivo ? [{ contaId, primeiroPagoEm: situacao.primeiroPagoEm, motivo }] : []
  })
  if (parados.length === 0) return []
  const pessoas = new Map<string, { nome: string | null; email: string | null }>()
  for (let i = 0; i < parados.length; i += 90) {
    const linhas = await global(d1).selecionarCampos(
      { id: usuarios.id, nome: usuarios.nome, email: usuarios.email },
      usuarios,
      inArray(
        usuarios.id,
        parados.slice(i, i + 90).map((p) => p.contaId),
      ),
    )
    for (const linha of linhas) pessoas.set(linha.id, linha)
  }
  return parados
    .map((p) => ({
      ...p,
      nome: pessoas.get(p.contaId)?.nome ?? '(sem nome)',
      email: pessoas.get(p.contaId)?.email ?? '',
    }))
    .sort((a, b) => a.primeiroPagoEm - b.primeiroPagoEm)
}
