// Roda antes de cada arquivo de teste dos projetos do runtime dos Workers: aplica as migrations no D1
// em memória. O projeto `workers` reaproveita o processo entre arquivos (`isolate: false`), e aí o
// banco do arquivo anterior continuaria lá: o `reset()` apaga tudo antes, e cada arquivo começa com
// o banco vazio, como quando cada um tinha o seu processo.
import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'

import { esvaziar } from './esvaziar'

await reset()
// O `reset()` nem sempre apaga (ver `esvaziar.ts`): o que sobrar sai aqui, e o aviso deixa rastro no
// log para sabermos com que frequência acontece.
for (const [nome, banco] of [
  ['DB', env.DB],
  ['RECEITA', env.RECEITA],
] as const) {
  const sobras = await esvaziar(banco)
  if (sobras.length > 0) {
    console.warn(
      `preparar: o reset() deixou ${sobras.length} tabelas no banco ${nome}; apagadas antes das migrations.`,
    )
  }
}
await applyD1Migrations(env.DB, env.MIGRATIONS_DE_TESTE)
await applyD1Migrations(env.RECEITA, env.MIGRATIONS_DA_RECEITA_DE_TESTE)
// A migration liga a aprovação das 20 primeiras na plataforma (RF29). Nos testes ela começa
// desligada: cada resposta do agente sairia para o gestor aprovar, e só os testes da aprovação a
// ligam (gravando `ligado` na chave). O teste de fumaça roda com ela ligada e libera o agente.
await env.DB.prepare("delete from configuracoes where chave = 'aprovacao_das_20_primeiras'").run()
