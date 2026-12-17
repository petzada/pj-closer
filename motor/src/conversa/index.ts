// Módulo `conversa` do motor. Dono: E5 (Conversa): aprovação das 20 primeiras conversas e os avisos
// de 15 em 15 minutos (RF29), assumir e devolver com um toque (RF70, E5.4).
//
// - `rotina` (a cada minuto): os lembretes ao gestor das respostas esperando aprovação
//   (`aprovacao.ts`).
// - `evento`:
//   - `aprovacao.pendente`: o primeiro aviso ao gestor no WhatsApp;
//   - `aprovacao.respondida`: envia ao lead a resposta aprovada ou editada
//     (`enviarRespostaAprovada`, em `motor/src/avisos/responder.ts`), ou passa a conversa com a
//     fala de passagem; recusada não envia nada (a fala de passagem descartada vira a fala fixa);
//     aprovada que não saiu (a conversa mudou) avisa o gestor;
//   - `conversa.assumida`: o agente para na conversa (`assumirConversa`, em `assumir.ts`); o
//     "assumo" pelo WhatsApp já fez o mesmo e publica o evento só para avisar;
//   - `conversa.devolvida`: o agente volta a responder (`devolverConversa`).
import { DEPENDENCIAS_PADRAO, type DependenciasDosAvisos } from '../avisos/dependencias'
import { enviarRespostaAprovada } from '../avisos/responder'
import type { ModuloDoMotor } from '../modulo'
import { repositorioDeAprovacao } from '../../../shared/db/repos/aprovacao/aprovacao'
import { avisarPendentes, avisarQueNaoSaiu, tratarAprovacaoPendente } from './aprovacao'
import { assumirConversa, devolverConversa } from './assumir'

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
        case 'aprovacao.respondida': {
          // Aprovada, mas a conversa mudou antes do envio: o gestor fica sabendo que não saiu.
          if ((await enviarRespostaAprovada(evento, contexto, deps)) !== 'nao_saiu') return
          const aprovacao = await repositorioDeAprovacao(
            contexto.ambiente.DB,
            evento.contaId,
          ).obter(evento.aprovacaoId)
          if (aprovacao) await avisarQueNaoSaiu(contexto, deps, aprovacao)
          return
        }
        case 'conversa.assumida':
          await assumirConversa(
            contexto.ambiente.DB,
            evento.contaId,
            evento.conversaId,
            contexto.agora,
          )
          return
        case 'conversa.devolvida':
          await devolverConversa(
            contexto.ambiente.DB,
            evento.contaId,
            evento.conversaId,
            contexto.agora,
          )
          return
        default:
          console.info('evento do módulo conversa ainda sem tratamento', { tipo: evento.tipo })
      }
    },
  }
}

export const modulo: ModuloDoMotor = criarModuloDeConversa()
