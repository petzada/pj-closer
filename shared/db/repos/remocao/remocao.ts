// Pedidos da página pública de remoção (RF60). Tabela global (`global`): o pedido vem sem login e
// vale para todas as contas. Base da M0.3; o E10.2 completa a página, o bloqueio imediato
// (`bloqueios` e `cnpjs_suprimidos`) e a confirmação em até 48 horas.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq } from 'drizzle-orm'
import type { Instante } from '../../../contratos/tempo'
import { global, type Linha } from '../../dono'
import { pedidosDeRemocao } from '../../esquema'

export type PedidoDeRemocao = Linha<typeof pedidosDeRemocao>

export interface NovoPedidoDeRemocao {
  /** Só dígitos, com DDI. */
  telefone: string | null
  cnpj: string | null
  email: string | null
}

/**
 * Protocolo mostrado à pessoa: `R-` e 20 caracteres hexadecimais (80 bits aleatórios), para não
 * dar para adivinhar o protocolo de outra pessoa.
 */
export function novoProtocolo(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return `R-${[...bytes]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`
}

export function repositorioDeRemocao(d1: D1Database) {
  const escopo = global(d1)

  return {
    async registrar(novo: NovoPedidoDeRemocao, agora: Instante): Promise<PedidoDeRemocao> {
      if (!novo.telefone && !novo.cnpj) throw new Error('Informe o WhatsApp ou o CNPJ.')
      const [linha] = await escopo
        .inserir(pedidosDeRemocao, {
          ...novo,
          id: crypto.randomUUID(),
          protocolo: novoProtocolo(),
          recebidoEm: agora,
        })
        .returning()
      return linha
    },

    async doProtocolo(protocolo: string): Promise<PedidoDeRemocao | null> {
      return escopo.primeiro(pedidosDeRemocao, eq(pedidosDeRemocao.protocolo, protocolo))
    },

    /** Marca a confirmação enviada. `false` se já estava confirmado. */
    async confirmar(id: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          pedidosDeRemocao,
          { estado: 'confirmado', confirmadoEm: agora },
          and(eq(pedidosDeRemocao.id, id), eq(pedidosDeRemocao.estado, 'recebido'))!,
        )
        .returning({ id: pedidosDeRemocao.id })
      return linhas.length > 0
    },
  }
}
