// Chamadas às rotas de `/api/receita/**` a partir do navegador. As rotas da Receita respondem os
// erros como `{ erro: <código>, mensagem }` (`RespostaDeErroDaReceita`); a recusa de acesso com
// destino (falta assinatura, onboarding ou aceite) leva a pessoa ao destino em vez de virar erro.
import { emAberto, sairParaODestinoDaRecusa } from '@/components/base/recusa'
import { ERROS_DA_RECEITA, type ErroDaReceita } from '@shared/contratos/receita'

export const SEM_CONEXAO_COM_O_PJ_CLOSER =
  'Não conseguimos falar com o PJ Closer. Confira sua internet e tente de novo.'
const ERRO_DO_SERVIDOR = 'Algo deu errado do nosso lado. Tente de novo em instantes.'

export class ErroDaReceitaNaTela extends Error {
  constructor(
    mensagem: string,
    public readonly status: number,
    /** Código do contrato, quando a rota mandou um. */
    public readonly codigo: ErroDaReceita | null,
  ) {
    super(mensagem)
    this.name = 'ErroDaReceitaNaTela'
  }
}

function codigoDoErro(valor: unknown): ErroDaReceita | null {
  return (ERROS_DA_RECEITA as readonly unknown[]).includes(valor) ? (valor as ErroDaReceita) : null
}

export async function pedirReceita<Resposta>(
  url: string,
  opcoes: { metodo?: 'GET' | 'POST'; corpo?: unknown; sinal?: AbortSignal } = {},
): Promise<Resposta> {
  let resposta: Response
  try {
    resposta = await fetch(url, {
      method: opcoes.metodo ?? 'GET',
      headers:
        opcoes.corpo === undefined
          ? { accept: 'application/json' }
          : { accept: 'application/json', 'Content-Type': 'application/json' },
      body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
      signal: opcoes.sinal,
    })
  } catch (falha) {
    if (falha instanceof DOMException && falha.name === 'AbortError') throw falha
    throw new ErroDaReceitaNaTela(SEM_CONEXAO_COM_O_PJ_CLOSER, 0, null)
  }
  const corpo = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  if (!resposta.ok && sairParaODestinoDaRecusa(resposta.status, corpo)) return emAberto<Resposta>()
  if (!resposta.ok || corpo === null) {
    const mensagem =
      typeof corpo?.mensagem === 'string'
        ? corpo.mensagem
        : typeof corpo?.erro === 'string' && !codigoDoErro(corpo.erro)
          ? corpo.erro
          : ERRO_DO_SERVIDOR
    throw new ErroDaReceitaNaTela(mensagem, resposta.status, codigoDoErro(corpo?.erro))
  }
  return corpo as Resposta
}

export function mensagemDaFalha(falha: unknown): string {
  return falha instanceof ErroDaReceitaNaTela ? falha.message : SEM_CONEXAO_COM_O_PJ_CLOSER
}
