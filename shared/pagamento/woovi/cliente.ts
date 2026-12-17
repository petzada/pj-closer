// Cliente HTTP da Woovi (OpenPix) para o Pix Automático. Estrutura reaproveitada do ceremony
// (`lib/providers/woovi/client.ts` e o antigo `pix-automatic.ts`): autenticação pelo App ID no
// cabeçalho `Authorization`, tempo-limite, erro sem corpo bruto nem dado pessoal, e leitura
// defensiva das respostas.
//
// Documentação (conferida em 11/2026):
// - criar:   https://developers.woovi.com/docs/pix-automatic/pix-automatic-how-to-create
// - rotas:   https://developers.woovi.com/docs/pix-automatic/pix-api-routes
// - estados: https://developers.woovi.com/docs/pix-automatic/pix-automatic-state-machine
//
// Estados da recorrência (`status`): ACTIVE, COMPLETED, EXPIRED, INACTIVE (cancelada).
// Estados da autorização (`pixRecurring.status`): CREATED, APPROVED, CANCELED, REJECTED.
// Estados da parcela: SCHEDULED, ACTIVE, COMPLETED, EXPIRED, CANCELED; da cobrança da parcela
// (`cobr.status`): CREATED, ACTIVE, CONCLUDED/COMPLETED, FAILED_TRY, REJECTED, CANCELED.

/** API de produção. O ambiente de testes da Woovi usa `https://api.woovi-sandbox.com`. */
export const WOOVI_URL_PADRAO = 'https://api.woovi.com'
const TEMPO_LIMITE_MS = 15_000
/**
 * Quem chama. O `fetch` dos Workers não manda `User-Agent`; com ele, a Woovi consegue achar as
 * nossas chamadas nos registros dela (e liberar na proteção, se preciso).
 */
export const AGENTE_DO_PJ_CLOSER = 'PJ Closer/1.0 (+https://pjcloser.com)'
/**
 * Pausas antes de repetir um pedido que a proteção Cloudflare da Woovi desafiou (HTTP 403 com a
 * página "Just a moment...", `cf-mitigated: challenge`). O desafio é da borda: o pedido não chega à
 * API, então repetir é seguro até para criar a recorrência. As janelas de desafio vão e voltam
 * (24, 25 e 26/11/2026, à noite); a repetição curta pega as que acabam logo, e a tela repete as
 * mais longas (`src/app/assinar/pagamento.ts`).
 */
export const PAUSAS_DO_DESAFIO_MS: readonly number[] = [400, 1_200]
/** A Woovi recusa o `comment` (texto do contrato da autorização) com 30 caracteres ou mais. */
const COMENTARIO_MAXIMO = 29

export class ErroDaWoovi extends Error {
  constructor(
    readonly operacao: string,
    /** Status HTTP; `null` quando nem houve resposta (rede, tempo-limite). */
    readonly status: number | null,
    /** A operação pode ter acontecido no provedor (tempo-limite, 5xx): consulte antes de repetir. */
    readonly incerto: boolean,
    /**
     * Motivo que a Woovi devolveu (`error`/`errors[].message`), já mascarado por `motivoSeguro`:
     * sem e-mail nem sequência de dígitos (CPF, telefone, CEP). Só para o log.
     */
    readonly motivo: string | null = null,
    /**
     * A proteção Cloudflare da Woovi desafiou o pedido (403 com página de navegador): ele não
     * chegou à API. É instabilidade da borda, não recusa do que foi pedido.
     */
    readonly desafio: boolean = false,
  ) {
    super(`Woovi: ${operacao} falhou${status !== null ? ` (HTTP ${status})` : ''}`)
    this.name = 'ErroDaWoovi'
  }
}

export interface EnderecoDoPagador {
  cep: string
  rua: string
  numero: string
  bairro: string
  cidade: string
  uf: string
  complemento?: string
}

export interface Pagador {
  nome: string
  email: string
  /** CPF ou CNPJ, só dígitos. */
  documento: string
  /** Telefone com DDI, só dígitos. Sem ele, o pedido vai sem `phone`. */
  telefone?: string
  endereco: EnderecoDoPagador
}

export interface NovaRecorrencia {
  valorCentavos: number
  /** Nosso identificador da recorrência (vai no `correlationID`). */
  identificador: string
  /** Texto do contrato que o pagador vê na autorização. */
  comentario: string
  /** Dia do mês da cobrança. Na jornada "pagamento na aprovação" precisa ser o dia de hoje. */
  diaDaCobranca: number
  pagador: Pagador
}

export interface Recorrencia {
  /** `globalID` da recorrência na Woovi. */
  id: string
  identificador: string | null
  valorCentavos: number | null
  /** ACTIVE, COMPLETED, EXPIRED ou INACTIVE. */
  status: string | null
  /** Estado da autorização: CREATED, APPROVED, CANCELED ou REJECTED. */
  autorizacao: string | null
  /** Pix copia e cola da autorização (o QR code é este texto). */
  copiaECola: string | null
  /** Página da Woovi onde o pagador vê o QR code e autoriza. */
  linkDePagamento: string | null
  /**
   * CPF/CNPJ do pagador (só dígitos), quando a Woovi devolve o cliente. Só serve à conferência
   * antifraude da indicação; o PJ Closer não guarda.
   */
  documento?: string | null
  /**
   * CPF, telefone e endereço do pagador, quando a Woovi devolve o cliente completo. Só serve para
   * criar o Pix novo da migração da faixa (seção 21) sem pedir os dados de novo; o PJ Closer não
   * guarda. Ausente quando falta o CPF ou algum campo do endereço.
   */
  pagador?: Omit<Pagador, 'nome' | 'email'>
}

export interface Parcela {
  /** `globalID` da parcela. */
  id: string
  /** `globalID` da recorrência dona da parcela. */
  idDaRecorrencia: string | null
  valorCentavos: number | null
  /** SCHEDULED, ACTIVE, COMPLETED, EXPIRED ou CANCELED. */
  status: string | null
  /** Estado da cobrança da parcela (`cobr.status`). */
  statusDaCobranca: string | null
  motivoDaRecusa: string | null
  /** Dia agendado da cobrança (ISO). */
  dataDaCobranca: string | null
  /** Identificador do Pix recebido (`cobr.endToEndId`), que a devolução pede. */
  endToEndId?: string | null
}

/** O que o resto do código usa da Woovi. Os testes trocam por um provedor simulado. */
export interface ClienteWoovi {
  criarRecorrencia(dados: NovaRecorrencia): Promise<Recorrencia>
  /** `id` aceita o `globalID` ou o nosso `correlationID`. `null` se a Woovi não conhece. */
  obterRecorrencia(id: string): Promise<Recorrencia | null>
  cancelarRecorrencia(id: string): Promise<void>
  /** `null` se a parcela não existe nesta conta da Woovi. */
  obterParcela(id: string): Promise<Parcela | null>
  /**
   * Parcelas de uma recorrência (`GET /api/v1/subscriptions/{id}/installments`, paginada). Lista
   * vazia se a Woovi não conhece a recorrência. Para a conferência do motor quando o aviso não
   * chega (`conferencia.ts`).
   */
  listarParcelas(idRecorrencia: string): Promise<Parcela[]>
  /**
   * Devolve um Pix recebido (`POST /api/v1/refund`). Assíncrono: a confirmação chega por aviso
   * (`PIX_TRANSACTION_REFUND_SENT_CONFIRMED`). `identificador` é nosso e torna o pedido idempotente.
   */
  devolverPix(entrada: {
    endToEndId: string
    identificador: string
    valorCentavos: number
    comentario: string
  }): Promise<void>
}

// ---------------------------------------------------------------------------------------------
// Leitura defensiva
// ---------------------------------------------------------------------------------------------

type Registro = Record<string, unknown>

export function comoRegistro(valor: unknown): Registro | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Registro)
    : null
}

export function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.length > 0 ? valor : null
}

export function centavos(valor: unknown): number | null {
  return typeof valor === 'number' && Number.isSafeInteger(valor) && valor >= 0 ? valor : null
}

export function lerRecorrencia(dados: unknown): Recorrencia | null {
  const corpo = comoRegistro(dados)
  const sub = comoRegistro(corpo?.subscription) ?? corpo
  const id = texto(sub?.globalID)
  if (!sub || !id) return null
  // A página de criação mostra `pixRecurring`; a referência da API, `pixRecurringOptions`.
  const autorizacao = comoRegistro(sub.pixRecurring) ?? comoRegistro(sub.pixRecurringOptions)
  return {
    id,
    identificador: texto(sub.correlationID),
    valorCentavos: centavos(sub.value),
    status: texto(sub.status),
    autorizacao: texto(autorizacao?.status),
    copiaECola: texto(autorizacao?.emv),
    linkDePagamento: texto(sub.paymentLinkUrl),
    documento: documentoDoCliente(sub.customer),
    ...pagadorDoCliente(sub.customer),
  }
}

/** CPF, telefone e endereço do cliente da recorrência, só se vierem completos. */
function pagadorDoCliente(cliente: unknown): { pagador?: Omit<Pagador, 'nome' | 'email'> } {
  const registro = comoRegistro(cliente)
  const documento = documentoDoCliente(cliente)
  const endereco = comoRegistro(registro?.address)
  if (!registro || !documento || !endereco) return {}
  const campos = {
    cep: (texto(endereco.zipcode) ?? '').replace(/\D/g, ''),
    rua: texto(endereco.street),
    numero:
      texto(endereco.number) ??
      (typeof endereco.number === 'number' ? String(endereco.number) : null),
    bairro: texto(endereco.neighborhood),
    cidade: texto(endereco.city),
    uf: texto(endereco.state),
  }
  if (
    campos.cep.length !== 8 ||
    !campos.rua ||
    !campos.numero ||
    !campos.bairro ||
    !campos.cidade ||
    !campos.uf
  ) {
    return {}
  }
  const telefone = (texto(registro.phone) ?? '').replace(/\D/g, '')
  const complemento = texto(endereco.complement)
  return {
    pagador: {
      documento,
      ...(telefone.length >= 10 ? { telefone } : {}),
      endereco: {
        cep: campos.cep,
        rua: campos.rua,
        numero: campos.numero,
        bairro: campos.bairro,
        cidade: campos.cidade,
        uf: campos.uf,
        ...(complemento ? { complemento } : {}),
      },
    },
  }
}

/** `customer.taxID` vem como texto ou como `{ taxID, type }`, conforme a rota da Woovi. */
function documentoDoCliente(cliente: unknown): string | null {
  const registro = comoRegistro(cliente)
  const bruto = registro?.taxID
  const valor = typeof bruto === 'string' ? bruto : texto(comoRegistro(bruto)?.taxID)
  const digitos = (valor ?? '').replace(/\D/g, '')
  return digitos.length === 11 || digitos.length === 14 ? digitos : null
}

export function lerParcela(dados: unknown): Parcela | null {
  const corpo = comoRegistro(dados)
  const parcela = comoRegistro(corpo?.installment) ?? corpo
  const id = texto(parcela?.globalID)
  if (!parcela || !id) return null
  const cobranca = comoRegistro(parcela.cobr)
  return {
    id,
    idDaRecorrencia: texto(parcela.paymentSubscriptionGlobalID),
    valorCentavos: centavos(parcela.value),
    status: texto(parcela.status),
    statusDaCobranca: texto(cobranca?.status),
    motivoDaRecusa: texto(cobranca?.rejectCode),
    dataDaCobranca: texto(parcela.dateGenerateCharge),
    endToEndId: texto(cobranca?.endToEndId),
  }
}

/** Parcelas pedidas por página na listagem (o máximo que a Woovi mostra na documentação). */
export const PARCELAS_POR_PAGINA = 100
/** No máximo quantas páginas da listagem: 300 meses de parcelas, e um teto contra laço sem fim. */
export const PAGINAS_DE_PARCELAS = 3

/**
 * Uma página da listagem de parcelas. Lê `installments` (ou uma lista solta) e `pageInfo`, e
 * descarta o que não tem `globalID`. A parcela da listagem pode vir sem a recorrência dona; quem
 * pediu sabe qual é e preenche.
 */
export function lerPaginaDeParcelas(
  dados: unknown,
  idRecorrencia: string,
): { parcelas: Parcela[]; temMais: boolean } {
  const corpo = comoRegistro(dados)
  const lista: unknown[] = Array.isArray(corpo?.installments)
    ? corpo.installments
    : Array.isArray(dados)
      ? dados
      : []
  const parcelas = lista
    .map((item) => lerParcela(item))
    .filter((p): p is Parcela => p !== null)
    .map((p) => ({ ...p, idDaRecorrencia: p.idDaRecorrencia ?? idRecorrencia }))
  const pagina = comoRegistro(corpo?.pageInfo)
  return { parcelas, temMais: pagina?.hasNextPage === true && lista.length > 0 }
}

const MOTIVO_MAXIMO = 200

/** E-mails e sequências de 3 ou mais dígitos (CPF, telefone, CEP, IP) viram `***`. */
function mascarar(valor: string): string {
  return valor
    .replace(/[^\s@]+@[^\s@]+/g, '***')
    .replace(/\d[\d.\-/() ]*\d/g, (trecho) =>
      trecho.replace(/\D/g, '').length >= 3 ? '***' : trecho,
    )
}

/**
 * O motivo do erro da Woovi para o log, sem dado pessoal (`mascarar`). Lê `error` (texto ou
 * `{ message }`), `message` ou `errors[].message`. JSON sem nenhum desses vira a lista das chaves
 * (sem os valores); resposta que não é JSON (página de bloqueio, por exemplo) vira o texto sem as
 * marcas de HTML. `null` só com o corpo vazio.
 */
export function motivoSeguro(bruto: string): string | null {
  if (!bruto.trim()) return null
  let corpo: unknown
  try {
    corpo = JSON.parse(bruto)
  } catch {
    const solto = bruto
      .replace(/<(script|style)[\s\S]*?<\/(script|style)>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return solto ? `não é JSON: ${mascarar(solto)}`.slice(0, MOTIVO_MAXIMO) : null
  }
  const registro = comoRegistro(corpo)
  const lista: unknown[] = Array.isArray(registro?.errors) ? registro.errors : []
  const motivo =
    texto(registro?.error) ??
    texto(comoRegistro(registro?.error)?.message) ??
    texto(registro?.message) ??
    lista.map((item) => texto(comoRegistro(item)?.message) ?? texto(item)).find(Boolean) ??
    null
  if (motivo) return mascarar(motivo).slice(0, MOTIVO_MAXIMO)
  if (!registro) return null
  return `sem mensagem; chaves: ${Object.keys(registro).join(', ')}`.slice(0, MOTIVO_MAXIMO)
}

/** A resposta é o desafio de navegador do Cloudflare, e não uma resposta da API da Woovi? */
export function desafioDaBorda(resposta: Response, bruto: string): boolean {
  if (resposta.status !== 403) return false
  if (resposta.headers.get('cf-mitigated') === 'challenge') return true
  return /<title>\s*Just a moment/i.test(bruto)
}

function soDigitos(valor: string): string {
  return valor.replace(/\D/g, '')
}

/** Sem emoji nem travessão (a Woovi recusa) e com menos de 30 caracteres. */
export function comentarioDoContrato(comentario: string): string {
  const limpo = comentario
    .normalize('NFC')
    .replace(/[‒-―]/g, '-')
    .replace(/[^\p{L}\p{N} .,\-$]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(limpo).slice(0, COMENTARIO_MAXIMO).join('').trim()
}

/** Corpo de `POST /api/v1/subscriptions` para o Pix Automático. Puro, para teste. */
export function corpoDaRecorrencia(dados: NovaRecorrencia): Record<string, unknown> {
  if (!Number.isSafeInteger(dados.valorCentavos) || dados.valorCentavos <= 0) {
    throw new RangeError('valor da recorrência inválido')
  }
  if (
    !Number.isInteger(dados.diaDaCobranca) ||
    dados.diaDaCobranca < 1 ||
    dados.diaDaCobranca > 31
  ) {
    throw new RangeError('dia da cobrança inválido')
  }
  const { pagador } = dados
  const endereco = pagador.endereco
  return {
    name: 'Assinatura PJ Closer',
    value: dados.valorCentavos,
    customer: {
      name: pagador.nome,
      taxID: soDigitos(pagador.documento),
      email: pagador.email,
      ...(pagador.telefone ? { phone: soDigitos(pagador.telefone) } : {}),
      address: {
        zipcode: soDigitos(endereco.cep),
        street: endereco.rua,
        number: endereco.numero,
        neighborhood: endereco.bairro,
        city: endereco.cidade,
        state: endereco.uf,
        ...(endereco.complemento ? { complement: endereco.complemento } : {}),
      },
    },
    correlationID: dados.identificador,
    comment: comentarioDoContrato(dados.comentario),
    type: 'PIX_RECURRING',
    frequency: 'MONTHLY',
    dayGenerateCharge: dados.diaDaCobranca,
    pixRecurringOptions: {
      // Jornada 3: o pagador lê o QR code, autoriza a recorrência e paga a primeira parcela no
      // mesmo passo. As seguintes a Woovi cobra sozinha, todo mês, no mesmo dia.
      journey: 'PAYMENT_ON_APPROVAL',
      // Falhou a parcela: a Woovi tenta de novo em até 7 dias (a primeira nova tentativa é no dia
      // seguinte, como a regra de "uma nova tentativa em um dia"). O aviso de falha só chega depois
      // da última tentativa.
      retryPolicy: 'THREE_RETRIES_7_DAYS',
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Cliente real
// ---------------------------------------------------------------------------------------------

export interface ConfiguracaoDoCliente {
  appId: string
  urlBase?: string
  /** Para testes. */
  buscar?: typeof fetch
  /** Espera entre as repetições do desafio da borda. Para testes. */
  esperar?: (ms: number) => Promise<void>
}

export function clienteWoovi(config: ConfiguracaoDoCliente): ClienteWoovi {
  const urlBase = (config.urlBase ?? WOOVI_URL_PADRAO).replace(/\/$/, '')
  const buscar = config.buscar ?? fetch

  const esperar =
    config.esperar ?? ((ms: number) => new Promise<void>((pronto) => setTimeout(pronto, ms)))

  async function pedir(
    operacao: string,
    caminho: string,
    init: RequestInit = {},
    aceitar404 = false,
  ): Promise<unknown | null> {
    for (let tentativa = 0; ; tentativa++) {
      let resposta: Response
      try {
        resposta = await buscar(`${urlBase}${caminho}`, {
          ...init,
          headers: {
            Authorization: config.appId,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': AGENTE_DO_PJ_CLOSER,
          },
          signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
        })
      } catch (erro) {
        const motivo =
          erro instanceof Error && erro.name === 'TimeoutError' ? 'tempo-limite' : 'rede'
        throw new ErroDaWoovi(operacao, null, true, motivo)
      }
      const bruto = await resposta.text().catch(() => '')
      if (desafioDaBorda(resposta, bruto)) {
        const pausa = PAUSAS_DO_DESAFIO_MS[tentativa]
        if (pausa !== undefined) {
          await esperar(pausa)
          continue
        }
        // O `cf-ray` identifica o pedido bloqueado para o suporte da Woovi.
        const ray = (resposta.headers.get('cf-ray') ?? '-').replace(/[^\w-]/g, '').slice(0, 40)
        throw new ErroDaWoovi(
          operacao,
          403,
          false,
          `desafio do Cloudflare da Woovi (o pedido não chegou à API); cf-ray ${ray}`,
          true,
        )
      }
      if (aceitar404 && resposta.status === 404) return null
      if (!resposta.ok) {
        // O corpo da Woovi pode trazer CPF, e-mail e telefone do pagador: nunca vai para o erro.
        // Corpo vazio (bloqueio na borda, por exemplo): o `server` diz quem respondeu.
        const motivo =
          motivoSeguro(bruto) ?? `corpo vazio; server: ${resposta.headers.get('server') ?? '-'}`
        throw new ErroDaWoovi(operacao, resposta.status, resposta.status >= 500, motivo)
      }
      if (!bruto.trim()) return {}
      try {
        return JSON.parse(bruto) as unknown
      } catch {
        throw new ErroDaWoovi(operacao, resposta.status, true, 'resposta não é JSON')
      }
    }
  }

  const caminhoDaRecorrencia = (id: string) => `/api/v1/subscriptions/${encodeURIComponent(id)}`

  return {
    async criarRecorrencia(dados) {
      const corpo = await pedir('criar recorrência', '/api/v1/subscriptions', {
        method: 'POST',
        body: JSON.stringify(corpoDaRecorrencia(dados)),
      })
      const recorrencia = lerRecorrencia(corpo)
      if (!recorrencia)
        throw new ErroDaWoovi('criar recorrência', 200, true, 'resposta sem a recorrência')
      return recorrencia
    },

    async obterRecorrencia(id) {
      const corpo = await pedir('consultar recorrência', caminhoDaRecorrencia(id), {}, true)
      return corpo === null ? null : lerRecorrencia(corpo)
    },

    async cancelarRecorrencia(id) {
      await pedir('cancelar recorrência', `${caminhoDaRecorrencia(id)}/cancel`, { method: 'PUT' })
    },

    async obterParcela(id) {
      const corpo = await pedir(
        'consultar parcela',
        `/api/v1/installments/${encodeURIComponent(id)}`,
        {},
        true,
      )
      return corpo === null ? null : lerParcela(corpo)
    },

    async listarParcelas(idRecorrencia) {
      const parcelas: Parcela[] = []
      for (let pagina = 0; pagina < PAGINAS_DE_PARCELAS; pagina++) {
        const busca = new URLSearchParams({
          skip: String(pagina * PARCELAS_POR_PAGINA),
          limit: String(PARCELAS_POR_PAGINA),
        })
        const corpo = await pedir(
          'listar parcelas',
          `${caminhoDaRecorrencia(idRecorrencia)}/installments?${busca}`,
          {},
          true,
        )
        if (corpo === null) break
        const lida = lerPaginaDeParcelas(corpo, idRecorrencia)
        parcelas.push(...lida.parcelas)
        if (!lida.temMais) break
      }
      return parcelas
    },

    async devolverPix(entrada) {
      await pedir('devolver Pix', '/api/v1/refund', {
        method: 'POST',
        body: JSON.stringify({
          transactionEndToEndId: entrada.endToEndId,
          correlationID: entrada.identificador,
          value: entrada.valorCentavos,
          comment: comentarioDoContrato(entrada.comentario),
        }),
      })
    },
  }
}
