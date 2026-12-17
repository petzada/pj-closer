// Passos da tela `/assinar` de uma conta (`passos_do_pagamento`): onde quem não pagou parou. Só fala
// com o banco por `daConta`. Quem grava é a rota `POST /api/assinatura/passo`, chamada pela tela.
import type { D1Database } from '@cloudflare/workers-types'
import { asc, sql } from 'drizzle-orm'
import { PASSOS_DO_PAGAMENTO, type PassoDoPagamento } from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import { mascarar } from '../../../sentry/opcoes'
import { daConta, type Linha } from '../../dono'
import { passosDoPagamento } from '../../esquema'

export type PassoRegistrado = Linha<typeof passosDoPagamento>

/** Tamanho máximo do detalhe guardado (motivo curto, nunca dado da pessoa). */
export const CORTE_DO_DETALHE = 120

export function ehPassoDoPagamento(valor: unknown): valor is PassoDoPagamento {
  return typeof valor === 'string' && (PASSOS_DO_PAGAMENTO as readonly string[]).includes(valor)
}

/** Limpa o detalhe: sem e-mail, telefone ou consulta de URL, e curto. Vazio vira `null`. */
export function detalheLimpo(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  const limpo = mascarar(valor.trim()).slice(0, CORTE_DO_DETALHE).trim()
  return limpo || null
}

export function repositorioDePassos(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  return {
    /**
     * Marca o passo: cria a linha na primeira vez e soma uma vez nas seguintes. O detalhe novo
     * substitui o anterior; sem detalhe, o anterior fica.
     */
    async marcar(passo: PassoDoPagamento, agora: number, detalhe: string | null = null) {
      await escopo
        .inserir(passosDoPagamento, {
          id: crypto.randomUUID(),
          passo,
          vezes: 1,
          detalhe,
          primeiraEm: agora,
          ultimaEm: agora,
        })
        .onConflictDoUpdate({
          target: [passosDoPagamento.contaId, passosDoPagamento.passo],
          set: {
            vezes: sql`${passosDoPagamento.vezes} + 1` as unknown as number,
            ultimaEm: agora,
            detalhe:
              sql`coalesce(excluded.detalhe, ${passosDoPagamento.detalhe})` as unknown as string,
          },
        })
    },

    /** Os passos da conta, do primeiro ao último a acontecer. */
    async listar(): Promise<PassoRegistrado[]> {
      return escopo
        .selecionar(passosDoPagamento)
        .orderBy(asc(passosDoPagamento.primeiraEm), asc(passosDoPagamento.passo))
    },
  }
}
