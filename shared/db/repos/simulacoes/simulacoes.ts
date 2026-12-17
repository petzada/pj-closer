// Conversas simuladas do onboarding (RF65). Base da M0.3; o E2.4 completa a geração e o teto. Nada
// daqui é enviado. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { desc, eq } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { FalaSimulada } from '../../../contratos/onboarding'
import { daConta, type Linha } from '../../dono'
import { simulacoes } from '../../esquema'
import { exigirDaConta } from '../referencias/referencias'

export type Simulacao = Linha<typeof simulacoes>

export interface NovaSimulacao {
  vendedorId: IdVendedor
  cnpj: string | null
  nomeDaEmpresa: string
  falas: FalaSimulada[]
  variacao: number
}

export function repositorioDeSimulacoes(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    async gravar(nova: NovaSimulacao, agora: Instante): Promise<Simulacao> {
      await exigirDaConta(escopo, { vendedorId: nova.vendedorId })
      const [linha] = await escopo
        .inserir(simulacoes, { ...nova, id: crypto.randomUUID(), criadoEm: agora })
        .returning()
      return linha
    },

    /** A última simulação do agente, se houver. */
    async ultima(vendedorId: IdVendedor): Promise<Simulacao | null> {
      const [linha] = await escopo
        .selecionar(simulacoes, eq(simulacoes.vendedorId, vendedorId))
        .orderBy(desc(simulacoes.criadoEm))
        .limit(1)
      return linha ?? null
    },
  }
}
