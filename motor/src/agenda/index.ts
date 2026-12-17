// Módulo `agenda` do motor. Dono: E6 (Agenda).
//
// - `rotina` (a cada minuto): confere as conexões do Google Agenda (renovação automática e aviso ao
//   responsável quando a conexão cai, E6.1; `./conexao`).
// - Lembretes de 24 h e 1 h (RF33) e recuperação do no-show (RF34): E6.3 e E6.4. Já ligados em
//   `motor/src/registro.ts`: os eventos `desfecho.lembrete_devido` e `desfecho.no_show`
//   (`shared/contratos/eventos.ts`). Enquanto `evento` não existir, o motor confirma esses eventos
//   sem tratar (e registra no log), para não repeti-los à toa.
//
// Quem precisa de horário livre no motor (E5, E7) usa `agendaDoMotor`; para marcar a reunião
// escolhida, `marcadorDoMotor` (E6.2). Os dois em `./conexao`.
import type { ModuloDoMotor } from '../modulo'
import { conferirAgendas, DEPENDENCIAS_PADRAO, type DependenciasDaAgendaNoMotor } from './conexao'

export { agendaDoMotor, marcadorDoMotor } from './conexao'

export function criarModuloDeAgenda(
  deps: DependenciasDaAgendaNoMotor = DEPENDENCIAS_PADRAO,
): ModuloDoMotor {
  return {
    nome: 'agenda',

    async rotina(contexto) {
      await conferirAgendas(contexto, deps)
    },
  }
}

export const modulo: ModuloDoMotor = criarModuloDeAgenda()
