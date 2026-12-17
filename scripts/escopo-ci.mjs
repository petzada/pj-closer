// Escopo dos jobs do CI (passo "Detectar escopo do PR" de `.github/actions/preparar`, usado pelos
// jobs do `.github/workflows/ci.yml`).
// Roda pelo `actions/github-script`, que usa o Node do próprio runner: o passo vem antes do
// `setup-node`, para um PR só de documentação não pagar a instalação.
//
// Regra: PR em que TODOS os arquivos casam com `SO_DOCUMENTACAO` pula as etapas pesadas (lint,
// typecheck, testes, builds, fumaça); qualquer outro arquivo, ou lista vazia, roda tudo. Push na
// main não passa por aqui: roda sempre o job inteiro. Erro na API derruba o passo (não pula nem
// segue calado). Arquivo renomeado conta pelos dois caminhos: mover código para `docs/` também
// apaga código e precisa rodar tudo. Lista incompleta (a API devolve no máximo 3000 arquivos, ou
// veio menos que o `changed_files` do PR) também roda tudo: não dá para afirmar que é só docs.
//
// Mudou a regra? Atualize `scripts/escopo-ci.test.mjs` (o teste diz o que liga e o que não liga).

/** Caminhos que não mudam código, build nem testes. Só `*.md` da raiz; `LICENSE` exato. */
export const SO_DOCUMENTACAO = /^(docs\/|\.claude\/|\.agents\/|[^/]+\.md$|LICENSE$)/

/**
 * @param {string[]} arquivos caminhos alterados no PR (o `filename` da API do GitHub)
 * @returns {boolean} true quando o PR só mexe em documentação e as etapas pesadas podem pular
 */
export function soDocumentacao(arquivos) {
  return arquivos.length > 0 && arquivos.every((arquivo) => SO_DOCUMENTACAO.test(arquivo))
}

/** A API de arquivos do PR para em 3000: daí para cima a lista pode estar cortada. */
export const LIMITE_DA_API = 3000

/**
 * Ponto de entrada do `actions/github-script`: lista os arquivos do PR e grava `pular=true` na
 * saída do passo quando só há documentação.
 */
export async function detectarEscopo({ github, context, core }) {
  const arquivos = await github.paginate(github.rest.pulls.listFiles, {
    owner: context.repo.owner,
    repo: context.repo.repo,
    pull_number: context.payload.pull_request.number,
    per_page: 100,
  })
  const esperados = context.payload.pull_request.changed_files
  if (arquivos.length >= LIMITE_DA_API || arquivos.length < esperados) {
    core.info(
      `Lista de arquivos possivelmente incompleta (${arquivos.length} de ${esperados}): roda tudo.`,
    )
    return
  }
  const caminhos = arquivos.flatMap((arquivo) =>
    arquivo.previous_filename ? [arquivo.filename, arquivo.previous_filename] : [arquivo.filename],
  )
  if (soDocumentacao(caminhos)) {
    core.setOutput('pular', 'true')
    core.info('PR só de documentação: etapas pesadas puladas.')
  }
}
