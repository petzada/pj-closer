// Módulo `webhooks` do motor. Dono: E8 (Resultado, E8.4): entrega assinada dos webhooks da conta,
// com nova tentativa (RF48).
//
// Reservado na M0.4, vazio: o épico dono preenche este arquivo sem tocar no registro. Já ligados em
// `motor/src/registro.ts`: a rotina (a cada minuto) e os eventos `desfecho.criado`,
// `desfecho.resultado_marcado`, `webhook.entregar` (`shared/contratos/eventos.ts`). Enquanto
// `evento` não existir, o motor confirma esses eventos sem tratar (e registra no log), para não
// repeti-los à toa.
import type { ModuloDoMotor } from '../modulo'

export const modulo: ModuloDoMotor = {
  nome: 'webhooks',
  // Dublê: rotina vazia, para o agendador registrar a execução e o painel do dono não acusar
  // "nunca rodou". O épico troca pela rotina real.
  async rotina() {},
}
