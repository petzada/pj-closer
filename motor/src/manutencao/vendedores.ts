// Vendedores adicionais na manutenção (decisões, seção 16, "Instâncias e remoção"):
// - fim do adicional: removido pela pessoa no fim do período pago, vencido há 7 dias ou encerrado
//   (reembolso, vaga removida pelo fundador). Segue a ordem da regra 6
//   (`shared/vendedores/encerramento.ts`); falha do provedor deixa o vendedor encerrado e a próxima
//   execução tenta de novo;
// - capacidade do WhatsMiau (regra 10): a venda não trava; o fundador recebe um aviso no Telegram
//   quando faltam 5 instâncias para o limite do plano, uma vez por dia.
import type { D1Database } from '@cloudflare/workers-types'
import { CONEXOES_CONTRATADAS, INSTANCIAS_DE_OUTROS_PROJETOS } from '../../../shared/assinatura'
import { diaEmBrasilia } from '../../../shared/regras'
import type { Instante } from '../../../shared/contratos/tempo'
import { instanciasVivas } from '../../../shared/db/repos/conexoes/conexoes'
import { avisarFundador } from '../../../shared/db/repos/fundador/avisos'
import { vendedoresParaEncerrar } from '../../../shared/db/repos/vendedores/encerramento'
import {
  encerrarVendedorAdicional,
  type RemoverInstancia,
} from '../../../shared/vendedores/encerramento'
import type { Orcamento } from './orcamento'

export interface ResultadoDosVendedores {
  /** Vendedores adicionais apagados por completo nesta execução. */
  apagados: number
  /** Encerrados com a instância ainda por remover (o provedor falhou): ficam para a próxima. */
  pendentes: number
  falhas: number
}

/** Vendedores tratados por execução: cada um faz uma chamada ao provedor, no máximo. */
const POR_EXECUCAO = 10

export async function encerrarVendedoresAdicionais(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento,
  removerInstancia: RemoverInstancia,
): Promise<ResultadoDosVendedores> {
  const resultado: ResultadoDosVendedores = { apagados: 0, pendentes: 0, falhas: 0 }
  if (!orcamento.resta()) return resultado
  for (const { contaId, vendedorId } of await vendedoresParaEncerrar(d1, agora, POR_EXECUCAO)) {
    if (!orcamento.resta()) break
    orcamento.gastar()
    try {
      const fim = await encerrarVendedorAdicional(d1, contaId, vendedorId, removerInstancia, agora)
      if (fim === 'apagado') resultado.apagados += 1
      if (fim === 'pendente') resultado.pendentes += 1
    } catch (falha) {
      resultado.falhas += 1
      console.error('manutenção: não foi possível encerrar o vendedor adicional', {
        contaId,
        vendedorId,
        erro: falha instanceof Error ? falha.message.slice(0, 300) : String(falha),
      })
    }
  }
  return resultado
}

/** Faltando isto (ou menos) para o limite do plano, o fundador é avisado. */
export const FOLGA_DO_AVISO_DE_INSTANCIAS = 5

/** O limite de instâncias do PJ Closer no plano do WhatsMiau (o mesmo que o painel mostra). */
export const LIMITE_DE_INSTANCIAS = CONEXOES_CONTRATADAS - INSTANCIAS_DE_OUTROS_PROJETOS

/**
 * Avisa o fundador (Telegram, um aviso por dia) quando as instâncias vivas chegam a
 * `FOLGA_DO_AVISO_DE_INSTANCIAS` do limite. Nunca lança. `true` se gravou o aviso agora.
 */
export async function avisarCapacidadeDasInstancias(
  d1: D1Database,
  agora: Instante,
  limite: number = LIMITE_DE_INSTANCIAS,
): Promise<boolean> {
  try {
    const vivas = await instanciasVivas(d1)
    if (vivas < limite - FOLGA_DO_AVISO_DE_INSTANCIAS) return false
    return await avisarFundador(
      d1,
      {
        chave: `instancias:capacidade:${diaEmBrasilia(agora)}`,
        texto: [
          '⚠️ Instâncias do WhatsMiau perto do limite',
          `Em uso: ${vivas} de ${limite} (sobram ${Math.max(0, limite - vivas)}).`,
          'A venda não trava: contrate mais instâncias no WhatsMiau.',
        ].join('\n'),
      },
      agora,
    )
  } catch (falha) {
    console.error('manutenção: não foi possível conferir a capacidade das instâncias', {
      erro: falha instanceof Error ? falha.message.slice(0, 300) : String(falha),
    })
    return false
  }
}
