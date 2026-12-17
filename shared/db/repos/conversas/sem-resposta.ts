// Conversas em que o lead escreveu por último, o bot está falando e nada saiu: candidatas a "a
// resposta do bot se perdeu" (varredura do módulo de avisos, `motor/src/avisos/sem-resposta.ts`).
// Consulta entre contas: é rotina da plataforma, nunca rota chamada pelo usuário.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gt, gte, isNotNull, isNull, lte, notInArray, or, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { EstagioDoFunil, MotivoDaPassagem } from '../../../contratos/funil'
import { daConta, entreContas } from '../../dono'
import { conversas, passagens } from '../../esquema'

/** O que a varredura precisa de cada candidata, já na própria consulta (sem carregar mensagens). */
export interface ConversaSemResposta {
  contaId: IdConta
  conversaId: string
  /** Última mudança da conversa: com `conversaId`, é o cursor da página seguinte. */
  atualizadoEm: number
  telefone: string | null
  mensagensDoBot: number
  estagio: EstagioDoFunil | null
  /** Quando a última mensagem (a do lead) chegou aqui. */
  ultimaRecebidaEm: number | null
}

/** A última mensagem efetiva (enviada ou recebida) da conversa, na ordem em que o histórico a lê. */
const ultimaMensagem = (coluna: 'autor' | 'criado_em') =>
  // Subconsulta com os nomes das tabelas por extenso: a consulta de fora não tem apelido, e assim
  // a comparação com `conversas.id` não depende de como o Drizzle escreve as colunas.
  sql.raw(`(
    select m.${coluna} from mensagens m
    where m.conversa_id = conversas.id and m.estado in ('enviada', 'recebida')
    order by coalesce(m.horario_provedor, m.criado_em) desc, m.criado_em desc, m.id desc
    limit 1
  )`)

/**
 * Conversas que o bot pode responder (do funil, abordadas ou postas no fluxo, abertas, com o bot
 * falando, sem "precisa de você"), paradas desde antes de `paradaAte` (nada mudou nelas desde
 * então: nem mensagem, nem devolução ao bot) e mexidas depois de `mexidaDesde`, cuja última
 * mensagem efetiva é do lead. As paradas há mais tempo primeiro; `depoisDe` (a última linha da
 * página anterior) continua a lista.
 */
export async function conversasSemRespostaDoBot(
  d1: D1Database,
  periodo: { mexidaDesde: number; paradaAte: number },
  limite: number,
  depoisDe?: Pick<ConversaSemResposta, 'atualizadoEm' | 'conversaId'>,
): Promise<ConversaSemResposta[]> {
  return await entreContas(
    d1,
    'varredura de avisos: conversas em que a resposta do bot se perdeu, para passar ao usuário',
  )
    .selecionarCampos(
      {
        contaId: conversas.contaId,
        conversaId: conversas.id,
        atualizadoEm: conversas.atualizadoEm,
        telefone: conversas.telefone,
        mensagensDoBot: conversas.mensagensDoBot,
        estagio: conversas.estagio,
        ultimaRecebidaEm: sql<number | null>`${ultimaMensagem('criado_em')}`,
      },
      conversas,
      and(
        eq(conversas.falando, 'bot'),
        eq(conversas.precisaDoUsuario, false),
        isNull(conversas.encerradaEm),
        // o mesmo que `botPodeResponder`: abordada pelo bot, ou de fora e posta no fluxo
        or(
          and(eq(conversas.origem, 'bot'), isNotNull(conversas.abordadoEm)),
          and(eq(conversas.origem, 'externa'), isNotNull(conversas.estagio)),
        ),
        or(isNull(conversas.estagio), notInArray(conversas.estagio, ['fechado', 'perdido'])),
        gte(conversas.atualizadoEm, periodo.mexidaDesde),
        lte(conversas.atualizadoEm, periodo.paradaAte),
        depoisDe
          ? or(
              gt(conversas.atualizadoEm, depoisDe.atualizadoEm),
              and(
                eq(conversas.atualizadoEm, depoisDe.atualizadoEm),
                gt(conversas.id, depoisDe.conversaId),
              ),
            )
          : undefined,
        sql`${ultimaMensagem('autor')} = 'lead'`,
      ),
    )
    .orderBy(asc(conversas.atualizadoEm), asc(conversas.id))
    .limit(limite)
}

/** Quantas passagens com este motivo a conta já teve desde `desde`. */
export function passagensDesde(
  d1: D1Database,
  contaId: IdConta,
  motivo: MotivoDaPassagem,
  desde: number,
): Promise<number> {
  return daConta(d1, contaId).contar(
    passagens,
    and(eq(passagens.motivo, motivo), gte(passagens.criadoEm, desde)),
  )
}
