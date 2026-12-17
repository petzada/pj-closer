// Módulo `garantia` do motor. Dono: E9 (Comercial, E9.3): condições e resultado da garantia do 1º
// mês (RF54, RF76).
//
// Reservado na M0.4, vazio: o épico dono preenche este arquivo sem tocar no registro. Já ligados em
// `motor/src/registro.ts`: a rotina (a cada hora) e os eventos `desfecho.resultado_marcado`,
// `garantia.avaliar` (`shared/contratos/eventos.ts`). Enquanto `evento` não existir, o motor
// confirma esses eventos sem tratar (e registra no log), para não repeti-los à toa.
import type { ModuloDoMotor } from '../modulo'

export const modulo: ModuloDoMotor = {
  nome: 'garantia',
  // Dublê: rotina vazia, para o agendador registrar a execução e o painel do dono não acusar
  // "nunca rodou". O épico troca pela rotina real.
  async rotina() {},
}
