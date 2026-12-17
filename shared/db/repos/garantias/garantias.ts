// Garantia do 1º mês (RF54, RF76): uma por conta. Base da M0.3; o E9.3 completa as condições e a
// lista do dono, e o E8.2 mostra o progresso. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import type { CondicoesDaGarantia, EstadoDaGarantia } from '../../../contratos/garantia'
import { daConta, type AlteracaoDaConta, type Linha } from '../../dono'
import { garantias } from '../../esquema'

export type Garantia = Linha<typeof garantias>

/** O pedido de devolução vale até 7 dias depois do fim do 1º mês (D22.4). */
export const PRAZO_DO_PEDIDO_DA_GARANTIA_MS = 7 * DIA_MS

export interface AberturaDaGarantia {
  assinaturaId: string | null
  pagamentoId: string | null
  inicioEm: Instante
  fimEm: Instante
}

export function repositorioDeGarantias(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    async obter(): Promise<Garantia | null> {
      return escopo.primeiro(garantias)
    },

    /** Abre a garantia da conta. Uma só: se já existe, devolve a que existe. */
    async abrir(abertura: AberturaDaGarantia, agora: Instante): Promise<Garantia> {
      await escopo
        .inserir(garantias, {
          ...abertura,
          id: crypto.randomUUID(),
          pedirAte: abertura.fimEm + PRAZO_DO_PEDIDO_DA_GARANTIA_MS,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      return (await escopo.primeiro(garantias))!
    },

    /** Regrava o retrato das condições, as reuniões boas e o estado. */
    async atualizar(
      mudanca: {
        condicoes?: CondicoesDaGarantia
        reunioesBoas?: number
        estado?: EstadoDaGarantia
      } & Pick<AlteracaoDaConta<typeof garantias>, 'pedidaEm'>,
      agora: Instante,
    ): Promise<boolean> {
      const linhas = await escopo
        .atualizar(garantias, { ...mudanca, atualizadoEm: agora })
        .returning({ id: garantias.id })
      return linhas.length > 0
    },
  }
}
