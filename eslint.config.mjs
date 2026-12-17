import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

// Banco só pela camada de dados (`daConta`, `global`, `entreContas` e, no banco da Receita, só
// leitura por `daReceita`, de shared/db/dono.ts).
const SO_PELA_CAMADA_DE_DADOS = {
  'no-restricted-imports': [
    'error',
    {
      paths: [
        {
          name: 'drizzle-orm/d1',
          message:
            'Abra o banco por daConta, global, entreContas ou daReceita (shared/db/dono.ts).',
        },
      ],
      patterns: [
        {
          regex: '(^|/)db/banco$',
          message:
            'Abra o banco por daConta, global, entreContas ou daReceita (shared/db/dono.ts).',
        },
      ],
    },
  ],
  'no-restricted-syntax': [
    'error',
    {
      selector: "CallExpression[callee.property.name='prepare']",
      message:
        'SQL direto no D1 só dentro de shared/db. Use a camada de dados (shared/db/dono.ts).',
    },
  ],
}

// Os dublês dos contratos entre épicos (`shared/contratos/dubles.ts`) só existem para teste: código de
// produção que os importe roda com dado de mentira. Regra própria (a do typescript-eslint) para não
// substituir a `no-restricted-imports` da camada de dados nos mesmos arquivos.
const DUBLES_SO_EM_TESTE =
  'Os dublês dos contratos (shared/contratos/dubles.ts) são só para teste: importe-os em *.test.* ou em testes/.'
/** Bloqueia o caminho dos dublês; dentro de `shared/contratos/`, também o relativo `./dubles`. */
function semDublesEmProducao(...regexes) {
  return {
    '@typescript-eslint/no-restricted-imports': [
      'error',
      { patterns: regexes.map((regex) => ({ regex, message: DUBLES_SO_EM_TESTE })) },
    ],
  }
}
const CAMINHO_DOS_DUBLES = '(^|/)contratos/dubles(\\.ts)?$'

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ['src/**/*.{ts,tsx}', 'motor/**/*.ts', 'shared/**/*.ts'],
    ignores: ['shared/db/*.ts', 'shared/db/testes/**', 'shared/db/**/*.test.ts'],
    rules: SO_PELA_CAMADA_DE_DADOS,
  },
  {
    files: ['src/**/*.{ts,tsx}', 'motor/**/*.ts', 'shared/**/*.ts', 'simulador/**/*.ts'],
    ignores: ['**/*.test.*', '**/testes/**'],
    rules: semDublesEmProducao(CAMINHO_DOS_DUBLES),
  },
  {
    files: ['shared/contratos/**/*.ts'],
    ignores: ['**/*.test.*', '**/testes/**'],
    rules: semDublesEmProducao(CAMINHO_DOS_DUBLES, '^\\./dubles(\\.ts)?$'),
  },
  globalIgnores([
    '.next/**',
    '.open-next/**',
    '**/.wrangler/**',
    '.agents/**',
    '.claude/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    'next-env.d.ts',
    // Mockups de tela: scripts soltos que os HTML de cada prancha carregam (globais de propósito).
    'docs/**',
  ]),
])
