// Regras puras do vendedor adicional (decisões, seção 16, "Preço e cobrança" e "Lançamento"). Sem
// banco e sem provedor: recebem o adicional e o relógio e devolvem o adicional novo. O repositório
// (`shared/db/repos/adicionais/cobranca.ts`) grava; os provedores (cartão e Pix) só informam fatos.
//
// A cobrança do adicional é isolada da assinatura: preço fixo de R$ 37 (nunca o teto do preço
// vigente, o preço de quem volta, promoção, presente de indicação, recuperação, Black Friday nem
// mês grátis), ciclo próprio no dia da compra e pagamentos próprios (`pagamentos_de_adicionais`).
//
// Estados (`ESTADOS_DO_ADICIONAL`):
// - `pendente`: compra aberta, 24 h para pagar (`novaTentativaEm` guarda o fim do prazo). Já ocupa
//   vaga no teto (`MAXIMO_DE_ADICIONAIS`).
// - `ativo`: período pago em dia (ou vaga liberada pelo fundador, sem período).
// - `em_tentativa`: o período acabou sem a confirmação da cobrança. No cartão, nova tentativa em um
//   dia; no Pix Automático, a Woovi tenta por até 7 dias e o adicional fica aqui até o fim do
//   período mais 8 dias (a mesma tolerância da assinatura). O vendedor continua enviando.
// - `vencido`: 3 dias para ler e responder; no dia 7 depois do vencimento ele encerra (a instância
//   sai e o vendedor é apagado, seção 16, regra 3). Até lá a pessoa pode pagar de novo (cartão ou
//   Pix Automático): a MESMA vaga e o MESMO vendedor voltam, com ciclo novo a partir do pagamento.
//   Pagamento depois disso (`encerrado`) pede compra nova.
// - `encerrado`: fim. A linha fica como histórico.
// O cancelamento é uma marca (`canceladoEm`): o adicional cancelado segue até o fim do período pago
// e então encerra (sem os 3 dias de leitura do vencimento, seção 16, regra 6).
import type { MeioDePagamento } from '../contratos/assinatura'
import { DIA_MS, type Instante } from '../contratos/tempo'
import {
  MAXIMO_DE_ADICIONAIS,
  PRECO_DO_ADICIONAL_CENTAVOS,
  type EstadoDoAdicional,
  type OrigemDoAdicional,
} from '../contratos/vendedor'
import {
  LEITURA_DEPOIS_DO_VENCIMENTO_MS,
  MARGEM_DA_NOVA_TENTATIVA_MS,
  NOVA_TENTATIVA_MS,
  TOLERANCIA_DO_PIX_AUTOMATICO_MS,
  somarUmMes,
} from './plano'

export { MAXIMO_DE_ADICIONAIS, PRECO_DO_ADICIONAL_CENTAVOS }

// ---------------------------------------------------------------------------------------------
// Chave de lançamento
// ---------------------------------------------------------------------------------------------

/** Chave em `configuracoes` que liga a venda do vendedor adicional. */
export const CHAVE_DOS_VENDEDORES_ADICIONAIS = 'vendedores_adicionais'

export const MODOS_DOS_VENDEDORES_ADICIONAIS = ['desligado', 'cartao', 'cartao_e_pix'] as const
/**
 * `desligado` (o padrão): nada vende o adicional e as rotas de compra não existem para o usuário.
 * `cartao`: compra só no cartão. `cartao_e_pix`: também no Pix Automático (depois da V0).
 */
export type ModoDosVendedoresAdicionais = (typeof MODOS_DOS_VENDEDORES_ADICIONAIS)[number]

/** Lê o valor gravado. Sem linha ou com valor desconhecido: `desligado` (falha fechada). */
export function lerModoDosVendedoresAdicionais(
  valor: string | null | undefined,
): ModoDosVendedoresAdicionais {
  return (MODOS_DOS_VENDEDORES_ADICIONAIS as readonly string[]).includes(valor ?? '')
    ? (valor as ModoDosVendedoresAdicionais)
    : 'desligado'
}

/** A compra por este meio está liberada pela chave? */
export function meioLiberadoParaAdicional(
  modo: ModoDosVendedoresAdicionais,
  meio: 'cartao' | 'pix_automatico',
): boolean {
  if (modo === 'desligado') return false
  return meio === 'cartao' || modo === 'cartao_e_pix'
}

// ---------------------------------------------------------------------------------------------
// Prazos
// ---------------------------------------------------------------------------------------------

/**
 * Seção 16, regra 3: o adicional vencido encerra 7 dias depois do vencimento, e só então a instância
 * sai e o vendedor é apagado. Nos 3 primeiros dias (`LEITURA_DEPOIS_DO_VENCIMENTO_MS`) a pessoa lê e
 * responde; nos 7, pode pagar de novo e reativar o mesmo vendedor.
 */
export const FIM_DO_ADICIONAL_VENCIDO_MS = 7 * DIA_MS

/** Até quando o vencido lê e responde (dia 3) e até quando volta se for pago (dia 7). */
export function prazosDoVencido(
  a: Pick<DadosDoAdicional, 'vencidoEm' | 'periodoAte'>,
  agora: Instante,
): { leituraAte: Instante; reativarAte: Instante } {
  const vencidoEm = a.vencidoEm ?? a.periodoAte ?? agora
  return {
    leituraAte: vencidoEm + LEITURA_DEPOIS_DO_VENCIMENTO_MS,
    reativarAte: vencidoEm + FIM_DO_ADICIONAL_VENCIDO_MS,
  }
}

/** A compra aberta (`pendente`) espera o pagamento por 24 horas. */
export const VALIDADE_DA_COMPRA_DO_ADICIONAL_MS = DIA_MS
/** No máximo 3 tentativas de compra no cartão por conta em 24 horas (seção 16). */
export const TETO_DE_COMPRAS_DO_ADICIONAL_NO_CARTAO = 3
export const JANELA_DAS_COMPRAS_DO_ADICIONAL_MS = DIA_MS

// ---------------------------------------------------------------------------------------------
// Quem pode comprar
// ---------------------------------------------------------------------------------------------

export type MotivoDaCompraRecusada =
  /** Nunca assinou (ou só tem reserva sem pagamento). Trial não compra. */
  | 'sem_assinatura'
  /** Só trial dado pelo fundador: vaga sem cobrança é só pelo painel. */
  | 'trial'
  /** A assinatura não está em dia (nova tentativa, vencida ou encerrada). */
  | 'assinatura_fora_do_dia'
  /** Cancelamento pedido: a assinatura não renova, e ninguém fica só com o adicional. */
  | 'cancelamento_pedido'
  /** Já tem 2 adicionais (contando a compra aberta). */
  | 'teto'
  /**
   * Conta do fundador: não tem assinatura paga, então a renovação sairia `sem_assinatura`. Ele usa a
   * vaga liberada pelo painel (`liberar_vendedor`).
   */
  | 'fundador'

export interface ContaParaAdicional {
  papel: 'cliente' | 'fundador'
  /** Situação da assinatura (`resumo`), com `isenta` para a conta isenta ou do fundador. */
  situacao: string
  /** A assinatura já teve o primeiro pagamento. */
  iniciada: boolean
  canceladaEm: Instante | null
  trialVigente: boolean
  /** Vagas ocupadas agora (`ESTADOS_QUE_OCUPAM_VAGA`). */
  ocupandoVaga: number
}

/**
 * A conta pode comprar um vendedor adicional agora? Assinatura ativa e paga, sem cancelamento
 * pedido (cartão ou Pix), ou conta isenta (que paga o adicional). Conta só com trial não compra, e a
 * do fundador também não: vaga sem cobrança é só pelo painel.
 * O teto é conferido de novo, atômico, no insert da compra (`comprar`).
 */
export function motivoParaNaoComprar(conta: ContaParaAdicional): MotivoDaCompraRecusada | null {
  if (conta.ocupandoVaga >= MAXIMO_DE_ADICIONAIS) return 'teto'
  if (conta.papel === 'fundador') return 'fundador'
  if (conta.situacao === 'isenta') return null
  if (conta.situacao === 'sem_assinatura' || conta.situacao === 'aguardando_pagamento') {
    return conta.trialVigente ? 'trial' : 'sem_assinatura'
  }
  if (conta.situacao !== 'ativa' || !conta.iniciada) return 'assinatura_fora_do_dia'
  if (conta.canceladaEm !== null) return 'cancelamento_pedido'
  return null
}

// ---------------------------------------------------------------------------------------------
// Máquina de estados
// ---------------------------------------------------------------------------------------------

/** O que as regras leem de um adicional. A linha da tabela `adicionais` serve como está. */
export interface DadosDoAdicional {
  origem: OrigemDoAdicional
  estado: EstadoDoAdicional
  canceladoEm: Instante | null
  meio: MeioDePagamento | null
  periodoAte: Instante | null
  proximaCobrancaEm: Instante | null
  novaTentativaEm: Instante | null
  vencidoEm: Instante | null
  encerradoEm: Instante | null
  /** Recorrência do Pix (ou cópia do cartão). Só a tolerância do Pix lê. */
  idNoProvedor: string | null
}

export type AvisoDoAdicional =
  | 'cobranca_falhou' // falhou; nova tentativa em um dia
  | 'vencido' // vendedor parado; 3 dias para ler e responder
  | 'encerrado' // fim (vencimento, cancelamento no fim do período ou estorno)
  | 'compra_expirada' // abriu a compra e não pagou em 24 h

export interface MudancaDoAdicional {
  adicional: DadosDoAdicional
  mudou: boolean
  avisos: AvisoDoAdicional[]
}

function igual(a: DadosDoAdicional, b: DadosDoAdicional): boolean {
  return (Object.keys(b) as (keyof DadosDoAdicional)[]).every((campo) => a[campo] === b[campo])
}

function mudanca(
  antes: DadosDoAdicional,
  depois: DadosDoAdicional,
  avisos: AvisoDoAdicional[] = [],
): MudancaDoAdicional {
  const mudou = !igual(antes, depois)
  return { adicional: depois, mudou, avisos: mudou ? avisos : [] }
}

/** Pix Automático com a recorrência vinculada e sem cancelamento: a Woovi tenta por 7 dias. */
export function adicionalToleraAtrasoDoPix(a: DadosDoAdicional): boolean {
  return (
    a.meio === 'pix_automatico' &&
    Boolean(a.idNoProvedor) &&
    a.canceladoEm === null &&
    a.periodoAte !== null
  )
}

/**
 * Aplica os prazos vencidos até `agora`, em ordem. Idempotente. A vaga liberada pelo fundador não
 * tem período e não vence.
 */
export function avancarAdicional(antes: DadosDoAdicional, agora: Instante): MudancaDoAdicional {
  let a = antes
  const avisos: AvisoDoAdicional[] = []
  for (let passo = 0; passo < 5; passo++) {
    if (a.estado === 'pendente') {
      if (a.novaTentativaEm === null || a.novaTentativaEm > agora) break
      a = { ...a, estado: 'encerrado', encerradoEm: a.novaTentativaEm, novaTentativaEm: null }
      avisos.push('compra_expirada')
    } else if (a.estado === 'ativo') {
      if (a.periodoAte === null || a.periodoAte > agora) break
      if (a.canceladoEm !== null) {
        // Cancelado: funciona até o fim do período pago e encerra (seção 16, regra 6).
        a = { ...a, estado: 'encerrado', encerradoEm: a.periodoAte, proximaCobrancaEm: null }
        avisos.push('encerrado')
      } else {
        const espera = adicionalToleraAtrasoDoPix(a)
          ? TOLERANCIA_DO_PIX_AUTOMATICO_MS
          : NOVA_TENTATIVA_MS
        a = { ...a, estado: 'em_tentativa', novaTentativaEm: a.periodoAte + espera }
      }
    } else if (a.estado === 'em_tentativa') {
      const limite = adicionalToleraAtrasoDoPix(a)
        ? a.periodoAte! + TOLERANCIA_DO_PIX_AUTOMATICO_MS
        : (a.novaTentativaEm ?? a.periodoAte ?? agora) + MARGEM_DA_NOVA_TENTATIVA_MS
      if (limite > agora) break
      a = {
        ...a,
        estado: 'vencido',
        vencidoEm: limite,
        novaTentativaEm: null,
        proximaCobrancaEm: null,
      }
      avisos.push('vencido')
    } else if (a.estado === 'vencido') {
      const vencidoEm = a.vencidoEm ?? a.periodoAte ?? agora
      const fim = vencidoEm + FIM_DO_ADICIONAL_VENCIDO_MS
      if (fim > agora) break
      a = { ...a, estado: 'encerrado', vencidoEm, encerradoEm: fim, proximaCobrancaEm: null }
      avisos.push('encerrado')
    } else {
      break
    }
  }
  return mudanca(antes, a, avisos)
}

/**
 * Período que um pagamento do adicional cobre: a renovação em dia (ou na nova tentativa) emenda no
 * período anterior, mantendo o dia da compra; a primeira compra começa no pagamento. Sem valor
 * proporcional.
 */
export function periodoDoPagamentoDoAdicional(
  a: DadosDoAdicional,
  pagoEm: Instante,
): { periodoDe: Instante; periodoAte: Instante } {
  const emDia = a.periodoAte !== null && (a.estado === 'ativo' || a.estado === 'em_tentativa')
  const periodoDe = emDia ? a.periodoAte! : pagoEm
  return { periodoDe, periodoAte: somarUmMes(periodoDe) }
}

export type ResultadoDoPagamentoDoAdicional =
  | ({ resultado: 'aplicado' | 'repetido' } & MudancaDoAdicional)
  /**
   * Encerrado, ou vencido sem poder voltar (assinatura fora do dia, vendedor já encerrado): o
   * dinheiro volta à mão.
   */
  | { resultado: 'sem_vaga'; adicional: DadosDoAdicional; mudou: false; avisos: [] }

/**
 * Pagamento confirmado cobrindo até `periodoAte`. Idempotente pelo período.
 *
 * Vencido com `podeReativar` (quem chama conferiu a assinatura em dia e o vendedor vivo): a mesma
 * vaga volta a `ativo`, com o ciclo novo do pagamento (`periodoDoPagamentoDoAdicional` já começa no
 * dia do pagamento) e sem a marca de cancelamento (a pessoa pagou de novo). Sem ele, `sem_vaga`.
 */
export function confirmarPagamentoDoAdicional(
  antes: DadosDoAdicional,
  fato: { periodoAte: Instante; agora: Instante; podeReativar?: boolean },
): ResultadoDoPagamentoDoAdicional {
  const atual = avancarAdicional(antes, fato.agora).adicional
  if (atual.periodoAte !== null && fato.periodoAte <= atual.periodoAte) {
    return { resultado: 'repetido', adicional: antes, mudou: false, avisos: [] }
  }
  const reativa = atual.estado === 'vencido' && fato.podeReativar === true
  if ((atual.estado === 'vencido' && !reativa) || atual.estado === 'encerrado') {
    return { resultado: 'sem_vaga', adicional: antes, mudou: false, avisos: [] }
  }
  const canceladoEm = reativa ? null : atual.canceladoEm
  const depois: DadosDoAdicional = {
    ...atual,
    estado: 'ativo',
    canceladoEm,
    periodoAte: fato.periodoAte,
    proximaCobrancaEm: canceladoEm === null ? fato.periodoAte : null,
    novaTentativaEm: null,
    vencidoEm: null,
    encerradoEm: null,
  }
  return {
    resultado: 'aplicado',
    ...mudanca(antes, avancarAdicional(depois, fato.agora).adicional),
  }
}

/**
 * O que a pessoa pode pagar agora num adicional pago (prancha 07): `reativar` o vencido (até o dia 7
 * depois do vencimento) ou `tentar_de_novo` a cobrança recusada no cartão. `null`: nada a pagar.
 */
export function pagamentoPossivelDoAdicional(
  a: DadosDoAdicional,
  agora: Instante,
): 'reativar' | 'tentar_de_novo' | null {
  if (a.origem !== 'paga') return null
  const atual = avancarAdicional(a, agora).adicional
  if (atual.estado === 'vencido') return 'reativar'
  if (atual.estado === 'em_tentativa' && atual.meio === 'cartao' && atual.canceladoEm === null)
    return 'tentar_de_novo'
  return null
}

/**
 * Cobrança feita pela pessoa na tela (tentar de novo agora, ou pagar o vencido) que o cartão
 * recusou: não conta como a nova tentativa automática nem vence o adicional. Só devolve a nova
 * tentativa agendada, que a cobrança aberta tinha tirado da lista.
 */
export function falharCobrancaPelaPessoa(
  antes: DadosDoAdicional,
  agora: Instante,
): MudancaDoAdicional {
  const atual = avancarAdicional(antes, agora)
  const a = atual.adicional
  if (
    a.estado !== 'em_tentativa' ||
    a.canceladoEm !== null ||
    a.proximaCobrancaEm !== null ||
    a.novaTentativaEm === null
  )
    return atual
  return mudanca(antes, { ...a, proximaCobrancaEm: a.novaTentativaEm }, atual.avisos)
}

/**
 * Cobrança recusada. Primeira falha do período: nova tentativa em um dia, com aviso. Falha da nova
 * tentativa, ou recusa definitiva do Pix (a Woovi já tentou por 7 dias): vence na hora. Na compra
 * (`pendente`) nada muda: a pessoa pode tentar outro cartão até o fim do prazo.
 */
export function falharCobrancaDoAdicional(
  antes: DadosDoAdicional,
  fato: { agora: Instante; falhasNoPeriodo?: number; definitiva?: boolean },
): MudancaDoAdicional {
  const atual = avancarAdicional(antes, fato.agora)
  const a = atual.adicional
  if (a.estado !== 'ativo' && a.estado !== 'em_tentativa') return atual
  const primeira = !fato.definitiva && (fato.falhasNoPeriodo ?? 1) <= 1
  if (primeira) {
    const novaTentativaEm = fato.agora + NOVA_TENTATIVA_MS
    return mudanca(
      antes,
      {
        ...a,
        estado: 'em_tentativa',
        novaTentativaEm,
        proximaCobrancaEm: a.canceladoEm === null ? novaTentativaEm : null,
      },
      [...atual.avisos, 'cobranca_falhou'],
    )
  }
  return mudanca(
    antes,
    {
      ...a,
      estado: 'vencido',
      vencidoEm: fato.agora,
      novaTentativaEm: null,
      proximaCobrancaEm: null,
    },
    [...atual.avisos, 'vencido'],
  )
}

/**
 * Cancelamento (pela pessoa, ou em cascata da assinatura). Não há mais cobrança; o vendedor segue
 * até o fim do período pago. A compra ainda não paga encerra na hora; o adicional já em nova
 * tentativa vence agora (o período acabou sem pagamento).
 */
export function cancelarAdicional(antes: DadosDoAdicional, agora: Instante): MudancaDoAdicional {
  const atual = avancarAdicional(antes, agora)
  const a = atual.adicional
  if (a.canceladoEm !== null || a.estado === 'encerrado') return atual
  const base = { ...a, canceladoEm: agora, proximaCobrancaEm: null }
  if (a.estado === 'pendente') {
    return mudanca(antes, {
      ...base,
      estado: 'encerrado',
      novaTentativaEm: null,
      encerradoEm: agora,
    })
  }
  if (a.estado === 'em_tentativa') {
    return mudanca(antes, { ...base, estado: 'vencido', vencidoEm: agora, novaTentativaEm: null }, [
      ...atual.avisos,
      'vencido',
    ])
  }
  return mudanca(antes, base, atual.avisos)
}

/**
 * Desfaz o cancelamento ainda no período pago: a cobrança volta no dia de sempre. Só no `ativo`
 * (no `vencido` e no `encerrado` é compra nova).
 */
export function desfazerCancelamentoDoAdicional(
  antes: DadosDoAdicional,
  agora: Instante,
): MudancaDoAdicional {
  const a = avancarAdicional(antes, agora).adicional
  if (a.canceladoEm === null || a.estado !== 'ativo' || a.periodoAte === null) {
    return { adicional: antes, mudou: false, avisos: [] }
  }
  return mudanca(antes, { ...a, canceladoEm: null, proximaCobrancaEm: a.periodoAte })
}

/**
 * Encerramento na hora: estorno ou reembolso do adicional, reembolso ou estorno da assinatura,
 * isenção removida, vaga liberada removida pelo fundador. Sem devolver nada por conta própria.
 */
export function encerrarAdicional(antes: DadosDoAdicional, agora: Instante): MudancaDoAdicional {
  const a = avancarAdicional(antes, agora).adicional
  if (a.estado === 'encerrado') {
    return mudanca(antes, { ...a, canceladoEm: a.canceladoEm ?? agora })
  }
  return mudanca(
    antes,
    {
      ...a,
      estado: 'encerrado',
      encerradoEm: agora,
      canceladoEm: a.canceladoEm ?? agora,
      novaTentativaEm: null,
      proximaCobrancaEm: null,
    },
    ['encerrado'],
  )
}

// ---------------------------------------------------------------------------------------------
// Até quando o vendedor adicional funciona
// ---------------------------------------------------------------------------------------------

/**
 * Até quando o vendedor adicional funciona: o menor entre o fim do período do adicional e o da
 * assinatura (`null` = sem fim conhecido, como a vaga liberada numa conta isenta).
 */
export function acessoDoAdicionalAte(
  adicional: Pick<DadosDoAdicional, 'periodoAte'>,
  fimDaAssinatura: Instante | null,
): Instante | null {
  const fins = [adicional.periodoAte, fimDaAssinatura].filter((f): f is number => f !== null)
  return fins.length > 0 ? Math.min(...fins) : null
}

/**
 * Estados em que o vendedor adicional funciona: pago em dia (ou liberado) e, na nova tentativa da
 * renovação, ainda enviando (seção 16, "Falha do adicional só pausa aquele vendedor"). Fora deles
 * (pendente, vencido, encerrado) o vendedor não envia. É a mesma lista que a cota e as campanhas
 * leem (`shared/db/repos/adicionais/adicionais.ts` reexporta daqui). O vencido ainda responde pela
 * plataforma nos 3 primeiros dias (`podeResponderPelaPlataforma`, `shared/vendedores/vigencia.ts`).
 */
export const ESTADOS_EM_VIGOR: readonly EstadoDoAdicional[] = ['ativo', 'em_tentativa']

/** A vaga em vigor agora, com os prazos aplicados até `agora` (o banco pode estar uma hora atrás). */
export function adicionalEmVigorAgora(adicional: DadosDoAdicional, agora: Instante): boolean {
  return ESTADOS_EM_VIGOR.includes(avancarAdicional(adicional, agora).adicional.estado)
}

/** Valor fixo do adicional; existe para nenhum código cair na tentação de recalcular. */
export function precoDoAdicional(): number {
  return PRECO_DO_ADICIONAL_CENTAVOS
}
