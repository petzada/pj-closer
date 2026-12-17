// As rotas do checkout da fase A vistas da tela (`src/app/api/pagamento/checkout`). Toda chamada
// manda `aceitouOsTermos: true`: o aceite passivo fica junto do botão de pagar (`AceiteAoPagar`).
// Os testes trocam esta porta por uma simulada.
import type {
  InicioDoCheckout,
  MeioDoCheckout,
  SituacaoDoCheckout,
} from '@shared/contratos/checkout'
import type { EscolhaDoPlano, ResultadoDoCartao } from './fluxo'

export interface EnderecoDaEmpresa {
  cep: string
  rua: string
  numero: string
  complemento?: string
  bairro: string
  cidade: string
  uf: string
}

/** Uma chamada que não deu certo: a mensagem já vem pronta para a tela. */
export type Falha = { ok: false; status: number; mensagem: string }

export type Resposta<T> = { ok: true; dados: T } | Falha

export interface PortaDoCheckout {
  iniciar(
    escolha: EscolhaDoPlano,
    meio: MeioDoCheckout,
    endereco: EnderecoDaEmpresa | null,
  ): Promise<Resposta<InicioDoCheckout>>
  pagarNoCartao(dados: {
    pagamentoId: string
    token: string
    celular: string | null
  }): Promise<Resposta<{ resultado: ResultadoDoCartao }>>
  situacao(): Promise<Resposta<{ situacao: SituacaoDoCheckout }>>
}

const SEM_CONEXAO = 'Não deu para falar com o servidor. Confira a internet e tente de novo.'

async function chamar<T>(url: string, corpo?: unknown): Promise<Resposta<T>> {
  let resposta: Response
  try {
    resposta = await fetch(url, {
      method: corpo === undefined ? 'GET' : 'POST',
      headers: corpo === undefined ? undefined : { 'content-type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      cache: 'no-store',
    })
  } catch {
    return { ok: false, status: 0, mensagem: SEM_CONEXAO }
  }
  let dados: unknown = null
  try {
    dados = await resposta.json()
  } catch {
    // Corpo vazio ou fora do formato: vale o status.
  }
  if (resposta.ok) return { ok: true, dados: dados as T }
  const registro = (dados ?? {}) as { erro?: unknown; mensagem?: unknown }
  const mensagem =
    typeof registro.mensagem === 'string'
      ? registro.mensagem
      : typeof registro.erro === 'string' && registro.erro.includes(' ')
        ? registro.erro
        : 'Não deu para concluir agora. Tente de novo em instantes.'
  return { ok: false, status: resposta.status, mensagem }
}

const ROTA = '/api/pagamento/checkout'

export const portaDasRotas: PortaDoCheckout = {
  iniciar: (escolha, meio, endereco) =>
    chamar(ROTA, { ...escolha, meio, aceitouOsTermos: true, ...(endereco ? { endereco } : {}) }),
  pagarNoCartao: ({ pagamentoId, token, celular }) =>
    chamar(`${ROTA}/cartao`, {
      pagamentoId,
      token,
      aceitouOsTermos: true,
      ...(celular ? { celular } : {}),
    }),
  situacao: () => chamar(ROTA),
}
