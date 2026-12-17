// Alerta ao fundador quando o agendador do motor para (T47). Roda fora do agendador: na conferência
// de saúde da interface (`GET /api/saude`), que um monitor externo chama de tempos em tempos. Uma
// parada manda um e-mail só (a chave é a última execução registrada); se o envio falhar, o registro
// é desfeito e a próxima conferência tenta de novo, com a mesma chave de idempotência no provedor.
import type { D1Database } from '@cloudflare/workers-types'
import { CONTATO_DE_PRIVACIDADE } from '../../src/content/legal/empresa'
import type { ProvedorDeEmail } from '../contratos/email'
import type { Instante } from '../contratos/tempo'
import { desfazerAlerta, marcarAlertaEnviado, registrarAlerta } from '../db/repos/emails/emails'
import { situacaoDoAgendador } from '../db/repos/rotinas/agendador'
import { montarAlertaDoAgendador } from './textos'

export type ResultadoDoAlerta = 'em_dia' | 'ja_avisado' | 'enviado' | 'falhou'

export async function alertarAgendadorParado(deps: {
  d1: D1Database
  provedor: () => ProvedorDeEmail
  siteUrl: string | null | undefined
  agora: Instante
}): Promise<ResultadoDoAlerta> {
  const { d1, agora } = deps
  let chave: string | null = null
  try {
    const agendador = await situacaoDoAgendador(d1, agora)
    if (agendador.situacao !== 'atrasado') return 'em_dia'
    chave = `agendador_parado:${agendador.ultimaExecucaoEm}`
    if (!(await registrarAlerta(d1, chave, agora))) return 'ja_avisado'
    const { assunto, texto, html } = montarAlertaDoAgendador({
      ultimaExecucaoEm: agendador.ultimaExecucaoEm,
      agora,
      siteUrl: deps.siteUrl,
    })
    await deps.provedor().enviar({
      para: CONTATO_DE_PRIVACIDADE,
      assunto,
      texto,
      ...(html ? { html } : {}),
      chaveDeIdempotencia: `pj-closer-alerta-${chave}`,
    })
    await marcarAlertaEnviado(d1, chave, agora)
    console.warn('alerta de agendador parado enviado ao fundador', {
      evento: 'alerta_agendador_parado',
      ultimaExecucaoEm: agendador.ultimaExecucaoEm,
    })
    return 'enviado'
  } catch (erro) {
    console.error('não foi possível avisar o fundador do agendador parado', {
      evento: 'alerta_agendador_falhou',
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    })
    if (chave) {
      try {
        await desfazerAlerta(d1, chave)
      } catch {
        // o banco também está fora: a próxima conferência tenta de novo
      }
    }
    return 'falhou'
  }
}
