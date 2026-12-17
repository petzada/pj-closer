import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

// Teste de fumaça no Chromium contra o build de produção (`next start`), o mesmo `.next` que o
// `pnpm build` do passo anterior do CI gerou: sem compilar rota na hora, como o `next dev` fazia.
// Localmente, rode `pnpm build` antes (o `.next` precisa ser do código atual). O D1 é o simulado
// pelo próprio wrangler (um arquivo em .wrangler/, sem servidor de banco nem Docker), ligado ao
// servidor pelo `initOpenNextCloudflareForDev` do `next.config.ts`, que roda também no `next start`;
// as migrations são aplicadas nele antes de o servidor subir, porque a biblioteca de login confere as
// tabelas. Roda no CI; localmente, só sob demanda.
//
// Sem rede externa: o servidor sobe com `e2e/simulador/rede.mjs`, que responde no lugar do Google
// (login e Maps), do WhatsMiau e da Anthropic. As variáveis abaixo entram no ambiente do Worker pelo
// `CLOUDFLARE_INCLUDE_PROCESS_ENV`, que o wrangler só usa quando não há `.dev.vars` (como no CI).
// Os valores são de teste: nenhum é segredo de verdade.
if (!existsSync('.next/BUILD_ID')) {
  throw new Error('Teste de fumaça: falta o build de produção. Rode `pnpm build` antes.')
}
// Com `.dev.vars`, o `SITE_URL` de lá (o domínio público) vira o endereço do login no `next start`
// e o teste mandaria o navegador para o retorno do Google em produção.
if (existsSync('.dev.vars')) {
  throw new Error(
    'Teste de fumaça: rode sem `.dev.vars` (ele troca as variáveis de teste pelas de produção).',
  )
}

const PASTA_DO_SIMULADOR = resolve('.wrangler/e2e')
process.env.PJ_CLOSER_E2E_DIR ??= PASTA_DO_SIMULADOR

export default defineConfig({
  testDir: './e2e',
  // O caminho feliz passa por login, onboarding, busca, campanha, motor e conversa.
  timeout: 240_000,
  expect: { timeout: 30_000 },
  // Os cenários de Conversas e Recém-abertas escrevem no mesmo D1 local. Em paralelo, o SQLite
  // pode bloquear a escrita de um cenário enquanto o outro prepara seus dados.
  workers: 1,
  // Sem retry (D30): falha intermitente se corrige na causa. E o caminho feliz nem passaria numa
  // segunda tentativa: o login dela cria outra conta, que já não é a mais antiga (a do fundador,
  // isenta de assinatura) e vai para /assinar em vez de /numero .
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // Sem retry, o trace precisa sair da primeira tentativa: fica só quando o teste falha.
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command:
      'pnpm exec wrangler d1 migrations apply pj-closer --local && pnpm exec wrangler d1 migrations apply pj-closer-receita --local && pnpm exec next start',
    url: 'http://localhost:3000/api/saude',
    timeout: 240_000,
    // Sempre um servidor novo: um servidor aberto à mão não tem a rede simulada.
    reuseExistingServer: false,
    env: {
      PJ_CLOSER_E2E_DIR: process.env.PJ_CLOSER_E2E_DIR,
      NODE_OPTIONS: [
        process.env.NODE_OPTIONS,
        `--import=${pathToFileURL(resolve('e2e/simulador/rede.mjs')).href}`,
      ]
        .filter(Boolean)
        .join(' '),
      CLOUDFLARE_INCLUDE_PROCESS_ENV: 'true',
      // Em produção o login usa o `SITE_URL` como endereço base (`src/lib/auth.ts`): o local.
      SITE_URL: 'http://localhost:3000',
      AUTH_SECRET: 'segredo-de-teste-do-e2e-com-mais-de-32-caracteres',
      GOOGLE_CLIENT_ID: 'e2e',
      GOOGLE_CLIENT_SECRET: 'e2e',
      WHATSMIAU_API_KEY: 'e2e',
      WHATSMIAU_WEBHOOK_SECRET: 'e2e',
      EMAIL_WEBHOOK_SECRET: 'email-de-teste',
      GOOGLE_MAPS_API_KEY: 'e2e',
      ANTHROPIC_API_KEY: 'e2e',
    },
  },
})
