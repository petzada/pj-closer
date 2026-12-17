// O que o chat de suporte promete em cada estado (decisões das melhorias do feedback, tema 10).
// Com o PJ Closer, a resposta é na hora. Quando o caso vai para uma pessoa (caso aberto ou o
// fundador no comando), o prazo é de até 4 horas úteis; fora do horário comercial, o próximo dia
// útil. A resposta chega só aqui no chat: nenhum texto promete aviso por e-mail nem por WhatsApp.
import type { ConversaNoChat } from '@/app/api/suporte/servico'

export const HORARIO_DO_SUPORTE = 'segunda a sexta, das 9h às 18h'

export interface TextosDoChat {
  /** A linha embaixo do título do chat. */
  subtitulo: string
  /** O recado acima do campo de mensagem; `null` enquanto quem responde é o PJ Closer. */
  recado: { titulo: string; texto: string } | null
}

type Estado = Pick<ConversaNoChat, 'estado' | 'pessoaCuidando' | 'noHorarioComercial' | 'caso'>

export function textosDoChat(conversa: Estado | null): TextosDoChat {
  if (conversa?.estado === 'encerrada') return { subtitulo: 'Chat encerrado.', recado: null }
  if (!conversa?.pessoaCuidando) return { subtitulo: 'O PJ Closer responde na hora.', recado: null }

  const titulo = conversa.caso
    ? `Uma pessoa cuida do seu caso (${conversa.caso})`
    : 'Uma pessoa cuida do seu caso'
  const guardada = 'Pode fechar: a resposta fica guardada aqui.'
  if (conversa.noHorarioComercial) {
    return {
      subtitulo: 'Uma pessoa responde em até 4 horas úteis.',
      recado: {
        titulo,
        texto: `Ela responde aqui em até 4 horas úteis (${HORARIO_DO_SUPORTE}). ${guardada}`,
      },
    }
  }
  return {
    subtitulo: 'Uma pessoa responde no próximo dia útil.',
    recado: {
      titulo,
      texto: `Agora o suporte está fora do horário (${HORARIO_DO_SUPORTE}). Ela responde aqui no próximo dia útil. ${guardada}`,
    },
  }
}
