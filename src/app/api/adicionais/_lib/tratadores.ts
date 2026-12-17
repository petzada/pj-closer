// Tratadores das rotas do vendedor adicional (seção 16; task V3). Os `route.ts` só montam as
// dependências com a sessão e o ambiente; a regra fica aqui, testável com o banco em memória.
//
//   GET  /api/adicionais                              situação: modo de venda, se pode comprar, vagas
//   POST /api/adicionais/cartao                       compra no cartão salvo ou em outro cartão
//                                                     { cartao: 'salvo' | { token, cpf, celular },
//                                                       consentimento: true }
//   POST /api/adicionais/pix                          compra pelo Pix Automático (dados do pagador)
//   GET  /api/adicionais/<id>                         situação da compra (tela de espera)
//   POST /api/adicionais/<id>/cancelar                cancela aquele vendedor (sem desconto)
//   POST /api/adicionais/<id>/desfazer-cancelamento   desfaz no período pago (só cartão)
//   POST /api/adicionais/<id>/cartao                  paga pela tela a cobrança recusada ("tentar
//                                                     de novo agora") ou o vencido, no cartão salvo
//                                                     ou em outro (o mesmo corpo da compra)
//   POST /api/adicionais/<id>/pix                     paga o vencido pelo Pix Automático
//
// O `contaId` sai sempre da sessão. As rotas de compra respondem 404 com a chave de lançamento
// desligada (e o Pix, com a chave em `cartao`); cancelar, desfazer e pagar no cartão o vendedor que
// a pessoa já tem valem sempre (não é venda nova); pagar o vencido pelo Pix pede `cartao_e_pix`.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import {
  meioLiberadoParaAdicional,
  type MotivoDaCompraRecusada,
} from '@shared/assinatura/adicional'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import { repositorioDeCobrancaDosAdicionais } from '@shared/db/repos/adicionais/cobranca'
import { modoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import {
  AbacatePayNaoConfigurada,
  comprarAdicionalNoCartao,
  type ApiDaAbacatePay,
} from '@shared/pagamento/abacatepay'
import {
  cancelarAdicionalPelaPessoa,
  desfazerCancelamentoDoAdicional,
  pagarAdicionalPelaTelaNoCartao,
  reativarPixDoAdicional,
  situacaoDaCompra,
} from '@shared/pagamento/adicionais'
import { iniciarPixDoAdicional } from '@shared/pagamento/woovi/adicional'
import { conferirParcelasDoAdicional } from '@shared/pagamento/woovi/conferencia'
import { encerrarRecorrenciaAntiga } from '@shared/pagamento/woovi/encerrar'
import {
  ErroDaWoovi,
  PixAbertoAoMesmoTempo,
  WooviNaoConfigurada,
  type ClienteWoovi,
} from '@shared/pagamento/woovi'
import { esquemaDoPagador } from '../../pagamento/pix/_lib/tratadores'

export interface DependenciasDosAdicionais {
  d1: D1Database
  contaId: IdConta
  usuario: { nome: string; email: string }
  agora: number
  /** Lança `AbacatePayNaoConfigurada` sem a chave. */
  abacatepay: () => ApiDaAbacatePay
  /** `null` sem `WOOVI_APP_ID`. */
  woovi: ClienteWoovi | null
}

function json(corpo: unknown, status = 200): Response {
  return Response.json(corpo, { status, headers: { 'cache-control': 'no-store' } })
}

const NAO_ENCONTRADO = () => json({ erro: 'Não encontrado.' }, 404)

export const MENSAGEM_DO_MOTIVO: Record<MotivoDaCompraRecusada, string> = {
  sem_assinatura: 'Assine o PJ Closer para contratar vendedores adicionais.',
  trial: 'O vendedor adicional é para assinantes. Assine para contratar.',
  assinatura_fora_do_dia: 'Coloque a sua assinatura em dia para contratar um vendedor adicional.',
  cancelamento_pedido:
    'A sua assinatura está cancelada. Desfaça o cancelamento para contratar um vendedor adicional.',
  teto: 'Você já tem o máximo de 2 vendedores adicionais.',
  fundador: 'A conta do fundador não compra vendedor adicional: libere a vaga pelo painel.',
}

/** O motivo, dito para quem paga o vendedor que já tem (não é contratação nova). */
const MENSAGEM_DO_MOTIVO_AO_PAGAR: Record<MotivoDaCompraRecusada, string> = {
  ...MENSAGEM_DO_MOTIVO,
  sem_assinatura: 'Coloque a sua assinatura em dia para pagar este vendedor.',
  trial: 'Coloque a sua assinatura em dia para pagar este vendedor.',
  assinatura_fora_do_dia: 'Coloque a sua assinatura em dia para pagar este vendedor.',
  cancelamento_pedido:
    'A sua assinatura está cancelada. Desfaça o cancelamento para continuar com este vendedor.',
}

async function lerJson(requisicao: Request): Promise<{ ok: true; corpo: unknown } | { ok: false }> {
  try {
    return { ok: true, corpo: await requisicao.json() }
  } catch {
    return { ok: false }
  }
}

// ---------------------------------------------------------------------------------------------
// GET /api/adicionais
// ---------------------------------------------------------------------------------------------

export async function situacao(deps: DependenciasDosAdicionais): Promise<Response> {
  const modo = await modoDosVendedoresAdicionais(deps.d1)
  // Chave desligada: nada vende o adicional, e a rota não expõe vagas nem cobrança.
  if (modo === 'desligado') {
    return json({
      venda: { cartao: false, pix: false },
      podeComprar: false,
      motivo: null,
      temCartaoSalvo: false,
      adicionais: [],
    })
  }
  const cobranca = repositorioDeCobrancaDosAdicionais(deps.d1, deps.contaId)
  const [vagas, motivo, assinatura] = await Promise.all([
    repositorioDeAdicionais(deps.d1, deps.contaId).listar(),
    cobranca.motivoParaNaoComprar(deps.agora),
    repositorioDeAssinaturas(deps.d1, deps.contaId).obter(),
  ])
  return json({
    venda: {
      cartao: meioLiberadoParaAdicional(modo, 'cartao'),
      pix: meioLiberadoParaAdicional(modo, 'pix_automatico'),
    },
    podeComprar: motivo === null,
    motivo: motivo ? { codigo: motivo, mensagem: MENSAGEM_DO_MOTIVO[motivo] } : null,
    temCartaoSalvo:
      assinatura?.meio === 'cartao' &&
      assinatura.provedor === 'abacatepay' &&
      Boolean(assinatura.idNoProvedor),
    adicionais: vagas
      .filter((a) => a.estado !== 'encerrado')
      .map((a) => ({
        id: a.id,
        vendedorId: a.vendedorId,
        origem: a.origem,
        estado: a.estado,
        meio: a.meio,
        precoCentavos: a.precoCentavos,
        periodoAte: a.periodoAte,
        proximaCobrancaEm: a.proximaCobrancaEm,
        canceladoEm: a.canceladoEm,
      })),
  })
}

// ---------------------------------------------------------------------------------------------
// POST /api/adicionais/cartao
// ---------------------------------------------------------------------------------------------

const esquemaDoCartao = z.object({
  cartao: z.union([
    z.literal('salvo'),
    z.object({ token: z.unknown(), cpf: z.unknown(), celular: z.unknown() }),
  ]),
  consentimento: z.unknown(),
})

export async function comprarNoCartao(
  requisicao: Request,
  deps: DependenciasDosAdicionais,
): Promise<Response> {
  if (!meioLiberadoParaAdicional(await modoDosVendedoresAdicionais(deps.d1), 'cartao')) {
    return NAO_ENCONTRADO()
  }
  const lido = await lerJson(requisicao)
  if (!lido.ok) return json({ erro: 'Pedido inválido.' }, 400)
  const corpo = esquemaDoCartao.safeParse(lido.corpo)
  if (!corpo.success) return json({ erro: 'Escolha o cartão para pagar.' }, 422)

  let api: ApiDaAbacatePay
  try {
    api = deps.abacatepay()
  } catch (erro) {
    if (erro instanceof AbacatePayNaoConfigurada) {
      return json({ erro: 'Pagamento no cartão indisponível no momento. Tente mais tarde.' }, 503)
    }
    throw erro
  }
  try {
    const woovi = deps.woovi
    const r = await comprarAdicionalNoCartao(
      {
        d1: deps.d1,
        api,
        // A compra aberta no Pix que passa para o cartão: a recorrência sai na Woovi antes.
        encerrarRecorrencia: async (id) => {
          if (!woovi) throw new WooviNaoConfigurada()
          await encerrarRecorrenciaAntiga(woovi, id)
        },
        // Antes, a parcela do Pix paga sem aviso: aplica e não cobra o cartão.
        conferirRecorrencia: async (adicional) => {
          if (!woovi) throw new WooviNaoConfigurada()
          const r = await conferirParcelasDoAdicional(
            { d1: deps.d1, woovi },
            { contaId: deps.contaId, adicionalId: adicional.id },
            adicional.idNoProvedor!,
            deps.agora,
          )
          return r.aplicadas > 0
        },
      },
      {
        contaId: deps.contaId,
        usuario: deps.usuario,
        cartao: corpo.data.cartao,
        consentimento: corpo.data.consentimento,
        agora: deps.agora,
      },
    )
    switch (r.resultado) {
      case 'pago':
        return json(r)
      case 'processando':
        return json(r, 202)
      case 'recusado':
        return json(r, 402)
      case 'invalido':
      case 'sem_cartao_salvo':
        return json(r, 422)
      case 'em_andamento':
        return json(r, 409)
      case 'limite':
        return json(r, 429)
      case 'nao_pode':
        return json({ ...r, erro: MENSAGEM_DO_MOTIVO[r.motivo] }, 409)
      case 'sem_vaga':
        return json(r, 409)
    }
  } catch (erro) {
    console.error('vendedor adicional no cartão: AbacatePay', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return json({ erro: 'Pagamento no cartão indisponível no momento. Tente mais tarde.' }, 502)
  }
}

// ---------------------------------------------------------------------------------------------
// POST /api/adicionais/pix
// ---------------------------------------------------------------------------------------------

export async function comprarNoPix(
  requisicao: Request,
  deps: DependenciasDosAdicionais,
): Promise<Response> {
  if (!meioLiberadoParaAdicional(await modoDosVendedoresAdicionais(deps.d1), 'pix_automatico')) {
    return NAO_ENCONTRADO()
  }
  const lido = await lerJson(requisicao)
  if (!lido.ok) return json({ erro: 'Pedido inválido.' }, 400)
  const pagador = esquemaDoPagador.safeParse(lido.corpo)
  if (!pagador.success) {
    const campos: Record<string, string> = {}
    for (const problema of pagador.error.issues) {
      campos[problema.path.join('.') || 'corpo'] ??= problema.message
    }
    return json({ erro: 'Confira os dados do pagador.', campos }, 422)
  }
  try {
    const r = await iniciarPixDoAdicional(
      {
        d1: deps.d1,
        woovi: deps.woovi,
        contaId: deps.contaId,
        usuario: deps.usuario,
        agora: deps.agora,
      },
      pagador.data,
    )
    switch (r.situacao) {
      case 'nao_pode':
        return json({ ...r, erro: MENSAGEM_DO_MOTIVO[r.motivo] }, 409)
      case 'cartao_em_andamento':
        return json(
          {
            ...r,
            erro: 'O pagamento no cartão deste vendedor ainda está sendo processado. Espere alguns minutos.',
          },
          409,
        )
      default:
        return json(r)
    }
  } catch (erro) {
    if (erro instanceof WooviNaoConfigurada) {
      return json({ erro: 'O Pix Automático está indisponível no momento. Tente o cartão.' }, 503)
    }
    if (erro instanceof PixAbertoAoMesmoTempo) {
      return json(
        {
          erro: 'Seu Pix foi aberto em outra aba ao mesmo tempo. Nada foi cobrado: tente de novo.',
        },
        409,
      )
    }
    if (erro instanceof ErroDaWoovi) {
      console.error('vendedor adicional no Pix: Woovi', {
        operacao: erro.operacao,
        status: erro.status,
      })
      return json(
        { erro: 'Não conseguimos falar com o Pix agora. Tente de novo em instantes.' },
        502,
      )
    }
    throw erro
  }
}

// ---------------------------------------------------------------------------------------------
// GET /api/adicionais/<id>, POST cancelar e desfazer
// ---------------------------------------------------------------------------------------------

export async function situacaoDaCompraNaTela(
  deps: DependenciasDosAdicionais,
  adicionalId: string,
): Promise<Response> {
  const s = await situacaoDaCompra(
    { d1: deps.d1, woovi: deps.woovi },
    deps.contaId,
    adicionalId,
    deps.agora,
  )
  return s ? json(s) : NAO_ENCONTRADO()
}

export async function cancelar(
  deps: DependenciasDosAdicionais,
  adicionalId: string,
): Promise<Response> {
  try {
    const r = await cancelarAdicionalPelaPessoa(
      { d1: deps.d1, woovi: deps.woovi },
      deps.contaId,
      adicionalId,
      deps.agora,
    )
    switch (r.resultado) {
      case 'cancelado':
        return json({
          ok: true,
          estado: r.adicional.estado,
          periodoAte: r.adicional.periodoAte,
          canceladoEm: r.adicional.canceladoEm,
        })
      case 'liberada':
        return json(
          { erro: 'Este vendedor foi liberado pela equipe do PJ Closer. Fale com o suporte.' },
          409,
        )
      default:
        return NAO_ENCONTRADO()
    }
  } catch (erro) {
    if (erro instanceof ErroDaWoovi || erro instanceof Error) {
      console.error('vendedor adicional: cancelamento no Pix', {
        erro: erro instanceof ErroDaWoovi ? `${erro.operacao} ${erro.status}` : erro.name,
      })
      return json(
        { erro: 'Não conseguimos cancelar o Pix Automático no banco agora. Tente de novo.' },
        502,
      )
    }
    throw erro
  }
}

export async function desfazerCancelamento(
  deps: DependenciasDosAdicionais,
  adicionalId: string,
): Promise<Response> {
  const r = await desfazerCancelamentoDoAdicional(deps.d1, deps.contaId, adicionalId, deps.agora)
  switch (r.resultado) {
    case 'desfeito':
      return json({
        ok: true,
        estado: r.adicional.estado,
        proximaCobrancaEm: r.adicional.proximaCobrancaEm,
      })
    case 'nao_encontrado':
      return NAO_ENCONTRADO()
    case 'nao_da':
      return json(
        {
          motivo: r.motivo,
          erro:
            r.motivo === 'pix'
              ? 'No Pix Automático o cancelamento não volta: contrate o vendedor de novo.'
              : r.motivo === 'assinatura'
                ? 'Desfaça antes o cancelamento da sua assinatura.'
                : 'Não dá mais para desfazer o cancelamento deste vendedor.',
        },
        409,
      )
  }
}

// ---------------------------------------------------------------------------------------------
// POST /api/adicionais/<id>/cartao e /pix: pagar pela tela (prancha 07)
// ---------------------------------------------------------------------------------------------

export async function pagarNoCartaoPelaTela(
  requisicao: Request,
  deps: DependenciasDosAdicionais,
  adicionalId: string,
): Promise<Response> {
  const lido = await lerJson(requisicao)
  if (!lido.ok) return json({ erro: 'Pedido inválido.' }, 400)
  const corpo = esquemaDoCartao.safeParse(lido.corpo)
  if (!corpo.success) return json({ erro: 'Escolha o cartão para pagar.' }, 422)
  let api: ApiDaAbacatePay
  try {
    api = deps.abacatepay()
  } catch (erro) {
    if (erro instanceof AbacatePayNaoConfigurada) {
      return json({ erro: 'Pagamento no cartão indisponível no momento. Tente mais tarde.' }, 503)
    }
    throw erro
  }
  try {
    const r = await pagarAdicionalPelaTelaNoCartao(
      { d1: deps.d1, api, woovi: deps.woovi },
      {
        contaId: deps.contaId,
        adicionalId,
        usuario: deps.usuario,
        cartao: corpo.data.cartao,
        consentimento: corpo.data.consentimento,
        agora: deps.agora,
      },
    )
    switch (r.resultado) {
      case 'pago':
        return json(r)
      case 'processando':
        return json(r, 202)
      case 'recusado':
        return json(r, 402)
      case 'invalido':
      case 'sem_cartao_salvo':
        return json(r, 422)
      case 'em_andamento':
      case 'sem_vaga':
      case 'trocar_do_pix':
        return json(r, 409)
      case 'limite':
        return json(r, 429)
      case 'nao_pode':
        return json({ ...r, erro: MENSAGEM_DO_MOTIVO_AO_PAGAR[r.motivo] }, 409)
      case 'nada_a_pagar':
        return json(r, 404)
    }
  } catch (erro) {
    console.error('vendedor adicional: pagamento pela tela no cartão', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return json({ erro: 'Pagamento no cartão indisponível no momento. Tente mais tarde.' }, 502)
  }
}

export async function pagarNoPixPelaTela(
  requisicao: Request,
  deps: DependenciasDosAdicionais,
  adicionalId: string,
): Promise<Response> {
  if (!meioLiberadoParaAdicional(await modoDosVendedoresAdicionais(deps.d1), 'pix_automatico')) {
    return NAO_ENCONTRADO()
  }
  const lido = await lerJson(requisicao)
  if (!lido.ok) return json({ erro: 'Pedido inválido.' }, 400)
  const pagador = esquemaDoPagador.safeParse(lido.corpo)
  if (!pagador.success) {
    const campos: Record<string, string> = {}
    for (const problema of pagador.error.issues) {
      campos[problema.path.join('.') || 'corpo'] ??= problema.message
    }
    return json({ erro: 'Confira os dados do pagador.', campos }, 422)
  }
  try {
    const r = await reativarPixDoAdicional(
      {
        d1: deps.d1,
        woovi: deps.woovi,
        contaId: deps.contaId,
        usuario: deps.usuario,
        agora: deps.agora,
      },
      adicionalId,
      pagador.data,
    )
    switch (r.situacao) {
      case 'nada_a_pagar':
        return json({ ...r, erro: 'Este vendedor não tem pagamento em aberto.' }, 404)
      case 'nao_pode':
        return json({ ...r, erro: MENSAGEM_DO_MOTIVO_AO_PAGAR[r.motivo] }, 409)
      case 'cartao_em_andamento':
        return json(
          {
            ...r,
            erro: 'O pagamento no cartão deste vendedor ainda está sendo processado. Espere alguns minutos.',
          },
          409,
        )
      default:
        return json(r)
    }
  } catch (erro) {
    if (erro instanceof WooviNaoConfigurada) {
      return json({ erro: 'O Pix Automático está indisponível no momento. Tente o cartão.' }, 503)
    }
    if (erro instanceof PixAbertoAoMesmoTempo) {
      return json(
        {
          erro: 'Seu Pix foi aberto em outra aba ao mesmo tempo. Nada foi cobrado: tente de novo.',
        },
        409,
      )
    }
    if (erro instanceof ErroDaWoovi) {
      console.error('vendedor adicional: Pix pela tela', {
        operacao: erro.operacao,
        status: erro.status,
      })
      return json(
        { erro: 'Não conseguimos falar com o Pix agora. Tente de novo em instantes.' },
        502,
      )
    }
    throw erro
  }
}
