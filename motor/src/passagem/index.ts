// Módulo `passagem` do motor (T22): passagem da conversa para o usuário, avisos e lembretes.
// - evento `passagem.pedida`: registra, avisa o lead e avisa o usuário no WhatsApp pessoal.
// - evento `passagem.devolvida`: encerra a passagem e o bot responde a mensagem pendente do lead.
// - rotina (a cada 5 minutos): lembretes de 2 horas e do dia seguinte.
import { gerarAvisoDePassagem } from '../../../shared/agente/aviso-de-passagem'
import { criarModelo } from '../../../shared/agente/modelos'
import { gerarResumoDaPassagem } from '../../../shared/agente/resumo-da-passagem'
import { provedorDoAmbiente } from '../../../shared/whatsapp/whatsmiau'
import { DEPENDENCIAS_PADRAO, responderAposDevolucao } from '../avisos'
import type { DependenciasDosAvisos } from '../avisos/dependencias'
import type { ContextoDoMotor, ModuloDoMotor } from '../modulo'
import {
  enviarLembretes,
  tratarPassagemDevolvida,
  tratarPassagemPedida,
  type DependenciasDaPassagem,
} from './passagem'

function dependencias({ ambiente, agora }: ContextoDoMotor): DependenciasDaPassagem {
  return {
    d1: ambiente.DB,
    provedor: provedorDoAmbiente(ambiente),
    criarModelo: () => criarModelo(ambiente),
    gerarAviso: gerarAvisoDePassagem,
    gerarResumo: gerarResumoDaPassagem,
    siteUrl: ambiente.SITE_URL,
    agora,
  }
}

/**
 * O módulo, com as dependências da resposta do bot trocáveis nos testes. Ao devolver a conversa,
 * o bot responde a mensagem do lead que ficou pendente (`responderAposDevolucao`, do módulo de
 * avisos).
 */
export function criarModuloDePassagem(
  dependenciasDosAvisos: DependenciasDosAvisos = DEPENDENCIAS_PADRAO,
): ModuloDoMotor {
  return {
    nome: 'passagem',

    async rotina(contexto) {
      await enviarLembretes(dependencias(contexto))
    },

    async evento(evento, contexto) {
      if (evento.tipo === 'passagem.pedida') {
        await tratarPassagemPedida(evento, dependencias(contexto))
      } else if (evento.tipo === 'passagem.devolvida') {
        await tratarPassagemDevolvida(evento, { d1: contexto.ambiente.DB, agora: contexto.agora })
        // A conversa voltou ao bot: responde a mensagem do lead que ficou pendente (TS3).
        await responderAposDevolucao(evento, contexto, dependenciasDosAvisos)
      }
    },
  }
}

export const modulo: ModuloDoMotor = criarModuloDePassagem()
