import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

/**
 * Política de conteúdo (CSP) que BLOQUEIA (#393). Uma política só, no app todo, já com o formulário
 * seguro do cartão e o CEP. Toda violação vai a `POST /api/csp` (`report-uri` e `report-to`), que só
 * registra no log do Worker.
 *
 * Por que uma só, e não uma a mais em `/assinar`: a política vale para o documento, não para a
 * rota. Quem chega a `/assinar` por um `<Link>` ou por `redirect()` numa navegação do App Router
 * (o caminho comum: `/conta`, `/conversas`, `/comecar`, `exigirContaPronta()`) continua no
 * documento da página de antes, com a política dela, e o `abacatepay.js` seria barrado. E o
 * formulário do cartão também abre em `/vendedores/contratar` e `/vendedores/<id>/pagar`.
 *
 * Inventário (levantado no código em 07/12/2026; mude aqui ao trazer origem nova para o navegador):
 * - o próprio site (`'self'`): os pedaços do Next.js em `/_next/static/`, as fontes (`next/font`
 *   serve a Plus Jakarta Sans do próprio site, sem Google Fonts no navegador), o manifesto, as rotas
 *   de API (inclusive `/api/erros`, por onde os erros do navegador vão ao Sentry: o Sentry nunca é
 *   chamado do navegador);
 * - scripts em linha do Next.js (`'unsafe-inline'`): o App Router manda o conteúdo da página em
 *   `<script>self.__next_f.push(...)</script>`. Bloquear sem `'unsafe-inline'` exigiria `nonce` por
 *   resposta, gerado num intermediário que o OpenNext não tem. Estilos em linha idem (atributos
 *   `style` do Next e as folhas que o formulário do cartão cria);
 * - foto do perfil do login com o Google: `*.googleusercontent.com`;
 * - QR code do WhatsApp na tela Número: imagem `data:` (o WhatsMiau manda a imagem embutida);
 * - Cloudflare Web Analytics (se ligado na zona, a Cloudflare injeta o script):
 *   `static.cloudflareinsights.com` e o envio a `cloudflareinsights.com`;
 * - o `next dev` usa `eval` e WebSocket (só em desenvolvimento).
 *
 * Pagamento (`/assinar` e as telas de contratar e pagar vendedor):
 * - AbacatePay: `abacatepay.com/abacatepay.js` (`src/app/assinar/cartao-seguro.tsx`), que redireciona
 *   para `assets.abacatepay.com`, chama `api.abacatepay.com` e carrega o provedor do cartão, a Rinne
 *   (`pkgs.rinne.com.br/rinne-js`, que fala com `api.rinne.com.br` e `t.rinne.com.br`). A Rinne carrega a Evervault
 *   (`js.evervault.com`), que monta os campos do cartão e o 3D Secure em quadros de
 *   `ui-components.evervault.com`/`inputs.evervault.com` e fala com `keys.evervault.com` e
 *   `api.evervault.com`. Por isso `*.abacatepay.com`, `*.rinne.com.br` e `*.evervault.com`;
 * - CEP no formulário (`src/app/assinar/cep.ts`): `viacep.com.br` e `brasilapi.com.br`;
 * - Woovi (Pix Automático): nada no navegador. A cobrança é criada pelo servidor e a tela só
 *   mostra o código e um link para o QR code (navegação, fora da política).
 */
const DESENVOLVIMENTO = process.env.NODE_ENV === 'development'

export const ROTA_DOS_RELATORIOS_DE_CSP = '/api/csp'

const ORIGENS_DO_SITE = {
  script: [
    "'self'",
    "'unsafe-inline'",
    ...(DESENVOLVIMENTO ? ["'unsafe-eval'"] : []),
    'https://static.cloudflareinsights.com',
  ],
  style: ["'self'", "'unsafe-inline'"],
  img: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'],
  media: ["'self'"],
  font: ["'self'", 'data:'],
  connect: [
    "'self'",
    'https://cloudflareinsights.com',
    ...(DESENVOLVIMENTO ? ['ws:', 'wss:'] : []),
  ],
  frame: ["'self'"],
}

const ORIGENS_DO_CARTAO = [
  'https://abacatepay.com',
  'https://*.abacatepay.com',
  'https://pkgs.rinne.com.br',
  'https://*.rinne.com.br',
  'https://*.evervault.com',
]
const ORIGENS_DO_CEP = ['https://viacep.com.br', 'https://brasilapi.com.br']

/** A política de todas as respostas: a do site mais o formulário do cartão e o CEP. */
export const POLITICA_DE_CONTEUDO = [
  "default-src 'self'",
  `script-src ${[...ORIGENS_DO_SITE.script, ...ORIGENS_DO_CARTAO].join(' ')}`,
  `style-src ${ORIGENS_DO_SITE.style.join(' ')}`,
  `img-src ${[...ORIGENS_DO_SITE.img, ...ORIGENS_DO_CARTAO].join(' ')}`,
  `media-src ${ORIGENS_DO_SITE.media.join(' ')}`,
  `font-src ${ORIGENS_DO_SITE.font.join(' ')}`,
  `connect-src ${[...ORIGENS_DO_SITE.connect, ...ORIGENS_DO_CARTAO, ...ORIGENS_DO_CEP].join(' ')}`,
  `frame-src ${[...ORIGENS_DO_SITE.frame, ...ORIGENS_DO_CARTAO].join(' ')}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  `report-uri ${ROTA_DOS_RELATORIOS_DE_CSP}`,
  'report-to csp',
].join('; ')

const nextConfig: NextConfig = {
  // O `next dev` do Next 16 reescreve o AGENTS.md com um bloco próprio quando detecta um agente de
  // código. O AGENTS.md deste repositório é mantido à mão: desligado.
  agentRules: false,
  poweredByHeader: false,
  // Só no build do job `fumaca` do CI de PR: lá os tipos já são conferidos em paralelo, no job
  // `estatico` (`next typegen` + `tsc`), e a etapa de TypeScript do build levava ~100 s na VPS.
  // O build da entrega e o local continuam conferindo os tipos.
  typescript: { ignoreBuildErrors: process.env.CI_TIPOS_CONFERIDOS_A_PARTE === 'sim' },
  // Cabeçalhos de segurança de todas as respostas, com a política de conteúdo (uma só no app: ver
  // acima).
  async headers() {
    return [
      {
        source: '/:caminho*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Reporting-Endpoints', value: `csp="${ROTA_DOS_RELATORIOS_DE_CSP}"` },
          { key: 'Content-Security-Policy', value: POLITICA_DE_CONTEUDO },
        ],
      },
    ]
  },
}

export default nextConfig

// Dá acesso aos recursos da Cloudflare (D1, segredos do .dev.vars) durante o `next dev`.
initOpenNextCloudflareForDev()
