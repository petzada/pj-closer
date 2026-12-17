// Regras puras da /assinar da fase A (`design/telas/assinar.html`, quadros 01 a 08): o pedido que
// abre marcado, o resumo e o total, o que cada resposta das rotas do checkout faz com a tela e as
// datas. Valor nenhum sai daqui para o servidor: ele recalcula pela tabela
// (`mensalidadeDoPedido`); aqui é só para mostrar.
import {
  EMPRESAS_POR_PACOTE,
  PRECO_DO_AGENTE_ADICIONAL_CENTAVOS,
  PRECO_DO_PACOTE_DE_EMPRESAS_CENTAVOS,
  TABELA_DOS_PLANOS,
  capacidadeDoPedido,
  mensalidadeDoPedido,
} from '@shared/assinatura/planos-da-fase-a'
import type { PedidoDeCheckout, PlanoDaFaseA } from '@shared/contratos/checkout'
import { PLANOS_DA_FASE_A } from '@shared/contratos/checkout'

/** O que a pessoa escolhe no quadro 01 (o meio vem depois, no pagamento). */
export type EscolhaDoPlano = Omit<PedidoDeCheckout, 'meio'>

/** De onde veio o pedido marcado ao abrir. */
export interface PedidoMarcado {
  escolha: EscolhaDoPlano
  /** O plano da assinatura que a conta já pagou: mostra o selo "seu último plano". */
  ultimoPlano: PlanoDaFaseA | null
}

const PADRAO: EscolhaDoPlano = {
  plano: 'inicial',
  agentesAdicionais: 0,
  pacotesDeEmpresasExtras: 0,
}

function extra(valor: number | null | undefined): number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor > 0 ? valor : 0
}

function ehPlano(valor: unknown): valor is PlanoDaFaseA {
  return typeof valor === 'string' && (PLANOS_DA_FASE_A as readonly string[]).includes(valor)
}

/**
 * O pedido que abre marcado. Quem volta ou renova (assinatura já paga alguma vez) vê o último plano
 * e os extras dele, com o selo. Sem isso, o último pedido aberto no checkout (a pessoa saiu no meio
 * e voltou). Sem nada, o Inicial sem extras.
 */
export function pedidoMarcado(dados: {
  assinaturaPaga: {
    plano: string
    agentesAdicionais: number
    pacotesDeEmpresasExtras: number
  } | null
  ultimoPedido: EscolhaDoPlano | null
}): PedidoMarcado {
  const paga = dados.assinaturaPaga
  if (paga && ehPlano(paga.plano)) {
    return {
      escolha: {
        plano: paga.plano,
        agentesAdicionais: extra(paga.agentesAdicionais),
        pacotesDeEmpresasExtras: extra(paga.pacotesDeEmpresasExtras),
      },
      ultimoPlano: paga.plano,
    }
  }
  if (dados.ultimoPedido && ehPlano(dados.ultimoPedido.plano)) {
    return {
      escolha: {
        plano: dados.ultimoPedido.plano,
        agentesAdicionais: extra(dados.ultimoPedido.agentesAdicionais),
        pacotesDeEmpresasExtras: extra(dados.ultimoPedido.pacotesDeEmpresasExtras),
      },
      ultimoPlano: null,
    }
  }
  return { escolha: PADRAO, ultimoPlano: null }
}

/** "R$ 894", "R$ 1.497", "R$ 97,50": centavos só quando há. */
export function reais(centavos: number): string {
  const inteiro = Math.floor(centavos / 100).toLocaleString('pt-BR')
  const resto = centavos % 100
  return resto === 0 ? `R$ ${inteiro}` : `R$ ${inteiro},${String(resto).padStart(2, '0')}`
}

function plural(n: number, um: string, varios: string): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`
}

/** "1 agente · 500 empresas por mês" (a linha de cada plano e a do total). */
export function capacidadeEmTexto(escolha: EscolhaDoPlano): string {
  const { agentes, empresasPorMes } = capacidadeDoPedido(escolha)
  return `${plural(agentes, 'agente', 'agentes')} · ${empresasPorMes.toLocaleString('pt-BR')} empresas por mês`
}

/** A linha de um plano no quadro 01, sem extras. */
export function capacidadeDoPlano(plano: PlanoDaFaseA): string {
  return capacidadeEmTexto({ plano, agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 })
}

export function precoDoPlano(plano: PlanoDaFaseA): string {
  return reais(TABELA_DOS_PLANOS[plano].precoCentavos)
}

export interface LinhaDoResumo {
  texto: string
  valor: string
}

/** O resumo dos quadros 02, 03 e 07: o plano, cada extra pedido e o total por mês. */
export function resumoDoPedido(escolha: EscolhaDoPlano): {
  linhas: LinhaDoResumo[]
  totalCentavos: number
} {
  const { totalCentavos } = mensalidadeDoPedido(escolha)
  const linhas: LinhaDoResumo[] = [
    {
      texto: `Plano ${TABELA_DOS_PLANOS[escolha.plano].nome}`,
      valor: precoDoPlano(escolha.plano),
    },
  ]
  if (escolha.agentesAdicionais > 0) {
    linhas.push({
      texto: plural(escolha.agentesAdicionais, 'agente adicional', 'agentes adicionais'),
      valor: reais(escolha.agentesAdicionais * PRECO_DO_AGENTE_ADICIONAL_CENTAVOS),
    })
  }
  if (escolha.pacotesDeEmpresasExtras > 0) {
    linhas.push({
      texto: `+${(escolha.pacotesDeEmpresasExtras * EMPRESAS_POR_PACOTE).toLocaleString('pt-BR')} empresas abordadas`,
      valor: reais(escolha.pacotesDeEmpresasExtras * PRECO_DO_PACOTE_DE_EMPRESAS_CENTAVOS),
    })
  }
  return { linhas, totalCentavos }
}

/** O plano no quadro 05: "Crescimento + 1 agente adicional". */
export function planoEmTexto(escolha: EscolhaDoPlano): string {
  const partes = [TABELA_DOS_PLANOS[escolha.plano].nome]
  if (escolha.agentesAdicionais > 0) {
    partes.push(plural(escolha.agentesAdicionais, 'agente adicional', 'agentes adicionais'))
  }
  if (escolha.pacotesDeEmpresasExtras > 0) {
    partes.push(
      `${(escolha.pacotesDeEmpresasExtras * EMPRESAS_POR_PACOTE).toLocaleString('pt-BR')} empresas extras`,
    )
  }
  return partes.join(' + ')
}

const FUSO = 'America/Sao_Paulo'

/** "17/01/2027", no horário de Brasília. */
export function dataCurta(instante: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(instante)
}

/** O dia do mês da cobrança do Pix Automático (a Woovi cobra no dia da autorização, em UTC). */
export function diaDaCobranca(instante: number): number {
  return new Date(instante).getUTCDate()
}

/** CNPJ só com dígitos para "00.000.000/0001-00". */
export function cnpjFormatado(cnpj: string): string {
  const d = cnpj.replace(/\D/g, '')
  if (d.length !== 14) return cnpj
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

/** Teto de cada extra na tela: o mesmo do servidor (`TETO_DE_EXTRAS_POR_PEDIDO`). */
export { TETO_DE_EXTRAS_POR_PEDIDO } from '@shared/assinatura/planos-da-fase-a'

/** De quanto em quanto tempo a tela consulta a situação enquanto espera. */
export const INTERVALO_DA_CONSULTA_MS = 5_000

/** O recado de erro do quadro 07 (o mesmo desenho para o cartão recusado e o Pix vencido). */
export type Recado =
  { tipo: 'cartao_recusado' } | { tipo: 'pix_vencido' } | { tipo: 'mensagem'; texto: string }

/** Resposta de `POST /api/pagamento/checkout/cartao` (o `resultado`). */
export type ResultadoDoCartao =
  'paga' | 'ja_paga' | 'recusada' | 'confirmando' | 'em_andamento' | 'em_analise' | 'encerrado'

/** Para onde a tela vai depois da resposta da cobrança no cartão. */
export function depoisDoCartao(
  resultado: ResultadoDoCartao,
): { ir: 'pago' } | { ir: 'confirmando' } | { ir: 'pagamento'; recado: Recado } {
  switch (resultado) {
    case 'paga':
    case 'ja_paga':
      return { ir: 'pago' }
    case 'recusada':
      return { ir: 'pagamento', recado: { tipo: 'cartao_recusado' } }
    case 'encerrado':
      return {
        ir: 'pagamento',
        recado: {
          tipo: 'mensagem',
          texto: 'O pagamento expirou antes de terminar. Nada foi cobrado. Tente de novo.',
        },
      }
    case 'confirmando':
    case 'em_andamento':
    case 'em_analise':
      return { ir: 'confirmando' }
  }
}
