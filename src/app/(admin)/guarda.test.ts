// Toda página do painel e toda rota de `/api/admin` confere o fundador por conta própria: o layout
// não protege as páginas nem as rotas. Página ou rota nova sem a guarda derruba este teste. O
// comportamento da guarda (404 para conta comum) é testado em
// `src/app/api/admin/acesso.workers.test.ts`.
import { describe, expect, it } from 'vitest'

const paginas = import.meta.glob<string>('./**/{page,layout}.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const rotas = import.meta.glob<string>('../api/admin/**/route.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('guarda do painel administrativo', () => {
  it('toda página e o layout começam por exigirFundador()', () => {
    expect(Object.keys(paginas).length).toBeGreaterThanOrEqual(8)
    for (const [caminho, fonte] of Object.entries(paginas)) {
      expect(fonte, caminho).toMatch(/=\s*await exigirFundador\(\)/)
      expect(fonte, caminho).not.toMatch(/exigirConta(Pronta)?\(/)
    }
  })

  it('toda rota de /api/admin exporta só tratadores envolvidos por comFundador', () => {
    expect(Object.keys(rotas).length).toBeGreaterThanOrEqual(7)
    for (const [caminho, fonte] of Object.entries(rotas)) {
      const exportados = fonte.match(/^export const \w+ = .*$/gm) ?? []
      expect(exportados.length, caminho).toBeGreaterThan(0)
      for (const linha of exportados) expect(linha, caminho).toMatch(/= comFundador[<(]/)
      expect(fonte, caminho).not.toMatch(/export (async )?function/)
    }
  })

  it('nenhuma tela do painel lê mensagens, anotações ou perfil de oferta', () => {
    const fontes = import.meta.glob<string>(
      ['./**/*.{ts,tsx}', '../api/admin/**/*.ts', '!**/*.test.ts'],
      { query: '?raw', import: 'default', eager: true },
    )
    for (const [caminho, fonte] of Object.entries(fontes)) {
      expect(fonte, caminho).not.toMatch(/repos\/(conversas|perfil|passagens)\//)
      expect(fonte, caminho).not.toMatch(/\bdaConta\(|\bentreContas\(|\bglobal\(/)
    }
  })

  // O painel do fundador não tem ilustração (decisão do fundador, 10/12/2026). O `EstadoDeErro` mostra
  // a assistente por padrão: no painel, só com `ilustracao={false}`. O erro e a 404 de fora que alcançam o
  // painel (`src/app/error.tsx`, `global-error.tsx`) tiram a assistente pelo endereço.
  it('nenhuma tela do painel mostra a assistente', () => {
    const fontes = import.meta.glob<string>(['./**/*.tsx', '!**/*.test.tsx'], {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    for (const [caminho, fonte] of Object.entries(fontes)) {
      expect(fonte, caminho).not.toMatch(/components\/base\/ilustracao/)
      expect(fonte, caminho).not.toMatch(/<(EstadoVazio|AvisoFixo)\b[^>]*\bilustracao\b/)
      const erros = fonte.match(/<EstadoDeErro\b/g)?.length ?? 0
      expect(fonte.match(/\bilustracao=\{false\}/g)?.length ?? 0, caminho).toBeGreaterThanOrEqual(
        erros,
      )
    }
  })
})
