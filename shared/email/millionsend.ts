// Cliente da MillionSend (envio de e-mail), só com `fetch`. Formato conferido na especificação
// oficial (https://docs.millionsend.com/openapi.json, nov/2026), que segue o formato da Resend:
//
//   POST https://api.millionsend.com/emails
//   Authorization: Bearer ms_...
//   Idempotency-Key: <chave>          (opcional; 409 "Idempotency conflict" se o corpo mudar)
//   { "from": "Nome <a@dominio>", "to": "b@x", "subject": "...", "text": "...", "html": "...",
//     "reply_to": "..." }
//
//   200 { "id": "<uuid>", "warning"?: {...} }
//   erro { "statusCode": 422, "name": "validation_error", "message": "..." }
//   403 chave restrita ou remetente fora dos domínios verificados; 404; 409; 422; 429 cota.
//   409 `concurrent_idempotent_requests`: a tentativa anterior com a mesma chave ainda está em
//   andamento (por exemplo, a que estourou o nosso tempo limite). É passageiro: a próxima
//   tentativa com a mesma chave recebe o resultado dela, sem e-mail duplicado.
//
// O domínio do remetente precisa estar verificado na conta da MillionSend (o `pjcloser.com` precisa estar; TODO(M0.2)).
//
// Todo e-mail vai com `text` e `html` (o HTML próprio do e-mail, quando há, ou o gerado do texto,
// `./html.ts`): a abertura só é medida com corpo HTML (pixel), e o clique pelos links do HTML.
import {
  ErroDoEmail,
  type CodigoDoErroDoEmail,
  type EmailParaEnviar,
  type ProvedorDeEmail,
} from '../contratos/email'
import { htmlDoTexto, tituloDoAssunto } from './modelo-html'

export const URL_DA_MILLIONSEND = 'https://api.millionsend.com'

/** Tempo máximo de uma chamada. O envio é melhor-esforço: não segura a rotina. */
const LIMITE_MS = 15_000

export interface ConfigDaMillionSend {
  apiKey: string
  /** `Nome <endereco@dominio>`, com o domínio verificado na MillionSend. */
  remetente: string
  baseUrl?: string
  /** Trocável nos testes. */
  fetch?: typeof fetch
}

interface ErroDaApi {
  statusCode?: number
  name?: string
  message?: string
}

/** Tentativa anterior com a mesma chave de idempotência ainda em andamento no provedor. */
const IDEMPOTENCIA_EM_ANDAMENTO = 'concurrent_idempotent_requests'
/**
 * 422 da MillionSend quando o destinatário está na lista de supressão dela (devolveu de vez,
 * marcou como spam ou se descadastrou antes). Visto em produção na Black Friday (#257).
 */
const DESTINATARIOS_SUPRIMIDOS = 'all_recipients_suppressed'

function codigoDaRecusa(status: number, nome: string | undefined): CodigoDoErroDoEmail {
  if (nome === DESTINATARIOS_SUPRIMIDOS) return 'suprimido'
  if (status === 409) return nome === IDEMPOTENCIA_EM_ANDAMENTO ? 'temporario' : 'recusado'
  return status === 408 || status === 429 || status >= 500 ? 'temporario' : 'recusado'
}

async function lerErro(resposta: Response): Promise<{ nome?: string; detalhe: string }> {
  try {
    const corpo = (await resposta.json()) as ErroDaApi
    const partes = [corpo.name, corpo.message].filter(Boolean)
    if (partes.length) return { nome: corpo.name, detalhe: partes.join(': ').slice(0, 300) }
  } catch {
    // corpo sem JSON
  }
  return { detalhe: resposta.statusText || 'sem detalhe' }
}

/** Troca só o nome de `Nome <endereco>`; o endereço (domínio verificado) nunca muda. */
export function comNome(remetente: string, nome: string | undefined): string {
  const limpo = (nome ?? '').replace(/[<>"\r\n]/g, '').trim()
  if (!limpo) return remetente
  const endereco = remetente.match(/<([^<>]+)>/)?.[1] ?? remetente
  return `${limpo} <${endereco.trim()}>`
}

/** Páginas de `GET /webhooks` lidas no máximo (100 por página). */
const PAGINAS_DE_WEBHOOKS = 10

/**
 * Garante o webhook da MillionSend para `endpoint` (#165):
 * - não existe: cria com os `eventos` e o `segredo` de assinatura dados;
 * - existe com outro segredo (criado à mão no painel, por exemplo): troca o segredo pelo nosso,
 *   sem janela com o antigo;
 * - existe com o nosso segredo: não mexe (`desativado` se a MillionSend o desligou);
 * - existe sem algum dos `eventos` (criado antes de um evento novo, ou à mão no painel): acrescenta
 *   os que faltam com `PATCH /webhooks/{id}`, mantendo os que já estavam. `events: null` na
 *   MillionSend é "todos os eventos" e fica como está.
 * Lança `Error` se a API recusar. A mensagem nunca leva o endereço, que tem o segredo do caminho.
 */
export async function garantirWebhookDaMillionSend(
  config: Pick<ConfigDaMillionSend, 'apiKey' | 'baseUrl' | 'fetch'>,
  pedido: { endpoint: string; eventos: readonly string[]; segredo: string },
): Promise<'existente' | 'desativado' | 'segredo_trocado' | 'eventos_atualizados' | 'criado'> {
  const base = (config.baseUrl ?? URL_DA_MILLIONSEND).replace(/\/+$/, '')
  const pedir = config.fetch ?? fetch
  const cabecalhos = {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
  }
  const chamar = async (o_que: string, caminho: string, init: RequestInit = {}) => {
    const resposta = await pedir(`${base}${caminho}`, {
      ...init,
      headers: cabecalhos,
      signal: AbortSignal.timeout(LIMITE_MS),
    })
    if (!resposta.ok) {
      const { detalhe } = await lerErro(resposta)
      const limpo = detalhe.split(pedido.endpoint).join('[endereço do webhook]')
      throw new Error(`MillionSend: ${o_que} (${resposta.status}): ${limpo}`)
    }
    return resposta.json()
  }

  type Linha = { id?: string; endpoint?: string; status?: string }
  let existente: Linha | undefined
  let depois: string | undefined
  for (let pagina = 0; pagina < PAGINAS_DE_WEBHOOKS && !existente; pagina++) {
    const consulta = `?limit=100${depois ? `&after=${encodeURIComponent(depois)}` : ''}`
    const lista = (await chamar('listar webhooks', `/webhooks${consulta}`)) as {
      data?: Linha[]
      has_more?: boolean
    }
    const linhas = lista.data ?? []
    existente = linhas.find((w) => w.endpoint === pedido.endpoint)
    depois = linhas.at(-1)?.id
    if (!lista.has_more || !depois) break
  }

  if (existente?.id) {
    const id = encodeURIComponent(existente.id)
    const detalhe = (await chamar('ler webhook', `/webhooks/${id}`)) as {
      signing_secret?: string
      events?: string[] | null
    }
    let segredoTrocado = false
    if (detalhe.signing_secret !== pedido.segredo) {
      await chamar('trocar o segredo do webhook', `/webhooks/${id}/rotate`, {
        method: 'POST',
        body: JSON.stringify({ signing_secret: pedido.segredo, overlap_hours: 0 }),
      })
      segredoTrocado = true
    }
    const atuais = Array.isArray(detalhe.events) ? detalhe.events : null
    const faltam = atuais ? pedido.eventos.filter((e) => !atuais.includes(e)) : []
    if (atuais && faltam.length > 0) {
      await chamar('atualizar os eventos do webhook', `/webhooks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ events: [...atuais, ...faltam] }),
      })
    }
    if (segredoTrocado) return 'segredo_trocado'
    if (faltam.length > 0) return 'eventos_atualizados'
    return existente.status === 'disabled' ? 'desativado' : 'existente'
  }

  await chamar('criar webhook', '/webhooks', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: pedido.endpoint,
      events: pedido.eventos,
      signing_secret: pedido.segredo,
    }),
  })
  return 'criado'
}

export function criarProvedorMillionSend(config: ConfigDaMillionSend): ProvedorDeEmail {
  const base = (config.baseUrl ?? URL_DA_MILLIONSEND).replace(/\/+$/, '')
  const pedir = config.fetch ?? fetch

  return {
    async enviar(email: EmailParaEnviar) {
      const cabecalhos: Record<string, string> = {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      }
      if (email.chaveDeIdempotencia) cabecalhos['Idempotency-Key'] = email.chaveDeIdempotencia
      const corpo: Record<string, unknown> = {
        from: comNome(config.remetente, email.nomeDoRemetente),
        to: email.para,
        subject: email.assunto,
        text: email.texto,
        html: email.html ?? htmlDoTexto(email.texto, { titulo: tituloDoAssunto(email.assunto) }),
      }
      if (email.responderPara) corpo.reply_to = email.responderPara

      let resposta: Response
      try {
        resposta = await pedir(`${base}/emails`, {
          method: 'POST',
          headers: cabecalhos,
          body: JSON.stringify(corpo),
          signal: AbortSignal.timeout(LIMITE_MS),
        })
      } catch (erro) {
        const motivo = erro instanceof Error ? erro.message : String(erro)
        throw new ErroDoEmail('temporario', `MillionSend sem resposta: ${motivo}`.slice(0, 300))
      }

      if (!resposta.ok) {
        const { nome, detalhe } = await lerErro(resposta)
        throw new ErroDoEmail(
          codigoDaRecusa(resposta.status, nome),
          `MillionSend recusou o e-mail (${resposta.status}): ${detalhe}`,
          resposta.status,
        )
      }

      let id: string | null = null
      try {
        const lido = (await resposta.json()) as { id?: unknown }
        id = typeof lido.id === 'string' ? lido.id : null
      } catch {
        // Aceito sem corpo legível: o e-mail saiu.
      }
      return { idNoProvedor: id }
    },
  }
}
