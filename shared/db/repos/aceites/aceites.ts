// Repositório de aceites: o registro de que o usuário leu e aceitou um texto (tipo, versão e data).
// Um aceite por tipo e versão em cada conta (`aceites_conta_tipo_versao_uq`): aceitar de novo o
// mesmo texto não cria outra linha nem muda a data do primeiro aceite.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, inArray, or, type SQL } from 'drizzle-orm'
import type { TipoDeAceite } from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import { daConta, type EscopoDaConta, type Linha } from '../../dono'
import { aceites } from '../../esquema'

export type Aceite = Linha<typeof aceites>

/**
 * O registro do aceite ainda não executado, para entrar no lote de quem age (o primeiro site grava o
 * aceite de responsabilidade junto: os dois valem ou nenhum). Como `registrar`, repetir o mesmo
 * tipo e versão não cria outra linha nem muda a data do primeiro aceite.
 */
export function aceiteNoLote(
  escopo: EscopoDaConta,
  tipo: TipoDeAceite,
  versao: string,
  agora: number,
) {
  if (!versao.trim()) throw new Error('Aceite sem a versão do texto.')
  return escopo
    .inserir(aceites, { id: crypto.randomUUID(), tipo, versao, aceitoEm: agora })
    .onConflictDoNothing()
}

export function repositorioDeAceites(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const doTexto = (tipo: TipoDeAceite, versao: string) =>
    and(eq(aceites.tipo, tipo), eq(aceites.versao, versao)) as SQL

  return {
    /** O aceite da conta para este texto (tipo e versão), ou `null` se ainda não aceitou. */
    obter(tipo: TipoDeAceite, versao: string): Promise<Aceite | null> {
      return escopo.primeiro(aceites, doTexto(tipo, versao))
    },

    /** Todos os aceites da conta, o mais recente primeiro. */
    async listar(): Promise<Aceite[]> {
      return escopo.selecionar(aceites).orderBy(desc(aceites.aceitoEm), desc(aceites.id))
    },

    /** Grava o aceite. Repetir o mesmo tipo e versão devolve o aceite que já existia. */
    async registrar(tipo: TipoDeAceite, versao: string, agora: number): Promise<Aceite> {
      await aceiteNoLote(escopo, tipo, versao, agora)
      const gravado = await escopo.primeiro(aceites, doTexto(tipo, versao))
      if (!gravado) throw new Error('Não foi possível registrar o aceite.')
      return gravado
    },

    /**
     * Das exigências (tipo e versão atual de cada texto), as que a conta ainda não aceitou. Aceite
     * anterior só vale para as versões autorizadas na exigência. Lista vazia = tudo aceito.
     */
    async pendentes(exigencias: readonly Exigencia[]): Promise<Exigencia[]> {
      if (exigencias.length === 0) return []
      const versoes = (e: Exigencia) => [e.versao, ...(e.versoesAnterioresValidas ?? [])]
      const condicao = or(
        ...exigencias.map((e) =>
          and(eq(aceites.tipo, e.tipo), inArray(aceites.versao, versoes(e))),
        ),
      ) as SQL
      const aceitos = await escopo.selecionar(aceites, condicao)
      return exigencias.filter(
        (e) => !aceitos.some((a) => a.tipo === e.tipo && versoes(e).includes(a.versao)),
      )
    },
  }
}

/** Um texto que a conta precisa ter aceito: o tipo e a versão em vigor. */
export interface Exigencia {
  tipo: TipoDeAceite
  versao: string
  versoesAnterioresValidas?: readonly string[]
}
