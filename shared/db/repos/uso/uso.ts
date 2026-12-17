// Uso real por conta e mês de Brasília (`uso_por_mes`): tokens de IA, chamadas cobradas do Google
// Maps e áudio transcrito. Decisão do fundador, 25/11/2026 (`docs/prd.md`, seção 6).
//
// Quem grava: o modelo de IA embrulhado por `modeloMedido` (motor e interface), a busca
// (`shared/places/busca.ts`), a prévia do onboarding e a transcrição de áudio do motor. Gravar o uso
// nunca derruba o fluxo principal: `registrarUso` só registra o erro e segue. Quem lê o custo é o
// painel administrativo (`shared/db/repos/admin/grupos.ts`).
import type { D1Database } from '@cloudflare/workers-types'
import { asc, eq, sql } from 'drizzle-orm'
import { comMedicao } from '../../../agente/modelos/medicao'
import type { IdConta } from '../../../contratos/conta'
import type { ModeloDeIA } from '../../../contratos/ia'
import type { Instante } from '../../../contratos/tempo'
import type { UsoDoMes, UsoMedido } from '../../../contratos/uso'
import { itemDaIA, mesDeBrasilia } from '../../../custo/precos'
import { daConta } from '../../dono'
import { usoPorMes } from '../../esquema'

/** Inteiro não negativo (o que vier torto vira zero). */
function contagem(valor: number | undefined): number {
  return Number.isFinite(valor) && (valor as number) > 0 ? Math.round(valor as number) : 0
}

export function repositorioDeUso(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  return {
    /** Soma o uso na linha do mês e do item (cria a linha na primeira vez). */
    async somar(uso: UsoMedido, agora: Instante): Promise<void> {
      const valores = {
        chamadas: contagem(uso.chamadas),
        tokensEntrada: contagem(uso.tokensEntrada),
        tokensEmCache: contagem(uso.tokensEmCache),
        tokensSaida: contagem(uso.tokensSaida),
        quantidade: contagem(uso.quantidade),
      }
      if (Object.values(valores).every((v) => v === 0)) return
      const somado = (coluna: keyof typeof valores) =>
        sql`${usoPorMes[coluna]} + ${valores[coluna]}` as unknown as number
      await escopo
        .inserir(usoPorMes, {
          id: crypto.randomUUID(),
          mes: mesDeBrasilia(agora),
          item: uso.item,
          ...valores,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoUpdate({
          target: [usoPorMes.contaId, usoPorMes.mes, usoPorMes.item],
          set: {
            chamadas: somado('chamadas'),
            tokensEntrada: somado('tokensEntrada'),
            tokensEmCache: somado('tokensEmCache'),
            tokensSaida: somado('tokensSaida'),
            quantidade: somado('quantidade'),
            atualizadoEm: agora,
          },
        })
    },

    /** O uso da conta no mês `AAAA-MM`, por item. */
    async doMes(mes: string): Promise<UsoDoMes[]> {
      return escopo
        .selecionar(usoPorMes, eq(usoPorMes.mes, mes))
        .orderBy(asc(usoPorMes.item))
        .then((linhas) =>
          linhas.map(
            ({ item, chamadas, tokensEntrada, tokensEmCache, tokensSaida, quantidade }) => ({
              item,
              chamadas,
              tokensEntrada,
              tokensEmCache,
              tokensSaida,
              quantidade,
            }),
          ),
        )
    },
  }
}

/**
 * Grava o uso sem derrubar quem chamou: uma falha (banco fora, dado torto) vai para o log e o
 * fluxo segue. Nunca lança.
 */
export async function registrarUso(
  d1: D1Database,
  contaId: IdConta,
  uso: UsoMedido,
  agora: Instante,
): Promise<void> {
  try {
    await repositorioDeUso(d1, contaId).somar(uso, agora)
  } catch (erro) {
    console.error('uso: não deu para gravar o uso', {
      item: uso.item,
      erro: erro instanceof Error ? erro.message : String(erro),
    })
  }
}

/** O modelo de IA com o uso de cada chamada gravado na conta (`comMedicao`). */
export function modeloMedido(
  modelo: ModeloDeIA,
  d1: D1Database,
  contaId: IdConta,
  relogio: () => Instante = Date.now,
): ModeloDeIA {
  return comMedicao(
    modelo,
    ({ modelo: id, uso, quando }) =>
      registrarUso(
        d1,
        contaId,
        {
          item: itemDaIA(id, quando),
          chamadas: 1,
          tokensEntrada: uso.tokensEntrada,
          tokensEmCache: uso.tokensEmCache,
          tokensSaida: uso.tokensSaida,
        },
        quando,
      ),
    relogio,
  )
}
