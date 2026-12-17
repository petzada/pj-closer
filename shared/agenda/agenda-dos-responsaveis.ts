// A agenda real dos responsáveis (E6 → E2, E5 e E7; contrato `AgendaDosResponsaveis` em
// `shared/contratos/agenda.ts`): se o responsável tem o Google Agenda conectado e quais horários
// estão livres de verdade (RF32, RF39).
//
// Renovação automática: a cada leitura, o token de renovação (decifrado só na memória) vira um
// acesso novo no Google; se o Google devolver um token de renovação novo, ele substitui o antigo,
// cifrado. Queda: quando o Google não aceita mais o acesso (revogado, senha trocada, permissão
// retirada) ou o token não decifra mais (troca da `CHAVE_DE_CIFRAGEM`), a agenda vai para
// `expirada` e `aoCair` avisa o responsável, uma vez só (quem fez a passagem). Falha passageira
// fica anotada na agenda e não a derruba.
import type { D1Database } from '@cloudflare/workers-types'
import type { AgendaDosResponsaveis, HorarioLivre } from '../contratos/agenda'
import { decifrar, cifrar } from '../contratos/cifragem'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { AgendaConectada } from '../db/repos/agendas/agendas'
import { repositorioDaAgendaGoogle } from './agendas'
import {
  CALENDARIO_PRINCIPAL,
  clienteDoGoogle,
  ErroDaAgendaGoogle,
  type ClienteDoGoogle,
  type ConfiguracaoDoGoogle,
} from './google'
import { espalharPorTurno, horariosLivresDaAgenda } from './horarios'

export interface AmbienteDaAgenda extends ConfiguracaoDoGoogle {
  CHAVE_DE_CIFRAGEM?: string
}

export interface DependenciasDaAgenda {
  d1: D1Database
  contaId: IdConta
  ambiente: AmbienteDaAgenda
  /** Padrão: o Google de verdade. Os testes passam um simulado. */
  google?: ClienteDoGoogle
  agora?: () => Instante
  /**
   * Avisa o responsável que a conexão caiu. Chamado uma vez por queda. Lança se o aviso não saiu:
   * a queda fica e o motivo é anotado na agenda (`AVISO_DE_QUEDA_NAO_SAIU`).
   */
  aoCair?: (agenda: AgendaConectada) => Promise<void>
}

/**
 * Marca no `erro` da agenda expirada de que o aviso ao responsável não saiu (WhatsApp falhou ou não
 * havia número conectado nem destino). A tela da equipe pode procurar por ele.
 */
export const AVISO_DE_QUEDA_NAO_SAIU = 'Aviso ao responsável não saiu'

export type ResultadoDaConferencia = 'renovada' | 'caiu' | 'falhou'

function contexto(deps: DependenciasDaAgenda) {
  return {
    repo: repositorioDaAgendaGoogle(deps.d1, deps.contaId),
    google: deps.google ?? clienteDoGoogle(deps.ambiente),
    agora: deps.agora ?? (() => Date.now()),
  }
}

/**
 * O Google não aceita mais esta conexão: marca `expirada` e avisa, se foi esta chamada que derrubou.
 * Falha do aviso não desfaz a queda (fica no log).
 */
async function derrubar(
  deps: DependenciasDaAgenda,
  agenda: AgendaConectada,
  motivo: string,
): Promise<void> {
  const { repo, agora } = contexto(deps)
  if (!(await repo.marcarExpirada(agenda.id, motivo, agora()))) return
  console.warn('agenda do responsável caiu', {
    evento: 'agenda_caiu',
    contaId: deps.contaId,
    agendaId: agenda.id,
    motivo,
  })
  if (!deps.aoCair) return
  try {
    await deps.aoCair(agenda)
  } catch (erro) {
    const detalhe = erro instanceof Error ? erro.message : String(erro)
    console.error('aviso de agenda caída não saiu', {
      evento: 'aviso_de_agenda_caida_falhou',
      contaId: deps.contaId,
      agendaId: agenda.id,
      erro: detalhe,
    })
    // Fica na agenda (`erro`), para a tela mostrar que o responsável não foi avisado. A marca vem
    // primeiro: o `erro` é cortado em 300 caracteres.
    await repo.registrarFalha(
      agenda.id,
      `${AVISO_DE_QUEDA_NAO_SAIU} (${detalhe}). ${motivo}`,
      agora(),
    )
  }
}

/**
 * Trata a falha de uma agenda: revogada derruba (e devolve `caiu`); passageira fica anotada e é
 * relançada para quem chamou decidir.
 */
export async function tratarFalha(
  deps: DependenciasDaAgenda,
  agenda: AgendaConectada,
  erro: unknown,
): Promise<'caiu'> {
  if (erro instanceof ErroDaAgendaGoogle && erro.revogada) {
    await derrubar(deps, agenda, erro.message)
    return 'caiu'
  }
  const { repo, agora } = contexto(deps)
  await repo.registrarFalha(agenda.id, erro instanceof Error ? erro.message : String(erro), agora())
  throw erro
}

/**
 * Acesso novo à agenda (renovação automática). `null` se a conexão caiu agora (já marcada e
 * avisada). Falha passageira sobe como erro.
 */
export async function acessoDaAgenda(
  deps: DependenciasDaAgenda,
  agenda: AgendaConectada,
): Promise<string | null> {
  const { repo, google, agora } = contexto(deps)
  let tokenDeRenovacao: string
  try {
    tokenDeRenovacao = await decifrar(
      agenda.tokenCifrado,
      deps.ambiente.CHAVE_DE_CIFRAGEM,
      'agenda',
    )
  } catch (erro) {
    // Sem a chave é configuração (passageira); com a chave e sem decifrar, a chave foi trocada e só
    // reconectando volta.
    if (!deps.ambiente.CHAVE_DE_CIFRAGEM) {
      await tratarFalha(deps, agenda, erro)
      return null
    }
    await derrubar(deps, agenda, 'O token da agenda não decifra mais (chave de cifragem trocada).')
    return null
  }
  try {
    const renovado = await google.renovarAcesso(tokenDeRenovacao)
    const novoCifrado = renovado.novoTokenDeRenovacao
      ? await cifrar(renovado.novoTokenDeRenovacao, deps.ambiente.CHAVE_DE_CIFRAGEM, 'agenda')
      : null
    await repo.registrarRenovacao(agenda.id, novoCifrado, agora())
    return renovado.tokenDeAcesso
  } catch (erro) {
    await tratarFalha(deps, agenda, erro)
    return null
  }
}

/** Renova o acesso só para conferir a conexão (rotina diária do motor). */
export async function conferirAgenda(
  deps: DependenciasDaAgenda,
  agenda: AgendaConectada,
): Promise<ResultadoDaConferencia> {
  try {
    return (await acessoDaAgenda(deps, agenda)) ? 'renovada' : 'caiu'
  } catch {
    return 'falhou'
  }
}

/** A agenda real dos responsáveis de uma conta. */
export function agendaDosResponsaveis(deps: DependenciasDaAgenda): AgendaDosResponsaveis {
  const { repo, google } = contexto(deps)

  return {
    async estaConectada(responsavelId) {
      return (await repo.doResponsavel(responsavelId))?.estado === 'conectada'
    },

    async horariosLivres(pedido) {
      const horarios: HorarioLivre[] = []
      const falhas: unknown[] = []
      const vistos = new Set<string>()
      for (const responsavelId of pedido.responsaveis) {
        if (horarios.length >= pedido.maximo) break
        if (vistos.has(responsavelId)) continue
        vistos.add(responsavelId)
        const agenda = await repo.doResponsavel(responsavelId)
        if (!agenda || agenda.estado !== 'conectada') continue

        let acesso: string | null
        try {
          acesso = await acessoDaAgenda(deps, agenda)
        } catch (passageira) {
          falhas.push(passageira)
          continue
        }
        if (!acesso) continue
        let ocupados
        try {
          ocupados = await google.ocupados(
            acesso,
            agenda.calendarioId ?? CALENDARIO_PRINCIPAL,
            pedido.de,
            pedido.ate,
          )
        } catch (erro) {
          try {
            await tratarFalha(deps, agenda, erro)
          } catch (passageira) {
            falhas.push(passageira)
          }
          continue
        }

        const livres = espalharPorTurno(
          horariosLivresDaAgenda({
            ocupados,
            de: pedido.de,
            ate: pedido.ate,
            duracaoMinutos: pedido.duracaoMinutos,
          }),
        )
        for (const livre of livres) horarios.push({ responsavelId, ...livre })
      }
      // Nenhum horário e alguma agenda que não deu para ler: melhor repetir do que dizer ao lead
      // que não há horário.
      if (!horarios.length && falhas.length) throw falhas[0]
      return horarios.slice(0, pedido.maximo)
    },
  }
}
