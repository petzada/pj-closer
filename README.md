# PJ Closer

**O SDR que prospecta sozinho.** O PJ Closer acha as empresas certas (Receita Federal + Google
Maps), aborda no WhatsApp, atende quem chega sozinho, qualifica e põe a reunião na agenda do seu
vendedor. Sem fidelidade.

> Status: **fundação (M0)**. A base do código veio do Garimpo, produto irmão da
> [marct.co](https://marct.co), na M0.1; infraestrutura, esquema da fase A e desenho seguem nas
> próximas issues da M0.

## Documentos

- [`docs/prd.md`](docs/prd.md): o PRD (versão 1.1). Requisitos, fases, métricas, riscos e a quebra
  em marcos, épicos e issues.
- [`docs/estudo.md`](docs/estudo.md): o estudo de mercado e as decisões D1 a D20 que levaram ao
  PRD, com a contra-argumentação de cada uma.
- [`AGENTS.md`](AGENTS.md): regras para quem trabalha no repositório, gente ou agente de código.

## Como o trabalho anda

- O backlog vive nas [issues](../../issues), organizado em
  [marcos](../../milestones) (M0 a M5) e épicos (issues com o rótulo `épico` e sub-issues).
- Cada issue diz o que fazer, por quê, quais caminhos pode alterar, de que depende, os critérios
  de aceite e como validar.
- M0 é serial; os épicos da fase A (E1 a E11) rodam em paralelo depois dele.

## Stack

Cloudflare Workers, D1 com Drizzle, Next.js com OpenNext, um Worker "motor" com fila e agendador,
WhatsApp pelo WhatsMiau. Deploy só pelo GitHub Actions.

## Como rodar

Precisa de Node 22 ou mais novo (`.nvmrc`) e do pnpm. Sem banco local e sem Docker: os testes com
banco usam o D1 descartável do ambiente de testes de Workers.

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test            # vitest --run: interface (jsdom), Workers (D1 em memória), scripts e simulador
pnpm build           # interface (OpenNext)
pnpm build:motor     # motor, sem publicar
pnpm dev             # interface em http://localhost:3000
```

Para o `pnpm dev` com login e integrações, crie um `.dev.vars` na raiz (ignorado pelo git) com os
segredos de `shared/contratos/ambiente.ts`; `node scripts/credenciais.mjs` mostra o que falta.
Nada de segredo em código, commit ou log: este repositório é público. Deploy só pelo GitHub
Actions (`entrega.yml` para o dev, `deploy.yml` para a produção).

## Licença

[AGPL-3.0](LICENSE). Quem rodar uma versão modificada como serviço precisa publicar o código dela.
