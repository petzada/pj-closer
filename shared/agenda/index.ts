// Agenda dos responsáveis (E6). Conexão do Google Agenda e horários livres (E6.1); oferta e
// marcação da reunião com o Meet e o convite (E6.2).
export {
  acessoDaAgenda,
  agendaDosResponsaveis,
  AVISO_DE_QUEDA_NAO_SAIU,
  conferirAgenda,
} from './agenda-dos-responsaveis'
export type { AmbienteDaAgenda, DependenciasDaAgenda } from './agenda-dos-responsaveis'
export { repositorioDaAgendaGoogle, agendasParaConferir } from './agendas'
export { caminhoParaReconectar, textoDoAvisoDeAgendaCaida } from './aviso'
export { concluirConexao, iniciarConexao, retornoSeguro } from './conexao'
export { clienteDoGoogle, ErroDaAgendaGoogle, ESCOPOS_DA_AGENDA } from './google'
export type { ClienteDoGoogle } from './google'
export { espalharPorTurno, horariosLivresDaAgenda } from './horarios'
export { AgendaIndisponivel, HorarioIndisponivel, idDoEvento, marcadorDeReuniao } from './marcador'
export type {
  DependenciasDoMarcador,
  MarcadorDeReuniaoCompleto,
  PedidoDeReuniaoCompleto,
} from './marcador'
export { ofertaDeHorarios } from './oferta'
export type { LocalDaReuniao } from './google'
