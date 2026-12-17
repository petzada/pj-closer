// Contador (RF11) no banco principal: o limite configurável (`configuracoes`, por `global`) e a
// marca nos leads da conta (`leads.contador_marcado_em` e a validação `contador`, por `daConta`).
// A detecção fica em `shared/base/contador.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray, isNotNull, isNull, type SQL } from 'drizzle-orm'
import {
  CHAVE_DO_LIMITE_DO_CONTADOR,
  LIMITE_MAXIMO_DO_CONTADOR,
  LIMITE_MINIMO_DO_CONTADOR,
  limiteDoContadorValido,
  type ContatosDeContador,
} from '../../../base/contador'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { configuracoes, leads } from '../../esquema'

/** Contatos por consulta (o D1 aceita até 100 parâmetros, com folga para os demais). */
const PARTE = 80

/** O limite em vigor: o gravado em `configuracoes` ou, sem ele (ou inválido), o padrão. */
export async function limiteDoContador(d1: D1Database): Promise<number> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DO_LIMITE_DO_CONTADOR),
  )
  return limiteDoContadorValido(linha?.valor)
}

/** Grava o limite (o painel do fundador chama). Fora da faixa, lança erro. */
export async function mudarLimiteDoContador(
  d1: D1Database,
  limite: number,
  agora: Instante,
): Promise<void> {
  if (
    !Number.isInteger(limite) ||
    limite < LIMITE_MINIMO_DO_CONTADOR ||
    limite > LIMITE_MAXIMO_DO_CONTADOR
  ) {
    throw new Error(
      `O limite do contador vai de ${LIMITE_MINIMO_DO_CONTADOR} a ${LIMITE_MAXIMO_DO_CONTADOR} empresas.`,
    )
  }
  const valor = String(limite)
  await global(d1)
    .inserir(configuracoes, { chave: CHAVE_DO_LIMITE_DO_CONTADOR, valor, atualizadoEm: agora })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } })
}

function partes<T>(lista: T[]): T[][] {
  const resultado: T[][] = []
  for (let i = 0; i < lista.length; i += PARTE) resultado.push(lista.slice(i, i + PARTE))
  return resultado
}

/**
 * Marca como contador os leads da conta com algum dos contatos, num lote só do D1. O lead ainda não
 * abordado ganha também a validação `contador` (sai da fila e não conta na cota); o já abordado só
 * ganha a marca, para a lista mostrar. Repetir é seguro: o lead já marcado não muda (nem a data).
 * Devolve quantos leads foram marcados agora.
 */
export async function marcarContadores(
  d1: D1Database,
  contaId: IdConta,
  contadores: ContatosDeContador,
  agora: Instante,
): Promise<number> {
  const condicoes: SQL[] = [
    ...partes(contadores.telefones).map((parte) => inArray(leads.telefone, parte)),
    ...partes(contadores.emails).map((parte) => inArray(leads.email, parte)),
  ]
  if (condicoes.length === 0) return 0
  const escopo = daConta(d1, contaId)
  const consultas = condicoes.flatMap((doContato) => [
    escopo
      .atualizar(
        leads,
        { contadorMarcadoEm: agora, validacao: 'contador' },
        and(doContato, isNull(leads.contadorMarcadoEm), isNull(leads.abordadoEm))!,
      )
      .returning({ id: leads.id }),
    escopo
      .atualizar(
        leads,
        { contadorMarcadoEm: agora },
        and(doContato, isNull(leads.contadorMarcadoEm), isNotNull(leads.abordadoEm))!,
      )
      .returning({ id: leads.id }),
  ])
  const [primeira, ...demais] = consultas
  const resultados = await escopo.lote([primeira!, ...demais])
  return resultados.reduce((total, linhas) => total + (linhas as unknown[]).length, 0)
}

/** Os leads da conta marcados como contador, com o contato (para a lista e a conferência). */
export async function leadsMarcadosComoContador(
  d1: D1Database,
  contaId: IdConta,
): Promise<
  {
    id: string
    telefone: string
    email: string | null
    validacao: string
    contadorMarcadoEm: number | null
  }[]
> {
  return daConta(d1, contaId).selecionarCampos(
    {
      id: leads.id,
      telefone: leads.telefone,
      email: leads.email,
      validacao: leads.validacao,
      contadorMarcadoEm: leads.contadorMarcadoEm,
    },
    leads,
    isNotNull(leads.contadorMarcadoEm),
  )
}
