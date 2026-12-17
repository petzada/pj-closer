// O que os tratadores das rotas do onboarding e do número usam do mundo de fora. As rotas montam
// isto a partir da sessão (`dependenciasDaSessao`); os testes passam provedor e modelo simulados.
import type { D1Database } from '@cloudflare/workers-types'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { criarModelo } from '@shared/agente/modelos'
import type { IdConta } from '@shared/contratos/conta'
import type { ModeloDeIA } from '@shared/contratos/ia'
import type { IdVendedor } from '@shared/contratos/vendedor'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'
import { modeloMedido } from '@shared/db/repos/uso/uso'
import { provedorDoAmbiente, urlDeAvisos } from '@shared/whatsapp'
import type { Sessao } from '@/lib/sessao'
import { vendedorDoPedido } from '@/lib/vendedor-atual'

export interface Dependencias {
  d1: D1Database
  /** Sempre da sessão, nunca do pedido. */
  contaId: IdConta
  /**
   * O vendedor das rotas do número (seção 16), JÁ conferido contra a conta da sessão
   * (`src/lib/vendedor-atual.ts`). Ausente: o principal.
   */
  vendedorId?: IdVendedor
  agora: number
  /**
   * Nome do login (sessão), de onde sai como o vendedor se apresenta no começo em conversa
   * (`nomeDeApresentacaoPadrao`). Ausente nos testes que não usam.
   */
  nomeDoLogin?: string
  /** Provedor de WhatsApp. Só é criado quando a rota precisa dele. */
  provedor(): ProvedorWhatsApp
  /** Modelo de IA. Lança erro se a chave não estiver configurada. */
  modelo(): ModeloDeIA
  /** Endereço do motor que recebe os avisos do provedor. Contém segredo: nunca vai para o cliente. */
  urlDeAvisos(): string
  /**
   * Banco da Receita (`RECEITA`), só leitura, para a prévia das empresas recém-abertas (RF5).
   * Ausente nos testes que não usam a Receita.
   */
  receita?: D1Database
  /** `GOOGLE_MAPS_API_KEY`, para a busca curta da prévia. Fica só no servidor. */
  chaveDoMaps: string | undefined
  /** Injetável nos testes. Padrão: o `fetch` global. */
  fetch?: typeof fetch
  /**
   * Pede ao Worker que não encerre enquanto `trabalho` não terminar, mesmo que o cliente feche a
   * aba ou recarregue no meio do pedido (`waitUntil` do contexto de execução). A promessa
   * entregue não pode rejeitar. Ausente nos testes: lá ninguém cancela o pedido.
   */
  manterVivo?(trabalho: Promise<unknown>): void
}

export function dependenciasDaSessao({ contaId, ambiente, usuario }: Sessao): Dependencias {
  return {
    d1: ambiente.DB,
    contaId,
    agora: Date.now(),
    nomeDoLogin: usuario.nome,
    provedor: () => provedorDoAmbiente(ambiente),
    // O uso da IA fica gravado na conta (custo real por cliente); falha ao gravar não derruba nada.
    modelo: () => modeloMedido(criarModelo(ambiente), ambiente.DB, contaId),
    urlDeAvisos: () => urlDeAvisos(ambiente.MOTOR_URL, ambiente.WHATSMIAU_WEBHOOK_SECRET),
    receita: ambiente.RECEITA,
    chaveDoMaps: ambiente.GOOGLE_MAPS_API_KEY,
    manterVivo: (trabalho) => getCloudflareContext().ctx.waitUntil(trabalho),
  }
}

/**
 * As dependências com o vendedor escolhido no pedido (`?vendedor=` ou o cookie do seletor),
 * conferido contra a conta da sessão; inválido vira o principal.
 */
export async function dependenciasDoVendedor(
  requisicao: Request,
  sessao: Sessao,
): Promise<Dependencias> {
  const vendedor = await vendedorDoPedido(requisicao, sessao.ambiente.DB, sessao.contaId)
  return { ...dependenciasDaSessao(sessao), vendedorId: vendedor.id }
}
