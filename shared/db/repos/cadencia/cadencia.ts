// Passos da cadência de cada agente (RF19). Base da M0.3; o E4.5 completa as regras (abertura e
// até 2 retomadas em 7 a 10 dias). Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { asc, eq } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { CanalDaCadencia, TipoDePassoDaCadencia } from '../../../contratos/agentes'
import { daConta, type Linha } from '../../dono'
import { passosDaCadencia } from '../../esquema'
import { exigirDaConta } from '../referencias/referencias'

export type PassoDaCadencia = Linha<typeof passosDaCadencia>

export interface NovoPasso {
  canal: CanalDaCadencia
  tipo: TipoDePassoDaCadencia
  esperaDias: number
  texto: string | null
}

export function repositorioDeCadencia(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /** Os passos do agente, na ordem. */
    async doAgente(vendedorId: IdVendedor): Promise<PassoDaCadencia[]> {
      return escopo
        .selecionar(passosDaCadencia, eq(passosDaCadencia.vendedorId, vendedorId))
        .orderBy(asc(passosDaCadencia.ordem))
    },

    /** Troca a cadência inteira do agente, num lote só (a ordem sai da posição na lista). */
    async definir(vendedorId: IdVendedor, passos: NovoPasso[], agora: Instante): Promise<void> {
      await exigirDaConta(escopo, { vendedorId })
      const apagar = escopo.apagar(passosDaCadencia, eq(passosDaCadencia.vendedorId, vendedorId))
      if (passos.length === 0) {
        await apagar
        return
      }
      await escopo.lote([
        apagar,
        escopo.inserir(
          passosDaCadencia,
          passos.map((passo, i) => ({
            ...passo,
            id: crypto.randomUUID(),
            vendedorId,
            ordem: i + 1,
            criadoEm: agora,
            atualizadoEm: agora,
          })),
        ),
      ])
    },
  }
}
