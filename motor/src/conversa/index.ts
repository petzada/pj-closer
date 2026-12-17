// Módulo `conversa` do motor. Dono: E5 (Conversa): aprovação das 20 primeiras conversas e os avisos
// de 15 em 15 minutos (RF29), assumir e devolver com um toque (RF70).
//
// Reservado na M0.4, vazio: o épico dono preenche este arquivo sem tocar no registro. Já ligados em
// `motor/src/registro.ts`: a rotina (a cada minuto) e os eventos `aprovacao.pendente`,
// `aprovacao.respondida`, `conversa.assumida`, `conversa.devolvida`
// (`shared/contratos/eventos.ts`). Enquanto `evento` não existir, o motor confirma esses eventos
// sem tratar (e registra no log), para não repeti-los à toa.
import type { ModuloDoMotor } from '../modulo'

export const modulo: ModuloDoMotor = {
  nome: 'conversa',
  // Dublê: rotina vazia, para o agendador registrar a execução e o painel do dono não acusar
  // "nunca rodou". O épico troca pela rotina real.
  async rotina() {},
}
