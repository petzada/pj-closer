// Módulo `avisos` do motor (T21): avisos recebidos do provedor de WhatsApp e resposta do bot.
//
// - `aviso`: grava cada fato do aviso com o identificador único do provedor e publica
//   `aviso.recebido` na fila (`entrada.ts`).
// - `evento`:
//   - `aviso.recebido`: roteia a mensagem ou a mudança de conexão (`processar.ts`);
//   - `conversa.responder`: o agente decide e o motor executa (`responder.ts`);
//   - `passagem.devolvida`: responde a mensagem do lead que ficou pendente durante a passagem
//     (`responderAposDevolucao`).
// - `rotina`: publica de novo os avisos gravados que nunca chegaram à fila (`conferencia.ts`),
//   passa ao usuário as conversas em que a resposta do bot se perdeu (`sem-resposta.ts`) e confere
//   na Woovi as parcelas do Pix Automático pagas sem aviso (`conferencia-do-pix.ts`).
import type { ModuloDoMotor } from '../modulo'
import { DEPENDENCIAS_PADRAO, type DependenciasDosAvisos } from './dependencias'
import { republicarAvisosParados } from './conferencia'
import { conferirPixSemAviso } from './conferencia-do-pix'
import { receberAvisoDoWhatsApp } from './entrada'
import { processarAviso } from './processar'
import { responderAposDevolucao, responderConversa } from './responder'
import { passarConversasSemResposta } from './sem-resposta'

export { responderAposDevolucao } from './responder'
export { DEPENDENCIAS_PADRAO } from './dependencias'

export function criarModuloDeAvisos(
  deps: DependenciasDosAvisos = DEPENDENCIAS_PADRAO,
): ModuloDoMotor {
  return {
    nome: 'avisos',

    async rotina(contexto) {
      // Os passos são independentes: a falha de um não segura os outros.
      const falhas: unknown[] = []
      const passos = [
        republicarAvisosParados,
        passarConversasSemResposta,
        (c: typeof contexto) => conferirPixSemAviso(c),
      ]
      for (const passo of passos) {
        try {
          await passo(contexto)
        } catch (falha) {
          falhas.push(falha)
        }
      }
      if (falhas.length) throw falhas[0]
    },

    async aviso(provedor, requisicao, contexto) {
      if (provedor !== 'whatsmiau') return new Response('não encontrado', { status: 404 })
      return receberAvisoDoWhatsApp(requisicao, contexto)
    },

    async evento(evento, contexto) {
      switch (evento.tipo) {
        case 'aviso.recebido':
          return processarAviso(evento.avisoId, contexto, deps)
        case 'conversa.responder':
          return responderConversa(evento, contexto, deps)
        case 'passagem.devolvida':
          // Responde a mensagem do lead que ficou pendente enquanto a pessoa cuidava da conversa.
          return responderAposDevolucao(evento, contexto, deps)
        default:
          console.error('evento fora do módulo de avisos', { tipo: evento.tipo })
      }
    },
  }
}

export const modulo: ModuloDoMotor = criarModuloDeAvisos()
