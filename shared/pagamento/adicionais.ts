// O que o vendedor adicional faz com os provedores fora da compra (seção 16; task V3): cancelar e
// desfazer pela pessoa, pagar pela tela (tentar de novo agora e pagar o vencido), a cascata da
// assinatura, a situação da compra (tela de espera) e o reembolso pelo painel. As regras são de `shared/assinatura/adicional.ts`; a gravação, do repositório.
import type { D1Database } from '@cloudflare/workers-types'
import {
  avancarAdicional,
  pagamentoPossivelDoAdicional,
  prazosDoVencido,
  type MotivoDaCompraRecusada,
} from '../assinatura/adicional'
import type { IdConta } from '../contratos/conta'
import type { EstadoDoAdicional } from '../contratos/vendedor'
import type { Instante } from '../contratos/tempo'
import { acoesAdministrativas } from '../db/esquema'
import type { Adicional } from '../db/repos/adicionais/adicionais'
import {
  dadosDoAdicional,
  repositorioDeCobrancaDosAdicionais,
} from '../db/repos/adicionais/cobranca'
import { avisarRecorrenciaNaoCancelada } from '../db/repos/fundador/avisos'
import {
  pagarAdicionalNoCartao,
  type PedidoDePagamentoNoCartao,
  type ResultadoDoPagamentoNoCartao,
} from './abacatepay/adicional'
import { buscarCobrancasPorChave } from './abacatepay/cartao'
import {
  jaReembolsada,
  reembolsoRecusado,
  vendaJaLiquidada,
  type ApiDaAbacatePay,
} from './abacatepay/cliente'
import {
  abrirRecorrenciaDoAdicional,
  cancelarRecorrenciaDoAdicional,
  type ResultadoDoInicioDoAdicional,
} from './woovi/adicional'
import { WooviNaoConfigurada } from './woovi/dependencias'
import type { DadosDoPagador } from './woovi/iniciar'
import type { ClienteWoovi } from './woovi/cliente'
import { conferirParcelasDoAdicional } from './woovi/conferencia'
import { encerrarRecorrenciaAntiga } from './woovi/encerrar'
import { global } from '../db/dono'

// ---------------------------------------------------------------------------------------------
// Cancelar e desfazer (a pessoa, na tela do vendedor)
// ---------------------------------------------------------------------------------------------

export type ResultadoDoCancelamentoDoAdicional =
  | { resultado: 'cancelado'; adicional: Adicional }
  | { resultado: 'nao_encontrado' }
  /** Vaga dada pelo fundador: só a equipe remove. */
  | { resultado: 'liberada' }

/**
 * Cancela um vendedor adicional a pedido da pessoa (sem desconto). No Pix, a recorrência é
 * cancelada na Woovi ANTES (lança se a autorizada não cancelar: ela ainda cobraria). No cartão, a
 * cópia do token fica até o fim do período, para o "desfazer". Nunca toca em `contas.cancelada_em`
 * nem em `apagar_em`: a conta e a assinatura seguem.
 */
export async function cancelarAdicionalPelaPessoa(
  deps: { d1: D1Database; woovi: ClienteWoovi | null },
  contaId: IdConta,
  adicionalId: string,
  agora: Instante,
): Promise<ResultadoDoCancelamentoDoAdicional> {
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, contaId)
  const adicional = await repo.obter(adicionalId)
  if (!adicional) return { resultado: 'nao_encontrado' }
  if (adicional.origem === 'liberada') return { resultado: 'liberada' }
  if (
    adicional.meio === 'pix_automatico' &&
    adicional.provedor === 'woovi' &&
    adicional.idNoProvedor
  ) {
    if (!deps.woovi)
      throw new Error('Pix Automático indisponível: WOOVI_APP_ID não está configurado.')
    await encerrarRecorrenciaAntiga(deps.woovi, adicional.idNoProvedor)
  }
  const r = await repo.registrarCancelamento(adicionalId, agora)
  if (r.resultado !== 'aplicado' && r.resultado !== 'repetido')
    return { resultado: 'nao_encontrado' }
  return { resultado: 'cancelado', adicional: r.adicional }
}

export type ResultadoDoDesfazer =
  | { resultado: 'desfeito'; adicional: Adicional }
  | { resultado: 'nao_encontrado' }
  /** Fora do período, sem cancelamento, ou no Pix (a recorrência já foi cancelada na Woovi). */
  | { resultado: 'nao_da'; motivo: 'pix' | 'fora_do_periodo' | 'sem_cartao' | 'assinatura' }

/**
 * Desfaz o cancelamento ainda no período pago. Só no cartão com a cópia do token guardada (no Pix a
 * recorrência foi cancelada na Woovi: é compra nova) e com a assinatura sem cancelamento.
 */
export async function desfazerCancelamentoDoAdicional(
  d1: D1Database,
  contaId: IdConta,
  adicionalId: string,
  agora: Instante,
): Promise<ResultadoDoDesfazer> {
  const repo = repositorioDeCobrancaDosAdicionais(d1, contaId)
  const adicional = await repo.obter(adicionalId)
  if (!adicional || adicional.origem !== 'paga') return { resultado: 'nao_encontrado' }
  if (adicional.meio !== 'cartao') return { resultado: 'nao_da', motivo: 'pix' }
  if (!adicional.idNoProvedor) return { resultado: 'nao_da', motivo: 'sem_cartao' }
  // Com a assinatura cancelada ninguém fica só com o adicional (a cascata cancelaria de novo).
  if ((await repo.motivoParaNaoComprar(agora)) === 'cancelamento_pedido') {
    return { resultado: 'nao_da', motivo: 'assinatura' }
  }
  const r = await repo.desfazerCancelamento(adicionalId, agora)
  if (r.resultado === 'aplicado') return { resultado: 'desfeito', adicional: r.adicional }
  return { resultado: 'nao_da', motivo: 'fora_do_periodo' }
}

// ---------------------------------------------------------------------------------------------
// Pagar pela tela (prancha 07): tentar de novo agora no cartão e pagar o vencido
// ---------------------------------------------------------------------------------------------

/**
 * Confere na Woovi as parcelas da recorrência do adicional (o aviso pode não ter chegado) e aplica
 * a paga. Nunca lança: a Woovi fora do ar só deixa a conferência para a rotina.
 */
async function conferirPixDoAdicional(
  deps: { d1: D1Database; woovi: ClienteWoovi | null },
  contaId: IdConta,
  adicional: Adicional,
  agora: Instante,
): Promise<boolean> {
  if (!deps.woovi || adicional.meio !== 'pix_automatico' || !adicional.idNoProvedor) return false
  try {
    const r = await conferirParcelasDoAdicional(
      { d1: deps.d1, woovi: deps.woovi },
      { contaId, adicionalId: adicional.id },
      adicional.idNoProvedor,
      agora,
    )
    return r.aplicadas > 0
  } catch (erro) {
    console.error('vendedor adicional: conferência do Pix na Woovi falhou', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return false
  }
}

/**
 * A pessoa paga na tela no cartão (o salvo ou outro) o adicional com a cobrança recusada ou o
 * vencido. O vencido que era do Pix passa para o cartão: antes, a parcela paga sem aviso é
 * conferida e a recorrência antiga é encerrada na Woovi (lança se não encerrar: ela ainda cobraria).
 */
export async function pagarAdicionalPelaTelaNoCartao(
  deps: { d1: D1Database; api: ApiDaAbacatePay; woovi: ClienteWoovi | null },
  pedido: PedidoDePagamentoNoCartao,
): Promise<ResultadoDoPagamentoNoCartao> {
  const primeiro = await pagarAdicionalNoCartao(deps, pedido)
  if (primeiro.resultado !== 'trocar_do_pix') return primeiro
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, pedido.contaId)
  const adicional = await repo.obter(pedido.adicionalId)
  if (!adicional) return { resultado: 'nada_a_pagar', erro: 'Este vendedor não existe mais.' }
  if (await conferirPixDoAdicional(deps, pedido.contaId, adicional, pedido.agora)) {
    // A parcela do Pix entrou agora e já reativou o vendedor: nada a cobrar no cartão.
    return { resultado: 'pago', adicionalId: adicional.id }
  }
  if (!deps.woovi) throw new WooviNaoConfigurada()
  await encerrarRecorrenciaAntiga(deps.woovi, primeiro.idDaRecorrencia)
  const trocado = await repo.trocarMeioDoVencido(adicional.id, 'cartao', pedido.agora)
  if (!trocado) {
    return { resultado: 'em_andamento', erro: 'Este vendedor mudou agora. Tente de novo.' }
  }
  const segundo = await pagarAdicionalNoCartao(deps, pedido)
  return segundo.resultado === 'trocar_do_pix'
    ? { resultado: 'em_andamento', erro: 'Este vendedor mudou agora. Tente de novo.' }
    : segundo
}

export type ResultadoDaReativacaoNoPix =
  | Exclude<ResultadoDoInicioDoAdicional, { situacao: 'nao_pode' }>
  | { situacao: 'nao_pode'; motivo: MotivoDaCompraRecusada }
  | { situacao: 'nada_a_pagar' }

/**
 * Pagar de novo o adicional vencido pelo Pix Automático (seção 16): uma autorização nova no banco,
 * na MESMA vaga e no MESMO vendedor, com pagamento na aprovação; o ciclo novo começa no dia do
 * pagamento. A recorrência antiga, conferida antes (a parcela paga sem aviso reativa sozinha), é
 * encerrada. Quem chama confere antes a chave de lançamento (`cartao_e_pix`).
 */
export async function reativarPixDoAdicional(
  deps: {
    d1: D1Database
    woovi: ClienteWoovi | null
    contaId: IdConta
    usuario: { nome: string; email: string }
    agora: Instante
  },
  adicionalId: string,
  pagador: DadosDoPagador,
): Promise<ResultadoDaReativacaoNoPix> {
  if (!deps.woovi) throw new WooviNaoConfigurada()
  const { contaId, agora } = deps
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, contaId)
  let adicional = await repo.obter(adicionalId)
  if (!adicional) return { situacao: 'nada_a_pagar' }
  if (await conferirPixDoAdicional(deps, contaId, adicional, agora)) {
    return { situacao: 'confirmando', adicionalId }
  }
  if (pagamentoPossivelDoAdicional(dadosDoAdicional(adicional), agora) !== 'reativar') {
    return { situacao: 'nada_a_pagar' }
  }
  const motivo = await repo.motivoParaReativar(adicional, agora)
  if (motivo === 'vendedor_encerrado') return { situacao: 'nada_a_pagar' }
  if (motivo) return { situacao: 'nao_pode', motivo }
  const noCartao = (await repo.recentes()).some(
    (p) => p.adicionalId === adicionalId && p.provedor === 'abacatepay' && p.estado === 'pendente',
  )
  if (noCartao) return { situacao: 'cartao_em_andamento' }
  if (adicional.meio !== 'pix_automatico') {
    adicional = await repo.trocarMeioDoVencido(adicionalId, 'pix_automatico', agora)
    if (!adicional) return { situacao: 'nada_a_pagar' }
  }
  const atual = avancarAdicional(dadosDoAdicional(adicional), agora).adicional
  const validoAte = prazosDoVencido(atual, agora).reativarAte
  return abrirRecorrenciaDoAdicional(deps.woovi, repo, adicional, deps.usuario, pagador, {
    agora,
    validoAte,
    reativando: true,
  })
}

// ---------------------------------------------------------------------------------------------
// Cascata da assinatura
// ---------------------------------------------------------------------------------------------

/**
 * A assinatura foi cancelada (ou venceu): cancela os adicionais pagos no mesmo pedido, com a cópia
 * do token apagada e a recorrência do Pix cancelada na Woovi. A Woovi que não responder agora é
 * refeita pela rotina de cobrança (`encerrarRecorrenciasDosAdicionais`). Nunca lança por causa da
 * Woovi: o cancelamento da assinatura não pode falhar por um adicional.
 */
export async function cancelarAdicionaisDaConta(
  deps: { d1: D1Database; woovi: ClienteWoovi | null },
  contaId: IdConta,
  agora: Instante,
): Promise<number> {
  const recorrencias = await repositorioDeCobrancaDosAdicionais(
    deps.d1,
    contaId,
  ).cancelarTodosEmCascata(agora)
  for (const id of recorrencias) await cancelarRecorrenciaDoAdicional(deps.woovi, id)
  return recorrencias.length
}

/**
 * Reembolso ou estorno da assinatura, ou isenção removida: encerra todos os adicionais na hora
 * (sem devolver os R$ 37) e cancela as recorrências do Pix. A V2 remove as conexões pelo estado.
 */
export async function encerrarAdicionaisDaConta(
  deps: { d1: D1Database; woovi: ClienteWoovi | null },
  contaId: IdConta,
  agora: Instante,
): Promise<number> {
  const recorrencias = await repositorioDeCobrancaDosAdicionais(deps.d1, contaId).encerrarTodos(
    agora,
  )
  for (const id of recorrencias) await cancelarRecorrenciaDoAdicional(deps.woovi, id)
  return recorrencias.length
}

// ---------------------------------------------------------------------------------------------
// Situação da compra (tela de espera da autorização do Pix ou do cartão em processamento)
// ---------------------------------------------------------------------------------------------

export interface SituacaoDaCompra {
  adicionalId: string
  vendedorId: string
  estado: EstadoDoAdicional
  meio: string | null
  /** Pago: o vendedor já pode ser criado. */
  pago: boolean
  /** A compra expirou sem pagamento (24 h). */
  expirada: boolean
  validoAte: Instante | null
  periodoAte: Instante | null
  cancelado: boolean
}

/**
 * Situação de uma compra para a tela que espera o pagamento. Na compra pelo Pix ainda pendente, a
 * recorrência é conferida na Woovi (o aviso da primeira parcela pode não ter chegado).
 */
export async function situacaoDaCompra(
  deps: { d1: D1Database; woovi: ClienteWoovi | null },
  contaId: IdConta,
  adicionalId: string,
  agora: Instante,
): Promise<SituacaoDaCompra | null> {
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, contaId)
  let adicional = await repo.obter(adicionalId)
  if (!adicional) return null
  // Na compra pendente e no vencido pago de novo pelo Pix, o aviso da parcela pode não ter chegado.
  if (
    (adicional.estado === 'pendente' || adicional.estado === 'vencido') &&
    adicional.meio === 'pix_automatico' &&
    adicional.idNoProvedor &&
    deps.woovi
  ) {
    try {
      const r = await conferirParcelasDoAdicional(
        { d1: deps.d1, woovi: deps.woovi },
        { contaId, adicionalId },
        adicional.idNoProvedor,
        agora,
      )
      if (r.aplicadas > 0) adicional = (await repo.obter(adicionalId)) ?? adicional
    } catch (erro) {
      console.error('situação da compra: conferência na Woovi falhou', {
        erro: erro instanceof Error ? erro.name : 'desconhecido',
      })
    }
  }
  const atual = avancarAdicional(adicional, agora).adicional
  return {
    adicionalId: adicional.id,
    vendedorId: adicional.vendedorId,
    estado: atual.estado,
    meio: adicional.meio,
    pago:
      atual.periodoAte !== null && (atual.estado === 'ativo' || atual.estado === 'em_tentativa'),
    expirada: atual.estado === 'encerrado' && atual.periodoAte === null,
    validoAte: atual.estado === 'pendente' ? atual.novaTentativaEm : null,
    periodoAte: atual.periodoAte,
    cancelado: atual.canceladoEm !== null,
  }
}

// ---------------------------------------------------------------------------------------------
// Reembolso pelo painel (alvo: um adicional)
// ---------------------------------------------------------------------------------------------

export interface DependenciasDoReembolsoDoAdicional {
  d1: D1Database
  contaId: IdConta
  agora: Instante
  abacatepay: () => ApiDaAbacatePay
  woovi: () => ClienteWoovi
}

export type ResultadoDoReembolsoDoAdicional =
  | {
      ok: true
      provedor: string
      valorCentavos: number
      devolvidoNoProvedor: boolean
      recorrenciaCancelada: boolean
    }
  | {
      ok: false
      motivo: 'sem_pagamento' | 'ja_reembolsado' | 'recusado_pelo_provedor' | 'falhou_no_provedor'
      erro: string
    }

/**
 * Devolve o último pagamento de UM adicional, para a cobrança dele e encerra só aquele vendedor (a
 * V2 remove a conexão pelo estado `encerrado`). A assinatura e os outros vendedores seguem. Mesmo
 * desenho do reembolso da assinatura (`reembolso.ts`): falha no provedor não muda nada no PJ Closer;
 * o último pagamento já devolvido recusa o pedido. Auditado em `acoes_administrativas`.
 */
export async function reembolsarAdicionalPeloPainel(
  deps: DependenciasDoReembolsoDoAdicional,
  adicionalId: string,
  opcoes: { devolverNoProvedor: boolean; motivo?: string; autor: string },
): Promise<ResultadoDoReembolsoDoAdicional> {
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, deps.contaId)
  const adicional = await repo.obter(adicionalId)
  const pagamento = adicional ? await repo.ultimoPagamento(adicionalId) : null
  if (pagamento?.estado === 'reembolsado') {
    return {
      ok: false,
      motivo: 'ja_reembolsado',
      erro: 'O último pagamento deste vendedor já foi reembolsado. Para devolver um anterior, use o painel do provedor.',
    }
  }
  if (!adicional || !pagamento?.idNoProvedor) {
    return {
      ok: false,
      motivo: 'sem_pagamento',
      erro: 'Este vendedor não tem pagamento para devolver.',
    }
  }
  const idDoPagamento = pagamento.idNoProvedor
  // Desconto de permanência já devolvido à mão neste Pix: devolve só o resto.
  const jaDevolvido = pagamento.provedor === 'woovi' ? await repo.descontoJaDevolvido(pagamento) : 0
  const valorDoReembolso = Math.max(0, pagamento.valorCentavos - jaDevolvido)

  if (opcoes.devolverNoProvedor) {
    try {
      if (pagamento.provedor === 'abacatepay') {
        const api = deps.abacatepay()
        const busca = await buscarCobrancasPorChave(api, [
          { chave: idDoPagamento, criadoEm: pagamento.criadoEm },
        ])
        const cobranca = busca.encontradas.get(idDoPagamento)
        if (!cobranca) {
          return {
            ok: false,
            motivo: 'falhou_no_provedor',
            erro: 'A cobrança do vendedor não apareceu na listagem da AbacatePay. Devolva pelo painel da AbacatePay e use "Só registrar".',
          }
        }
        if (cobranca.status !== 'REFUNDED') {
          try {
            await api.reembolsarCobranca(
              cobranca.id,
              opcoes.motivo ?? 'Reembolso a pedido do cliente',
            )
          } catch (erro) {
            if (reembolsoRecusado(erro)) {
              return {
                ok: false,
                motivo: 'recusado_pelo_provedor',
                erro: vendaJaLiquidada(erro)
                  ? `A AbacatePay não estorna no cartão uma venda já liquidada ("${erro.message}"). Devolva por Pix pelo painel da AbacatePay e depois use "Só registrar". Nada mudou no PJ Closer.`
                  : `A AbacatePay recusou a devolução: "${erro.message}". Nada mudou no PJ Closer.`,
              }
            }
            if (!jaReembolsada(erro)) throw erro
          }
        }
      } else {
        const woovi = deps.woovi()
        const parcela = await woovi.obterParcela(idDoPagamento)
        if (!parcela?.endToEndId) {
          return {
            ok: false,
            motivo: 'falhou_no_provedor',
            erro: 'A Woovi não informou o Pix desta parcela. Devolva pelo painel da Woovi e use "Só registrar".',
          }
        }
        await woovi.devolverPix({
          endToEndId: parcela.endToEndId,
          identificador: `pj-closer-reembolso-adicional-${pagamento.id}`,
          valorCentavos: valorDoReembolso,
          comentario: 'Reembolso PJ Closer',
        })
      }
    } catch (erro) {
      const texto = erro instanceof Error ? erro.message : 'Falha desconhecida.'
      return {
        ok: false,
        motivo: 'falhou_no_provedor',
        erro: `${texto} Nada mudou no PJ Closer. Se preferir, devolva pelo painel do provedor e use "Só registrar".`,
      }
    }
  }

  // Parar a cobrança dele: a recorrência do Pix na Woovi; no cartão, `encerrar` apaga a cópia.
  let recorrenciaCancelada = true
  if (adicional.meio === 'pix_automatico' && adicional.idNoProvedor) {
    let woovi: ClienteWoovi | null = null
    try {
      woovi = deps.woovi()
    } catch {
      woovi = null
    }
    recorrenciaCancelada = await cancelarRecorrenciaDoAdicional(woovi, adicional.idNoProvedor)
    if (!recorrenciaCancelada) {
      await avisarRecorrenciaNaoCancelada(
        deps.d1,
        deps.contaId,
        { idDaRecorrencia: adicional.idNoProvedor },
        deps.agora,
      )
    }
  }

  await repo.registrarEstorno({
    provedor: pagamento.provedor,
    idNoProvedor: idDoPagamento,
    agora: deps.agora,
  })
  await global(deps.d1).inserir(acoesAdministrativas, {
    id: crypto.randomUUID(),
    tipo: 'reembolsar_adicional',
    contaAlvo: deps.contaId,
    telefone: null,
    detalhe: {
      adicionalId,
      valorCentavos: valorDoReembolso,
      devolvidoNoProvedor: opcoes.devolverNoProvedor,
      ...(opcoes.motivo ? { justificativa: opcoes.motivo } : {}),
    },
    autor: opcoes.autor,
    criadoEm: deps.agora,
  })
  return {
    ok: true,
    provedor: pagamento.provedor,
    valorCentavos: valorDoReembolso,
    devolvidoNoProvedor: opcoes.devolverNoProvedor,
    recorrenciaCancelada,
  }
}
