// Conexão do Google Agenda no motor (E6.1): a agenda real dos responsáveis para quem precisa de
// horário (E5, E7), a conferência diária das conexões e o aviso de queda ao responsável.
//
// - `agendaDoMotor`: a `AgendaDosResponsaveis` de uma conta, com a renovação automática e o aviso
//   de queda já ligados.
// - `marcadorDoMotor`: o `MarcadorDeReuniao` da conta (E6.2), com as mesmas dependências.
// - `conferirAgendas` (rotina, a cada minuto): renova o acesso das agendas sem conferência há 24
//   horas, para descobrir a queda antes de um lead precisar de horário.
// - `avisarAgendaCaida`: WhatsApp ao responsável (o dele em `usuarios_da_conta`; o gestor sem
//   WhatsApp cai no WhatsApp pessoal da conta), saindo de um número conectado da conta. Se não sai
//   (envio falhou, sem número conectado ou sem destino), o motivo fica no `erro` da agenda expirada
//   (`AVISO_DE_QUEDA_NAO_SAIU`), para a tela mostrar.
import type { AgendaDosResponsaveis } from '../../../shared/contratos/agenda'
import type { IdConta } from '../../../shared/contratos/conta'
import { DIA_MS } from '../../../shared/contratos/tempo'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { agendasParaConferir } from '../../../shared/agenda/agendas'
import {
  agendaDosResponsaveis,
  conferirAgenda,
  type DependenciasDaAgenda,
  type ResultadoDaConferencia,
} from '../../../shared/agenda/agenda-dos-responsaveis'
import { marcadorDeReuniao, type MarcadorDeReuniaoCompleto } from '../../../shared/agenda/marcador'
import { caminhoParaReconectar, textoDoAvisoDeAgendaCaida } from '../../../shared/agenda/aviso'
import { clienteDoGoogle, type ClienteDoGoogle } from '../../../shared/agenda/google'
import type { AgendaConectada } from '../../../shared/db/repos/agendas/agendas'
import { repositorioDeUsuariosDaConta } from '../../../shared/db/repos/conta/usuarios'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { ehOMesmoCelular } from '../../../shared/numero-pessoal'
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import type { Ambiente } from '../ambiente'
import type { ContextoDoMotor } from '../modulo'

/** O que o módulo usa de fora: o Google e o WhatsApp. Os testes simulam os dois. */
export interface DependenciasDaAgendaNoMotor {
  google(ambiente: Ambiente): ClienteDoGoogle
  provedor(ambiente: Ambiente): Pick<ProvedorWhatsApp, 'enviarTexto'>
}

export const DEPENDENCIAS_PADRAO: DependenciasDaAgendaNoMotor = {
  google: (ambiente) => clienteDoGoogle(ambiente),
  provedor: (ambiente) => provedorDoAmbiente(ambiente),
}

/** Uma conferência por agenda a cada 24 horas. */
export const INTERVALO_DA_CONFERENCIA_MS = DIA_MS
/** Agendas conferidas por rodada da rotina, no máximo. */
export const CONFERENCIAS_POR_RODADA = 20

export type ResultadoDoAvisoDeQueda = 'enviado' | 'sem_destino' | 'sem_numero_conectado'

/** WhatsApp ao responsável: a agenda caiu e ele não recebe reuniões até reconectar. */
export async function avisarAgendaCaida(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAgendaNoMotor,
  agenda: AgendaConectada,
): Promise<ResultadoDoAvisoDeQueda> {
  const d1 = contexto.ambiente.DB
  const contaId = agenda.contaId as IdConta
  const usuario = await repositorioDeUsuariosDaConta(d1, contaId).obter(agenda.responsavelId)
  if (!usuario || usuario.estado === 'removido') return 'sem_destino'
  let destino = usuario.whatsapp?.trim() || null
  if (!destino && usuario.papel === 'gestor') {
    destino = (await repositorioDeContas(d1, contaId).obter())?.whatsappPessoal?.trim() || null
  }
  if (!destino) return 'sem_destino'

  const conexoes = await repositorioDeConexoes(
    d1,
    contaId,
    vendedorPrincipalDa(contaId),
  ).vivasDaConta()
  // Um número conectado que não seja o próprio destino (não dá para mandar para si mesmo).
  const conexao = conexoes.find(
    (c) => c.estado === 'conectada' && !(c.numero && ehOMesmoCelular(c.numero, destino)),
  )
  if (!conexao) return 'sem_numero_conectado'

  await deps.provedor(contexto.ambiente).enviarTexto(conexao.instancia, {
    para: { telefone: paraEnvio(destino) },
    texto: textoDoAvisoDeAgendaCaida({
      email: agenda.email,
      link: `${contexto.ambiente.SITE_URL}${caminhoParaReconectar(usuario.papel)}`,
    }),
  })
  return 'enviado'
}

function dependenciasDaConta(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAgendaNoMotor,
  contaId: IdConta,
): DependenciasDaAgenda {
  return {
    d1: contexto.ambiente.DB,
    contaId,
    ambiente: contexto.ambiente,
    google: deps.google(contexto.ambiente),
    agora: () => contexto.agora,
    async aoCair(agenda) {
      // Sem destino ou sem número conectado também conta como "não saiu": a agenda guarda o motivo.
      const resultado = await avisarAgendaCaida(contexto, deps, agenda)
      if (resultado !== 'enviado') throw new Error(resultado)
    },
  }
}

/** A agenda real dos responsáveis da conta, para o motor (E5 oferece horários, E7 confere). */
export function agendaDoMotor(
  contexto: ContextoDoMotor,
  contaId: IdConta,
  deps: DependenciasDaAgendaNoMotor = DEPENDENCIAS_PADRAO,
): AgendaDosResponsaveis {
  return agendaDosResponsaveis(dependenciasDaConta(contexto, deps, contaId))
}

/**
 * O marcador real da conta (E6 → E5, RF32): evento com o Meet e convite na agenda do responsável,
 * desfecho gravado e `desfecho.criado` na fila de avisos. Aguenta repetição (`marcador.ts`).
 */
export function marcadorDoMotor(
  contexto: ContextoDoMotor,
  contaId: IdConta,
  deps: DependenciasDaAgendaNoMotor = DEPENDENCIAS_PADRAO,
): MarcadorDeReuniaoCompleto {
  return marcadorDeReuniao({
    ...dependenciasDaConta(contexto, deps, contaId),
    fila: contexto.ambiente.FILA_AVISOS,
  })
}

/** Rotina: confere (renova) as agendas sem conferência há 24 horas. */
export async function conferirAgendas(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAgendaNoMotor = DEPENDENCIAS_PADRAO,
): Promise<Record<ResultadoDaConferencia, number>> {
  const resumo: Record<ResultadoDaConferencia, number> = { renovada: 0, caiu: 0, falhou: 0 }
  const agendas = await agendasParaConferir(
    contexto.ambiente.DB,
    contexto.agora - INTERVALO_DA_CONFERENCIA_MS,
    CONFERENCIAS_POR_RODADA,
  )
  for (const agenda of agendas) {
    const resultado = await conferirAgenda(
      dependenciasDaConta(contexto, deps, agenda.contaId as IdConta),
      agenda,
    )
    resumo[resultado]++
  }
  if (resumo.caiu || resumo.falhou) {
    console.info('conferência das agendas', { evento: 'conferencia_das_agendas', ...resumo })
  }
  return resumo
}
