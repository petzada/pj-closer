// Planos e preços da fase A (RF50, D22.1, D22.2): o único lugar com os valores do PJ Closer. Funções
// puras; quem cobra é o checkout (`shared/pagamento/checkout.ts`).
//
// Todos os recursos em todos os planos (D18.2): o plano muda só a capacidade (agentes e empresas
// abordadas por mês) e, na fase B, a franquia de minutos e o gerente de conta. Dinheiro em centavos.
//
// Os planos herdados do Garimpo (`essencial` e `completo`, em `./planos.ts`) ainda estão gravados no
// banco e lidos pelo resto do código. Trocar `PLANOS_DA_ASSINATURA` por `PLANOS_DA_FASE_A` mexe em
// contratos, esquema e repositórios (arquivos compartilhados): fica para uma issue `serial`.
import type { MeioDoCheckout, PedidoDeCheckout, PlanoDaFaseA } from '../contratos/checkout'
import { MEIOS_DO_CHECKOUT, PLANOS_DA_FASE_A } from '../contratos/checkout'

export { PLANOS_DA_FASE_A, type PlanoDaFaseA } from '../contratos/checkout'

export interface PlanoDaTabela {
  /** Nome na página de preço e no checkout. */
  nome: string
  /** Mensalidade de referência, em centavos. */
  precoCentavos: number
  /** Agentes incluídos. */
  agentes: number
  /** Empresas abordadas por mês, incluídas. */
  empresasPorMes: number
  /** Franquia de minutos de ligação por mês (fase B). */
  minutosPorMes: number
  /** Gerente de conta (fase B). */
  gerenteDeConta: boolean
}

/** A tabela do RF50, na ordem da página de preço. */
export const TABELA_DOS_PLANOS: Record<PlanoDaFaseA, PlanoDaTabela> = {
  inicial: {
    nome: 'Inicial',
    precoCentavos: 29_700,
    agentes: 1,
    empresasPorMes: 500,
    minutosPorMes: 0,
    gerenteDeConta: false,
  },
  crescimento: {
    nome: 'Crescimento',
    precoCentavos: 69_700,
    agentes: 2,
    empresasPorMes: 1_500,
    minutosPorMes: 300,
    gerenteDeConta: true,
  },
  escala: {
    nome: 'Escala',
    precoCentavos: 149_700,
    agentes: 5,
    empresasPorMes: 4_000,
    minutosPorMes: 1_000,
    gerenteDeConta: true,
  },
}

/** Agente além dos do plano: R$ 197 por mês cada (D22.2). */
export const PRECO_DO_AGENTE_ADICIONAL_CENTAVOS = 19_700
/** Pacote de +500 empresas abordadas por mês: R$ 97 por mês cada (D22.2). */
export const PRECO_DO_PACOTE_DE_EMPRESAS_CENTAVOS = 9_700
/** Empresas abordadas por mês que cada pacote acrescenta. */
export const EMPRESAS_POR_PACOTE = 500
/** Minuto de ligação além da franquia: R$ 0,90 (fase B, D23.2). */
export const PRECO_DO_MINUTO_EXTRA_CENTAVOS = 90
/** Add-on de e-mail: R$ 197 por mês por domínio com 3 caixas (fase B, D23.3). */
export const PRECO_DO_ADICIONAL_DE_EMAIL_CENTAVOS = 19_700
/** Desconto do plano anual opcional (fase B, D22.3), em pontos percentuais. */
export const DESCONTO_DO_ANUAL_PERCENTUAL = 20

/**
 * Teto técnico de cada extra num pedido: barra número absurdo vindo da tela (erro de digitação ou
 * pedido forjado). Não é regra de venda; quem precisar de mais fala com o suporte.
 */
export const TETO_DE_EXTRAS_POR_PEDIDO = 50

export interface ItemDaMensalidade {
  descricao: string
  quantidade: number
  unitarioCentavos: number
  totalCentavos: number
}

export interface Mensalidade {
  /** O plano primeiro, depois os extras pedidos (os de quantidade zero não entram). */
  itens: ItemDaMensalidade[]
  totalCentavos: number
}

function item(descricao: string, quantidade: number, unitarioCentavos: number): ItemDaMensalidade {
  return { descricao, quantidade, unitarioCentavos, totalCentavos: quantidade * unitarioCentavos }
}

/** O que o pedido cobra por mês: plano mais agentes adicionais mais pacotes de empresas. */
export function mensalidadeDoPedido(
  pedido: Pick<PedidoDeCheckout, 'plano' | 'agentesAdicionais' | 'pacotesDeEmpresasExtras'>,
): Mensalidade {
  const plano = TABELA_DOS_PLANOS[pedido.plano]
  const itens = [
    item(`Plano ${plano.nome}`, 1, plano.precoCentavos),
    item('Agente adicional', pedido.agentesAdicionais, PRECO_DO_AGENTE_ADICIONAL_CENTAVOS),
    item(
      `Pacote de +${EMPRESAS_POR_PACOTE} empresas abordadas`,
      pedido.pacotesDeEmpresasExtras,
      PRECO_DO_PACOTE_DE_EMPRESAS_CENTAVOS,
    ),
  ].filter((i) => i.quantidade > 0)
  return { itens, totalCentavos: itens.reduce((soma, i) => soma + i.totalCentavos, 0) }
}

export interface CapacidadeDoPedido {
  agentes: number
  empresasPorMes: number
}

/** A capacidade que o pedido compra: a do plano mais os extras. */
export function capacidadeDoPedido(
  pedido: Pick<PedidoDeCheckout, 'plano' | 'agentesAdicionais' | 'pacotesDeEmpresasExtras'>,
): CapacidadeDoPedido {
  const plano = TABELA_DOS_PLANOS[pedido.plano]
  return {
    agentes: plano.agentes + pedido.agentesAdicionais,
    empresasPorMes: plano.empresasPorMes + pedido.pacotesDeEmpresasExtras * EMPRESAS_POR_PACOTE,
  }
}

export type LeituraDoPedido = { ok: true; pedido: PedidoDeCheckout } | { ok: false; erro: string }

function quantidadeDeExtras(valor: unknown): number | null {
  if (valor === undefined || valor === null) return 0
  if (typeof valor !== 'number' || !Number.isInteger(valor)) return null
  return valor >= 0 && valor <= TETO_DE_EXTRAS_POR_PEDIDO ? valor : null
}

/**
 * Lê o pedido que vem da tela, sem confiar em nada: plano e meio da lista, extras inteiros de 0 ao
 * teto (ausentes valem 0). Valor nunca vem daqui: sai de `mensalidadeDoPedido`.
 */
export function lerPedidoDeCheckout(corpo: unknown): LeituraDoPedido {
  if (typeof corpo !== 'object' || corpo === null) return { ok: false, erro: 'Pedido inválido.' }
  const dados = corpo as Record<string, unknown>
  const plano = dados.plano
  if (typeof plano !== 'string' || !(PLANOS_DA_FASE_A as readonly string[]).includes(plano)) {
    return { ok: false, erro: 'Escolha um plano.' }
  }
  const meio = dados.meio
  if (typeof meio !== 'string' || !(MEIOS_DO_CHECKOUT as readonly string[]).includes(meio)) {
    return { ok: false, erro: 'Escolha cartão ou Pix.' }
  }
  const agentesAdicionais = quantidadeDeExtras(dados.agentesAdicionais)
  const pacotesDeEmpresasExtras = quantidadeDeExtras(dados.pacotesDeEmpresasExtras)
  if (agentesAdicionais === null || pacotesDeEmpresasExtras === null) {
    return {
      ok: false,
      erro: `Os extras vão de 0 a ${TETO_DE_EXTRAS_POR_PEDIDO}. Para mais, fale com o suporte.`,
    }
  }
  return {
    ok: true,
    pedido: {
      plano: plano as PlanoDaFaseA,
      meio: meio as MeioDoCheckout,
      agentesAdicionais,
      pacotesDeEmpresasExtras,
    },
  }
}
