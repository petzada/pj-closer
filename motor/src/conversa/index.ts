// Módulo `conversa` do motor. Dono: E5 (Conversa): aprovação das 20 primeiras conversas e os avisos
// de 15 em 15 minutos (RF29), assumir e devolver com um toque (RF70, E5.4).
//
// - `rotina` (a cada minuto): os lembretes ao gestor das respostas esperando aprovação
//   (`aprovacao.ts`).
// - `evento`:
//   - `aprovacao.pendente`: o primeiro aviso ao gestor no WhatsApp;
//   - `aprovacao.respondida`: envia ao lead a resposta aprovada ou editada
//     (`enviarRespostaAprovada`, em `motor/src/avisos/responder.ts`); recusada não envia nada;
//   - `conversa.assumida` e `conversa.devolvida`: do E5.4, ainda sem tratamento (registra no log).
import { DEPENDENCIAS_PADRAO, type DependenciasDosAvisos } from '../avisos/dependencias'
import { enviarRespostaAprovada } from '../avisos/responder'
import type { ModuloDoMotor } from '../modulo'
import { avisarPendentes, tratarAprovacaoPendente } from './aprovacao'

export function criarModuloDeConversa(
  deps: DependenciasDosAvisos = DEPENDENCIAS_PADRAO,
): ModuloDoMotor {
  return {
    nome: 'conversa',

    async rotina(contexto) {
      await avisarPendentes(contexto, deps)
    },

    async evento(evento, contexto) {
      switch (evento.tipo) {
        case 'aprovacao.pendente':
          return tratarAprovacaoPendente(evento, contexto, deps)
        case 'aprovacao.respondida':
          return enviarRespostaAprovada(evento, contexto, deps)
        default:
          console.info('evento do módulo conversa ainda sem tratamento', { tipo: evento.tipo })
      }
    },
  }
}

export const modulo: ModuloDoMotor = criarModuloDeConversa()
