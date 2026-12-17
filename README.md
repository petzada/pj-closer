# PJ Closer

**O SDR que prospecta sozinho.** O PJ Closer acha as empresas certas (Receita Federal + Google
Maps), aborda no WhatsApp, atende quem chega sozinho, qualifica e põe a reunião na agenda do seu
vendedor. Sem fidelidade.

> Status: **planejamento**. Ainda não há código; o primeiro marco (M0) traz a base a partir do
> Garimpo, produto irmão da [marct.co](https://marct.co).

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

## Stack prevista

Cloudflare Workers, D1 com Drizzle, Next.js com OpenNext, um Worker "motor" com fila e agendador,
WhatsApp pelo WhatsMiau. Deploy só pelo GitHub Actions.

## Licença

[AGPL-3.0](LICENSE). Quem rodar uma versão modificada como serviço precisa publicar o código dela.
