// Rede de segurança do `reset()` do plugin de testes (`shared/db/testes/preparar.ts`).
//
// O projeto `workers` reaproveita o processo entre arquivos e conta com o `reset()` para cada
// arquivo começar com o banco vazio. No CI de 01/12/2026 ele não apagou: o arquivo
// `motor/src/recuperacao/progresso.test.ts` rodou com as contas de dois arquivos anteriores ainda no
// banco, a rotina de recuperação pôs e-mail na fila para todas, e o lote de 20 do envio encheu com
// os e-mails delas (5 testes falharam; na rodada seguinte, sem mudar nada, passaram). Não achamos em
// que condição o `reset()` falha, então a preparação confere o resultado em vez de confiar nele.
import type { D1Database } from '@cloudflare/workers-types'

/**
 * Apaga todas as tabelas que sobraram no banco (as das migrations e a de controle delas). Devolve
 * os nomes apagados: lista vazia quer dizer que o banco já estava limpo. Depois dele, as migrations
 * precisam ser aplicadas de novo.
 */
export async function esvaziar(d1: D1Database): Promise<string[]> {
  const { results } = await d1
    .prepare(
      `select name from sqlite_master
       where type = 'table' and name not like 'sqlite\\_%' escape '\\' and name not like '\\_cf\\_%' escape '\\'`,
    )
    .all<{ name: string }>()
  const tabelas = results.map((linha) => linha.name)
  if (tabelas.length === 0) return []
  // Filhas antes das mães: o SQLite recusa apagar uma tabela enquanto outra ainda aponta para ela
  // (e, com a mãe já apagada, recusa apagar a filha).
  const { results: chaves } = await d1
    .prepare(
      `select m.name as filha, f."table" as mae
       from sqlite_master m join pragma_foreign_key_list(m.name) f
       where m.type = 'table'`,
    )
    .all<{ filha: string; mae: string }>()
  const restantes = new Set(tabelas)
  const ordem: string[] = []
  while (restantes.size > 0) {
    const livres = [...restantes].filter(
      (tabela) =>
        !chaves.some((c) => c.mae === tabela && c.filha !== tabela && restantes.has(c.filha)),
    )
    // Ciclo de chaves estrangeiras (não há hoje): sai o que sobrou, na ordem que vier.
    const daVez = livres.length > 0 ? livres : [...restantes]
    for (const tabela of daVez) {
      ordem.push(tabela)
      restantes.delete(tabela)
    }
  }
  await d1.batch(
    ordem.map((tabela) => d1.prepare(`drop table if exists "${tabela.replaceAll('"', '""')}"`)),
  )
  return tabelas
}
