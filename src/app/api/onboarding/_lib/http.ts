// Respostas e leitura de corpo das rotas de API do onboarding e do número. Todo erro sai como
// `{ erro: "mensagem pronta para a tela", campos?: { campo: "mensagem" } }`.
import type { z } from 'zod'

export interface CorpoDeErro {
  erro: string
  /** Mensagem por campo do formulário, quando o erro é de um campo. */
  campos?: Record<string, string>
  /** Código estável, quando a tela precisa distinguir dois erros do mesmo status. */
  codigo?: string
}

export function erro(status: number, mensagem: string, campos?: Record<string, string>): Response {
  const corpo: CorpoDeErro = campos ? { erro: mensagem, campos } : { erro: mensagem }
  return Response.json(corpo, { status })
}

/** Erro com código estável: a tela compara `codigo`, nunca a frase. */
export function erroComCodigo(status: number, codigo: string, mensagem: string): Response {
  return Response.json({ erro: mensagem, codigo } satisfies CorpoDeErro, { status })
}

export const ERRO_DO_WHATSAPP =
  'O WhatsApp não respondeu agora. Espere um instante e tente de novo.'

type Leitura<Dados> = { ok: true; dados: Dados } | { ok: false; resposta: Response }

/** Lê o corpo em JSON e confere com o esquema zod. As mensagens do esquema vão para a tela. */
export async function lerCorpo<Esquema extends z.ZodType>(
  requisicao: Request,
  esquema: Esquema,
): Promise<Leitura<z.output<Esquema>>> {
  let bruto: unknown
  try {
    bruto = await requisicao.json()
  } catch {
    return { ok: false, resposta: erro(400, 'Não entendemos o pedido. Recarregue a página.') }
  }
  const lido = esquema.safeParse(bruto)
  if (lido.success) return { ok: true, dados: lido.data }

  const campos: Record<string, string> = {}
  for (const problema of lido.error.issues) {
    const campo = problema.path.join('.') || '_'
    campos[campo] ??= problema.message
  }
  const primeira = lido.error.issues[0]?.message ?? 'Confira os dados e tente de novo.'
  return { ok: false, resposta: erro(422, primeira, campos) }
}
