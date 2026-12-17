// Cache global da verificação de WhatsApp. Número verificado por qualquer conta vale por 30 dias
// para todas, e não é consultado de novo nesse prazo. Guarda o resultado positivo e o negativo.
import type { D1Database } from '@cloudflare/workers-types'
import { and, gt, inArray, sql } from 'drizzle-orm'
import { DIA_MS } from '../../../contratos/tempo'
import { global } from '../../dono'
import { verificacoesDeWhatsapp } from '../../esquema'

export const VALIDADE_DA_VERIFICACAO_MS = 30 * DIA_MS

const PARTE = 90

export interface VerificacaoGuardada {
  temWhatsapp: boolean
  jid: string | null
  verificadoEm: number
}

export function cacheDeVerificacao(d1: D1Database) {
  const escopo = global(d1)

  return {
    /** Verificações ainda válidas em `agora`, por telefone. Quem não aparece precisa ser consultado. */
    async validas(telefones: string[], agora: number): Promise<Map<string, VerificacaoGuardada>> {
      const unicos = [...new Set(telefones)]
      const achadas = new Map<string, VerificacaoGuardada>()
      for (let i = 0; i < unicos.length; i += PARTE) {
        const linhas = await escopo.selecionar(
          verificacoesDeWhatsapp,
          and(
            inArray(verificacoesDeWhatsapp.telefone, unicos.slice(i, i + PARTE)),
            gt(verificacoesDeWhatsapp.verificadoEm, agora - VALIDADE_DA_VERIFICACAO_MS),
          ),
        )
        for (const linha of linhas) {
          achadas.set(linha.telefone, {
            temWhatsapp: linha.temWhatsapp,
            jid: linha.jid,
            verificadoEm: linha.verificadoEm,
          })
        }
      }
      return achadas
    },

    /** Grava (ou renova) o resultado das verificações. */
    async gravar(
      resultados: { telefone: string; temWhatsapp: boolean; jid: string | null }[],
      agora: number,
    ): Promise<void> {
      const consultas = resultados.map((resultado) =>
        escopo
          .inserir(verificacoesDeWhatsapp, { ...resultado, verificadoEm: agora })
          .onConflictDoUpdate({
            target: verificacoesDeWhatsapp.telefone,
            set: {
              temWhatsapp: resultado.temWhatsapp,
              jid: resultado.jid,
              verificadoEm: agora,
            },
            // não troca um resultado mais novo por um mais velho
            setWhere: sql`${verificacoesDeWhatsapp.verificadoEm} <= ${agora}`,
          }),
      )
      const [primeira, ...demais] = consultas
      if (primeira) await escopo.lote([primeira, ...demais])
    },
  }
}
