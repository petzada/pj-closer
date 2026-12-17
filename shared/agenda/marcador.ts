// Marcar a reunião escolhida pelo lead (RF32; E6.2): evento na agenda do responsável, com o Meet (ou
// endereço, ou telefone) e o convite ao lead, o desfecho gravado e `desfecho.criado` na fila.
// Implementa `MarcadorDeReuniao` (`shared/contratos/agenda.ts`, E6 → E5).
//
// Repetição (o evento da fila chega "pelo menos uma vez", e o E5 pode chamar de novo):
// - conversa com desfecho aberto: devolve o mesmo, sem falar com o Google;
// - o id do evento no Google é escolhido aqui, derivado da conversa, do responsável e do horário:
//   se a primeira chamada criou o evento e caiu antes de gravar o desfecho, a repetição acha o
//   evento pelo id (ou recebe 409 ao criar) e não cria outro. A sala do Meet usa o mesmo id como
//   `requestId`, então também não duplica;
// - `desfecho.criado` sai a cada marcação gravada e de novo na repetição enquanto a ficha não foi
//   enviada (cobre a publicação que se perdeu). Quem trata aguenta a repetição (`./eventos`).
//
// Horário que deixou de estar livre falha com `HorarioIndisponivel`, e o agente oferece outros.
import { and, eq, inArray } from 'drizzle-orm'
import type { MarcadorDeReuniao, PedidoDeReuniao } from '../contratos/agenda'
import { ESTADOS_ABERTOS_DO_DESFECHO } from '../contratos/desfecho'
import type { EventoDoMotor } from '../contratos/eventos'
import { daConta } from '../db/dono'
import { conversas, desfechos, leads } from '../db/esquema'
import { repositorioDeDesfechos } from '../db/repos/desfechos/desfechos'
import { acessoDaAgenda, tratarFalha, type DependenciasDaAgenda } from './agenda-dos-responsaveis'
import { repositorioDaAgendaGoogle } from './agendas'
import {
  CALENDARIO_PRINCIPAL,
  clienteDoGoogle,
  ErroDaAgendaGoogle,
  type ClienteDoGoogle,
  type EventoDoGoogle,
  type LocalDaReuniao,
} from './google'

/** O horário escolhido já não está livre na agenda do responsável. */
export class HorarioIndisponivel extends Error {
  constructor() {
    super('O horário escolhido deixou de estar livre. Ofereça outros horários.')
    this.name = 'HorarioIndisponivel'
  }
}

/** O responsável não tem agenda conectada (ou ela acabou de cair). */
export class AgendaIndisponivel extends Error {
  constructor() {
    super('A agenda do responsável não está conectada. Peça outro responsável à roleta.')
    this.name = 'AgendaIndisponivel'
  }
}

/**
 * O pedido do contrato com o que ele ainda não leva (pendência `serial` do E6.2): o e-mail do lead,
 * para o convite do Google, e como a reunião acontece. Sem e-mail, o evento sai sem convidado e o
 * lead recebe o horário e o link pela conversa (E5).
 */
export type PedidoDeReuniaoCompleto = PedidoDeReuniao & {
  emailDoLead?: string | null
  local?: LocalDaReuniao
}

export interface DependenciasDoMarcador extends DependenciasDaAgenda {
  /** A fila de avisos (`FILA_AVISOS`). */
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
}

/** O marcador do contrato, aceitando também o e-mail do lead e o local. */
export interface MarcadorDeReuniaoCompleto extends MarcadorDeReuniao {
  marcar(pedido: PedidoDeReuniaoCompleto): Promise<{ desfechoId: string }>
}

/** Sufixos para o caso raro de um evento com o mesmo id já ter sido apagado no Google. */
const SUFIXOS_DO_ID = ['', 'a', 'b'] as const

/** Id do evento no Google (base32hex: 0-9 e a-v), estável para a mesma marcação. */
export async function idDoEvento(pedido: PedidoDeReuniao): Promise<string> {
  const chave = [
    pedido.contaId,
    pedido.conversaId,
    pedido.responsavelId,
    pedido.horario.inicioEm,
  ].join(':')
  const resumo = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chave))
  const hex = [...new Uint8Array(resumo)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `pjc${hex.slice(0, 40)}`
}

function emailValido(email: string | null | undefined): string | null {
  const limpo = email?.trim().toLowerCase()
  return limpo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpo) ? limpo : null
}

export function marcadorDeReuniao(deps: DependenciasDoMarcador): MarcadorDeReuniaoCompleto {
  const escopo = daConta(deps.d1, deps.contaId)
  const google: ClienteDoGoogle = deps.google ?? clienteDoGoogle(deps.ambiente)
  const agora = deps.agora ?? (() => Date.now())
  const repoDesfechos = repositorioDeDesfechos(deps.d1, deps.contaId, { gestor: true })

  async function publicar(desfechoId: string) {
    await deps.fila.send({ tipo: 'desfecho.criado', contaId: deps.contaId, desfechoId })
  }

  /** O evento da marcação: o que já existe com o id dela, ou um novo se o horário segue livre. */
  async function eventoDaReuniao(
    acesso: string,
    calendarioId: string,
    pedido: PedidoDeReuniaoCompleto,
    titulo: string,
    descricao: string,
  ): Promise<EventoDoGoogle> {
    const base = await idDoEvento(pedido)
    for (const sufixo of SUFIXOS_DO_ID) {
      const id = `${base}${sufixo}`
      const existente = await google.obterEvento(acesso, calendarioId, id)
      if (existente && existente.status !== 'cancelled') return existente
      if (existente) continue

      const ocupados = await google.ocupados(
        acesso,
        calendarioId,
        pedido.horario.inicioEm,
        pedido.horario.fimEm,
      )
      if (
        ocupados.some((o) => o.inicioEm < pedido.horario.fimEm && o.fimEm > pedido.horario.inicioEm)
      ) {
        throw new HorarioIndisponivel()
      }
      const criado = await google.criarEvento(acesso, calendarioId, {
        id,
        titulo,
        descricao,
        inicioEm: pedido.horario.inicioEm,
        fimEm: pedido.horario.fimEm,
        emailDoConvidado: emailValido(pedido.emailDoLead),
        local: pedido.local ?? { tipo: 'meet' },
      })
      if (criado !== 'ja_existe') return criado
      // Corrida com outra chamada da mesma marcação: fica com o evento dela.
      const deOutra = await google.obterEvento(acesso, calendarioId, id)
      if (deOutra && deOutra.status !== 'cancelled') return deOutra
    }
    throw new Error('Não foi possível criar o evento da reunião no Google.')
  }

  return {
    async marcar(pedido: PedidoDeReuniaoCompleto) {
      if (pedido.contaId !== deps.contaId) throw new Error('Pedido de outra conta.')
      if (pedido.horario.responsavelId !== pedido.responsavelId) {
        throw new Error('O horário escolhido é de outro responsável.')
      }

      const aberto = await escopo.primeiro(
        desfechos,
        and(
          eq(desfechos.conversaId, pedido.conversaId),
          inArray(desfechos.estado, [...ESTADOS_ABERTOS_DO_DESFECHO]),
        ),
      )
      if (aberto) {
        if (!aberto.fichaEnviadaEm) await publicar(aberto.id)
        return { desfechoId: aberto.id }
      }

      const conversa = await escopo.primeiro(conversas, eq(conversas.id, pedido.conversaId))
      if (!conversa) throw new Error('Conversa não encontrada nesta conta.')
      const lead = await escopo.primeiro(leads, eq(leads.id, pedido.leadId))

      const agenda = await repositorioDaAgendaGoogle(deps.d1, deps.contaId).doResponsavel(
        pedido.responsavelId,
      )
      if (!agenda || agenda.estado !== 'conectada') throw new AgendaIndisponivel()
      const acesso = await acessoDaAgenda(deps, agenda)
      if (!acesso) throw new AgendaIndisponivel()

      const empresa = lead?.nome ?? 'empresa do WhatsApp'
      let evento: EventoDoGoogle
      try {
        evento = await eventoDaReuniao(
          acesso,
          agenda.calendarioId ?? CALENDARIO_PRINCIPAL,
          pedido,
          `Reunião: ${empresa}`,
          [
            'Reunião marcada pelo agente do PJ Closer no WhatsApp.',
            `Empresa: ${empresa}`,
            ...(lead?.telefone ? [`WhatsApp: +${lead.telefone}`] : []),
          ].join('\n'),
        )
      } catch (erro) {
        if (erro instanceof ErroDaAgendaGoogle) {
          if ((await tratarFalha(deps, agenda, erro)) === 'caiu') throw new AgendaIndisponivel()
        }
        throw erro
      }

      const local =
        pedido.local && pedido.local.tipo !== 'meet' ? pedido.local.texto : evento.linkDoMeet
      const desfecho = await repoDesfechos.criar(
        {
          tipo: 'reuniao',
          vendedorId: conversa.vendedorId,
          leadId: lead?.id ?? null,
          conversaId: pedido.conversaId,
          responsavelId: pedido.responsavelId,
          agendaId: agenda.id,
          estado: 'marcado',
          inicioEm: pedido.horario.inicioEm,
          fimEm: pedido.horario.fimEm,
          local,
          eventoExternoId: evento.id,
        },
        agora(),
      )
      await publicar(desfecho.id)
      return { desfechoId: desfecho.id }
    },
  }
}
