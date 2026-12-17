// Telegram: o canal de avisos ao fundador (assinatura nova, número de cliente que caiu). Um bot
// (`TELEGRAM_BOT_TOKEN`) escreve numa conversa só (`TELEGRAM_CHAT_ID`). Texto simples, sem
// formatação: o texto leva nome e e-mail de cliente, que podem ter qualquer caractere.
import type { AmbienteComum } from '../contratos/ambiente'

export const URL_DO_TELEGRAM = 'https://api.telegram.org'
const LIMITE_MS = 10_000

export class TelegramNaoConfigurado extends Error {
  constructor() {
    super('Telegram desligado: faltam os segredos TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no motor.')
    this.name = 'TelegramNaoConfigurado'
  }
}

export interface Telegram {
  /** Manda o texto para a conversa do fundador. Lança se o Telegram não aceitar. */
  enviar(texto: string): Promise<void>
}

export function criarTelegram(config: {
  token: string
  chatId: string
  baseUrl?: string
  fetch?: typeof fetch
}): Telegram {
  const base = (config.baseUrl ?? URL_DO_TELEGRAM).replace(/\/+$/, '')
  const pedir = config.fetch ?? fetch
  return {
    async enviar(texto) {
      let resposta: Response
      try {
        resposta = await pedir(`${base}/bot${config.token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: config.chatId,
            text: texto.slice(0, 4000),
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(LIMITE_MS),
        })
      } catch {
        // A mensagem do erro de rede pode trazer o endereço, que leva o token: não repassa.
        throw new Error('Telegram sem resposta.')
      }
      if (!resposta.ok) {
        let detalhe = ''
        try {
          const corpo = (await resposta.json()) as { description?: unknown }
          if (typeof corpo.description === 'string') detalhe = corpo.description.slice(0, 200)
        } catch {
          // corpo sem JSON
        }
        throw new Error(
          `Telegram recusou o aviso (${resposta.status})${detalhe ? `: ${detalhe}` : ''}`,
        )
      }
    },
  }
}

/** O Telegram configurado no Worker. Sem o token ou a conversa, lança `TelegramNaoConfigurado`. */
export function telegramDoAmbiente(
  ambiente: Pick<AmbienteComum, 'TELEGRAM_BOT_TOKEN' | 'TELEGRAM_CHAT_ID'>,
): Telegram {
  const token = ambiente.TELEGRAM_BOT_TOKEN?.trim()
  const chatId = ambiente.TELEGRAM_CHAT_ID?.trim()
  if (!token || !chatId) throw new TelegramNaoConfigurado()
  return criarTelegram({ token, chatId })
}
