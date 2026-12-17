// Módulo `suporte` do motor: o atendente de IA do chat de suporte (evento `suporte.responder`) e a
// rotina de um minuto que avisa o fundador no Telegram dos casos e das mensagens esperando por ele
// (com os lembretes sem resposta), recoloca na fila a mensagem do cliente que ficou sem resposta e
// encerra as conversas paradas. Os eventos do agentes.chat (`suporte.observar`,
// `suporte.respondido_no_painel`) ficaram sem uso e são ignorados.
import type { ModuloDoMotor } from '../modulo'
import {
  dependenciasDoAmbiente,
  ignorarEventoDoAgentesChat,
  responderNoSuporte,
  rotinaDoSuporte,
} from './suporte'

export const modulo: ModuloDoMotor = {
  nome: 'suporte',

  async evento(evento, { ambiente, agora }) {
    if (evento.tipo === 'suporte.responder') {
      await responderNoSuporte(dependenciasDoAmbiente(ambiente, agora), evento)
    } else if (
      evento.tipo === 'suporte.observar' ||
      evento.tipo === 'suporte.respondido_no_painel'
    ) {
      ignorarEventoDoAgentesChat()
    }
  },

  async rotina({ ambiente, agora }) {
    const resumo = await rotinaDoSuporte(dependenciasDoAmbiente(ambiente, agora))
    if (resumo.erros.length > 0) {
      throw new Error(`Suporte com problema: ${resumo.erros.join('; ')}`.slice(0, 500))
    }
  },
}
