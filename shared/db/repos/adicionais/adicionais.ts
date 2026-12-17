// Repositório das vagas de vendedor adicional e dos pagamentos delas (decisões, seção 16). Fala com
// o banco só por `daConta`. A cobrança (compra atômica com o teto, renovação, avisos dos provedores)
// é da V3; aqui fica a leitura que as outras partes precisam.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { ESTADOS_QUE_OCUPAM_VAGA, type IdVendedor } from '../../../contratos/vendedor'
import { ESTADOS_EM_VIGOR } from '../../../assinatura/adicional'
import { permissoesDaAssinatura } from '../../../assinatura/estados'
import { mesDaCota } from '../../../cotas/busca'
import { daConta, type Linha } from '../../dono'
import { adicionais, assinaturas, contas, pagamentosDeAdicionais } from '../../esquema'

export type Adicional = Linha<typeof adicionais>
export type PagamentoDeAdicional = Linha<typeof pagamentosDeAdicionais>

/**
 * Estados em que o vendedor adicional funciona agora: pago (ou liberado) e, durante a nova
 * tentativa da renovação, ainda enviando (seção 16, "Falha do adicional só pausa aquele vendedor").
 * Fora deles (pendente, vencido, encerrado) as campanhas do vendedor ficam em espera. A lista é das
 * regras da cobrança (`shared/assinatura/adicional.ts`), que decidem as transições.
 */
export { ESTADOS_EM_VIGOR }

/** O adicional está em vigor agora (ver `ESTADOS_EM_VIGOR`). */
export function adicionalEmVigor(adicional: Pick<Adicional, 'estado'>): boolean {
  return ESTADOS_EM_VIGOR.includes(adicional.estado)
}

/**
 * Período de um pagamento sem `periodo_ate` gravado: 30 dias a partir do pagamento (o ciclo do
 * adicional é mensal). Só uma reserva: a cobrança grava o período.
 */
const PERIODO_PRESUMIDO_MS = 30 * DIA_MS

/**
 * A conta sustenta uma vaga liberada pelo fundador agora? A vaga não tem cobrança própria e só vale
 * enquanto a conta tem acesso: assinatura que ainda libera ler e responder, isenção, fundador ou
 * trial vigente. Numa conta de trial vencido (ou sem assinatura), a vaga liberada não soma na cota
 * nem deixa o vendedor em vigor.
 */
export async function contaSustentaVagaLiberada(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<boolean> {
  const escopo = daConta(d1, contaId)
  const [conta, [assinatura]] = await Promise.all([
    escopo.primeiro(contas),
    escopo.selecionar(assinaturas).orderBy(desc(assinaturas.atualizadoEm)).limit(1),
  ])
  return permissoesDaAssinatura(
    assinatura ?? null,
    agora,
    conta?.papel ?? 'cliente',
    conta?.trialAte ?? null,
  ).podeLerEResponder
}

export function repositorioDeAdicionais(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    obter(adicionalId: string): Promise<Adicional | null> {
      return escopo.primeiro(adicionais, eq(adicionais.id, adicionalId))
    },

    /** A vaga do vendedor adicional, ou `null` (o principal não tem). */
    doVendedor(vendedorId: IdVendedor): Promise<Adicional | null> {
      return escopo.primeiro(adicionais, eq(adicionais.vendedorId, vendedorId))
    },

    /** Todas as vagas da conta, inclusive as encerradas, a mais antiga primeiro. */
    async listar(): Promise<Adicional[]> {
      return escopo.selecionar(adicionais).orderBy(asc(adicionais.criadoEm), asc(adicionais.id))
    },

    /** Quantas vagas ocupam o teto de adicionais agora (`ESTADOS_QUE_OCUPAM_VAGA`). */
    ocupandoVaga(): Promise<number> {
      return escopo.contar(adicionais, inArray(adicionais.estado, [...ESTADOS_QUE_OCUPAM_VAGA]))
    },

    /**
     * Quantos adicionais estiveram em vigor em algum momento do mês de calendário de Brasília que
     * contém `agora` (seção 16, "Cota de buscas única da conta"): cada um soma à cota da conta até
     * o fim do mês, mesmo que tenha vencido, sido cancelado ou reembolsado no meio dele.
     *
     * - Vaga paga: algum pagamento confirmado (pago, mesmo que reembolsado depois) antes do fim do
     *   mês cujo período termina depois do início dele.
     * - Vaga liberada pelo fundador: saiu de `pendente`, foi criada antes do fim do mês e não estava
     *   encerrada antes do início dele, numa conta que ainda tem acesso (`contaSustentaVagaLiberada`;
     *   o trial vencido não soma).
     */
    async emVigorNoMes(agora: Instante): Promise<number> {
      const { inicio, fim } = mesDaCota(agora)
      const fimDoPeriodo = sql`coalesce(${pagamentosDeAdicionais.periodoAte}, ${pagamentosDeAdicionais.pagoEm} + ${PERIODO_PRESUMIDO_MS})`
      const [pagas, liberadas] = await Promise.all([
        escopo
          .selecionarCampos(
            { adicionalId: pagamentosDeAdicionais.adicionalId },
            pagamentosDeAdicionais,
            and(
              isNotNull(pagamentosDeAdicionais.pagoEm),
              inArray(pagamentosDeAdicionais.estado, ['pago', 'reembolsado']),
              lt(pagamentosDeAdicionais.pagoEm, fim),
              gt(fimDoPeriodo, inicio),
            ),
          )
          .groupBy(pagamentosDeAdicionais.adicionalId),
        escopo.selecionarCampos(
          { id: adicionais.id },
          adicionais,
          and(
            eq(adicionais.origem, 'liberada'),
            ne(adicionais.estado, 'pendente'),
            lt(adicionais.criadoEm, fim),
            or(isNull(adicionais.encerradoEm), gt(adicionais.encerradoEm, inicio)),
          ),
        ),
      ])
      const contam =
        liberadas.length > 0 && (await contaSustentaVagaLiberada(d1, contaId, agora))
          ? liberadas
          : []
      return new Set([...pagas.map((p) => p.adicionalId), ...contam.map((l) => l.id)]).size
    },

    /** Pagamentos de uma vaga, o mais recente primeiro. */
    async pagamentos(adicionalId: string): Promise<PagamentoDeAdicional[]> {
      return escopo
        .selecionar(pagamentosDeAdicionais, eq(pagamentosDeAdicionais.adicionalId, adicionalId))
        .orderBy(desc(pagamentosDeAdicionais.criadoEm), desc(pagamentosDeAdicionais.id))
    },
  }
}
