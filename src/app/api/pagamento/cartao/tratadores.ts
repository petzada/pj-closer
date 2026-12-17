// O que cada rota de `/api/pagamento/cartao` faz (T40). Os `route.ts` só montam as dependências
// com a sessão e o ambiente; aqui fica a lógica, testável com o banco em memória.
//
// Rotas que o navegador chama (contrato com a tela de assinatura, T42):
//   POST /api/pagamento/cartao/preparar   { ciclo?, parcelas? }: reserva a vaga e devolve o valor
//                                         para o abacatepay.js, com o ciclo e as parcelas
//   POST /api/pagamento/cartao            { token: 'ctok_...', cpf, celular, consentimento: true,
//                                           valorCentavos, ciclo?, parcelas? } (o valor com que o
//                                           token foi gerado; ciclo `mensal` ou `anual`, parcelas
//                                           1 no mensal e 1 a 3 no anual; sem eles, mensal em 1x;
//                                           aceitouOsTermos: true, o texto passivo do /assinar)
//     403 { resultado: 'aceites_pendentes', erro }: a conta não tem os aceites de termos, política
//     e aviso de risco em vigor e o pedido não trouxe `aceitouOsTermos: true`. Nada é cobrado.
//     400 { resultado: 'ciclo_invalido' | 'parcelas_invalidas', erro }; 409 { resultado:
//     'anual_indisponivel' } com a chave `plano_anual` desligada e { resultado:
//     'anual_com_assinatura_em_vigor' } para quem tem assinatura em vigor.
//     409 { resultado: 'valor_mudou', erro, valorCentavos }: o preço mudou depois do preparo; nada
//     foi cobrado e a tela gera outro token com o valor novo.
//     Planos (seção 20): `plano?: 'essencial' | 'completo'` no corpo do preparar e do pagamento (sem
//     ele, Essencial). 400 { resultado: 'plano_invalido', erro } (só com a chave `planos` ligada;
//     desligada, valor fora da lista é ignorado, como antes); 409 { resultado:
//     'plano_indisponivel', erro } quando pede o Completo com a chave `planos` desligada. O preparar
//     devolve também `plano` (o da reserva) quando o pedido trouxe plano ou a reserva é do Completo.
//     Além das respostas de sempre: 429 { resultado: 'limite', erro } depois de 5 tentativas da
//     conta em 24 horas; e, com uma cobrança antiga ainda sem resposta, o estado dela (200 pago ou
//     202 processando) em vez de uma cobrança nova.
// Rota que a AbacatePay chama:
//   POST /api/pagamento/cartao/aviso      aviso (webhook), conferido e publicado na fila
// Troca do cartão da assinatura ativa (seção 20): GET e POST /api/pagamento/cartao/troca.
//
// O `contaId`, o nome e o e-mail saem da sessão. Valor, plano e período saem da T15.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import {
  AVISO_DE_PAGAMENTO_PARADO_APOS_MS,
  repositorioDeAvisos,
} from '@shared/db/repos/avisos/avisos'
import {
  AbacatePayNaoConfigurada,
  assinarNoCartao,
  conferirAviso,
  lerAviso,
  lerEscolhaDoPlano,
  pagarRenovacaoNoCartao,
  planoDoPedido,
  prepararAssinaturaNoCartao,
  renovacaoEmAberto,
  trocarCartaoDaAssinatura,
  ultimaTrocaDeCartao,
  type ApiDaAbacatePay,
} from '@shared/pagamento/abacatepay'
import { ErroDaWoovi, WooviNaoConfigurada, type ClienteWoovi } from '@shared/pagamento/woovi'
import type { ContextoDoErro } from '@/lib/erros'
import { FALTAM_OS_ACEITES, garantirAceitesDoPagamento } from '../_lib/aceites'

export interface DependenciasDaConta {
  d1: D1Database
  contaId: IdConta
  usuario: { nome: string; email: string }
  agora: number
  /** Lança `AbacatePayNaoConfigurada` sem a chave. */
  api: () => ApiDaAbacatePay
  /**
   * Cliente da Woovi (`null` sem `WOOVI_APP_ID`). Só é usado para encerrar o Pix Automático antigo
   * de quem troca para o cartão.
   */
  woovi?: ClienteWoovi | null
}

const INDISPONIVEL = 'Pagamento no cartão indisponível no momento. Tente mais tarde.'
const PIX_ANTIGO =
  'Não conseguimos encerrar o seu Pix Automático anterior agora. Nada foi cobrado. Tente de novo em instantes.'

function indisponivel(erro: unknown): Response {
  if (erro instanceof WooviNaoConfigurada || erro instanceof ErroDaWoovi) {
    // Troca do Pix para o cartão: sem encerrar o Pix antigo, não troca (sem cobrança dupla).
    console.error('pagamento no cartão: Pix antigo não encerrado', {
      erro: erro instanceof ErroDaWoovi ? `${erro.operacao} ${erro.status}` : erro.message,
    })
    return Response.json(
      { erro: PIX_ANTIGO },
      { status: erro instanceof WooviNaoConfigurada ? 503 : 502 },
    )
  }
  console.error('pagamento no cartão: AbacatePay', {
    erro: erro instanceof Error ? erro.message : 'desconhecido',
  })
  return Response.json(
    { erro: INDISPONIVEL },
    { status: erro instanceof AbacatePayNaoConfigurada ? 503 : 502 },
  )
}

const ERRO_DA_PREPARACAO = {
  ja_assinante: { status: 409, erro: 'Você já tem uma assinatura ativa.' },
  pix_em_andamento: {
    status: 409,
    erro: 'Seu Pix Automático já foi autorizado e a confirmação está chegando. Não é preciso pagar de novo.',
  },
  anual_indisponivel: { status: 409, erro: 'O plano anual não está disponível no momento.' },
  anual_com_assinatura_em_vigor: {
    status: 409,
    erro: 'Sua assinatura mensal ainda está em vigor. O plano anual fica para quando ela terminar.',
  },
  plano_indisponivel: { status: 409, erro: 'O plano Completo não está disponível no momento.' },
} as const

/** Corpo opcional do `preparar` (as telas de antes do anual não mandam nada: mensal). */
async function corpoOpcional(requisicao: Request): Promise<Record<string, unknown> | null> {
  const texto = await requisicao.text().catch(() => '')
  if (!texto.trim()) return {}
  try {
    const lido: unknown = JSON.parse(texto)
    return lido && typeof lido === 'object' ? (lido as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * POST /api/pagamento/cartao/preparar   { ciclo?: 'mensal' | 'anual', parcelas?: 1 | 2 | 3 }
 * Devolve `{ resultado, valorCentavos, ciclo, parcelas }`: o valor é o total que vai ao cartão (no
 * anual parcelado, com o acréscimo) e o ciclo é o da reserva, que pode não ser o pedido se uma
 * cobrança anterior ainda está sem resposta.
 */
export async function preparar(requisicao: Request, deps: DependenciasDaConta) {
  const corpo = await corpoOpcional(requisicao)
  if (!corpo) return Response.json({ erro: 'Pedido inválido.' }, { status: 400 })
  const lida = lerEscolhaDoPlano(
    corpo.ciclo,
    corpo.parcelas,
    await planoDoPedido(deps.d1, corpo.plano),
  )
  if (!lida.ok) {
    return Response.json({ resultado: lida.resultado, erro: lida.erro }, { status: 400 })
  }
  let r: Awaited<ReturnType<typeof prepararAssinaturaNoCartao>>
  try {
    deps.api() // falha fechada antes de reservar a vaga
    r = await prepararAssinaturaNoCartao(
      deps.d1,
      deps.contaId,
      deps.agora,
      undefined,
      deps.woovi ?? null,
      lida.escolha,
    )
  } catch (erro) {
    return indisponivel(erro)
  }
  switch (r.resultado) {
    case 'reservada':
    case 'reativar':
      return Response.json({
        resultado: r.resultado,
        valorCentavos: r.valorCentavos,
        ciclo: r.ciclo,
        parcelas: r.parcelas,
        // Sem plano no pedido e no Essencial, a resposta é a de antes da seção 20.
        ...(lida.escolha.plano !== undefined || r.plano !== 'essencial' ? { plano: r.plano } : {}),
      })
    case 'isenta':
      return Response.json({ resultado: 'isenta' })
    default: {
      const { status, erro } = ERRO_DA_PREPARACAO[r.resultado]
      return Response.json({ resultado: r.resultado, erro }, { status })
    }
  }
}

/** POST /api/pagamento/cartao */
export async function assinar(requisicao: Request, deps: DependenciasDaConta) {
  let corpo: Record<string, unknown>
  try {
    const lido: unknown = await requisicao.json()
    if (!lido || typeof lido !== 'object') throw new Error('corpo')
    corpo = lido as Record<string, unknown>
  } catch {
    return Response.json({ erro: 'Pedido inválido.' }, { status: 400 })
  }
  // Termos, política e aviso de risco antes de cobrar (#392): grava os que faltam se o pedido vier
  // do /assinar com o texto exibido; sem eles, nada é cobrado.
  if (
    !(await garantirAceitesDoPagamento(deps.d1, deps.contaId, corpo.aceitouOsTermos, deps.agora))
  ) {
    return Response.json(
      { resultado: 'aceites_pendentes', erro: FALTAM_OS_ACEITES },
      { status: 403 },
    )
  }
  let api: ApiDaAbacatePay
  try {
    api = deps.api()
  } catch (erro) {
    return indisponivel(erro)
  }

  let r: Awaited<ReturnType<typeof assinarNoCartao>>
  try {
    // Só estes campos são lidos do corpo (o plano, só como escolha: o preço dele sai do servidor);
    // valor e período nunca.
    r = await assinarNoCartao(
      { d1: deps.d1, api, woovi: deps.woovi ?? null },
      {
        contaId: deps.contaId,
        usuario: deps.usuario,
        token: corpo.token,
        cpf: corpo.cpf,
        celular: corpo.celular,
        consentimento: corpo.consentimento,
        valorTokenizado: corpo.valorCentavos,
        ciclo: corpo.ciclo,
        parcelas: corpo.parcelas,
        plano: corpo.plano,
        agora: deps.agora,
      },
    )
  } catch (erro) {
    return indisponivel(erro)
  }

  switch (r.resultado) {
    case 'pago':
    case 'isenta':
      return Response.json({ resultado: r.resultado })
    case 'processando':
      return Response.json({ resultado: 'processando' }, { status: 202 })
    case 'recusado':
      return Response.json(r, { status: 402 })
    case 'invalido':
      return Response.json({ erro: r.erro }, { status: 400 })
    case 'ciclo_invalido':
    case 'parcelas_invalidas':
    case 'plano_invalido':
      return Response.json(r, { status: 400 })
    case 'em_andamento':
    case 'sem_vaga':
    case 'valor_mudou':
      return Response.json(r, { status: 409 })
    case 'limite':
      // A tela mostra `erro` como mostra a recusa (aviso "O pagamento não foi iniciado").
      return Response.json(
        { resultado: 'limite', erro: r.erro },
        {
          status: 429,
          headers: {
            'retry-after': String(Math.max(1, Math.ceil((r.liberaEm - deps.agora) / 1000))),
          },
        },
      )
    default: {
      const { status, erro } = ERRO_DA_PREPARACAO[r.resultado]
      return Response.json({ resultado: r.resultado, erro }, { status })
    }
  }
}

/**
 * GET /api/pagamento/cartao/renovacao
 * A renovação recusada pode ser paga agora? `{ resultado: 'pode', valorCentavos, ciclo, temCartao,
 * novaTentativaEm }`, `{ resultado: 'em_dia' }` ou `{ resultado: 'indisponivel' }`. Não cobra nada.
 */
export async function renovacao(deps: Pick<DependenciasDaConta, 'd1' | 'contaId' | 'agora'>) {
  return Response.json(await renovacaoEmAberto(deps.d1, deps.contaId, deps.agora))
}

/**
 * POST /api/pagamento/cartao/renovacao   { valorCentavos } para o cartão guardado ("Pagar agora"),
 * ou { token: 'ctok_...', cpf, celular, consentimento: true, valorCentavos } para outro cartão.
 * 200 { resultado: 'pago' | 'em_dia' } · 202 { resultado: 'processando' } · 402 { resultado:
 * 'recusado', erro } · 409 { resultado: 'em_andamento' | 'valor_mudou' | 'sem_cartao' |
 * 'indisponivel', erro } · 429 { resultado: 'limite', erro, liberaEm } · 400 { erro }.
 * A recusa não conta como nova tentativa automática (#547).
 */
export async function pagarRenovacao(requisicao: Request, deps: DependenciasDaConta) {
  const corpo = await corpoOpcional(requisicao)
  if (!corpo) return Response.json({ erro: 'Pedido inválido.' }, { status: 400 })
  let r: Awaited<ReturnType<typeof pagarRenovacaoNoCartao>>
  try {
    const comOutroCartao = corpo.token !== undefined && corpo.token !== null
    // Só estes campos são lidos do corpo; valor, plano e período nunca.
    r = await pagarRenovacaoNoCartao(
      { d1: deps.d1, api: deps.api() },
      {
        contaId: deps.contaId,
        valorTokenizado: corpo.valorCentavos,
        agora: deps.agora,
        ...(comOutroCartao
          ? {
              token: corpo.token,
              cpf: corpo.cpf,
              celular: corpo.celular,
              consentimento: corpo.consentimento,
              usuario: deps.usuario,
            }
          : {}),
      },
    )
  } catch (erro) {
    return indisponivel(erro)
  }
  switch (r.resultado) {
    case 'pago':
    case 'em_dia':
      return Response.json({ resultado: r.resultado })
    case 'processando':
      return Response.json({ resultado: 'processando' }, { status: 202 })
    case 'recusado':
      return Response.json(r, { status: 402 })
    case 'invalido':
      return Response.json({ erro: r.erro }, { status: 400 })
    case 'limite':
      return Response.json(r, { status: 429 })
    case 'indisponivel':
      return Response.json(
        { resultado: 'indisponivel', erro: 'Esta assinatura não tem pagamento para fazer agora.' },
        { status: 409 },
      )
    default:
      return Response.json(r, { status: 409 })
  }
}

/**
 * GET /api/pagamento/cartao/troca: a última troca de cartão das últimas 24 horas (o recado em
 * Conta › Assinatura). `{ ultima: UltimaTrocaDeCartao | null }`.
 */
export async function ultimaTroca(deps: Pick<DependenciasDaConta, 'd1' | 'contaId' | 'agora'>) {
  return Response.json({ ultima: await ultimaTrocaDeCartao(deps.d1, deps.contaId, deps.agora) })
}

/**
 * POST /api/pagamento/cartao/troca   { token: 'ctok_...', cpf, celular, consentimento: true }
 * Troca o cartão da assinatura ativa no cartão, com a cobrança de validação de R$ 1,00 cuja
 * devolução é pedida na hora (seção 20). 200 { resultado: 'trocado' } · 202 { resultado: 'processando' } · 402 {
 * resultado: 'recusado', erro } · 409 { resultado: 'em_andamento' | 'indisponivel', erro } · 429 {
 * resultado: 'limite', erro, liberaEm } · 400 { erro }. Do corpo só saem o token, o CPF, o celular
 * e a autorização: o valor da validação, o plano, o preço e as datas nunca.
 */
export async function trocarCartao(requisicao: Request, deps: DependenciasDaConta) {
  const corpo = await corpoOpcional(requisicao)
  if (!corpo) return Response.json({ erro: 'Pedido inválido.' }, { status: 400 })
  let r: Awaited<ReturnType<typeof trocarCartaoDaAssinatura>>
  try {
    r = await trocarCartaoDaAssinatura(
      { d1: deps.d1, api: deps.api() },
      {
        contaId: deps.contaId,
        usuario: deps.usuario,
        token: corpo.token,
        cpf: corpo.cpf,
        celular: corpo.celular,
        consentimento: corpo.consentimento,
        agora: deps.agora,
      },
    )
  } catch (erro) {
    return indisponivel(erro)
  }
  switch (r.resultado) {
    case 'trocado':
      return Response.json(r)
    case 'processando':
      return Response.json(r, { status: 202 })
    case 'recusado':
      return Response.json(r, { status: 402 })
    case 'invalido':
      return Response.json({ erro: r.erro }, { status: 400 })
    case 'limite':
      return Response.json(r, { status: 429 })
    case 'indisponivel':
      return Response.json(
        {
          resultado: 'indisponivel',
          erro: 'A troca de cartão vale só para a assinatura ativa no cartão.',
        },
        { status: 409 },
      )
    default:
      return Response.json(r, { status: 409 })
  }
}

export interface DependenciasDoAviso {
  d1: D1Database
  /** Produtor da fila de avisos (`env.FILA_AVISOS`). */
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
  /** `ABACATEPAY_WEBHOOK_SECRET`. Sem ele, nenhum aviso é aceito. */
  segredo: string | undefined
  agora: number
  /** Só para testes: chave da assinatura do aviso. */
  chaveDaAssinatura?: string
  /** Envia ao Sentry (`relatarErro` de `@/lib/erros`). Nunca lança. */
  relatar?: (erro: unknown, contexto: ContextoDoErro) => Promise<void>
}

const ROTA_DO_AVISO = '/api/pagamento/cartao/aviso'

/**
 * Aviso recusado que trazia segredo ou assinatura: um cadastro do webhook com segredo antigo, ou
 * alguém tentando forjar. Vai ao Sentry como aviso, agrupado num só problema. Nunca leva a URL (o
 * segredo pode estar nela), o segredo, a assinatura nem o corpo.
 */
function recusaComCredencial(): Error {
  const erro = new Error('aviso da AbacatePay recusado: segredo ou assinatura não conferem')
  erro.name = 'AvisoRecusado'
  // Sem pilha: apontaria para cá, e o que importa é o cadastro do webhook no painel.
  erro.stack = undefined
  return erro
}

/** Aviso real da AbacatePay tem poucos KB. O corpo é lido antes da conferência: tem teto. */
export const TAMANHO_MAXIMO_DO_AVISO = 64 * 1024

/** Eventos que pedem ação no cartão. Os demais são aceitos (200) e descartados. */
const EVENTOS_DO_CARTAO = /^transparent\.(completed|refunded|disputed|lost)$/

/** Eventos cujo aviso traz a `metadata` da cobrança (visto em avisos reais de produção). */
const EVENTOS_COM_METADATA_CONFERIDA = new Set(['transparent.completed', 'transparent.refunded'])

/**
 * POST /api/pagamento/cartao/aviso
 * Confere a autenticidade, grava o aviso uma vez (`avisos_recebidos`), publica `cobranca.aviso`
 * na fila e responde rápido. O processamento (consultando a cobrança na API) é do motor.
 */
export async function receberAviso(requisicao: Request, deps: DependenciasDoAviso) {
  const declarado = Number(requisicao.headers.get('content-length') ?? '0')
  if (declarado > TAMANHO_MAXIMO_DO_AVISO) return Response.json({ ok: false }, { status: 413 })
  const corpoBruto = await requisicao.text()
  if (corpoBruto.length > TAMANHO_MAXIMO_DO_AVISO) {
    return Response.json({ ok: false }, { status: 413 })
  }
  const url = new URL(requisicao.url)
  const segredoRecebido =
    requisicao.headers.get('x-webhook-secret') ?? url.searchParams.get('webhookSecret')
  const assinatura = requisicao.headers.get('x-webhook-signature')
  const conferencia = await conferirAviso({
    corpoBruto,
    segredoRecebido,
    assinatura,
    segredoConfigurado: deps.segredo,
    chaveDaAssinatura: deps.chaveDaAssinatura,
  })
  if (conferencia === 'nao_configurado') {
    console.error('aviso da AbacatePay recusado: ABACATEPAY_WEBHOOK_SECRET não configurado')
    // 503: a AbacatePay tenta de novo e o aviso entra quando o segredo for cadastrado.
    return Response.json({ ok: false }, { status: 503 })
  }
  if (conferencia === 'invalido') {
    console.warn('aviso da AbacatePay com segredo ou assinatura inválidos')
    if ((segredoRecebido || assinatura) && deps.relatar) {
      await deps.relatar(recusaComCredencial(), {
        rota: ROTA_DO_AVISO,
        etiquetas: { provedor: 'abacatepay', evento: 'aviso_recusado' },
        agrupamento: ['aviso_recusado', 'abacatepay'],
      })
    }
    return Response.json({ ok: false }, { status: 401 })
  }

  const aviso = lerAviso(corpoBruto)
  if (!aviso) return Response.json({ ok: false }, { status: 400 })
  // A conta da AbacatePay é compartilhada com outros sistemas e todo evento dela chega aqui: a
  // cobrança de outro sistema é descartada sem gravar, publicar nem consultar a API. Só nos eventos
  // em que a metadata do aviso foi conferida em avisos reais (a da cobrança); contestação sempre vai
  // ao motor, que confere na API.
  if (aviso.deOutroSistema && EVENTOS_COM_METADATA_CONFERIDA.has(aviso.evento)) {
    return Response.json({ ok: true, ignorado: true })
  }
  if (!EVENTOS_DO_CARTAO.test(aviso.evento) || !aviso.cobrancaId) {
    return Response.json({ ok: true, ignorado: true })
  }

  try {
    const registrado = await repositorioDeAvisos(deps.d1).registrar(
      {
        provedor: 'abacatepay',
        idNoProvedor: aviso.id,
        instancia: null,
        tipo: aviso.evento,
        // Só o mínimo: nada do pagador.
        corpo: aviso,
      },
      deps.agora,
      { paradoAposMs: AVISO_DE_PAGAMENTO_PARADO_APOS_MS },
    )
    if (registrado.publicar) {
      await deps.fila.send({ tipo: 'cobranca.aviso', avisoId: registrado.id })
    }
    return Response.json({ ok: true, novo: registrado.novo })
  } catch (erro) {
    console.error('aviso da AbacatePay não gravado', {
      erro: erro instanceof Error ? erro.message : String(erro),
    })
    // 500: a AbacatePay reenvia em segundos e o aviso já gravado é publicado de novo. Se ela não
    // reenviar, a conferência do motor publica (`motor/src/avisos/conferencia.ts`).
    return Response.json({ ok: false }, { status: 500 })
  }
}
