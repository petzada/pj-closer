// Tratadores das rotas de `/api/assinatura` e as leituras que as páginas do servidor usam. Lê e
// grava pela T15 (`shared/db/repos/assinaturas`); só o cancelamento fala com o provedor de
// pagamento, para encerrar a recorrência antes de registrar. Nenhum valor, plano ou período vem do
// navegador: o preço sai sempre do servidor.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import {
  PRECO_CENTAVOS,
  precoDaPrimeiraAssinatura,
  type ConfiguracaoDoPlano,
} from '@shared/assinatura'
import type { IdConta } from '@shared/contratos/conta'
import type { Instante } from '@shared/contratos/tempo'
import {
  PREFIXO_DA_SUBIDA_NAO_APLICADA,
  repositorioDeAssinaturas,
  type PrecosParaAssinar,
} from '@shared/db/repos/assinaturas/assinaturas'
import { planosLigados } from '@shared/db/repos/assinaturas/planos'
import { planoEm } from '@shared/assinatura/planos'
import { repositorioDeMotivos } from '@shared/db/repos/motivos/motivos'
import { repositorioDeDevolucoes } from '@shared/db/repos/devolucoes/devolucoes'
import { repositorioDePermanencia } from '@shared/db/repos/permanencia/permanencia'
import { mascarar } from '@shared/sentry/opcoes'
import { repositorioDeRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { cancelarRecorrenciaNoCartao } from '@shared/pagamento/abacatepay'
import { cancelarAdicionaisDaConta } from '@shared/pagamento/adicionais'
import {
  ErroDaWoovi,
  WooviNaoConfigurada,
  cancelarPixAutomatico,
  clienteDoAmbiente,
  type ClienteWoovi,
} from '@shared/pagamento/woovi'
import type { Sessao } from '@/lib/sessao'
import { erro, lerCorpo } from '../../onboarding/_lib/http'
import { descontoNaTela, gastarOfertaNoCancelamento } from './permanencia'
import {
  assinaturaNaTela,
  pagamentoNaTela,
  planosNaTela,
  ultimoPagamentoPago,
  type AssinaturaNaTela,
  type PagamentoNaTela,
  type PlanosNaTela,
} from './visao'

export interface DependenciasDaAssinatura {
  d1: D1Database
  /** Sempre da sessão, nunca do pedido. */
  contaId: IdConta
  agora: Instante
  /** Só os testes passam outro plano (conexões contratadas, por exemplo). */
  plano?: ConfiguracaoDoPlano
  /** Cliente da Woovi, para encerrar o Pix Automático no cancelamento (`null` sem configuração). */
  woovi?: ClienteWoovi | null
}

export function dependenciasDaAssinatura({ contaId, ambiente }: Sessao): DependenciasDaAssinatura {
  return { d1: ambiente.DB, contaId, agora: Date.now(), woovi: clienteDoAmbiente(ambiente) }
}

function repositorio(deps: DependenciasDaAssinatura) {
  return repositorioDeAssinaturas(deps.d1, deps.contaId)
}

/** Situação da assinatura pronta para a tela, com o desconto de permanência em curso. */
export async function lerAssinatura(deps: DependenciasDaAssinatura): Promise<AssinaturaNaTela> {
  const [resumo, permanencia, historico, devolucoes, planos] = await Promise.all([
    repositorio(deps).resumo(deps.agora),
    repositorioDePermanencia(deps.d1, deps.contaId).obter(),
    repositorio(deps).historico(6),
    repositorioDeDevolucoes(deps.d1, deps.contaId).listar(),
    lerPlanos(deps),
  ])
  // Parcelas do último pagamento pago (o anual pode ter sido em 2x ou 3x; seção 17).
  // Pela regra da tela (`ultimoPagamentoPago`): a diferença da subida não conta.
  const ultimoPago = ultimoPagamentoPago(historico.map(pagamentoNaTela))
  const tela = assinaturaNaTela(resumo, deps.agora, ultimoPago?.parcelas ?? 1)
  return {
    ...tela,
    desconto: descontoNaTela(permanencia, resumo.assinatura?.meio ?? null, devolucoes),
    ...(planos ? { planos } : {}),
  }
}

/**
 * Os planos da tela (seção 20). O plano gravado vale sempre: com a chave `planos` desligada, vêm só
 * para quem tem o Completo gravado (com ou sem descida marcada), sem subida. No Essencial com a
 * chave desligada, `null`: a resposta é a de antes.
 */
async function lerPlanos(deps: DependenciasDaAssinatura): Promise<PlanosNaTela | null> {
  const repo = repositorio(deps)
  const [ligada, gravada] = await Promise.all([planosLigados(deps.d1), repo.obter()])
  // Pelo plano que vale agora (`planoEm`): com a descida já vencida e ainda não aplicada, a conta é
  // Essencial, e a primeira leitura responde igual às seguintes (depois de `decisaoDaSubida` aplicar).
  if (!ligada && (!gravada || planoEm(gravada, deps.agora) !== 'crescimento')) {
    // A descida vencida ainda gravada no Completo é aplicada aqui também, como nas outras leituras.
    if (gravada?.plano === 'crescimento') await repo.decisaoDaSubida(deps.agora)
    return null
  }
  // Aplica a descida já vencida antes de decidir: a assinatura é lida de novo depois.
  const decisao = await repo.decisaoDaSubida(deps.agora)
  // A linha inteira (o resumo não traz a descida marcada nem o preço de antes do Completo).
  const a = await repo.obter()
  return planosNaTela(a, decisao, deps.agora, ligada)
}

export async function lerHistorico(deps: DependenciasDaAssinatura): Promise<PagamentoNaTela[]> {
  return (await repositorio(deps).historico()).map((p) => {
    const tela = pagamentoNaTela(p)
    // Só a subida paga: a que não deu o Completo tem o `erro` com o prefixo, que vira só o booleano
    // (aberta, recusada ou devolvida, o `estado` já diz).
    if (p.tipo !== 'subida_de_plano' || p.estado !== 'pago') return tela
    return { ...tela, subidaValeu: !p.erro?.startsWith(PREFIXO_DA_SUBIDA_NAO_APLICADA) }
  })
}

/** O que a página de assinatura oferece a esta conta agora. */
export interface OfertaDeAssinatura {
  /** A vaga já é desta conta: reserva aberta, vencida ou encerrada com o número ainda conectado. */
  vagaGarantida: boolean
  /** Preço que esta conta paga por mês. */
  precoCentavos: number
  /** Preço único do plano (R$ 97), sem nenhuma oferta. */
  precoCheioCentavos: number
  /** Oferta de recuperação valendo agora: `precoCentavos` já vem com o desconto dela. */
  desconto?: DescontoDaOferta | null
  /** A conta teve oferta de recuperação e nenhuma vale mais: o preço voltou ao normal. */
  descontoVencido?: boolean
  /** Já pagou alguma vez (a garantia de 7 dias é só da primeira assinatura). */
  jaPagou?: boolean
  /**
   * O que a reserva cobraria em cada plano e ciclo (`precosParaAssinar`, a mesma decisão de
   * `reservarVaga`). Ausente na conta isenta e para quem já assina.
   */
  precosPorPlano?: Pick<PrecosParaAssinar, 'inicial' | 'crescimento'>
}

export interface DescontoDaOferta {
  percentual: number
  validoAte: Instante
  /** O preço que a conta pagaria sem a oferta. */
  precoSemDescontoCentavos: number
  /** É a última oferta: depois dela não vem outra. */
  ultima: boolean
}

/**
 * Preço para a conta. Sai da mesma decisão que `reservarVaga` grava (`precosParaAssinar`): a tela
 * mostra exatamente o que a reserva vai cobrar, em cada plano e ciclo. A oferta de recuperação vem
 * junto quando foi ela que deu o preço do Essencial mensal (`precoCentavos`).
 */
export async function lerOferta(deps: DependenciasDaAssinatura): Promise<OfertaDeAssinatura> {
  const repo = repositorio(deps)
  const [resumo, precos, ligados] = await Promise.all([
    repo.resumo(deps.agora),
    repo.precosParaAssinar(deps.agora),
    planosLigados(deps.d1),
  ])
  const cheio = { precoCheioCentavos: PRECO_CENTAVOS }
  const vagaGarantida =
    resumo.situacao === 'aguardando_pagamento' ||
    resumo.situacao === 'vencida_leitura' ||
    (resumo.situacao === 'encerrada' && resumo.permissoes.manterConexao)
  // Isenta, ou assinatura em vigor: não há o que reservar (a página do /assinar nem mostra preço).
  if (!precos) {
    return {
      ...cheio,
      vagaGarantida: false,
      precoCentavos: precoDaPrimeiraAssinatura(null),
      desconto: null,
      descontoVencido: false,
    }
  }
  const essencial = precos.inicial.mensal
  const base = {
    ...cheio,
    vagaGarantida,
    precoCentavos: essencial.precoCentavos,
    jaPagou: precos.jaPagou,
    // Os preços por plano só com a chave `planos` ligada: desligada, o cliente recebe os campos de
    // sempre (o Essencial), sem a matriz nem a origem do preço.
    ...(ligados
      ? { precosPorPlano: { inicial: precos.inicial, crescimento: precos.crescimento } }
      : {}),
  }

  // Oferta de recuperação: valendo, o desconto dela; vencida (para quem nunca pagou), o aviso de que
  // o preço voltou ao normal.
  if (essencial.desconto) {
    return {
      ...base,
      desconto: {
        percentual: essencial.desconto.percentual,
        validoAte: essencial.desconto.validoAte,
        precoSemDescontoCentavos: essencial.desconto.cheioCentavos,
        ultima: essencial.desconto.ultima,
      },
      descontoVencido: false,
    }
  }
  // "Voltou ao preço normal" só quando o preço é mesmo o de tabela: a reserva com cobrança sem
  // resposta (`gravado`) fica no preço dela, com ou sem oferta.
  const teveOferta =
    essencial.origem === 'tabela' &&
    !precos.jaPagou &&
    (await repositorioDeRecuperacao(deps.d1, deps.contaId).listar()).length > 0
  return { ...base, desconto: null, descontoVencido: teveOferta }
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

/** GET /api/assinatura */
export async function resumoDaAssinatura(deps: DependenciasDaAssinatura): Promise<Response> {
  return Response.json(await lerAssinatura(deps))
}

/** GET /api/assinatura/historico */
export async function historicoDaAssinatura(deps: DependenciasDaAssinatura): Promise<Response> {
  return Response.json({ pagamentos: await lerHistorico(deps) })
}

/** GET /api/assinatura/vagas */
export async function vagasDaAssinatura(deps: DependenciasDaAssinatura): Promise<Response> {
  return Response.json(await lerOferta(deps))
}

const esquemaDoCancelamento = z.object({
  confirmar: z.literal(true, { error: 'Confirme o cancelamento para continuar.' }),
  // A pergunta do motivo é opcional e nunca barra o cancelamento: valor estranho vira "pulou", e o
  // comentário longo é cortado ao gravar (`repositorioDeMotivos`).
  motivo: z.string().optional().catch(undefined),
  comentario: z.string().optional().catch(undefined),
  /** A janela mostrou a oferta de permanência: cancelar mesmo assim gasta a oferta. */
  viuOferta: z.boolean().optional().catch(undefined),
})

/** Quanto tempo depois do cancelamento pela rota do Pix o motivo ainda é aceito no 409. */
const JANELA_DO_MOTIVO_DEPOIS_DO_PIX_MS = 10 * 60 * 1000

/**
 * Grava o motivo do cancelamento, se o cliente respondeu. Falhar aqui não desfaz nem barra o
 * cancelamento: o erro só vai para o log.
 */
async function guardarMotivoDoCancelamento(
  deps: DependenciasDaAssinatura,
  corpo: { motivo?: string; comentario?: string },
) {
  if (corpo.motivo === undefined && corpo.comentario === undefined) return
  try {
    await repositorioDeMotivos(deps.d1, deps.contaId).registrar({
      origem: 'cancelamento',
      motivo: corpo.motivo,
      comentario: corpo.comentario,
      agora: deps.agora,
    })
  } catch (falha) {
    console.error('cancelamento: motivo não gravado', {
      erro: mascarar(falha instanceof Error ? falha.message : String(falha)),
    })
  }
}

/**
 * POST /api/assinatura/cancelamento: o usuário cancela. Não há mais cobrança, o preço gravado
 * se perde e o acesso segue até o fim do período pago (regras da T15). Repetir não muda nada.
 */
export async function cancelarAssinatura(
  requisicao: Request,
  deps: DependenciasDaAssinatura,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoCancelamento)
  if (!corpo.ok) return corpo.resposta

  const repo = repositorio(deps)
  const antes = await repo.resumo(deps.agora)
  if (antes.situacao === 'isenta') {
    return erro(409, 'Esta conta é isenta: não há cobrança para cancelar.')
  }
  if (antes.situacao === 'sem_assinatura') {
    return erro(409, 'Você não tem assinatura para cancelar.')
  }
  if (antes.situacao === 'encerrada') {
    // No Pix Automático a tela encerra antes por `/api/pagamento/pix/cancelar`; o motivo chega
    // neste segundo pedido e não pode se perder. Só vale se esse cancelamento acabou de acontecer:
    // assinatura encerrada por falta de pagamento, por reembolso ou vista numa aba antiga não grava.
    const encerrada = await repo.obter()
    if (
      encerrada?.canceladaEm != null &&
      deps.agora - encerrada.canceladaEm <= JANELA_DO_MOTIVO_DEPOIS_DO_PIX_MS
    ) {
      await guardarMotivoDoCancelamento(deps, corpo.dados)
      if (corpo.dados.viuOferta) await gastarOfertaNoCancelamento(deps, encerrada)
    }
    return erro(409, 'Sua assinatura já está encerrada. Não há mais cobranças.')
  }

  // Primeiro o provedor deixa de poder cobrar; só então o cancelamento é registrado aqui.
  const assinatura = await repo.obter()
  if (
    assinatura?.meio === 'pix_automatico' &&
    assinatura.provedor === 'woovi' &&
    assinatura.idNoProvedor &&
    assinatura.canceladaEm === null
  ) {
    // A tela chama antes `/api/pagamento/pix/cancelar`; isto cobre quem chegou direto aqui.
    try {
      await cancelarPixAutomatico({
        d1: deps.d1,
        woovi: deps.woovi ?? null,
        plano: deps.plano,
        contaId: deps.contaId,
        agora: deps.agora,
      })
    } catch (falha) {
      if (falha instanceof WooviNaoConfigurada || falha instanceof ErroDaWoovi) {
        console.error('cancelamento: Pix Automático não encerrado na Woovi', {
          erro: falha instanceof ErroDaWoovi ? `${falha.operacao} ${falha.status}` : falha.message,
        })
        return erro(502, 'Não conseguimos cancelar o Pix Automático no banco agora. Tente de novo.')
      }
      throw falha
    }
  }

  await repo.registrarCancelamento({ agora: deps.agora, pedidoPeloUsuario: true })
  // Cartão: a recorrência é nossa; apagar o cartão guardado garante que nada mais sai dele.
  if (assinatura?.meio === 'cartao') {
    await cancelarRecorrenciaNoCartao(deps.d1, deps.contaId, deps.agora)
  }
  // Os vendedores adicionais são cancelados no mesmo pedido (seção 16).
  await cancelarAdicionaisDaConta(
    { d1: deps.d1, woovi: deps.woovi ?? null },
    deps.contaId,
    deps.agora,
  )
  await guardarMotivoDoCancelamento(deps, corpo.dados)
  if (corpo.dados.viuOferta) await gastarOfertaNoCancelamento(deps, assinatura)
  return Response.json(await lerAssinatura(deps))
}
