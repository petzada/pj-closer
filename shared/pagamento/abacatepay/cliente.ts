// Cliente mínimo da API v2 da AbacatePay (https://docs.abacatepay.com), só o que o cartão usa.
// Estrutura reaproveitada do repositório barbearia (`src/server/payments/abacatepay.ts`), conferida
// na documentação oficial em nov/2026:
// - `POST /customers/create`: cadastra o cliente (ou devolve o existente, atualizado).
// - `GET /customers/get?id=`: dados do cliente, usados para cobrar de novo sem ele presente.
// - `POST /transparents/create` com `method: CARD`: primeira cobrança com `token` (`ctok_`, do
//   abacatepay.js, 60 s, uso único) ou cobrança sem o cliente presente com `cardToken` (token
//   permanente devolvido na primeira cobrança; não passa pelo 3DS).
//   `installmentCount` (1 a 12, parcela mínima de R$ 10) parcela o `amount`, que é o total.
// - `GET /transparents/get?id=card_...`: a cobrança completa (o `check` é só para Pix).
// - `GET /transparents/list?method=CARD`: conciliação de cobrança sem resposta. Paginada por cursor
//   (`after` = `pagination.next`, até 100 por página, da mais nova para a mais antiga) e com filtro
//   `startDate` (`AAAA-MM-DD`, horário de Brasília, inclusivo). Não filtra por `metadata`.
//
// Valores sempre em centavos. A chave (`abc_dev_...` ou `abc_prod_...`) define o ambiente. Nunca
// registrar em log o corpo das respostas: trazem CPF, e-mail e o `cardToken`.

export const URL_DA_ABACATEPAY = 'https://api.abacatepay.com/v2'

/** Sem resposta neste tempo: resultado desconhecido (não é recusa). Quem chama concilia depois. */
const TEMPO_LIMITE_MS = 25_000

export class ErroDaAbacatePay extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ErroDaAbacatePay'
  }
}

export type StatusDaCobranca =
  | 'PENDING'
  | 'APPROVED'
  | 'PAID'
  | 'FAILED'
  | 'REFUNDED'
  | 'UNDER_DISPUTE'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'REDEEMED'

export interface CobrancaNoCartao {
  /** `card_...` */
  id: string
  amount: number
  status: StatusDaCobranca
  devMode: boolean
  /** Token permanente do cartão. Só vem na resposta da criação e em `get`, nunca no aviso. */
  cardToken?: string | null
  brand?: string | null
  lastFour?: string | null
  /** Parcelas da cobrança (`installmentCount`); ausente = à vista. */
  installmentCount?: number | null
  metadata?: Record<string, string> | null
  /** ISO 8601. A listagem vem da mais nova para a mais antiga por este campo. */
  createdAt?: string | null
}

export interface OpcoesDaListagem {
  /** Cursor da página seguinte (`pagination.next` da página anterior). */
  apos?: string
  /** Só cobranças criadas a partir deste dia (`AAAA-MM-DD`, horário de Brasília, inclusivo). */
  desde?: string
}

export interface PaginaDeCobrancas {
  cobrancas: CobrancaNoCartao[]
  /** Cursor da próxima página; `null` quando não há (ou o provedor não informou). */
  proxima: string | null
  /** O provedor confirmou que esta é a última página. */
  ultima: boolean
}

/** Itens por página na listagem (o máximo da API). */
export const COBRANCAS_POR_PAGINA = 100

export interface DadosDoPagador {
  name: string
  email: string
  /** CPF ou CNPJ, só dígitos. */
  taxId: string
  cellphone: string
}

export interface ClienteNoProvedor extends DadosDoPagador {
  /** `cust_...` */
  id: string
}

/** O que o domínio usa da AbacatePay. Os testes trocam por uma simulação. */
export interface ApiDaAbacatePay {
  criarCliente(dados: DadosDoPagador): Promise<ClienteNoProvedor>
  obterCliente(id: string): Promise<ClienteNoProvedor>
  /**
   * Exatamente um de `token` (ctok_) ou `cardToken`. Recusa vem como `ErroDaAbacatePay` 4xx.
   * `valorCentavos` é o total; `parcelas` (1 a 12 na API, 1 a 3 no anual; padrão 1) vai em
   * `installmentCount`. O acréscimo do parcelado já está no total (`totalDoAnual`): nunca usamos
   * `passFeesToCustomer`, que repassaria a taxa inteira.
   */
  cobrarCartao(entrada: {
    valorCentavos: number
    parcelas?: number
    token?: string
    cardToken?: string
    pagador: DadosDoPagador
    metadata: Record<string, string>
  }): Promise<CobrancaNoCartao>
  obterCobranca(id: string): Promise<CobrancaNoCartao>
  /**
   * Uma página das cobranças no cartão, da mais nova para a mais antiga. A conta é compartilhada com
   * outros sistemas: quem procura uma cobrança do PJ Closer usa `buscarCobrancasPorChave`, que pagina.
   */
  listarCobrancas(opcoes?: OpcoesDaListagem): Promise<PaginaDeCobrancas>
  /**
   * Devolve uma cobrança paga, sempre o valor total (`POST /transparents/refund`). Síncrono; a
   * confirmação também chega por aviso (`transparent.refunded`). Exige a permissão `REFUND:CREATE`.
   */
  reembolsarCobranca(id: string, motivo?: string): Promise<{ id: string; status: string }>
}

/** A AbacatePay diz que a cobrança já foi devolvida: para nós, o reembolso está feito. */
export function jaReembolsada(erro: unknown): boolean {
  return (
    erro instanceof ErroDaAbacatePay && /j[aá] foi reembolsad|already refunded/i.test(erro.message)
  )
}

/**
 * A AbacatePay recusou o reembolso por regra de negócio (HTTP 400): venda de cartão já liquidada,
 * prazo expirado, saldo insuficiente, disputa, outro reembolso em andamento. A API está no ar e a
 * chave funciona; a devolução precisa sair por outro caminho (painel da AbacatePay, por Pix). As
 * falhas internas dela ("Falha ao processar o reembolso.", `REFUND_*_FAILED`) não entram aqui.
 */
export function reembolsoRecusado(erro: unknown): erro is ErroDaAbacatePay {
  return (
    erro instanceof ErroDaAbacatePay &&
    erro.status === 400 &&
    !jaReembolsada(erro) &&
    !/falha ao (processar|confirmar)|_FAILED/i.test(erro.message)
  )
}

/** A venda no cartão já foi liquidada: a AbacatePay só devolve por Pix, pelo painel. */
export function vendaJaLiquidada(erro: unknown): boolean {
  return erro instanceof ErroDaAbacatePay && /liquida/i.test(erro.message)
}

/**
 * A API recusa alguns caracteres tipográficos em textos ("Disallowed character"). Normaliza antes
 * de enviar (mesma regra do repositório barbearia).
 */
export function textoParaAbacatePay(valor: string): string {
  return valor
    .replace(/[‒-―−]/g, '-')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/…/g, '...')
    .replace(/[   ]/g, ' ')
    .replace(/[​-‍﻿]/g, '')
}

interface Envelope<T> {
  data: T | null
  success?: boolean
  error: string | null
  pagination?: { hasMore?: boolean; next?: string | null; before?: string | null } | null
}

export class ApiRealDaAbacatePay implements ApiDaAbacatePay {
  constructor(
    private readonly chave: string,
    private readonly baseUrl = URL_DA_ABACATEPAY,
    private readonly buscar: typeof fetch = (...args) => fetch(...args),
  ) {}

  private async pedir<T>(
    metodo: 'GET' | 'POST',
    caminho: string,
    opcoes: { consulta?: Record<string, string>; corpo?: unknown } = {},
  ): Promise<T> {
    return (await this.pedirComEnvelope<T>(metodo, caminho, opcoes)).data
  }

  private async pedirComEnvelope<T>(
    metodo: 'GET' | 'POST',
    caminho: string,
    opcoes: { consulta?: Record<string, string>; corpo?: unknown } = {},
  ): Promise<Envelope<T> & { data: T }> {
    const url = new URL(`${this.baseUrl}${caminho}`)
    for (const [k, v] of Object.entries(opcoes.consulta ?? {})) url.searchParams.set(k, v)
    const resposta = await this.buscar(url, {
      method: metodo,
      headers: {
        Authorization: `Bearer ${this.chave}`,
        Accept: 'application/json',
        ...(opcoes.corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opcoes.corpo !== undefined ? JSON.stringify(opcoes.corpo) : undefined,
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    })
    let envelope: Envelope<T> | null = null
    try {
      envelope = (await resposta.json()) as Envelope<T>
    } catch {
      envelope = null
    }
    if (!resposta.ok || !envelope || envelope.error || envelope.data == null) {
      // A mensagem de erro da AbacatePay não traz dado do pagador (ex.: "Card token not found").
      const mensagem = (envelope?.error ?? `AbacatePay respondeu ${resposta.status}`).slice(0, 300)
      throw new ErroDaAbacatePay(mensagem, resposta.status)
    }
    return envelope as Envelope<T> & { data: T }
  }

  criarCliente(dados: DadosDoPagador) {
    return this.pedir<ClienteNoProvedor>('POST', '/customers/create', {
      corpo: {
        email: dados.email,
        name: textoParaAbacatePay(dados.name).slice(0, 150),
        taxId: dados.taxId,
        cellphone: dados.cellphone,
      },
    })
  }

  obterCliente(id: string) {
    return this.pedir<ClienteNoProvedor>('GET', '/customers/get', { consulta: { id } })
  }

  cobrarCartao(entrada: Parameters<ApiDaAbacatePay['cobrarCartao']>[0]) {
    if (Boolean(entrada.token) === Boolean(entrada.cardToken)) {
      throw new Error('Informe token ou cardToken (exatamente um).')
    }
    // No cartão a API ignora `description` e `externalId`: a nossa chave vai em `metadata`.
    return this.pedir<CobrancaNoCartao>('POST', '/transparents/create', {
      corpo: {
        method: 'CARD',
        data: {
          amount: entrada.valorCentavos,
          // Só vai quando parcela: a cobrança à vista fica como sempre foi.
          ...(entrada.parcelas && entrada.parcelas > 1
            ? { installmentCount: entrada.parcelas }
            : {}),
          ...(entrada.token ? { token: entrada.token } : { cardToken: entrada.cardToken }),
          customer: {
            name: textoParaAbacatePay(entrada.pagador.name).slice(0, 150),
            email: entrada.pagador.email,
            taxId: entrada.pagador.taxId,
            cellphone: entrada.pagador.cellphone,
          },
          metadata: entrada.metadata,
        },
      },
    })
  }

  obterCobranca(id: string) {
    return this.pedir<CobrancaNoCartao>('GET', '/transparents/get', { consulta: { id } })
  }

  async listarCobrancas(opcoes: OpcoesDaListagem = {}): Promise<PaginaDeCobrancas> {
    const envelope = await this.pedirComEnvelope<CobrancaNoCartao[]>('GET', '/transparents/list', {
      consulta: {
        method: 'CARD',
        limit: String(COBRANCAS_POR_PAGINA),
        ...(opcoes.apos ? { after: opcoes.apos } : {}),
        ...(opcoes.desde ? { startDate: opcoes.desde } : {}),
      },
    })
    // Fora do formato documentado, falha fechado: tratar como lista vazia ou como última página
    // faria a conciliação dar por não enviada uma cobrança que saiu.
    if (!Array.isArray(envelope.data)) {
      throw new ErroDaAbacatePay('Listagem da AbacatePay fora do formato esperado.', 200)
    }
    const cobrancas = envelope.data
    const paginacao = envelope.pagination
    const proxima = paginacao?.hasMore && paginacao.next ? paginacao.next : null
    // Sem `pagination` não há prova de fim: a busca fica incompleta (o lado seguro).
    const ultima = paginacao?.hasMore === false
    return { cobrancas, proxima, ultima }
  }

  reembolsarCobranca(id: string, motivo?: string) {
    return this.pedir<{ id: string; status: string }>('POST', '/transparents/refund', {
      corpo: { id, ...(motivo ? { reason: textoParaAbacatePay(motivo).slice(0, 500) } : {}) },
    })
  }
}

/** Falta configuração: o código falha fechado, com mensagem clara. */
export class AbacatePayNaoConfigurada extends Error {
  constructor(variavel: string) {
    super(`Pagamento no cartão indisponível: ${variavel} não está configurada.`)
    this.name = 'AbacatePayNaoConfigurada'
  }
}

/** API real a partir das variáveis do Worker. Sem `ABACATEPAY_API_KEY`, lança. */
export function apiDoAmbiente(ambiente: { ABACATEPAY_API_KEY?: string }): ApiDaAbacatePay {
  const chave = ambiente.ABACATEPAY_API_KEY?.trim()
  if (!chave) throw new AbacatePayNaoConfigurada('ABACATEPAY_API_KEY')
  return new ApiRealDaAbacatePay(chave)
}
