// Módulo `desfechos` do motor. Dono: E7 (Responsáveis): roleta (RF39), ficha ao responsável (RF40)
// e a passagem ao próximo quando ninguém tem horário em 72 horas.
//
// Reservado na M0.4, vazio: o épico dono preenche este arquivo sem tocar no registro. Já ligados em
// `motor/src/registro.ts`: a rotina (a cada 5 minutos) e os eventos `desfecho.criado`
// (`shared/contratos/eventos.ts`). Enquanto `evento` não existir, o motor confirma esses eventos
// sem tratar (e registra no log), para não repeti-los à toa.
import type { ModuloDoMotor } from '../modulo'

export const modulo: ModuloDoMotor = {
  nome: 'desfechos',
  // Dublê: rotina vazia, para o agendador registrar a execução e o painel do dono não acusar
  // "nunca rodou". O épico troca pela rotina real.
  async rotina() {},
}
