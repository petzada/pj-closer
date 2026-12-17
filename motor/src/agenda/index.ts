// Módulo `agenda` do motor. Dono: E6 (Agenda): lembretes de 24 h e 1 h (RF33) e recuperação do
// no-show (RF34).
//
// Reservado na M0.4, vazio: o épico dono preenche este arquivo sem tocar no registro. Já ligados em
// `motor/src/registro.ts`: a rotina (a cada minuto) e os eventos `desfecho.lembrete_devido`,
// `desfecho.no_show` (`shared/contratos/eventos.ts`). Enquanto `evento` não existir, o motor
// confirma esses eventos sem tratar (e registra no log), para não repeti-los à toa.
import type { ModuloDoMotor } from '../modulo'

export const modulo: ModuloDoMotor = {
  nome: 'agenda',
  // Dublê: rotina vazia, para o agendador registrar a execução e o painel do dono não acusar
  // "nunca rodou". O épico troca pela rotina real.
  async rotina() {},
}
