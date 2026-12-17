import { describe, expect, it, vi } from 'vitest'
import { LIMITE_DA_API, detectarEscopo, soDocumentacao } from './escopo-ci.mjs'

// Uma mudança por área do repositório. Cada job do CI (`estatico`, `testes`, `fumaca`) aplica o
// filtro: "roda tudo" liga lint, typecheck, testes, builds (interface e motor) e fumaça; "pula"
// desliga todos eles.
const RODA_TUDO = [
  ['interface', 'src/app/(app)/painel/page.tsx'],
  ['lib da interface', 'src/lib/sessao.ts'],
  ['motor', 'motor/src/campanha/index.ts'],
  ['configuração do motor', 'motor/wrangler.jsonc'],
  ['contratos', 'shared/contratos/eventos.ts'],
  ['esquema do banco', 'shared/db/esquema.ts'],
  ['migration', 'shared/db/migrations/0042_nova_coluna.sql'],
  ['regras', 'shared/regras/protecao.ts'],
  ['agente de IA', 'shared/agente/instrucoes.ts'],
  ['teste de fumaça', 'e2e/fumaca.spec.ts'],
  ['scripts', 'scripts/test-related.mjs'],
  ['manifesto', 'package.json'],
  ['lockfile', 'pnpm-lock.yaml'],
  ['workflow de CI', '.github/workflows/ci.yml'],
  ['workflow de deploy', '.github/workflows/deploy.yml'],
  ['wrangler da interface', 'wrangler.jsonc'],
  ['tsconfig', 'tsconfig.json'],
  ['config do eslint', 'eslint.config.mjs'],
  ['config do vitest', 'vitest.config.mts'],
  ['versão do Node', '.nvmrc'],
  ['hooks locais', 'lefthook.yml'],
  ['arquivo público', 'public/robots.txt'],
  ['imagem pública', 'public/logo.svg'],
  ['config do Next', 'next.config.ts'],
  ['atributos do git', '.gitattributes'],
  ['conteúdo legal', 'src/content/legal/termos.ts'],
]

const SO_DOCS = [
  ['pasta docs', 'docs/prd.md'],
  ['subpasta de docs', 'docs/telas/painel.png'],
  ['markdown da raiz', 'README.md'],
  ['guia dos agentes', 'AGENTS.md'],
  ['CLAUDE.md', 'CLAUDE.md'],
  ['config do Claude', '.claude/settings.json'],
  ['skills dos agentes', '.agents/skills/qualquer/SKILL.md'],
  ['licença', 'LICENSE'],
]

describe('soDocumentacao', () => {
  it.each(RODA_TUDO)('%s (%s) roda tudo', (_area, arquivo) => {
    expect(soDocumentacao([arquivo])).toBe(false)
  })

  it.each(SO_DOCS)('%s (%s) pula as etapas pesadas', (_area, arquivo) => {
    expect(soDocumentacao([arquivo])).toBe(true)
  })

  it('PR só de documentação, com vários arquivos, pula', () => {
    expect(soDocumentacao(SO_DOCS.map(([, arquivo]) => arquivo))).toBe(true)
  })

  it.each(RODA_TUDO)('documentação junto com %s roda tudo', (_area, arquivo) => {
    expect(soDocumentacao(['docs/prd.md', arquivo, 'README.md'])).toBe(false)
  })

  it('lista vazia roda tudo', () => {
    expect(soDocumentacao([])).toBe(false)
  })

  it.each([
    ['markdown fora da raiz', 'src/components/LEIAME.md'],
    ['README dentro de src', 'src/README.md'],
    ['markdown no motor', 'motor/src/campanha/NOTAS.md'],
    ['pasta com prefixo docs', 'docsx/a.md'],
    ['docs dentro de outra pasta', 'src/docs/a.ts'],
    ['LICENSE com extensão', 'LICENSE.txt'],
    ['licença em minúsculas', 'license'],
    ['markdown em maiúsculas', 'README.MD'],
    ['.claude sem a barra', '.claudeignore'],
  ])('borda: %s (%s) roda tudo', (_caso, arquivo) => {
    expect(soDocumentacao([arquivo])).toBe(false)
  })
})

describe('detectarEscopo', () => {
  function simular(nomes, changedFiles = nomes.length) {
    const listFiles = Symbol('pulls.listFiles')
    const paginate = vi.fn(async () =>
      nomes.map((nome) => (typeof nome === 'string' ? { filename: nome } : nome)),
    )
    const core = { setOutput: vi.fn(), info: vi.fn() }
    const context = {
      repo: { owner: 'dono', repo: 'pj-closer' },
      payload: { pull_request: { number: 7, changed_files: changedFiles } },
    }
    return { github: { paginate, rest: { pulls: { listFiles } } }, context, core, listFiles }
  }

  it('lista os arquivos do PR do evento, paginando', async () => {
    const entrada = simular(['src/a.ts'])
    await detectarEscopo(entrada)
    expect(entrada.github.paginate).toHaveBeenCalledWith(entrada.listFiles, {
      owner: 'dono',
      repo: 'pj-closer',
      pull_number: 7,
      per_page: 100,
    })
  })

  it('PR só de documentação grava pular=true', async () => {
    const entrada = simular(['docs/a.md', 'README.md'])
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).toHaveBeenCalledWith('pular', 'true')
  })

  it('PR com código não grava saída (etapas pesadas rodam)', async () => {
    const entrada = simular(['docs/a.md', 'src/a.ts'])
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).not.toHaveBeenCalled()
  })

  it('código movido para docs/ conta o caminho antigo e roda tudo', async () => {
    const entrada = simular([
      { filename: 'docs/regra.ts', previous_filename: 'src/lib/regra.ts', status: 'renamed' },
    ])
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).not.toHaveBeenCalled()
  })

  it('renomear dentro da documentação continua pulando', async () => {
    const entrada = simular([
      { filename: 'docs/novo.md', previous_filename: 'docs/velho.md', status: 'renamed' },
      { filename: 'README.md', previous_filename: 'LEIAME.md', status: 'renamed' },
    ])
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).toHaveBeenCalledWith('pular', 'true')
  })

  it('lista menor que o changed_files do PR roda tudo', async () => {
    const entrada = simular(['docs/a.md', 'README.md'], 3)
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).not.toHaveBeenCalled()
  })

  it('lista no limite de 3000 da API roda tudo, mesmo só com docs', async () => {
    const nomes = Array.from({ length: LIMITE_DA_API }, (_, i) => `docs/${i}.md`)
    const entrada = simular(nomes, LIMITE_DA_API + 500)
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).not.toHaveBeenCalled()
    const noLimiteExato = simular(nomes, LIMITE_DA_API)
    await detectarEscopo(noLimiteExato)
    expect(noLimiteExato.core.setOutput).not.toHaveBeenCalled()
  })

  it('PR sem arquivos não grava saída', async () => {
    const entrada = simular([])
    await detectarEscopo(entrada)
    expect(entrada.core.setOutput).not.toHaveBeenCalled()
  })

  it('erro na API derruba o passo em vez de pular', async () => {
    const entrada = simular([])
    entrada.github.paginate.mockRejectedValue(new Error('API fora'))
    await expect(detectarEscopo(entrada)).rejects.toThrow('API fora')
    expect(entrada.core.setOutput).not.toHaveBeenCalled()
  })
})
