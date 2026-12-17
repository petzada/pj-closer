// Módulo `alertas` do motor: a cada minuto, manda pelo Telegram os avisos ao fundador que estão na
// fila (`avisos_ao_fundador`): assinatura nova, número de cliente que caiu ou foi banido, Pix fora
// do ar no checkout e os demais de `shared/db/repos/fundador/avisos.ts`. Quem põe na fila é quem
// tem o fato (repositório de assinaturas, monitor de saúde, rota do Pix, etc.). Sem os
// segredos do Telegram, os avisos esperam na fila e o erro aparece no painel do motor; nada mais é
// afetado. No dev o Telegram fica desligado de propósito (AGENTS.md, "Deploy"): lá a falta dos
// segredos não é erro e não vai ao Sentry.
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '../../../shared/contratos/tempo'
import {
  avisosPendentes,
  marcarAvisoEnviado,
  marcarAvisoFalhou,
} from '../../../shared/db/repos/fundador/avisos'
import { TelegramNaoConfigurado, telegramDoAmbiente, type Telegram } from '../../../shared/telegram'
import type { ModuloDoMotor } from '../modulo'

export interface ResumoDosAlertas {
  enviados: number
  erros: string[]
  /** Havia aviso pendente, mas o Telegram não está configurado (os avisos seguem na fila). */
  semTelegram: boolean
}

/** Envia os avisos pendentes. Nunca lança; os erros voltam no resumo. */
export async function enviarAvisosAoFundador(deps: {
  d1: D1Database
  /** Criado só se houver o que enviar. Lança `TelegramNaoConfigurado` sem os segredos. */
  telegram: () => Telegram
  agora: Instante
}): Promise<ResumoDosAlertas> {
  const resumo: ResumoDosAlertas = { enviados: 0, erros: [], semTelegram: false }
  const pendentes = await avisosPendentes(deps.d1, deps.agora)
  if (pendentes.length === 0) return resumo

  let telegram: Telegram
  try {
    telegram = deps.telegram()
  } catch (erro) {
    // Sem configuração os avisos ficam na fila, sem gastar tentativas: saem quando ela chegar.
    resumo.semTelegram = erro instanceof TelegramNaoConfigurado
    resumo.erros.push(
      erro instanceof TelegramNaoConfigurado ? erro.message : 'Telegram indisponível.',
    )
    return resumo
  }
  for (const aviso of pendentes) {
    try {
      await telegram.enviar(aviso.texto)
      await marcarAvisoEnviado(deps.d1, aviso.chave, deps.agora)
      resumo.enviados += 1
    } catch (erro) {
      const mensagem = (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
      await marcarAvisoFalhou(deps.d1, aviso, mensagem)
      resumo.erros.push(mensagem)
    }
  }
  resumo.erros = [...new Set(resumo.erros)]
  return resumo
}

export const modulo: ModuloDoMotor = {
  nome: 'alertas',

  async rotina({ ambiente, agora }) {
    const resumo = await enviarAvisosAoFundador({
      d1: ambiente.DB,
      telegram: () => telegramDoAmbiente(ambiente),
      agora,
    })
    // No dev o Telegram é desligado de propósito: a falta dos segredos lá é o esperado.
    if (resumo.semTelegram && ambiente.AMBIENTE === 'dev') return
    if (resumo.erros.length > 0) {
      throw new Error(`Avisos ao fundador com problema: ${resumo.erros.join('; ')}`.slice(0, 500))
    }
  },
}
