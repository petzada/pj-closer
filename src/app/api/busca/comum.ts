// Peças comuns das rotas de busca e de campanhas: leitura do corpo com zod e respostas de erro com
// mensagem pronta para a tela (sem código técnico).
import type { z } from 'zod'
import { ErroDoProvedor } from '@shared/contratos/whatsapp'
import { ErroDeCampanha } from '@shared/db/repos/campanhas/campanhas'
import { ErroDaBusca } from '@shared/places/busca'
import { ErroDoMaps, type CodigoDeErroDoMaps } from '@shared/places/places'
import type { ErroDaApi } from './tipos'

export function erro(mensagem: string, status: number, codigo?: string): Response {
  const corpo: ErroDaApi = codigo ? { erro: mensagem, codigo } : { erro: mensagem }
  return Response.json(corpo, { status })
}

/** Lê e valida o corpo JSON do pedido. Devolve os dados ou a resposta de erro pronta. */
export async function lerCorpo<Saida>(
  requisicao: Request,
  esquema: z.ZodType<Saida>,
): Promise<{ dados: Saida; falha?: undefined } | { dados?: undefined; falha: Response }> {
  let bruto: unknown
  try {
    bruto = await requisicao.json()
  } catch {
    return { falha: erro('Não entendemos o pedido. Atualize a página e tente de novo.', 400) }
  }
  const lido = esquema.safeParse(bruto)
  if (!lido.success) {
    const mensagem = lido.error.issues[0]?.message ?? 'Confira os dados e tente de novo.'
    return { falha: erro(mensagem, 400, 'pedido_invalido') }
  }
  return { dados: lido.data }
}

// O texto original de alguns erros do Maps cita configuração do servidor; a tela recebe estes.
const MENSAGEM_DO_MAPS: Record<CodigoDeErroDoMaps, string> = {
  sem_chave: 'A busca está fora do ar no momento. Avise o suporte.',
  recusado: 'O Google Maps recusou a busca. Tente de novo em instantes ou avise o suporte.',
  limite: 'Muitas buscas em pouco tempo. Espere alguns minutos e tente de novo.',
  indisponivel: 'O Google Maps não respondeu. Tente de novo em instantes.',
}

/**
 * Transforma um erro conhecido (`ErroDaBusca`, `ErroDoMaps`, `ErroDoProvedor`, `ErroDeCampanha`)
 * em resposta com mensagem para a tela. Erro desconhecido vira uma mensagem genérica, sem detalhe.
 */
export function respostaDoErro(falha: unknown): Response {
  if (falha instanceof ErroDaBusca) {
    if (falha.codigo === 'sem_conexao') {
      return erro(
        'Conecte o seu número de WhatsApp antes de buscar. É por ele que conferimos quais empresas têm WhatsApp.',
        409,
        'sem_conexao',
      )
    }
    return erro('Diga o tipo de empresa e a cidade.', 400, 'pedido_invalido')
  }
  if (falha instanceof ErroDoMaps) {
    return erro(MENSAGEM_DO_MAPS[falha.codigo], falha.codigo === 'limite' ? 429 : 502, 'maps')
  }
  if (falha instanceof ErroDoProvedor) {
    return erro(
      'Não conseguimos conferir quais empresas têm WhatsApp. Veja se o seu número continua conectado e tente de novo.',
      502,
      'whatsapp',
    )
  }
  if (falha instanceof ErroDeCampanha) return erro(falha.message, 400, 'campanha')
  console.error('Falha em rota de busca ou campanhas', falha)
  return erro('Algo deu errado do nosso lado. Tente de novo em instantes.', 500)
}
