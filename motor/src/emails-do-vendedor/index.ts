// E-mails do vendedor no motor (issue #675): põe na fila o e-mail do vendedor parado (dia 4) e o
// resumo semanal. Quem envia é a rotina do módulo `email`, logo depois, no mesmo minuto.
//
// Não é um módulo próprio do motor: a lista de módulos (`MODULOS_DO_MOTOR`) é contrato compartilhado.
// O registro junta esta rotina à do módulo `email` (`comEmailsDoVendedor`), que roda a cada minuto;
// a escolha das contas roda só em horário comercial e com intervalo próprio, reservado na tabela
// `configuracoes` (`passadaDevida`): a cada hora para o dia 4 e a cada 10 minutos para o resumo
// (segunda e terça). Um problema aqui nunca segura o envio da fila de e-mails.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../shared/contratos/conta'
import { MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import {
  contasNaVezDoResumo,
  contasNaVezDoVendedorParado,
  emailDoVendedorLigado,
  passadaDevida,
  repositorioDosEmailsDoVendedor,
} from '../../../shared/db/repos/emails-do-vendedor/emails-do-vendedor'
import { vendedoresParados } from '../../../shared/email/vendedor/preparar'
import {
  CHAVE_DO_EMAIL_DO_VENDEDOR_PARADO,
  chaveDoResumoSemanal,
  emHorarioComercial,
  vezDoResumo,
  vezDoVendedorParado,
} from '../../../shared/email/vendedor/regras'
import type { ModuloDoMotor } from '../modulo'

/** Intervalo entre as passadas de escolha de cada e-mail. */
export const INTERVALO_DO_VENDEDOR_PARADO_MS = 60 * MINUTO_MS
export const INTERVALO_DO_RESUMO_MS = 10 * MINUTO_MS

export interface ResumoDosEmailsDoVendedor {
  /** E-mails do vendedor parado postos na fila nesta passada. */
  parados: number
  /** Resumos semanais postos na fila nesta passada. */
  resumos: number
  erros: string[]
}

function mensagem(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200)
}

/**
 * A conta (já na vez, pela escolha) recebe o e-mail do vendedor parado agora? Sem nenhuma empresa
 * interessada desde sempre e com pelo menos um vendedor parado.
 */
export async function recebeEmailDoVendedorParado(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<boolean> {
  const repo = repositorioDosEmailsDoVendedor(d1, contaId)
  const { primeiroPagoEm, naoRecebe } = await repo.elegibilidade()
  if (naoRecebe || primeiroPagoEm === null || !vezDoVendedorParado(primeiroPagoEm, agora)) {
    return false
  }
  if ((await repo.interessadasAteHoje()) > 0) return false
  const { parados } = await vendedoresParados(d1, contaId, primeiroPagoEm, agora)
  return parados.length > 0
}

/** A rotina dos dois e-mails. Nunca lança: os erros voltam no resumo. */
export async function rotinaDosEmailsDoVendedor(
  d1: D1Database,
  agora: Instante,
): Promise<ResumoDosEmailsDoVendedor> {
  const resumo: ResumoDosEmailsDoVendedor = { parados: 0, resumos: 0, erros: [] }
  // Fora do horário comercial nada é lido: nem a chave nem a passada.
  if (!emHorarioComercial(agora)) return resumo
  const enfileirar = (
    contaId: IdConta,
    qual: 'vendedor_parado' | 'resumo_semanal',
    chave: string,
  ) => repositorioDosEmailsDoVendedor(d1, contaId).enfileirar(qual, chave, agora)

  try {
    if (
      (await emailDoVendedorLigado(d1, 'vendedor_parado')) &&
      (await passadaDevida(d1, 'vendedor_parado', INTERVALO_DO_VENDEDOR_PARADO_MS, agora))
    ) {
      for (const contaId of await contasNaVezDoVendedorParado(d1, agora)) {
        try {
          if (
            (await recebeEmailDoVendedorParado(d1, contaId, agora)) &&
            (await enfileirar(contaId, 'vendedor_parado', CHAVE_DO_EMAIL_DO_VENDEDOR_PARADO))
          ) {
            resumo.parados += 1
          }
        } catch (erro) {
          resumo.erros.push(`vendedor parado: ${mensagem(erro)}`)
        }
      }
    }
  } catch (erro) {
    resumo.erros.push(`vendedor parado: ${mensagem(erro)}`)
  }

  const semana = vezDoResumo(agora)
  if (semana) {
    try {
      if (
        (await emailDoVendedorLigado(d1, 'resumo_semanal')) &&
        (await passadaDevida(d1, 'resumo_semanal', INTERVALO_DO_RESUMO_MS, agora))
      ) {
        const chave = chaveDoResumoSemanal(semana.segunda)
        for (const contaId of await contasNaVezDoResumo(d1, semana, agora)) {
          try {
            if (await enfileirar(contaId, 'resumo_semanal', chave)) resumo.resumos += 1
          } catch (erro) {
            resumo.erros.push(`resumo semanal: ${mensagem(erro)}`)
          }
        }
      }
    } catch (erro) {
      resumo.erros.push(`resumo semanal: ${mensagem(erro)}`)
    }
  }

  if (resumo.parados + resumo.resumos > 0) {
    console.log('e-mails do vendedor na fila', {
      evento: 'emails_do_vendedor',
      parados: resumo.parados,
      resumos: resumo.resumos,
    })
  }
  return resumo
}

/**
 * O módulo `email` com a rotina dos e-mails do vendedor antes do envio da fila. O envio sempre roda;
 * os erros das duas partes viram um erro só da rotina no fim.
 */
export function comEmailsDoVendedor(modulo: ModuloDoMotor): ModuloDoMotor {
  const rotinaDoModulo = modulo.rotina
  return {
    ...modulo,
    async rotina(contexto) {
      const { erros } = await rotinaDosEmailsDoVendedor(contexto.ambiente.DB, contexto.agora)
      let erroDoEnvio: unknown = null
      try {
        await rotinaDoModulo?.(contexto)
      } catch (erro) {
        erroDoEnvio = erro
      }
      if (erros.length === 0) {
        if (erroDoEnvio) throw erroDoEnvio
        return
      }
      const partes = [...new Set(erros), ...(erroDoEnvio ? [mensagem(erroDoEnvio)] : [])]
      throw new Error(`E-mails do vendedor com problema: ${partes.join('; ')}`.slice(0, 500))
    },
  }
}
