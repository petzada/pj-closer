// Assinatura no cartão pela AbacatePay, com a recorrência controlada pelo nosso servidor.
//
// A AbacatePay não guarda a nossa assinatura: cada mês é uma cobrança avulsa no checkout
// transparente. O que fica no provedor é o cliente (`cust_...`, com nome, e-mail, CPF e celular) e o
// cartão (o `cardToken` permanente que a primeira cobrança devolve). No nosso banco ficam só os dois
// identificadores, em `assinaturas.idDoClienteNoProvedor` e `assinaturas.idNoProvedor`. Número do
// cartão nunca passa pelo nosso servidor (o navegador tokeniza com o abacatepay.js).
//
// Idempotência: toda cobrança ganha ANTES uma chave nossa, gravada em `pagamentos.idNoProvedor` por
// `registrarCobrancaCriada` e enviada à AbacatePay em `metadata`. A AbacatePay não documenta chave
// de idempotência; por isso a cobrança só é enviada por quem acabou de criar a linha, e uma resposta
// perdida é conciliada pela listagem (metadata) em vez de cobrar de novo.
// - Adesão (cliente presente): `cartao:<assinatura>:adesao:<aleatório>`.
// - Renovação e nova tentativa: `cartao:<assinatura>:<fim do período>:<próxima cobrança>`. A nova
//   tentativa tem outra "próxima cobrança" (1 ou 2 dias depois da falha), então outra chave.
//
// Valor, plano e período saem sempre da T15 (`registrarCobrancaCriada`), nunca do navegador.
//
// Plano anual (decisões, seção 17): do navegador vêm só o ciclo e as parcelas (`EscolhaDoPlano`).
// O anual exige a chave `plano_anual` ligada e nenhuma assinatura em vigor; o total das parcelas
// (`totalDoAnual`) sai do servidor e vai à AbacatePay em `amount`, com `installmentCount`. A
// renovação do anual é sempre em 1x, pelo preço gravado.
//
// Planos (decisões, seção 20): o pedido pode trazer `plano` (`essencial`, o padrão, ou `completo`).
// O Completo só com a chave `configuracoes.planos` ligada; o preço dele sai de `precoDoPlano` (via
// `reservarVaga`), sem promoção nem oferta; o presente de indicação vale nos dois planos e nos dois
// ciclos (30% na primeira cobrança, `valorDaAdesao`). Sem `plano` no pedido, tudo segue como antes.
import type { D1Database } from '@cloudflare/workers-types'
import { ehParcelasDoAnual, type ConfiguracaoDoPlano } from '../../assinatura'
import {
  acrescimoDaSubida,
  diasContadosNaSubida,
  precoDepoisDeSubir,
  valorDaSubidaAgora,
  VALOR_MINIMO_DA_SUBIDA_CENTAVOS,
  type MotivoDaSubidaNegada,
  PLANOS_DA_TROCA_HERDADA,
} from '../../assinatura/planos'
import {
  CICLOS_DA_ASSINATURA,
  type CicloDaAssinatura,
  PLANOS_HERDADOS,
  type EscolhaDoPlano,
  type ParcelasDoAnual,
  type PlanoDaAssinatura,
} from '../../contratos/assinatura'
import type { IdConta } from '../../contratos/conta'
import type { Instante } from '../../contratos/tempo'
import {
  repositorioDeAssinaturas,
  type Assinatura,
  type CobrancaDevida,
  type LimiteDeTentativas,
} from '../../db/repos/assinaturas/assinaturas'
import { planoAnualLigado } from '../../db/repos/assinaturas/plano-anual'
import { planosLigados } from '../../db/repos/assinaturas/planos'
import { repositorioDeTrocasDeCartao } from '../../db/repos/assinaturas/trocas-de-cartao'
import { repositorioDeCobrancaDosAdicionais } from '../../db/repos/adicionais/cobranca'
import { avisarContestacao, avisarFundador } from '../../db/repos/fundador/avisos'
import { conferirTrocaDeMeio, prepararTrocaDeMeio } from '../troca'
import type { ClienteWoovi } from '../woovi/cliente'
import {
  ErroDaAbacatePay,
  type ApiDaAbacatePay,
  type CobrancaNoCartao,
  type DadosDoPagador,
} from './cliente'

export const PROVEDOR = 'abacatepay' as const
/** Campo de `metadata` da cobrança com a nossa chave. */
export const CAMPO_DA_CHAVE = 'pj_closer_cobranca'

export const MENSAGEM_DE_RECUSA =
  'Pagamento recusado pelo cartão. Confira os dados ou use outro cartão.'

export function chaveDaAdesao(assinaturaId: string): string {
  return `cartao:${assinaturaId}:adesao:${crypto.randomUUID()}`
}

export function chaveDaRenovacao(
  assinaturaId: string,
  periodoAte: Instante | null,
  proximaCobrancaEm: Instante,
): string {
  return `cartao:${assinaturaId}:${periodoAte ?? 'sem-periodo'}:${proximaCobrancaEm}`
}

export function ehChaveDeAdesao(chave: string): boolean {
  return /^cartao:[^:]+:adesao:/.test(chave)
}

/**
 * A diferença da subida ao Completo (seção 20) tem o formato da adesão (`cartao:<id>:adesao:...`):
 * é cobrança com a pessoa presente, conta no mesmo teto de tentativas e no mesmo lote atômico.
 */
export function chaveDaSubida(assinaturaId: string): string {
  return `cartao:${assinaturaId}:adesao:subida-${crypto.randomUUID()}`
}

export function ehChaveDaSubida(chave: string): boolean {
  return /^cartao:[^:]+:adesao:subida-/.test(chave)
}

/**
 * A cobrança de validação da troca de cartão (seção 20, `./troca-de-cartao.ts`). Não tem o formato
 * da adesão nem o da renovação: nunca vira pagamento da assinatura (fica em `trocas_de_cartao`).
 */
export function chaveDaTroca(assinaturaId: string): string {
  return `cartao:${assinaturaId}:troca:${crypto.randomUUID()}`
}

export function ehChaveDaTroca(chave: string): boolean {
  return /^cartao:[^:]+:troca:/.test(chave)
}

/**
 * Uma troca de cartão que valeu é mais nova que a cobrança `chave` (aviso antigo ou repetido da
 * adesão): o token dessa cobrança não regrava o cartão por cima da troca. Sem o pagamento registrado,
 * qualquer troca que valeu conta como mais nova.
 */
async function trocaDeCartaoMaisNova(
  d1: D1Database,
  contaId: IdConta,
  chave: string,
): Promise<boolean> {
  const pagamento = (await repositorioDeAssinaturas(d1, contaId).historico(40)).find(
    (p) => p.provedor === PROVEDOR && p.idNoProvedor === chave,
  )
  return repositorioDeTrocasDeCartao(d1, contaId).trocadaDepoisDe(pagamento?.criadoEm ?? 0)
}

/**
 * A chave nossa na cobrança do provedor (`null` se a cobrança não é do PJ Closer): `cartao:` é da
 * assinatura e `adicional:` do vendedor adicional (`./adicional.ts`). Quem aplica despacha pelo
 * prefixo (`ehChaveDeAdicional`).
 */
export function chaveDaCobranca(cobranca: Pick<CobrancaNoCartao, 'metadata'>): string | null {
  const chave = cobranca.metadata?.[CAMPO_DA_CHAVE]
  return typeof chave === 'string' &&
    (chave.startsWith('cartao:') || chave.startsWith('adicional:'))
    ? chave
    : null
}

/** Cobrança do vendedor adicional (`adicional:<id>:...`), com pagamentos e regras próprios. */
export function ehChaveDeAdicional(chave: string): boolean {
  return chave.startsWith('adicional:')
}

// ---------------------------------------------------------------------------------------------
// Busca de cobranças do PJ Closer na listagem (conta da AbacatePay compartilhada)
// ---------------------------------------------------------------------------------------------

/**
 * Teto de páginas por busca (100 cobranças cada). Com o filtro de data, só passa disto se a conta
 * inteira (todos os sistemas) tiver mais de 2.000 cobranças no cartão desde o dia procurado.
 */
export const PAGINAS_NA_BUSCA = 20
/** Teto menor no caminho com alguém esperando (novo clique no pagamento). */
export const PAGINAS_NA_BUSCA_INTERATIVA = 5

/**
 * Folga de relógio entre o nosso `criadoEm` e o `createdAt` do provedor. A linha do pagamento é
 * gravada antes de a cobrança ser enviada, então a cobrança nunca é mais antiga que a linha.
 */
const FOLGA_DE_RELOGIO_MS = 60 * 60_000

/** Primeiro dia aceito pelo filtro de data da AbacatePay. */
const PRIMEIRO_DIA_DO_FILTRO = '2024-01-01'

export interface CobrancaProcurada {
  chave: string
  /** Quando a linha do pagamento foi gravada (antes do envio ao provedor). */
  criadoEm: Instante
}

export interface BuscaDeCobrancas {
  /** Chave nossa -> cobrança da listagem (pode vir sem o token do cartão). */
  encontradas: Map<string, CobrancaNoCartao>
  /** A busca leu tudo o que podia conter as chaves procuradas (ou resolveu todas). */
  completa: boolean
  /**
   * A ausência da chave está provada: a listagem acabou, ou (vindo da mais nova para a mais antiga)
   * já passou de cobranças mais antigas que ela. Fora disso (teto de páginas, erro ou rate limit
   * no meio) a resposta é "não sei", e quem chama não pode tratar a cobrança como não enviada.
   */
  naoSaiu(chave: string): boolean
}

/**
 * Dia (`AAAA-MM-DD`) para o filtro `startDate`, com um dia de folga: o filtro é no horário de
 * Brasília e o dia UTC de `instante - 24 h` nunca passa do dia de Brasília de `instante`.
 */
export function diaDoFiltro(instante: Instante): string {
  const dia = new Date(instante - 24 * 60 * 60_000).toISOString().slice(0, 10)
  return dia < PRIMEIRO_DIA_DO_FILTRO ? PRIMEIRO_DIA_DO_FILTRO : dia
}

/** `createdAt` em ms, só com fuso explícito (sem fuso o Worker leria como UTC e erraria 3 h). */
function instanteDaCobranca(createdAt: string | null | undefined): number | null {
  if (!createdAt || !/([zZ]|[+-]\d\d:?\d\d)$/.test(createdAt)) return null
  const instante = Date.parse(createdAt)
  return Number.isFinite(instante) ? instante : null
}

/**
 * Procura cobranças do PJ Closer pela chave em `metadata`, paginando a listagem da AbacatePay. A
 * conta é compartilhada (Ceremony, Barbearia e outros), então a cobrança procurada pode estar
 * depois das 100 primeiras. Cobranças de outros sistemas (sem a nossa chave) são puladas sem
 * processamento. Para quando achou ou provou a ausência de todas as chaves, quando a listagem
 * acaba (o filtro de data limita ao período desde a procurada mais antiga) ou no teto de páginas.
 *
 * Erro na primeira página sobe (nada foi lido). Erro depois dela (rede, 429) encerra a busca como
 * incompleta, com o que já foi achado. Nunca registra corpo da resposta (traz dados do pagador).
 */
export async function buscarCobrancasPorChave(
  api: Pick<ApiDaAbacatePay, 'listarCobrancas'>,
  procuradas: readonly CobrancaProcurada[],
  opcoes: {
    paginas?: number
    /** Lê a chave da cobrança. Padrão: as chaves herdadas (`chaveDaCobranca`). */
    chaveDe?: (cobranca: Pick<CobrancaNoCartao, 'metadata'>) => string | null
  } = {},
): Promise<BuscaDeCobrancas> {
  const chaveDe = opcoes.chaveDe ?? chaveDaCobranca
  const criadaEm = new Map<string, Instante>()
  for (const p of procuradas) {
    criadaEm.set(p.chave, Math.min(p.criadoEm, criadaEm.get(p.chave) ?? Infinity))
  }
  const encontradas = new Map<string, CobrancaNoCartao>()
  /** `createdAt` do último item lido (de qualquer sistema). */
  let maisAntigaLida = Infinity
  /** A ordem da listagem saiu do esperado (ou veio data sem fuso): sem prova por data. */
  let semProvaPorData = false
  let completa = false
  const naoSaiu = (chave: string) => {
    const criada = criadaEm.get(chave)
    if (criada === undefined || encontradas.has(chave)) return false
    return completa || (!semProvaPorData && maisAntigaLida < criada - FOLGA_DE_RELOGIO_MS)
  }
  const resolvida = (chave: string) => encontradas.has(chave) || naoSaiu(chave)
  const resultado = (): BuscaDeCobrancas => ({ encontradas, completa, naoSaiu })

  if (criadaEm.size === 0) {
    completa = true
    return resultado()
  }
  const desde = diaDoFiltro(Math.min(...criadaEm.values()))
  const teto = opcoes.paginas ?? PAGINAS_NA_BUSCA
  const cursoresVistos = new Set<string>()
  let apos: string | undefined
  for (let pagina = 0; pagina < teto; pagina++) {
    let lida: Awaited<ReturnType<ApiDaAbacatePay['listarCobrancas']>>
    try {
      lida = await api.listarCobrancas({ desde, ...(apos ? { apos } : {}) })
    } catch (erro) {
      if (pagina === 0) throw erro
      console.error('busca de cobranças no cartão: página falhou, busca incompleta', {
        pagina,
        erro: erro instanceof Error ? erro.name : 'desconhecido',
        status: erro instanceof ErroDaAbacatePay ? erro.status : undefined,
      })
      return resultado()
    }
    for (const cobranca of lida.cobrancas) {
      const instante = instanteDaCobranca(cobranca.createdAt)
      if (instante === null || instante > maisAntigaLida) {
        // Data sem fuso ou item mais novo que o anterior: a ordem não é confiável nesta busca.
        semProvaPorData = true
      } else {
        maisAntigaLida = instante
      }
      const chave = chaveDe(cobranca)
      if (chave && criadaEm.has(chave) && !encontradas.has(chave)) {
        encontradas.set(chave, cobranca)
      }
    }
    if (lida.ultima || [...criadaEm.keys()].every(resolvida)) {
      completa = true
      return resultado()
    }
    // Sem cursor (ou cursor repetido) e sem confirmação de fim: não dá para afirmar que acabou.
    if (!lida.proxima || cursoresVistos.has(lida.proxima)) return resultado()
    cursoresVistos.add(lida.proxima)
    apos = lida.proxima
  }
  console.error('busca de cobranças no cartão: teto de páginas atingido, busca incompleta', {
    paginas: teto,
    semResposta: [...criadaEm.keys()].filter((c) => !resolvida(c)).length,
  })
  return resultado()
}

// ---------------------------------------------------------------------------------------------
// Validação dos dados do pagador (vêm do navegador, mas não decidem valor)
// ---------------------------------------------------------------------------------------------

export function soDigitos(valor: string): string {
  return valor.replace(/\D/g, '')
}

/** CPF com dígitos verificadores corretos. */
export function cpfValido(valor: string): boolean {
  const cpf = soDigitos(valor)
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false
  const digito = (ate: number) => {
    let soma = 0
    for (let i = 0; i < ate; i++) soma += Number(cpf[i]) * (ate + 1 - i)
    const resto = (soma * 10) % 11
    return resto === 10 ? 0 : resto
  }
  return digito(9) === Number(cpf[9]) && digito(10) === Number(cpf[10])
}

/** Celular brasileiro com DDD (10 ou 11 dígitos), com ou sem o 55 na frente. */
export function celularValido(valor: string): string | null {
  let digitos = soDigitos(valor)
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) {
    digitos = digitos.slice(2)
  }
  return digitos.length === 10 || digitos.length === 11 ? digitos : null
}

// ---------------------------------------------------------------------------------------------
// Aplicar o resultado de uma cobrança (resposta da criação, aviso ou conciliação)
// ---------------------------------------------------------------------------------------------

export type ResultadoDaAplicacao =
  | 'pago'
  | 'pendente'
  | 'recusado'
  | 'estornado'
  | 'disputa'
  | 'valor_divergente'
  | 'sem_vaga'
  /**
   * A diferença da subida ao Completo foi paga, mas a subida já não cabia (cancelou, venceu): o
   * plano não muda e o fundador devolve o valor à mão (alerta e aviso no Telegram).
   */
  | 'subida_a_devolver'
  | 'repetido'
  | 'ignorado'

/**
 * Leva o status da cobrança no provedor para a T15. Idempotente: a T15 amarra cada fato à chave da
 * cobrança. `cobranca` precisa ter vindo da API (resposta da criação, `get` ou `list`), nunca só do
 * corpo de um aviso.
 */
export async function aplicarCobranca(
  d1: D1Database,
  contaId: IdConta,
  chave: string,
  cobranca: CobrancaNoCartao,
  agora: Instante,
): Promise<ResultadoDaAplicacao> {
  // Cobrança de vendedor adicional nunca vira fato da assinatura (quem trata é `aplicarCobrancaDoAdicional`).
  if (ehChaveDeAdicional(chave)) return 'ignorado'
  // A validação da troca de cartão também não (quem trata é `aplicarCobrancaDaTroca`): o estorno
  // dela, aqui, encerraria a assinatura.
  if (ehChaveDaTroca(chave)) return 'ignorado'
  const repo = repositorioDeAssinaturas(d1, contaId)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  const registro = { contaId, chave, cobrancaId: cobranca.id }
  // A diferença da subida ao Completo tem regras próprias (não cobre período nem troca o cartão).
  if (ehChaveDaSubida(chave)) return aplicarCobrancaDaSubida(d1, contaId, fato, cobranca, registro)

  // Cartão aprovado na adesão: guarda o token permanente para as próximas cobranças. Se a
  // assinatura já trocou para o Pix nesse meio-tempo, o cartão não volta a ser o meio dela.
  if (
    (cobranca.status === 'APPROVED' ||
      cobranca.status === 'PAID' ||
      cobranca.status === 'PENDING') &&
    cobranca.cardToken &&
    ehChaveDeAdesao(chave)
  ) {
    const atual = await repo.obter()
    if (
      atual &&
      atual.meio === 'cartao' &&
      atual.idNoProvedor !== cobranca.cardToken &&
      !(await trocaDeCartaoMaisNova(d1, contaId, chave))
    ) {
      await repo.vincularProvedor({ provedor: PROVEDOR, idNoProvedor: cobranca.cardToken, agora })
    }
  }

  switch (cobranca.status) {
    case 'APPROVED':
    case 'PAID': {
      const r = await repo.registrarPagamentoConfirmado({
        ...fato,
        valorCentavos: cobranca.amount,
        pagoEm: agora,
      })
      switch (r.resultado) {
        case 'aplicado':
        case 'repetido':
          return r.resultado === 'aplicado' ? 'pago' : 'repetido'
        case 'valor_divergente':
          console.error('ALERTA cobrança no cartão com valor abaixo do preço: conferir à mão', {
            ...registro,
            valorCentavos: cobranca.amount,
          })
          return 'valor_divergente'
        case 'sem_vaga':
          console.error('ALERTA pagamento no cartão sem vaga: reembolsar manualmente', registro)
          return 'sem_vaga'
        default:
          console.error('cobrança no cartão sem assinatura correspondente', {
            ...registro,
            resultado: r.resultado,
          })
          return 'ignorado'
      }
    }
    case 'FAILED':
    case 'CANCELLED':
    case 'EXPIRED': {
      // Na adesão a reserva não muda com a falha (o usuário pode tentar outro cartão); a T15 só
      // conta a falha uma vez por chave. Para quem chama, a cobrança foi recusada do mesmo jeito.
      await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Cobrança recusada pelo cartão.' })
      return 'recusado'
    }
    case 'REFUNDED': {
      const r = await repo.registrarEstorno(fato)
      if (r.resultado === 'aplicado' || r.resultado === 'repetido') {
        // Estorno da assinatura encerra os vendedores adicionais na hora (seção 16). As
        // recorrências do Pix deles a rotina de cobrança cancela na Woovi.
        await repositorioDeCobrancaDosAdicionais(d1, contaId).encerrarTodos(agora)
      }
      if (r.resultado === 'aplicado') return 'estornado'
      if (r.resultado === 'repetido') return 'repetido'
      // Estornada antes de ser registrada como paga: para nós, a cobrança não entrou.
      await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Cobrança estornada pelo provedor.' })
      return 'estornado'
    }
    case 'UNDER_DISPUTE':
      // Contestação aberta (chargeback). A assinatura não muda: o fundador é avisado no Telegram
      // (uma vez por cobrança) e decide. Se for perdida, a cobrança vira REFUNDED e encerra.
      console.error('ALERTA contestação aberta numa cobrança no cartão', registro)
      await avisarContestacao(
        d1,
        contaId,
        {
          provedor: PROVEDOR,
          fase: 'aberta',
          referencia: cobranca.id,
          valorCentavos: cobranca.amount,
        },
        agora,
      )
      return 'disputa'
    default:
      return 'pendente'
  }
}

/**
 * O resultado da cobrança da subida ao Completo. Paga: a subida é gravada (`confirmarSubidaPaga`,
 * idempotente). Recusada: nada muda.
 * Estornada: a assinatura não muda e o fundador decide (alerta).
 */
async function aplicarCobrancaDaSubida(
  d1: D1Database,
  contaId: IdConta,
  fato: { provedor: typeof PROVEDOR; idNoProvedor: string; agora: Instante },
  cobranca: CobrancaNoCartao,
  registro: { contaId: IdConta; chave: string; cobrancaId: string },
): Promise<ResultadoDaAplicacao> {
  const repo = repositorioDeAssinaturas(d1, contaId)
  switch (cobranca.status) {
    case 'APPROVED':
    case 'PAID': {
      const r = await repo.confirmarSubidaPaga({
        ...fato,
        valorCentavos: cobranca.amount,
        pagoEm: fato.agora,
      })
      switch (r.resultado) {
        case 'subiu':
          return 'pago'
        case 'repetido':
          return 'repetido'
        case 'valor_divergente':
          return 'valor_divergente'
        case 'recusada_depois_de_paga':
          // O alerta no log já saiu do repositório; o fundador recebe o aviso para devolver.
          await avisarFundador(
            d1,
            {
              chave: `subida-a-devolver:${registro.chave}`,
              texto: [
                '🚨 Subida ao Completo paga e não aplicada',
                `Conta: ${contaId}`,
                `Valor: R$ ${(cobranca.amount / 100).toFixed(2).replace('.', ',')}`,
                `Motivo: ${r.motivo}`,
                `Cobrança no provedor: ${cobranca.id}`,
                'O plano não mudou. Devolva o valor pelo painel da AbacatePay.',
              ].join('\n'),
            },
            fato.agora,
          )
          return 'subida_a_devolver'
        default:
          console.error('cobrança da subida sem pagamento correspondente', registro)
          return 'ignorado'
      }
    }
    case 'FAILED':
    case 'CANCELLED':
    case 'EXPIRED':
      await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Cobrança recusada pelo cartão.' })
      return 'recusado'
    case 'REFUNDED':
      return (await repo.registrarEstornoDaSubida(fato)) === 'repetido' ? 'repetido' : 'estornado'
    case 'UNDER_DISPUTE':
      console.error('ALERTA contestação aberta na cobrança da subida ao Completo', registro)
      await avisarContestacao(
        d1,
        contaId,
        {
          provedor: PROVEDOR,
          fase: 'aberta',
          referencia: cobranca.id,
          valorCentavos: cobranca.amount,
        },
        fato.agora,
      )
      return 'disputa'
    default:
      return 'pendente'
  }
}

/** Recusa = 4xx da API. Tempo esgotado, rede, 408, 429 e 5xx = resultado desconhecido. */
export function ehRecusa(erro: unknown): boolean {
  return (
    erro instanceof ErroDaAbacatePay &&
    erro.status >= 400 &&
    erro.status < 500 &&
    erro.status !== 408 &&
    erro.status !== 429
  )
}

export type Envio =
  | { tipo: 'cobranca'; cobranca: CobrancaNoCartao }
  | { tipo: 'recusa'; motivo: string }
  | { tipo: 'desconhecido' }

export async function enviarCobranca(
  api: ApiDaAbacatePay,
  entrada: Parameters<ApiDaAbacatePay['cobrarCartao']>[0],
): Promise<Envio> {
  try {
    return { tipo: 'cobranca', cobranca: await api.cobrarCartao(entrada) }
  } catch (erro) {
    if (ehRecusa(erro)) return { tipo: 'recusa', motivo: (erro as Error).message.slice(0, 300) }
    console.error('cobrança no cartão sem resposta: fica para a conciliação', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return { tipo: 'desconhecido' }
  }
}

// ---------------------------------------------------------------------------------------------
// Adesão (cliente presente)
// ---------------------------------------------------------------------------------------------

/** O mensal, como sempre foi (pedido sem ciclo nem parcelas, das telas de antes do anual). */
export const ESCOLHA_DO_MENSAL: EscolhaDoPlano = { ciclo: 'mensal', parcelas: 1 }

export type EscolhaLida =
  | { ok: true; escolha: EscolhaDoPlano }
  | {
      ok: false
      resultado: 'ciclo_invalido' | 'parcelas_invalidas' | 'plano_invalido'
      erro: string
    }

/**
 * Lê o plano do pedido (seção 20): ausente é `inicial` (devolvido como `undefined`, para a
 * escolha ficar igual à de antes da seção 20); fora dos planos da troca herdada (o `escala` só sai
 * pelo checkout da fase A), `null`. Os nomes herdados (`essencial`, `completo`) são traduzidos.
 */
export function lerPlanoDoPedido(plano: unknown): PlanoDaAssinatura | undefined | null {
  if (plano === undefined || plano === null) return undefined
  // Os nomes herdados (`essencial`, `completo`) ainda chegam de telas e pedidos antigos.
  const lido = typeof plano === 'string' ? (PLANOS_HERDADOS[plano] ?? plano) : plano
  return PLANOS_DA_TROCA_HERDADA.find((p) => p === lido) ?? null
}

/**
 * O plano do pedido, como as rotas o leem: com a chave `configuracoes.planos` desligada, um valor
 * fora da lista é ignorado (antes da seção 20 o campo não existia e qualquer coisa nele era
 * ignorada); com ela ligada, vai adiante e é recusado (`plano_invalido`). `crescimento` (ou o herdado
 * `completo`) passa sempre:
 * quem reserva recusa com a chave desligada (`plano_indisponivel`).
 */
export async function planoDoPedido(d1: D1Database, plano: unknown): Promise<unknown> {
  if (plano === undefined || plano === null || lerPlanoDoPedido(plano) !== null) return plano
  return (await planosLigados(d1)) ? plano : undefined
}

/**
 * Lê o ciclo, as parcelas e o plano do pedido (seções 17 e 20). Sem ciclo, mensal; sem parcelas,
 * 1; sem plano, Essencial. O mensal só vai em 1x; o anual, em 1x a 3x, nos dois planos (decisão
 * do fundador). Valor e total nunca vêm daqui.
 */
export function lerEscolhaDoPlano(ciclo: unknown, parcelas: unknown, plano?: unknown): EscolhaLida {
  const planoLido = lerPlanoDoPedido(plano)
  if (planoLido === null) {
    return {
      ok: false,
      resultado: 'plano_invalido',
      erro: 'Escolha o plano Essencial ou o Completo.',
    }
  }
  const cicloLido = CICLOS_DA_ASSINATURA.find((c) => c === (ciclo ?? 'mensal'))
  if (!cicloLido) {
    return { ok: false, resultado: 'ciclo_invalido', erro: 'Escolha o plano mensal ou o anual.' }
  }
  const parcelasLidas: unknown = parcelas ?? 1
  if (!ehParcelasDoAnual(parcelasLidas) || (cicloLido === 'mensal' && parcelasLidas !== 1)) {
    return {
      ok: false,
      resultado: 'parcelas_invalidas',
      erro:
        cicloLido === 'mensal'
          ? 'O plano mensal não é parcelado.'
          : 'O plano anual vai em 1x, 2x ou 3x no cartão.',
    }
  }
  return {
    ok: true,
    escolha: {
      ciclo: cicloLido,
      parcelas: parcelasLidas,
      ...(planoLido ? { plano: planoLido } : {}),
    },
  }
}

export type ResultadoDaPreparacao =
  | {
      resultado: 'reservada' | 'reativar'
      /** O que a cobrança vai levar: no anual parcelado, o total das parcelas. */
      valorCentavos: number
      /**
       * O ciclo da reserva. Com uma cobrança anterior ainda sem resposta, a reserva não troca de
       * ciclo e este pode ser diferente do pedido: a tela mostra o daqui.
       */
      ciclo: CicloDaAssinatura
      parcelas: ParcelasDoAnual
      /**
       * O plano da reserva (seção 20). Como o ciclo, com uma cobrança anterior sem resposta pode
       * ser diferente do pedido.
       */
      plano: PlanoDaAssinatura
    }
  | { resultado: 'isenta' }
  | { resultado: 'ja_assinante' }
  /** Anual pedido com a chave `plano_anual` desligada. */
  | { resultado: 'anual_indisponivel' }
  /** Completo pedido com a chave `planos` desligada (seção 20). Nada reservado nem trocado. */
  | { resultado: 'plano_indisponivel' }
  /** Anual pedido por quem tem assinatura em vigor (ativa, em nova tentativa ou cancelada no período). */
  | { resultado: 'anual_com_assinatura_em_vigor' }
  /**
   * A assinatura era pelo Pix Automático e a pessoa já autorizou: a confirmação está chegando. O
   * meio não é trocado (sem cobrança dupla).
   */
  | { resultado: 'pix_em_andamento' }

/**
 * Reserva a vaga (ou reaproveita a reserva) e diz o valor a cobrar. O navegador usa o valor só
 * para o abacatepay.js (`AbacatePay.create({ amount })`); a cobrança usa o valor gravado.
 *
 * Quem vinha pelo Pix Automático troca para o cartão aqui: a recorrência na Woovi é encerrada antes
 * (`prepararTrocaDeMeio`). Lança `WooviNaoConfigurada` ou `ErroDaWoovi` se não der para encerrá-la.
 */
export async function prepararAssinaturaNoCartao(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  plano?: ConfiguracaoDoPlano,
  /** Só é usado para encerrar um Pix Automático antigo. */
  woovi: ClienteWoovi | null = null,
  escolha: EscolhaDoPlano = ESCOLHA_DO_MENSAL,
): Promise<ResultadoDaPreparacao> {
  const anual = escolha.ciclo === 'anual'
  // Chave de lançamento desligada: o anual não é vendido (nada é reservado nem trocado).
  if (anual && !(await planoAnualLigado(d1))) return { resultado: 'anual_indisponivel' }
  // Chave dos planos desligada: o Completo não é vendido (nada é reservado nem trocado).
  if (escolha.plano === 'crescimento' && !(await planosLigados(d1))) {
    return { resultado: 'plano_indisponivel' }
  }
  const troca = { d1, contaId, plano, woovi }
  // Antes de reservar: a reserva no prazo já grava o meio novo.
  if ((await conferirTrocaDeMeio(troca, 'cartao', agora)).resultado !== 'pronta') {
    return { resultado: 'pix_em_andamento' }
  }
  const repo = repositorioDeAssinaturas(d1, contaId)
  if (anual && !(await repo.podeAssinarOAnual(agora))) {
    // A conta do fundador não assina; as demais têm assinatura em vigor.
    if ((await repo.resumo(agora)).situacao === 'isenta') return { resultado: 'isenta' }
    return { resultado: 'anual_com_assinatura_em_vigor' }
  }
  const reserva = await repo.reservarVaga({
    meio: 'cartao',
    agora,
    ciclo: escolha.ciclo,
    ...(escolha.plano ? { plano: escolha.plano } : {}),
  })
  switch (reserva.resultado) {
    case 'reservada':
    case 'reativar': {
      const trocado = await prepararTrocaDeMeio(troca, 'cartao', agora)
      if (trocado.resultado === 'pagamento_em_andamento') return { resultado: 'pix_em_andamento' }
      const assinatura = (await repo.obter()) ?? reserva.assinatura
      // Com cobrança sem resposta a reserva não troca de ciclo: vale o ciclo gravado.
      const ciclo = assinatura.ciclo
      const parcelas: ParcelasDoAnual = ciclo === 'anual' && anual ? escolha.parcelas : 1
      return {
        resultado: reserva.resultado,
        // Anual: o total das parcelas. Mensal: o preço da reserva. Nos dois, a primeira cobrança de
        // quem entrou por indicação sai com o presente (`valorDaAdesao`).
        valorCentavos: await repo.valorDaAdesao(assinatura, agora, parcelas),
        ciclo,
        parcelas,
        plano: assinatura.plano,
      }
    }
    case 'ja_assinante':
      return { resultado: anual ? 'anual_com_assinatura_em_vigor' : 'ja_assinante' }
    default:
      return { resultado: reserva.resultado }
  }
}

export interface PedidoDeAdesao {
  contaId: IdConta
  /** Nome e e-mail saem da sessão (login), nunca do corpo do pedido. */
  usuario: { nome: string; email: string }
  /** `ctok_...` devolvido pelo abacatepay.js. */
  token: unknown
  cpf: unknown
  celular: unknown
  consentimento: unknown
  /**
   * Valor (centavos) com que o navegador gerou o token. Só serve para conferir: a cobrança usa
   * sempre o preço gravado. Se o preço mudou depois do preparo (a oferta de recuperação abriu ou
   * venceu com o formulário aberto), o token não vale para o valor novo e nada é cobrado.
   * Ausente (tela antiga): segue sem conferir.
   */
  valorTokenizado?: unknown
  /** `mensal` (padrão) ou `anual` (seção 17). */
  ciclo?: unknown
  /** Parcelas no cartão: 1 no mensal (padrão); 1 a 3 no anual. */
  parcelas?: unknown
  /** `essencial` (padrão) ou `completo` (seção 20, só com a chave `planos` ligada). */
  plano?: unknown
  agora: Instante
}

export type ResultadoDaAdesao =
  | { resultado: 'pago' }
  | { resultado: 'processando' }
  | { resultado: 'recusado'; erro: string }
  | { resultado: 'invalido'; erro: string }
  /** Ciclo, parcelas ou plano fora do aceito (`lerEscolhaDoPlano`). Nada reservado nem cobrado. */
  | { resultado: 'ciclo_invalido' | 'parcelas_invalidas' | 'plano_invalido'; erro: string }
  | { resultado: 'em_andamento'; erro: string }
  | { resultado: 'sem_vaga'; erro: string }
  /** Passou do teto de tentativas no cartão em 24 horas. `liberaEm`: quando pode tentar de novo. */
  | { resultado: 'limite'; erro: string; liberaEm: Instante }
  /** O preço mudou depois do preparo: a tela gera outro token com `valorCentavos`. Nada cobrado. */
  | { resultado: 'valor_mudou'; erro: string; valorCentavos: number }
  | Exclude<ResultadoDaPreparacao, { resultado: 'reservada' | 'reativar' }>

/** Uma cobrança pendente da conta mais nova que isto bloqueia outra (dois cliques). */
export const JANELA_DE_COBRANCA_EM_ANDAMENTO_MS = 2 * 60_000
/**
 * Cobrança pendente há mais que isto e fora da listagem do provedor: ela não saiu. É o mesmo prazo
 * da conciliação do motor (`motor/src/cobranca/conciliacao.ts`).
 */
export const COBRANCA_SEM_RESPOSTA_APOS_MS = 10 * 60_000

/**
 * Teto de tentativas de pagamento com cartão que a própria pessoa inicia, por conta, em 24 horas.
 * Sem teto, uma conta descartável serve para testar cartões roubados: cada tentativa recusada era
 * seguida de outra, na hora, sem limite. Cinco cobrem o uso real (cartão errado, limite estourado,
 * outro cartão) com folga. Conta a adesão (`chaveDaAdesao`), que é a cobrança com o cliente
 * presente, e a troca de cartão (`chaveDaTroca`); a renovação e a nova tentativa feitas pelo motor têm outra chave e nunca são contadas
 * nem barradas.
 */
export const TETO_DE_TENTATIVAS_NO_CARTAO = 5
export const JANELA_DAS_TENTATIVAS_NO_CARTAO_MS = 24 * 60 * 60_000
/** Quantos pagamentos recentes da conta são lidos para contar as tentativas e achar a pendente. */
const PAGAMENTOS_CONFERIDOS = 40

/** O teto da adesão, conferido de novo no lote que grava a cobrança (`registrarCobrancaCriada`). */
const LIMITE_DA_ADESAO: LimiteDeTentativas = {
  teto: TETO_DE_TENTATIVAS_NO_CARTAO,
  janelaMs: JANELA_DAS_TENTATIVAS_NO_CARTAO_MS,
  // Mesmo formato de `chaveDaAdesao` (e de `ehChaveDeAdesao`).
  padraoDasTentativas: 'cartao:%:adesao:%',
  janelaDaPendenteMs: JANELA_DE_COBRANCA_EM_ANDAMENTO_MS,
  // Um teto só para tudo o que a pessoa tenta com o cartão, troca de cartão incluída.
  somarTrocasDeCartao: true,
}

/**
 * A renovação feita pelo motor não tem teto de tentativas (o padrão não casa com nenhuma chave);
 * só não sai enquanto outra cobrança da conta espera resultado, para o motor e a pessoa nunca
 * cobrarem o mesmo período ao mesmo tempo.
 */
const LIMITE_DA_RENOVACAO: LimiteDeTentativas = {
  teto: Number.MAX_SAFE_INTEGER,
  janelaMs: 0,
  padraoDasTentativas: 'nenhuma',
  janelaDaPendenteMs: COBRANCA_SEM_RESPOSTA_APOS_MS,
}

type PagamentoRecente = { idNoProvedor: string | null; criadoEm: Instante; estado: string }

/**
 * `limite` se a conta já iniciou o teto de tentativas na janela; `null` se ainda pode tentar. As
 * trocas do cartão da assinatura (`./troca-de-cartao.ts`) contam no mesmo teto.
 */
async function conferirTeto(
  d1: D1Database,
  contaId: IdConta,
  recentes: PagamentoRecente[],
  agora: Instante,
): Promise<Extract<ResultadoDaAdesao, { resultado: 'limite' }> | null> {
  const desde = agora - JANELA_DAS_TENTATIVAS_NO_CARTAO_MS
  const trocas = await repositorioDeTrocasDeCartao(d1, contaId).desde(desde)
  const tentativas = [
    ...recentes
      .filter(
        (p) => p.idNoProvedor !== null && ehChaveDeAdesao(p.idNoProvedor) && p.criadoEm > desde,
      )
      .map((p) => p.criadoEm),
    ...trocas.map((t) => t.criadoEm),
  ].sort((a, b) => b - a)
  if (tentativas.length < TETO_DE_TENTATIVAS_NO_CARTAO) return null
  // Libera quando a mais antiga das tentativas que contam sair da janela.
  const liberaEm =
    tentativas[TETO_DE_TENTATIVAS_NO_CARTAO - 1]! + JANELA_DAS_TENTATIVAS_NO_CARTAO_MS
  console.warn('pagamento no cartão: teto de tentativas atingido', {
    contaId,
    tentativas: tentativas.length,
  })
  return { resultado: 'limite', erro: mensagemDoLimite(agora, liberaEm), liberaEm }
}

/**
 * A reserva da tentativa foi negada no lote atômico: outro pedido da mesma conta passou na frente
 * (cobrança pendente) ou completou o teto entre a leitura e a gravação. Mesmas respostas da
 * conferência rápida.
 */
async function motivoDaReservaNegada(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<ResultadoDaAdesao> {
  const repo = repositorioDeAssinaturas(d1, contaId)
  const recentes = (await repo.historico(PAGAMENTOS_CONFERIDOS)).filter(
    (p) => p.provedor === PROVEDOR,
  )
  const pendente = recentes.find(
    (p) => p.estado === 'pendente' && agora - p.criadoEm < JANELA_DE_COBRANCA_EM_ANDAMENTO_MS,
  )
  if (!pendente) {
    const barrada = await conferirTeto(d1, contaId, recentes, agora)
    if (barrada) return barrada
  }
  return {
    resultado: 'em_andamento',
    erro: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
  }
}

function mensagemDoLimite(agora: Instante, liberaEm: Instante): string {
  const horas = Math.max(1, Math.ceil((liberaEm - agora) / (60 * 60_000)))
  const espera = horas === 1 ? '1 hora' : `${horas} horas`
  return `Foram muitas tentativas de pagamento com cartão em pouco tempo. Por segurança, tente de novo em ${espera} ou assine com o Pix Automático.`
}

/**
 * Cobrança da conta que ficou pendente (sem resposta do provedor) e já passou da janela dos dois
 * cliques: antes de abrir outra, descobre o que aconteceu com ela. Mesmo caminho da conciliação do
 * motor, que só roda de hora em hora: sem isto, um novo clique depois de 2 minutos cobrava de novo
 * um cartão que podia já ter sido cobrado.
 * - `null`: a cobrança antiga não saiu ou foi recusada; pode abrir outra.
 * - resultado: o estado dela, para a tela (paga, ou ainda em processamento).
 */
async function resolverCobrancaPendente(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  contaId: IdConta,
  pagamento: { idNoProvedor: string | null; criadoEm: Instante },
  agora: Instante,
): Promise<ResultadoDaAdesao | null> {
  const chave = pagamento.idNoProvedor
  if (!chave) return null
  const processando: ResultadoDaAdesao = { resultado: 'processando' }
  let completa: CobrancaNoCartao | null
  try {
    const busca = await buscarCobrancasPorChave(
      deps.api,
      [{ chave, criadoEm: pagamento.criadoEm }],
      { paginas: PAGINAS_NA_BUSCA_INTERATIVA },
    )
    const listada = busca.encontradas.get(chave)
    // Sem a cobrança e sem prova de que ela não saiu (busca incompleta): não cobra de novo.
    if (!listada && !busca.naoSaiu(chave)) return processando
    // A listagem pode não trazer o token do cartão: a cobrança completa traz.
    completa = listada ? await deps.api.obterCobranca(listada.id) : null
  } catch (erro) {
    // Sem resposta do provedor não dá para saber: não cobra de novo.
    console.error('cobrança pendente no cartão: consulta falhou', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return processando
  }
  if (!completa) {
    if (agora - pagamento.criadoEm < COBRANCA_SEM_RESPOSTA_APOS_MS) return processando
    await repositorioDeAssinaturas(deps.d1, contaId).registrarFalhaDeCobranca({
      provedor: PROVEDOR,
      idNoProvedor: chave,
      agora,
      erro: 'Sem confirmação da AbacatePay.',
    })
    return null
  }
  if (chaveDaCobranca(completa) !== chave) return processando
  switch (await aplicarCobranca(deps.d1, contaId, chave, completa, agora)) {
    case 'pago':
      return { resultado: 'pago' }
    case 'recusado':
    case 'estornado':
      return null
    case 'sem_vaga':
      return {
        resultado: 'sem_vaga',
        erro: 'Pagamento recebido, mas as vagas acabaram. Vamos devolver o valor.',
      }
    case 'subida_a_devolver':
      // Dinheiro recebido e não aplicado, como o `sem_vaga`: quem chama diz que será devolvido.
      return {
        resultado: 'sem_vaga',
        erro: 'Pagamento recebido, mas o plano não pôde mudar. Vamos devolver o valor.',
      }
    default:
      return processando
  }
}

/**
 * Primeira cobrança (ou volta depois de vencer): cadastra o cliente no provedor, registra a
 * cobrança na T15, cobra o cartão com o `ctok_` e guarda o cliente e o cartão para as renovações.
 */
export async function assinarNoCartao(
  deps: {
    d1: D1Database
    api: ApiDaAbacatePay
    plano?: ConfiguracaoDoPlano
    /** Só para encerrar um Pix Automático antigo ao trocar de meio. */
    woovi?: ClienteWoovi | null
  },
  pedido: PedidoDeAdesao,
): Promise<ResultadoDaAdesao> {
  const { d1, api } = deps
  const { contaId, agora } = pedido
  const lida = lerEscolhaDoPlano(
    pedido.ciclo,
    pedido.parcelas,
    await planoDoPedido(d1, pedido.plano),
  )
  if (!lida.ok) return { resultado: lida.resultado, erro: lida.erro }
  const { escolha } = lida
  if (pedido.consentimento !== true) {
    return {
      resultado: 'invalido',
      erro:
        escolha.ciclo === 'anual'
          ? 'Autorize a cobrança anual no cartão para continuar.'
          : 'Autorize as cobranças mensais no cartão para continuar.',
    }
  }
  const token = typeof pedido.token === 'string' ? pedido.token.trim() : ''
  if (!/^ctok_[A-Za-z0-9_-]{1,190}$/.test(token)) {
    return { resultado: 'invalido', erro: 'Dados do cartão inválidos. Tente de novo.' }
  }
  if (typeof pedido.cpf !== 'string' || !cpfValido(pedido.cpf)) {
    return { resultado: 'invalido', erro: 'Informe um CPF válido.' }
  }
  const celular = typeof pedido.celular === 'string' ? celularValido(pedido.celular) : null
  if (!celular) return { resultado: 'invalido', erro: 'Informe um celular válido, com DDD.' }

  const preparar = () =>
    prepararAssinaturaNoCartao(d1, contaId, agora, deps.plano, deps.woovi ?? null, escolha)
  const valorMudou = (valorCentavos: number): ResultadoDaAdesao | null => {
    if (pedido.valorTokenizado === undefined || pedido.valorTokenizado === valorCentavos) {
      return null
    }
    console.warn('pagamento no cartão: valor mudou depois do preparo', {
      contaId,
      tokenizado: typeof pedido.valorTokenizado === 'number' ? pedido.valorTokenizado : null,
      atual: valorCentavos,
    })
    return {
      resultado: 'valor_mudou',
      erro: 'O valor da assinatura mudou enquanto você preenchia. Nada foi cobrado.',
      valorCentavos,
    }
  }
  let preparo = await preparar()
  if (!('valorCentavos' in preparo)) return preparo
  const mudou = valorMudou(preparo.valorCentavos)
  if (mudou) return mudou

  const repo = repositorioDeAssinaturas(d1, contaId)
  const recentes = (await repo.historico(PAGAMENTOS_CONFERIDOS)).filter(
    (p) => p.provedor === PROVEDOR,
  )
  // A mais nova primeiro (`historico` vem do mais recente ao mais antigo).
  const pendente = recentes.find((p) => p.estado === 'pendente')
  if (pendente) {
    if (agora - pendente.criadoEm < JANELA_DE_COBRANCA_EM_ANDAMENTO_MS) {
      return {
        resultado: 'em_andamento',
        erro: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
      }
    }
    // Passou da janela e continua sem resposta: devolve o estado dela em vez de cobrar de novo.
    const estado = await resolverCobrancaPendente({ d1, api }, contaId, pendente, agora)
    if (estado) return estado
  }
  const planoPedido: PlanoDaAssinatura = escolha.plano ?? 'inicial'
  if (preparo.ciclo !== escolha.ciclo || preparo.plano !== planoPedido) {
    // A cobrança sem resposta segurava a reserva no outro ciclo (ou plano) e acabou de se resolver:
    // reserva de novo no pedido. Nunca cobra um ciclo ou um plano que a pessoa não escolheu.
    preparo = await preparar()
    if (!('valorCentavos' in preparo)) return preparo
    if (preparo.ciclo !== escolha.ciclo || preparo.plano !== planoPedido) {
      return {
        resultado: 'em_andamento',
        erro: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
      }
    }
    const mudouDeNovo = valorMudou(preparo.valorCentavos)
    if (mudouDeNovo) return mudouDeNovo
  }

  // Teto de tentativas iniciadas pela pessoa. Antes de qualquer chamada ao provedor.
  const barrada = await conferirTeto(d1, contaId, recentes, agora)
  if (barrada) return barrada

  // Reserva a tentativa no banco antes de qualquer chamada ao provedor, num lote atômico que só
  // grava se a conta continua abaixo do teto e sem outra cobrança pendente recente. As conferências
  // acima são só o caminho rápido (e a mensagem com o prazo): pedidos simultâneos passam todos por
  // elas, mas só um consegue a reserva e segue para a AbacatePay.
  const assinatura = await repo.obter()
  if (!assinatura) throw new Error('Assinatura não encontrada depois da reserva.')
  const chave = chaveDaAdesao(assinatura.id)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  // As parcelas só valem no anual (a T15 grava 1 no mensal); o total sai dela, como o valor.
  const aberta = await repo.registrarCobrancaCriada(
    { ...fato, parcelas: preparo.parcelas },
    LIMITE_DA_ADESAO,
  )
  if (!aberta) return motivoDaReservaNegada(d1, contaId, agora)
  const mesmoPlano = (aberta.pagamento.plano ?? 'inicial') === planoPedido
  if (
    aberta.pagamento.ciclo !== escolha.ciclo ||
    !mesmoPlano ||
    aberta.valorCentavos !== preparo.valorCentavos
  ) {
    // Outro pedido da conta (outra aba) trocou a reserva entre o preparo e a cobrança: nunca cobra
    // um ciclo, um plano ou um valor diferente do que a pessoa viu. Nada foi enviado ao provedor.
    await repo.desfazerCobrancaNaoEnviada(fato)
    console.warn('pagamento no cartão: reserva mudou antes da cobrança', {
      contaId,
      ciclo: aberta.pagamento.ciclo,
      pedido: escolha.ciclo,
    })
    return aberta.pagamento.ciclo === escolha.ciclo && mesmoPlano
      ? {
          resultado: 'valor_mudou',
          erro: 'O valor da assinatura mudou enquanto você preenchia. Nada foi cobrado.',
          valorCentavos: aberta.valorCentavos,
        }
      : {
          resultado: 'em_andamento',
          erro: 'O plano escolhido mudou em outra janela. Nada foi cobrado; tente de novo.',
        }
  }

  const pagador: DadosDoPagador = {
    name: pedido.usuario.nome,
    email: pedido.usuario.email,
    taxId: soDigitos(pedido.cpf),
    cellphone: celular,
  }
  try {
    const clienteId = (await api.criarCliente(pagador)).id
    await repo.vincularProvedor({ provedor: PROVEDOR, idDoClienteNoProvedor: clienteId, agora })
  } catch (erro) {
    // Nada foi cobrado: a reserva não pode ficar presa como pendente nem contar como tentativa.
    await repo.desfazerCobrancaNaoEnviada(fato)
    if (ehRecusa(erro)) {
      return { resultado: 'invalido', erro: 'Confira o CPF e o celular informados.' }
    }
    throw erro
  }

  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    parcelas: aberta.pagamento.parcelas,
    token,
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'processando' }
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({
      provedor: PROVEDOR,
      idNoProvedor: chave,
      agora,
      erro: envio.motivo,
    })
    return { resultado: 'recusado', erro: MENSAGEM_DE_RECUSA }
  }

  const aplicado = await aplicarCobranca(d1, contaId, chave, envio.cobranca, agora)
  switch (aplicado) {
    case 'pago':
    case 'repetido':
      return { resultado: 'pago' }
    case 'recusado':
      return { resultado: 'recusado', erro: MENSAGEM_DE_RECUSA }
    case 'sem_vaga':
      return {
        resultado: 'sem_vaga',
        erro: 'Pagamento recebido, mas as vagas acabaram. Vamos devolver o valor.',
      }
    default:
      return { resultado: 'processando' }
  }
}

// ---------------------------------------------------------------------------------------------
// Renovação e nova tentativa (sem o cliente presente)
// ---------------------------------------------------------------------------------------------

export type ResultadoDaRenovacao =
  | ResultadoDaAplicacao
  /** Outra execução já abriu esta cobrança (ou a assinatura mudou): nada foi enviado. */
  | 'em_andamento'
  /** Sem resposta do provedor: a conciliação resolve. */
  | 'desconhecido'

/**
 * Cobra o cartão guardado. Só envia a cobrança quem criou agora a linha da chave: duas execuções da
 * rotina nunca cobram o mesmo período e a mesma tentativa duas vezes.
 */
export async function cobrarRenovacao(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  devida: Pick<CobrancaDevida, 'contaId' | 'assinaturaId'>,
  agora: Instante,
): Promise<ResultadoDaRenovacao> {
  const { d1, api } = deps
  const repo = repositorioDeAssinaturas(d1, devida.contaId)
  const assinatura: Assinatura | null = await repo.obter()
  if (
    !assinatura ||
    assinatura.id !== devida.assinaturaId ||
    assinatura.meio !== 'cartao' ||
    assinatura.proximaCobrancaEm === null ||
    assinatura.proximaCobrancaEm > agora
  ) {
    return 'em_andamento'
  }
  const chave = chaveDaRenovacao(assinatura.id, assinatura.periodoAte, assinatura.proximaCobrancaEm)
  // No mesmo lote que grava a cobrança: com outra cobrança da conta ainda sem resultado (a pessoa
  // acabou de tocar em "Pagar agora"), esta não sai. Fica para a próxima rodada.
  const aberta = await repo.registrarCobrancaCriada(
    { provedor: PROVEDOR, idNoProvedor: chave, agora },
    LIMITE_DA_RENOVACAO,
  )
  if (!aberta || aberta.pagamento.estado !== 'pendente' || aberta.pagamento.criadoEm !== agora) {
    return 'em_andamento'
  }
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }

  const cardToken = assinatura.provedor === PROVEDOR ? assinatura.idNoProvedor : null
  const clienteId = assinatura.provedor === PROVEDOR ? assinatura.idDoClienteNoProvedor : null
  if (!cardToken || !clienteId) {
    await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Nenhum cartão salvo.' })
    return 'recusado'
  }

  let pagador: DadosDoPagador
  try {
    const cliente = await api.obterCliente(clienteId)
    pagador = {
      name: cliente.name,
      email: cliente.email,
      taxId: cliente.taxId,
      cellphone: cliente.cellphone,
    }
  } catch (erro) {
    if (!ehRecusa(erro)) return 'desconhecido'
    await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Cliente não encontrado no provedor.' })
    return 'recusado'
  }

  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    cardToken,
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return 'desconhecido'
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({ ...fato, erro: envio.motivo })
    return 'recusado'
  }
  return aplicarCobranca(d1, devida.contaId, chave, envio.cobranca, agora)
}

// ---------------------------------------------------------------------------------------------
// Renovação paga pela própria pessoa, com a assinatura em nova tentativa (#547)
// ---------------------------------------------------------------------------------------------

export type RenovacaoEmAberto =
  | {
      resultado: 'pode'
      /** O que vai ao cartão: o mesmo valor da nova tentativa automática. */
      valorCentavos: number
      ciclo: CicloDaAssinatura
      /** Há cartão guardado para o "Pagar agora"; sem ele, só com outro cartão. */
      temCartao: boolean
      novaTentativaEm: Instante | null
    }
  /** A assinatura já está em dia (a tentativa automática passou, ou pagou em outra aba). */
  | { resultado: 'em_dia' }
  /** Não é uma renovação recusada no cartão (Pix, cancelada, vencida, sem assinatura). */
  | { resultado: 'indisponivel' }

/**
 * A conta pode pagar a renovação agora? Só com a assinatura em nova tentativa no cartão, sem
 * cancelamento. Não reserva nem cobra nada.
 */
export async function renovacaoEmAberto(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<RenovacaoEmAberto> {
  const repo = repositorioDeAssinaturas(d1, contaId)
  const assinatura = await repo.obter()
  if (!assinatura) return { resultado: 'indisponivel' }
  const situacao = (await repo.resumo(agora)).situacao
  if (situacao === 'ativa') return { resultado: 'em_dia' }
  if (
    situacao !== 'em_tentativa' ||
    assinatura.meio !== 'cartao' ||
    assinatura.iniciadaEm === null ||
    assinatura.canceladaEm !== null
  ) {
    return { resultado: 'indisponivel' }
  }
  return {
    resultado: 'pode',
    valorCentavos: await repo.valorDaRenovacao(assinatura, agora),
    ciclo: assinatura.ciclo,
    temCartao:
      assinatura.provedor === PROVEDOR &&
      Boolean(assinatura.idNoProvedor) &&
      Boolean(assinatura.idDoClienteNoProvedor),
    novaTentativaEm: assinatura.novaTentativaEm,
  }
}

export interface PedidoDeRenovacaoPelaPessoa {
  contaId: IdConta
  /** `ctok_...` de outro cartão. Sem ele, cobra o cartão guardado. */
  token?: unknown
  /** Só com outro cartão: a autorização das próximas cobranças nele. */
  consentimento?: unknown
  /** Só com outro cartão: CPF e celular do titular, os mesmos com que o token foi gerado. */
  cpf?: unknown
  celular?: unknown
  /** Só com outro cartão: nome e e-mail da sessão (login), nunca do corpo do pedido. */
  usuario?: { nome: string; email: string }
  /** Valor (centavos) que a tela mostrou (e, com outro cartão, com que o token foi gerado). */
  valorTokenizado?: unknown
  agora: Instante
}

export type ResultadoDaRenovacaoPelaPessoa =
  | { resultado: 'pago' }
  | { resultado: 'processando' }
  | { resultado: 'recusado'; erro: string }
  | { resultado: 'invalido'; erro: string }
  | { resultado: 'em_andamento'; erro: string }
  | { resultado: 'limite'; erro: string; liberaEm: Instante }
  | { resultado: 'valor_mudou'; erro: string; valorCentavos: number }
  /** Sem cartão guardado (ou sem o cadastro no provedor): a saída é usar outro cartão. */
  | { resultado: 'sem_cartao'; erro: string }
  | { resultado: 'em_dia' }
  | { resultado: 'indisponivel' }

const EM_ANDAMENTO: ResultadoDaRenovacaoPelaPessoa = {
  resultado: 'em_andamento',
  erro: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
}

/**
 * "Pagar agora" e "Usar outro cartão" de quem está em nova tentativa: cobra a renovação na hora,
 * no cartão guardado ou em outro, pelo mesmo valor e para o mesmo período da tentativa automática
 * (o dia de cobrança não muda). Regras:
 * - A recusa não conta como nova tentativa automática: a data marcada continua valendo.
 * - Conta no teto de pagamentos iniciados pela pessoa (a chave é a da adesão).
 * - Com outra cobrança da conta sem resultado, não cobra: devolve o estado dela.
 * - O cartão novo e o cadastro do titular dele só substituem os guardados quando o pagamento
 *   passa (`aplicarCobranca`); recusado, a tentativa automática segue com o cartão de antes.
 */
export async function pagarRenovacaoNoCartao(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  pedido: PedidoDeRenovacaoPelaPessoa,
): Promise<ResultadoDaRenovacaoPelaPessoa> {
  const { d1, api } = deps
  const { contaId, agora } = pedido
  const comOutroCartao = pedido.token !== undefined && pedido.token !== null
  const token = typeof pedido.token === 'string' ? pedido.token.trim() : ''
  if (comOutroCartao) {
    if (!/^ctok_[A-Za-z0-9_-]{1,190}$/.test(token)) {
      return { resultado: 'invalido', erro: 'Dados do cartão inválidos. Tente de novo.' }
    }
    if (pedido.consentimento !== true) {
      return { resultado: 'invalido', erro: 'Autorize as cobranças no cartão para continuar.' }
    }
    if (typeof pedido.cpf !== 'string' || !cpfValido(pedido.cpf)) {
      return { resultado: 'invalido', erro: 'Informe um CPF válido.' }
    }
    if (typeof pedido.celular !== 'string' || !celularValido(pedido.celular) || !pedido.usuario) {
      return { resultado: 'invalido', erro: 'Informe um celular válido, com DDD.' }
    }
  }
  const repo = repositorioDeAssinaturas(d1, contaId)
  let aberto = await renovacaoEmAberto(d1, contaId, agora)
  if (aberto.resultado !== 'pode') return aberto

  const recentes = (await repo.historico(PAGAMENTOS_CONFERIDOS)).filter(
    (p) => p.provedor === PROVEDOR,
  )
  const pendente = recentes.find((p) => p.estado === 'pendente')
  if (pendente) {
    if (agora - pendente.criadoEm < JANELA_DE_COBRANCA_EM_ANDAMENTO_MS) return EM_ANDAMENTO
    // Sem resposta há mais de 2 minutos: descobre o que houve com ela em vez de cobrar de novo.
    const estado = await resolverCobrancaPendente({ d1, api }, contaId, pendente, agora)
    if (estado)
      return estado.resultado === 'pago' ? { resultado: 'pago' } : { resultado: 'processando' }
    // Ela foi recusada ou não saiu: a assinatura pode ter mudado (venceu, ou a data andou).
    aberto = await renovacaoEmAberto(d1, contaId, agora)
    if (aberto.resultado !== 'pode') return aberto
  }
  const valorMudou = (valorCentavos: number): ResultadoDaRenovacaoPelaPessoa | null =>
    pedido.valorTokenizado === undefined || pedido.valorTokenizado === valorCentavos
      ? null
      : {
          resultado: 'valor_mudou',
          erro: 'O valor da renovação mudou. Nada foi cobrado.',
          valorCentavos,
        }
  const mudou = valorMudou(aberto.valorCentavos)
  if (mudou) return mudou

  const barrada = await conferirTeto(d1, contaId, recentes, agora)
  if (barrada) return { ...barrada, erro: MUITAS_TENTATIVAS }

  const assinatura = await repo.obter()
  const clienteId = assinatura?.provedor === PROVEDOR ? assinatura.idDoClienteNoProvedor : null
  const cardToken = assinatura?.provedor === PROVEDOR ? assinatura.idNoProvedor : null
  if (!assinatura || (!comOutroCartao && (!clienteId || !cardToken))) {
    return {
      resultado: 'sem_cartao',
      erro: 'Não há cartão guardado para esta assinatura. Use outro cartão.',
    }
  }
  // Antes de abrir a cobrança: sem o cadastro no provedor nada é cobrado nem conta como tentativa.
  let pagador: DadosDoPagador
  /** Cadastro do titular do cartão novo; só vira o da assinatura se o pagamento passar. */
  let clienteNovo: string | null = null
  try {
    if (comOutroCartao) {
      pagador = {
        name: pedido.usuario!.nome,
        email: pedido.usuario!.email,
        taxId: soDigitos(pedido.cpf as string),
        cellphone: celularValido(pedido.celular as string)!,
      }
      clienteNovo = (await api.criarCliente(pagador)).id
    } else {
      const cliente = await api.obterCliente(clienteId!)
      pagador = {
        name: cliente.name,
        email: cliente.email,
        taxId: cliente.taxId,
        cellphone: cliente.cellphone,
      }
    }
  } catch (erro) {
    if (!ehRecusa(erro)) throw erro
    if (comOutroCartao) {
      return { resultado: 'invalido', erro: 'Confira o CPF e o celular informados.' }
    }
    return {
      resultado: 'sem_cartao',
      erro: 'Não achamos o seu cadastro de pagamento. Fale com o suporte.',
    }
  }

  const chave = chaveDaAdesao(assinatura.id)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  const aberta = await repo.registrarCobrancaCriada({ ...fato, pelaPessoa: true }, LIMITE_DA_ADESAO)
  if (!aberta) {
    const motivo = await motivoDaReservaNegada(d1, contaId, agora)
    return motivo.resultado === 'limite' ? { ...motivo, erro: MUITAS_TENTATIVAS } : EM_ANDAMENTO
  }
  const mudouDepois = valorMudou(aberta.valorCentavos)
  if (mudouDepois) {
    // O desconto venceu (ou entrou) entre a leitura e a cobrança: nada foi enviado ao provedor.
    await repo.desfazerCobrancaDaPessoa(fato)
    return mudouDepois
  }

  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    ...(comOutroCartao ? { token } : { cardToken: cardToken! }),
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'processando' }
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({ ...fato, erro: envio.motivo })
    return { resultado: 'recusado', erro: RECUSA_NA_RENOVACAO }
  }
  switch (await aplicarCobranca(d1, contaId, chave, envio.cobranca, agora)) {
    case 'pago':
    case 'repetido':
      if (clienteNovo) {
        await repo.vincularProvedor({
          provedor: PROVEDOR,
          idDoClienteNoProvedor: clienteNovo,
          agora,
        })
      }
      return { resultado: 'pago' }
    case 'recusado':
      return { resultado: 'recusado', erro: RECUSA_NA_RENOVACAO }
    default:
      return { resultado: 'processando' }
  }
}

const MUITAS_TENTATIVAS =
  'Foram muitas tentativas de pagamento com cartão em pouco tempo. Por segurança, tente de novo mais tarde.'
const RECUSA_NA_RENOVACAO = 'O cartão recusou o pagamento. Nada foi cobrado.'

// ---------------------------------------------------------------------------------------------
// Cancelamento
// ---------------------------------------------------------------------------------------------

/**
 * Cancela a recorrência no cartão. Não existe assinatura na AbacatePay para cancelar (a recorrência
 * é nossa): o que se desfaz é o cartão guardado, para nenhuma cobrança nova sair dele. A tela
 * chama também `registrarCancelamento` da T15 (que tira a assinatura de `cobrancasDevidas`).
 * Idempotente.
 */
export async function cancelarRecorrenciaNoCartao(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<{ cancelada: boolean }> {
  const repo = repositorioDeAssinaturas(d1, contaId)
  const assinatura = await repo.obter()
  if (!assinatura || assinatura.provedor !== PROVEDOR || !assinatura.idNoProvedor) {
    return { cancelada: false }
  }
  await repo.vincularProvedor({ provedor: PROVEDOR, idNoProvedor: null, agora })
  return { cancelada: true }
}

// ---------------------------------------------------------------------------------------------
// Subida para o Completo (decisões, seção 20)
// ---------------------------------------------------------------------------------------------

export type { MotivoDaSubidaNegada }

/** O que a tela da subida mostra antes de cobrar. Não reserva nem cobra nada. */
export type SubidaEmAberto =
  | {
      pode: true
      ciclo: CicloDaAssinatura
      /** O preço recorrente de hoje (o travado da conta). */
      precoDeHojeCentavos: number
      /** Quanto o preço recorrente sobe (`acrescimoDaSubida`: a tabela do Completo menos o de hoje). */
      acrescimoCentavos: number
      /** O preço recorrente depois de subir: a tabela do Completo (`precoDepoisDeSubir`, seção 21). */
      precoDepoisCentavos: number
      /** A próxima cobrança (fim do período pago), que já sai com o preço novo. */
      proximaCobrancaEm: Instante
      /** Quanto sai agora, proporcional ao que falta do período (`valorDaSubidaAgora`). */
      valorAgoraCentavos: number
      /**
       * Os dias que a conta proporcional contou (`diasContadosNaSubida`): no máximo 30 no mensal e
       * 365 no anual. Os dois ciclos contam por dia (decisão do fundador, 09/12/2026).
       */
      contados: { unidade: 'dias'; quantidade: number }
      /**
       * Final do cartão guardado. A assinatura guarda só o token do cartão (não os 4 dígitos);
       * fica `null` até o provedor devolver o final ou a task da tela decidir buscá-lo.
       */
      finalDoCartao: string | null
    }
  | { pode: false; motivo: MotivoDaSubidaNegada }

export async function subidaEmAberto(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<SubidaEmAberto> {
  if (!(await planosLigados(d1))) return { pode: false, motivo: 'planos_desligados' }
  const repo = repositorioDeAssinaturas(d1, contaId)
  const decisao = await repo.decisaoDaSubida(agora)
  if (!decisao.pode) return { pode: false, motivo: decisao.motivo }
  const a = await repo.obter()
  if (!a || a.periodoAte === null) return { pode: false, motivo: 'sem_assinatura_em_dia' }
  // Quem já paga a tabela do Completo (Essencial a R$ 97 que não entrou na cortesia) sobe sem
  // cobrança: nada a pagar agora e o mesmo preço depois (seção 21). Só a diferença positiva
  // abaixo do mínimo de R$ 1,00 recusa.
  const semDiferenca = acrescimoDaSubida(a.precoCentavos, a.ciclo) === 0
  const valorAgoraCentavos = semDiferenca ? 0 : valorDaSubidaAgora(a, agora)
  if (!semDiferenca && valorAgoraCentavos < VALOR_MINIMO_DA_SUBIDA_CENTAVOS) {
    return { pode: false, motivo: 'abaixo_do_minimo' }
  }
  return {
    pode: true,
    ciclo: a.ciclo,
    precoDeHojeCentavos: a.precoCentavos,
    acrescimoCentavos: acrescimoDaSubida(a.precoCentavos, a.ciclo),
    precoDepoisCentavos: precoDepoisDeSubir(a.ciclo),
    proximaCobrancaEm: a.periodoAte,
    valorAgoraCentavos,
    contados: { unidade: 'dias', quantidade: diasContadosNaSubida(a, agora) },
    finalDoCartao: null,
  }
}

export interface PedidoDeSubida {
  contaId: IdConta
  /** Valor (centavos) que a tela mostrou. Se mudou (o dia virou), nada é cobrado. */
  valorMostrado?: unknown
  agora: Instante
}

export type ResultadoDaSubidaNoCartao =
  | { resultado: 'subiu' }
  /** Sem resposta do provedor: a conciliação (ou o aviso) completa a subida, se paga. */
  | { resultado: 'processando' }
  | { resultado: 'recusado'; erro: string }
  | { resultado: 'em_andamento'; erro: string }
  | { resultado: 'limite'; erro: string; liberaEm: Instante }
  | { resultado: 'valor_mudou'; erro: string; valorCentavos: number }
  | { resultado: 'sem_cartao'; erro: string }
  | { resultado: 'negada'; motivo: MotivoDaSubidaNegada }
  /** A diferença foi paga, mas a subida já não cabia: o plano não muda e o valor será devolvido. */
  | { resultado: 'devolver'; erro: string }

const RECUSA_NA_SUBIDA = 'O cartão recusou o pagamento. Nada foi cobrado e o seu plano não mudou.'

const DEVOLVER_NA_SUBIDA: ResultadoDaSubidaNoCartao = {
  resultado: 'devolver',
  erro: 'O pagamento entrou, mas o seu plano não pôde mudar agora. O valor será devolvido no seu cartão.',
}

const EM_ANDAMENTO_NA_SUBIDA: ResultadoDaSubidaNoCartao = {
  resultado: 'em_andamento',
  erro: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
}

/**
 * Sobe para o Completo cobrando a diferença no cartão guardado, no padrão do "pagar agora"
 * (`pagarRenovacaoNoCartao`):
 * - a linha da cobrança é gravada antes do envio, pelo lote atômico da adesão: duas abas (ou dois
 *   cliques) nunca cobram duas vezes, e a renovação do motor não sai enquanto esta espera resposta;
 * - a subida só é gravada quando o pagamento é confirmado (`aplicarCobranca`); recusa não muda nada;
 * - sem resposta, fica pendente: o aviso, a conciliação do motor ou o próximo clique (depois de
 *   2 minutos, pela listagem) completam, sem cobrar de novo;
 * - conta no teto de tentativas com o cartão da pessoa.
 * Só cartão: no Pix Automático a recorrência cobra sempre o mesmo valor e a Woovi não permite mudar
 * isso com segurança (`pix_precisa_de_autorizacao_nova`).
 */
export async function subirParaOCompletoNoCartao(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  pedido: PedidoDeSubida,
): Promise<ResultadoDaSubidaNoCartao> {
  const { d1, api } = deps
  const { contaId, agora } = pedido
  const repo = repositorioDeAssinaturas(d1, contaId)
  if (!(await planosLigados(d1))) return { resultado: 'negada', motivo: 'planos_desligados' }

  const recentes = (await repo.historico(PAGAMENTOS_CONFERIDOS)).filter(
    (p) => p.provedor === PROVEDOR,
  )
  const pendente = recentes.find((p) => p.estado === 'pendente')
  if (pendente) {
    if (agora - pendente.criadoEm < JANELA_DE_COBRANCA_EM_ANDAMENTO_MS) {
      return EM_ANDAMENTO_NA_SUBIDA
    }
    // Sem resposta há mais de 2 minutos: descobre o que houve com ela em vez de cobrar de novo.
    const estado = await resolverCobrancaPendente({ d1, api }, contaId, pendente, agora)
    if (estado) {
      if (estado.resultado === 'sem_vaga' && pendente.tipo === 'subida_de_plano') {
        return DEVOLVER_NA_SUBIDA
      }
      if (estado.resultado !== 'pago') return { resultado: 'processando' }
      // A pendente era a própria subida (paga): pronto. Outra cobrança paga: segue a conferência.
      if ((await repo.obter())?.plano === 'crescimento') return { resultado: 'subiu' }
    }
  }

  const aberta = await subidaEmAberto(d1, contaId, agora)
  if (!aberta.pode) return { resultado: 'negada', motivo: aberta.motivo }
  if (pedido.valorMostrado !== undefined && pedido.valorMostrado !== aberta.valorAgoraCentavos) {
    return {
      resultado: 'valor_mudou',
      erro: 'O valor da subida mudou. Nada foi cobrado.',
      valorCentavos: aberta.valorAgoraCentavos,
    }
  }
  // Sem diferença (já paga a tabela do Completo): sobe na hora, sem cobrança nem cartão.
  if (aberta.valorAgoraCentavos === 0) {
    const subida = await repo.subirParaOCompleto(agora)
    return subida.resultado === 'recusada'
      ? { resultado: 'negada', motivo: subida.motivo }
      : { resultado: 'subiu' }
  }
  const barrada = await conferirTeto(d1, contaId, recentes, agora)
  if (barrada) return { ...barrada, erro: MUITAS_TENTATIVAS }

  const assinatura = await repo.obter()
  const clienteId = assinatura?.provedor === PROVEDOR ? assinatura.idDoClienteNoProvedor : null
  const cardToken = assinatura?.provedor === PROVEDOR ? assinatura.idNoProvedor : null
  if (!assinatura || !clienteId || !cardToken) {
    return { resultado: 'sem_cartao', erro: 'Não há cartão guardado para esta assinatura.' }
  }
  let pagador: DadosDoPagador
  try {
    const cliente = await api.obterCliente(clienteId)
    pagador = {
      name: cliente.name,
      email: cliente.email,
      taxId: cliente.taxId,
      cellphone: cliente.cellphone,
    }
  } catch (erro) {
    if (!ehRecusa(erro)) throw erro
    return {
      resultado: 'sem_cartao',
      erro: 'Não achamos o seu cadastro de pagamento. Fale com o suporte.',
    }
  }

  const chave = chaveDaSubida(assinatura.id)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  const cobranca = await repo.registrarCobrancaDaSubida(fato, LIMITE_DA_ADESAO)
  if (cobranca.resultado === 'recusada') return { resultado: 'negada', motivo: cobranca.motivo }
  if (cobranca.resultado === 'negada') {
    const motivo = await motivoDaReservaNegada(d1, contaId, agora)
    return motivo.resultado === 'limite'
      ? { resultado: 'limite', erro: MUITAS_TENTATIVAS, liberaEm: motivo.liberaEm }
      : EM_ANDAMENTO_NA_SUBIDA
  }

  const envio = await enviarCobranca(api, {
    valorCentavos: cobranca.valorCentavos,
    cardToken,
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'processando' }
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({ ...fato, erro: envio.motivo })
    return { resultado: 'recusado', erro: RECUSA_NA_SUBIDA }
  }
  switch (await aplicarCobranca(d1, contaId, chave, envio.cobranca, agora)) {
    case 'pago':
    case 'repetido':
      return { resultado: 'subiu' }
    case 'recusado':
      return { resultado: 'recusado', erro: RECUSA_NA_SUBIDA }
    case 'subida_a_devolver':
      return DEVOLVER_NA_SUBIDA
    default:
      return { resultado: 'processando' }
  }
}
