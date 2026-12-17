// Reembolso feito pelo fundador no painel administrativo. O cliente pede por e-mail ou WhatsApp; o
// fundador aperta "Fazer reembolso" na conta e o PJ Closer:
// 1. devolve o último pagamento no provedor (AbacatePay: a cobrança inteira no cartão; Woovi: o
//    Pix da parcela). Com `devolverNoProvedor: false`, pula este passo (o dinheiro já foi devolvido
//    pelo painel do provedor e só falta acertar o PJ Closer);
// 2. para a cobrança recorrente (cancela a recorrência na Woovi; esquece o cartão salvo na
//    AbacatePay, que é cobrado por nós a cada mês). Se a Woovi não confirmar o cancelamento, o
//    reembolso segue, `recorrenciaCancelada` volta `false` e o fundador recebe um aviso no
//    Telegram para cancelar a recorrência no painel da Woovi;
// 3. registra o estorno: o pagamento vira "devolvido" e a assinatura é encerrada na hora;
// 4. remove a conexão do WhatsApp (libera a instância no WhatsMiau). Se o WhatsMiau não confirmar,
//    a conexão fica viva e a rotina de cobrança tenta de novo;
// 5. a diferença da subida ao Completo (seção 20) paga no mesmo período NÃO é devolvida aqui: é
//    outra cobrança no provedor, e devolver duas de uma vez poderia parar no meio (uma devolvida,
//    outra não) sem como repetir com segurança. O resultado lista as subidas e o fundador recebe um
//    aviso no Telegram com o valor a devolver à mão (decisão desta entrega: o caminho seguro). O
//    aviso sai antes do passo 3; ficam de fora as diferenças que não valeram, já avisadas.
// Se a devolução no provedor falhar, nada muda no PJ Closer e o motivo volta para a tela.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { ProvedorWhatsApp } from '../contratos/whatsapp'
import { daConta } from '../db/dono'
import { pagamentos } from '../db/esquema'
import { repositorioDeAssinaturas } from '../db/repos/assinaturas/assinaturas'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { repositorioDeDevolucoes } from '../db/repos/devolucoes/devolucoes'
import { avisarFundador, avisarRecorrenciaNaoCancelada } from '../db/repos/fundador/avisos'
import { buscarCobrancasPorChave } from './abacatepay/cartao'
import { encerrarAdicionaisDaConta } from './adicionais'
import {
  jaReembolsada,
  reembolsoRecusado,
  vendaJaLiquidada,
  type ApiDaAbacatePay,
} from './abacatepay/cliente'
import { ErroDaWoovi, type ClienteWoovi } from './woovi/cliente'
import { vendedorPrincipalDa } from '../contratos/vendedor'

export interface DependenciasDoReembolso {
  d1: D1Database
  contaId: IdConta
  agora: Instante
  /** Lança se a AbacatePay não estiver configurada; só é chamada se for preciso. */
  abacatepay: () => ApiDaAbacatePay
  woovi: () => ClienteWoovi
  whatsapp: () => ProvedorWhatsApp
}

export type ResultadoDoReembolso =
  | {
      ok: true
      provedor: string
      valorCentavos: number
      /** O dinheiro foi devolvido agora pelo provedor (e não só registrado). */
      devolvidoNoProvedor: boolean
      recorrenciaCancelada: boolean
      conexaoRemovida: boolean
      /**
       * Diferenças da subida ao Completo pagas no mesmo período do pagamento devolvido: não saem
       * por aqui; o fundador devolve à mão (aviso no Telegram). Vazio quando não há.
       */
      subidasParaDevolver: { idNoProvedor: string | null; valorCentavos: number }[]
    }
  | {
      ok: false
      /**
       * `recusado_pelo_provedor`: o provedor respondeu e disse não por regra dele (ex.: venda de
       * cartão já liquidada). Não é falha do PJ Closer nem do provedor: a devolução sai pelo painel.
       */
      motivo: 'sem_pagamento' | 'ja_reembolsado' | 'recusado_pelo_provedor' | 'falhou_no_provedor'
      erro: string
    }

/**
 * Devolve o último pagamento da conta, para a cobrança e encerra o acesso.
 *
 * Só o último pagamento recebido é devolvido. Se ele já está como devolvido, o pedido é recusado
 * (`ja_reembolsado`): sem isto, repetir o pedido devolveria o pagamento do mês anterior. A
 * conferência é no pagamento, e não no estado da assinatura, porque a conta que cancelou sozinha
 * dentro da garantia já está encerrada quando o fundador faz o reembolso. Repetir depois de uma
 * falha no meio (dinheiro devolvido no provedor, estorno ainda não gravado) continua valendo: o
 * pagamento segue como pago, e a devolução no provedor não acontece duas vezes.
 */
export async function reembolsarPeloPainel(
  deps: DependenciasDoReembolso,
  opcoes: { devolverNoProvedor: boolean; motivo?: string },
): Promise<ResultadoDoReembolso> {
  const repo = repositorioDeAssinaturas(deps.d1, deps.contaId)
  const assinatura = await repo.obter()
  // O último pagamento que entrou, devolvido ou não. Cobrança pendente ou recusada mais nova não
  // conta: ela não esconde que o último pagamento recebido já foi devolvido.
  const [pagamento] = await daConta(deps.d1, deps.contaId)
    .selecionar(
      pagamentos,
      and(
        inArray(pagamentos.estado, ['pago', 'reembolsado']),
        // A diferença da subida ao Completo (seção 20) não é a mensalidade a devolver.
        eq(pagamentos.tipo, 'mensalidade'),
      ),
    )
    .orderBy(desc(pagamentos.pagoEm), desc(pagamentos.criadoEm))
    .limit(1)
  if (pagamento?.estado === 'reembolsado') {
    return {
      ok: false,
      motivo: 'ja_reembolsado',
      erro: 'O último pagamento desta conta já foi reembolsado. Para devolver um pagamento anterior, use o painel do provedor.',
    }
  }
  if (!assinatura || !pagamento?.idNoProvedor) {
    return {
      ok: false,
      motivo: 'sem_pagamento',
      erro: 'Esta conta não tem pagamento para devolver.',
    }
  }
  const idDoPagamento = pagamento.idNoProvedor
  // Desconto já devolvido à mão neste Pix (presente ou mês grátis da indicação, desconto de
  // permanência): o reembolso devolve só o resto. Tudo isso mora na fila única `devolucoes_de_pix`.
  const devolucoes = repositorioDeDevolucoes(deps.d1, deps.contaId)
  const jaDevolvido =
    pagamento.provedor === 'woovi' ? await devolucoes.descontoJaDevolvido(pagamento.id) : 0
  const valorDoReembolso = Math.max(0, pagamento.valorCentavos - jaDevolvido)

  // 1. Devolver no provedor.
  if (opcoes.devolverNoProvedor) {
    try {
      if (pagamento.provedor === 'abacatepay') {
        const api = deps.abacatepay()
        // O id da cobrança (`card_...`) não é gravado: acha pela nossa chave na `metadata`.
        const busca = await buscarCobrancasPorChave(api, [
          { chave: idDoPagamento, criadoEm: pagamento.criadoEm },
        ])
        const cobranca = busca.encontradas.get(idDoPagamento)
        if (!cobranca) {
          return {
            ok: false,
            motivo: 'falhou_no_provedor',
            erro: busca.naoSaiu(idDoPagamento)
              ? 'A cobrança não apareceu na listagem da AbacatePay. Devolva pelo painel da AbacatePay e use "Só registrar".'
              : 'Não foi possível conferir toda a listagem da AbacatePay agora. Tente de novo ou devolva pelo painel da AbacatePay e use "Só registrar".',
          }
        }
        if (cobranca.status !== 'REFUNDED') {
          try {
            await api.reembolsarCobranca(
              cobranca.id,
              opcoes.motivo ?? 'Reembolso a pedido do cliente',
            )
          } catch (erro) {
            // Recusa da AbacatePay por regra dela, só na chamada da devolução (um 400 da listagem
            // é defeito nosso e segue como falha). A mais comum: a venda no cartão já foi
            // liquidada e só pode ser devolvida por Pix, pelo painel.
            if (reembolsoRecusado(erro)) {
              return {
                ok: false,
                motivo: 'recusado_pelo_provedor',
                erro: vendaJaLiquidada(erro)
                  ? `A AbacatePay não estorna no cartão uma venda já liquidada ("${erro.message}"). Devolva por Pix pelo painel da AbacatePay e depois use "Só registrar". Nada mudou no PJ Closer.`
                  : `A AbacatePay recusou a devolução: "${erro.message}". Nada mudou no PJ Closer. Se preferir, devolva pelo painel da AbacatePay e use "Só registrar".`,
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
          // Fixo por pagamento: repetir o pedido não devolve duas vezes.
          identificador: `pj-closer-reembolso-${pagamento.id}`,
          valorCentavos: valorDoReembolso,
          comentario: 'Reembolso PJ Closer',
        })
      }
    } catch (erro) {
      const texto =
        erro instanceof ErroDaWoovi
          ? `A Woovi recusou a devolução (${erro.status ?? 'sem resposta'}).`
          : erro instanceof Error
            ? erro.message
            : 'Falha desconhecida.'
      return {
        ok: false,
        motivo: 'falhou_no_provedor',
        erro: `${texto} Nada mudou no PJ Closer. Se preferir, devolva pelo painel do provedor e use "Só registrar".`,
      }
    }
  }

  // 2. Parar a cobrança recorrente.
  let recorrenciaCancelada = false
  if (assinatura.idNoProvedor) {
    if (assinatura.provedor === 'woovi') {
      try {
        await deps.woovi().cancelarRecorrencia(assinatura.idNoProvedor)
        recorrenciaCancelada = true
      } catch (erro) {
        // Já cancelada na Woovi conta como cancelada: confere o estado dela. Só vale a resposta da
        // Woovi (recorrência que não existe mais, ou que não está ativa). Consulta que falhou é
        // "não sei", e "não sei" não é cancelada: a cobrança pode continuar saindo todo mês.
        try {
          const recorrencia = await deps.woovi().obterRecorrencia(assinatura.idNoProvedor)
          recorrenciaCancelada = !recorrencia || recorrencia.status !== 'ACTIVE'
        } catch (falhaDaConsulta) {
          console.error('reembolso: consulta da recorrência falhou', falhaDaConsulta)
        }
        if (!recorrenciaCancelada) {
          console.error('reembolso: recorrência não cancelada', erro)
          await avisarRecorrenciaNaoCancelada(
            deps.d1,
            deps.contaId,
            { idDaRecorrencia: assinatura.idNoProvedor },
            deps.agora,
          )
        }
      }
    } else {
      // Cartão: quem cobra todo mês é o PJ Closer, com o cartão salvo. Sem ele, não há cobrança.
      await repo.vincularProvedor({
        provedor: 'abacatepay',
        idNoProvedor: null,
        agora: deps.agora,
      })
      recorrenciaCancelada = true
    }
  }

  // 5 (antes do estorno). Subidas ao Completo pagas no mesmo período: o fundador devolve à mão
  // (ver o topo). Antes do passo 3 para a repetição que para em `ja_reembolsado` não perder o
  // aviso (ele não repete, pela chave). As que não valeram (`erro` preenchido: abaixo do valor,
  // recusada depois de paga, duplicada) já tiveram aviso próprio e ficam de fora.
  const subidasParaDevolver = (
    await daConta(deps.d1, deps.contaId).selecionar(
      pagamentos,
      and(
        eq(pagamentos.tipo, 'subida_de_plano'),
        eq(pagamentos.estado, 'pago'),
        isNull(pagamentos.erro),
      ),
    )
  )
    .filter((s) => pagamento.periodoAte !== null && s.periodoAte === pagamento.periodoAte)
    .map((s) => ({ idNoProvedor: s.idNoProvedor, valorCentavos: s.valorCentavos }))
  if (subidasParaDevolver.length > 0) {
    const total = subidasParaDevolver.reduce((soma, s) => soma + s.valorCentavos, 0)
    console.error(
      'ALERTA reembolso com subida ao Completo no período: devolver a diferença à mão',
      {
        contaId: deps.contaId,
        pagamentoId: pagamento.id,
        valorCentavos: total,
      },
    )
    await avisarFundador(
      deps.d1,
      {
        chave: `reembolso-subidas:${pagamento.id}`,
        texto: [
          '🚨 Reembolso com subida ao Completo no período',
          `Conta: ${deps.contaId}`,
          `Devolver à mão: R$ ${(total / 100).toFixed(2).replace('.', ',')}`,
          ...subidasParaDevolver.map(
            (s) => `Cobrança da subida: ${s.idNoProvedor ?? 'sem referência'}`,
          ),
          'O reembolso pelo painel devolveu só a mensalidade. Devolva a diferença da subida pelo painel do provedor.',
        ].join('\n'),
      },
      deps.agora,
    )
  }

  // 3. Estorno: pagamento devolvido e assinatura encerrada na hora (não volta a ser cobrada).
  await repo.registrarEstorno({
    provedor: pagamento.provedor,
    idNoProvedor: idDoPagamento,
    agora: deps.agora,
  })
  // Os vendedores adicionais encerram na hora, sem devolver os R$ 37 (seção 16; o fundador decide
  // caso a caso pelo reembolso do adicional). As recorrências do Pix deles saem da Woovi.
  let wooviDosAdicionais: ClienteWoovi | null = null
  try {
    wooviDosAdicionais = deps.woovi()
  } catch {
    wooviDosAdicionais = null
  }
  await encerrarAdicionaisDaConta(
    { d1: deps.d1, woovi: wooviDosAdicionais },
    deps.contaId,
    deps.agora,
  )
  // As devoluções de desconto ainda pendentes deste pagamento (inclusive a da parcela da
  // permanência) não têm mais o que devolver: vão junto no reembolso.
  await devolucoes.cancelarDoPagamento(pagamento.id, deps.agora)

  // 4. Libera as conexões do WhatsApp (as de todos os vendedores da conta).
  let conexaoRemovida = false
  const conexoes = repositorioDeConexoes(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const vivas = await conexoes.vivasDaConta()
  if (vivas.length > 0) {
    try {
      for (const viva of vivas) {
        // Instância já apagada à mão no provedor responde 404, que conta como removida.
        await deps.whatsapp().removerConexao(viva.instancia)
        await conexoes.marcarRemovida(viva.id, deps.agora)
      }
      conexaoRemovida = true
    } catch (erro) {
      // O WhatsMiau não confirmou: a conexão continua viva no PJ Closer para não deixar a instância
      // órfã no provedor. A rotina de cobrança tenta de novo em até uma hora
      // (`conexoesDeContasEstornadas`), e a auditoria registra `conexaoRemovida: false`.
      console.error('reembolso: remover conexão no provedor', erro)
    }
  }

  return {
    ok: true,
    provedor: pagamento.provedor,
    valorCentavos: valorDoReembolso,
    devolvidoNoProvedor: opcoes.devolverNoProvedor,
    recorrenciaCancelada,
    conexaoRemovida,
    subidasParaDevolver,
  }
}
