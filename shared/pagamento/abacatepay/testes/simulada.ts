// AbacatePay simulada para os testes: guarda clientes e cobranças em memória e responde como a API
// documentada (nunca chama a API real nem cobra cartão).
import {
  COBRANCAS_POR_PAGINA,
  ErroDaAbacatePay,
  type ApiDaAbacatePay,
  type ClienteNoProvedor,
  type CobrancaNoCartao,
  type DadosDoPagador,
  type OpcoesDaListagem,
  type PaginaDeCobrancas,
  type StatusDaCobranca,
} from '../cliente'

/** O que a próxima cobrança faz. */
export type Comportamento =
  | { tipo: 'aprovar' }
  | { tipo: 'pendente' }
  | { tipo: 'recusar' }
  /** A cobrança é criada no provedor, mas a resposta se perde (tempo esgotado). */
  | { tipo: 'perder_resposta'; status?: StatusDaCobranca }
  /** O provedor fica fora do ar: nada é criado. */
  | { tipo: 'fora_do_ar' }
  /** Aprova cobrando outro valor (para simular divergência). */
  | { tipo: 'aprovar_com_valor'; valorCentavos: number }

export class AbacatePaySimulada implements ApiDaAbacatePay {
  clientes = new Map<string, ClienteNoProvedor>()
  cobrancas = new Map<string, CobrancaNoCartao>()
  /** Cartões salvos: token permanente -> cliente presente na primeira cobrança. */
  cartoes = new Map<string, string>()
  pedidosDeCobranca: Parameters<ApiDaAbacatePay['cobrarCartao']>[0][] = []
  proximas: Comportamento[] = []
  padrao: Comportamento = { tipo: 'aprovar' }
  private sequencia = 0

  private novoId(prefixo: string) {
    this.sequencia += 1
    return `${prefixo}${this.sequencia}_${crypto.randomUUID().slice(0, 8)}`
  }

  async criarCliente(dados: DadosDoPagador): Promise<ClienteNoProvedor> {
    const existente = [...this.clientes.values()].find((c) => c.email === dados.email)
    const cliente = { ...dados, id: existente?.id ?? this.novoId('cust_') }
    this.clientes.set(cliente.id, cliente)
    return cliente
  }

  async obterCliente(id: string): Promise<ClienteNoProvedor> {
    const cliente = this.clientes.get(id)
    if (!cliente) throw new ErroDaAbacatePay('Customer not found', 404)
    return cliente
  }

  async cobrarCartao(
    entrada: Parameters<ApiDaAbacatePay['cobrarCartao']>[0],
  ): Promise<CobrancaNoCartao> {
    this.pedidosDeCobranca.push(entrada)
    const comportamento = this.proximas.shift() ?? this.padrao
    if (comportamento.tipo === 'fora_do_ar') throw new Error('rede indisponível')
    if (comportamento.tipo === 'recusar') {
      throw new ErroDaAbacatePay('Não foi possível processar o pagamento com este cartão', 400)
    }
    // Como a API documentada: `installmentCount` de 1 a 12, com parcela mínima de R$ 10.
    const parcelas = entrada.parcelas ?? 1
    if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 12) {
      throw new ErroDaAbacatePay('installmentCount must be between 1 and 12', 400)
    }
    if (parcelas > 1 && entrada.valorCentavos / parcelas < 1_000) {
      throw new ErroDaAbacatePay('Installment amount below the minimum', 400)
    }
    if (entrada.cardToken && !this.cartoes.has(entrada.cardToken)) {
      throw new ErroDaAbacatePay('Card token not found', 400)
    }
    const status: StatusDaCobranca =
      comportamento.tipo === 'pendente'
        ? 'PENDING'
        : comportamento.tipo === 'perder_resposta'
          ? (comportamento.status ?? 'APPROVED')
          : 'APPROVED'
    const cardToken = entrada.cardToken ?? this.novoId('card_token_')
    this.cartoes.set(cardToken, entrada.pagador.email)
    const cobranca: CobrancaNoCartao = {
      id: this.novoId('card_'),
      amount:
        comportamento.tipo === 'aprovar_com_valor'
          ? comportamento.valorCentavos
          : entrada.valorCentavos,
      status,
      devMode: true,
      cardToken,
      brand: 'VISA',
      lastFour: '4242',
      installmentCount: parcelas,
      metadata: { ...entrada.metadata },
      createdAt: new Date().toISOString(),
    }
    this.cobrancas.set(cobranca.id, cobranca)
    if (comportamento.tipo === 'perder_resposta') throw new Error('The operation timed out')
    return { ...cobranca }
  }

  async obterCobranca(id: string): Promise<CobrancaNoCartao> {
    const cobranca = this.cobrancas.get(id)
    if (!cobranca) throw new ErroDaAbacatePay('Transparent not found', 404)
    return { ...cobranca }
  }

  /** Itens por página da listagem simulada (a API real devolve até 100). */
  tamanhoDaPagina = COBRANCAS_POR_PAGINA
  /** Pedidos de listagem recebidos, com as opções (para conferir paginação e filtro). */
  listagens: OpcoesDaListagem[] = []
  /** Página (contando de 0) em que a listagem falha, como um 429 do provedor. */
  falharListagemNaPagina: number | null = null

  async listarCobrancas(opcoes: OpcoesDaListagem = {}): Promise<PaginaDeCobrancas> {
    const numero = this.listagens.length
    this.listagens.push({ ...opcoes })
    if (this.falharListagemNaPagina === numero) {
      throw new ErroDaAbacatePay('Too many requests', 429)
    }
    // Da mais nova para a mais antiga; o cursor é o id do último item da página anterior.
    // O filtro de data é por dia (aqui em UTC); cobrança sem data passa.
    const todas = [...this.cobrancas.values()]
      .reverse()
      .filter((c) => !opcoes.desde || !c.createdAt || c.createdAt.slice(0, 10) >= opcoes.desde)
    const inicio = opcoes.apos ? todas.findIndex((c) => c.id === opcoes.apos) + 1 : 0
    const pagina = todas.slice(inicio, inicio + this.tamanhoDaPagina)
    const temMais = inicio + pagina.length < todas.length
    return {
      // A listagem não traz o token do cartão (só a cobrança completa traz).
      cobrancas: pagina.map((c) => ({ ...c, cardToken: null })),
      proxima: temMais ? (pagina.at(-1)?.id ?? null) : null,
      ultima: !temMais,
    }
  }

  /** Cobranças de outros sistemas na mesma conta (sem a chave do PJ Closer em `metadata`). */
  criarCobrancasDeOutrosSistemas(quantidade: number, criadaEm: number = Date.now()) {
    for (let i = 0; i < quantidade; i++) {
      const id = this.novoId('card_')
      this.cobrancas.set(id, {
        id,
        amount: 9900,
        status: 'PENDING',
        devMode: true,
        metadata: { ceremony_pedido: `pedido_${i}` },
        createdAt: new Date(criadaEm).toISOString(),
      })
    }
  }

  reembolsos: { id: string; motivo?: string }[] = []
  /** Próximos reembolsos respondem 400 com esta mensagem (regra do provedor, ex.: venda liquidada). */
  recusaDeReembolso: string | null = null

  async reembolsarCobranca(id: string, motivo?: string): Promise<{ id: string; status: string }> {
    const cobranca = this.cobrancas.get(id)
    if (!cobranca) throw new ErroDaAbacatePay('Transparent not found', 404)
    if (this.recusaDeReembolso) throw new ErroDaAbacatePay(this.recusaDeReembolso, 400)
    if (cobranca.status === 'REFUNDED') {
      throw new ErroDaAbacatePay('Esta cobrança já foi reembolsada.', 400)
    }
    cobranca.status = 'REFUNDED'
    this.reembolsos.push({ id, motivo })
    return { id: `tran_${id}`, status: 'COMPLETE' }
  }

  /** Muda o status de uma cobrança, como o provedor faria (estorno, disputa, aprovação tardia). */
  mudarStatus(id: string, status: StatusDaCobranca) {
    const cobranca = this.cobrancas.get(id)
    if (!cobranca) throw new Error(`cobrança ${id} não existe`)
    cobranca.status = status
  }

  /** Cobranças enviadas com o `cardToken` (sem o cliente presente). */
  get cobrancasRecorrentes() {
    return this.pedidosDeCobranca.filter((p) => p.cardToken)
  }
}

/** CPF válido de teste (dígitos verificadores corretos). */
export const CPF_DE_TESTE = '529.982.247-25'
export const CELULAR_DE_TESTE = '(11) 99999-0000'
export const TOKEN_DE_TESTE = 'ctok_teste123'
