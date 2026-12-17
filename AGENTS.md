# PJ Closer: regras do repositório

Vale para gente e para agentes de código. Até a issue M0.1 trazer o código, este arquivo é
provisório; a M0.1 o reescreve a partir do `AGENTS.md` do Garimpo, adaptado ao PJ Closer.

## Antes de mexer

1. Leia [`docs/prd.md`](docs/prd.md). Em conflito com qualquer outro documento, vale ele.
2. Leia a issue inteira. Ela diz o que fazer, os caminhos que você pode criar ou alterar, de que
   depende e os critérios de aceite. Fora desses caminhos, só leitura.
3. Requisito marcado "herdado" já existe no Garimpo (repositório privado
   `marct-tecnologia/garimpo`): porte e adapte, não reescreva.

## Regras

- Tudo em português do Brasil: interface, mensagens, commits (Conventional Commits), comentários
  e nomes de código.
- Uma branch por issue a partir de `origin/main`; PR pronto (não draft) contra a `main`, só
  squash. Para atualizar a branch, `git merge origin/main`, nunca rebase com force-push.
- **Autonomia (PRD, seção 13.1):** você mescla e publica em produção sem pedir, com as travas:
  merge só com CI verde e revisão às cegas; produção só com a fumaça verde; migration destrutiva
  só com snapshot antes; problema em produção se resolve revertendo o app, nunca o banco; aviso ao
  fundador no Telegram a cada produção.
- **Jurídico:** toda mudança em Termos, política, LGPD, DPA ou LIA passa por duas revisões
  independentes de IA antes do merge. Sem advogado por enquanto.
- Conta externa que só o fundador abre (domínio, Google, Meta, gateways): peça a ele na issue e
  siga com um dublê.
- Nunca `--no-verify`. vitest sempre com `--run`.
- Testes nunca chamam API real (WhatsApp, IA, Maps, Google, pagamento) nem enviam mensagem.
- Segredos só em `.dev.vars` (ignorado pelo git). Nunca em código, commit, log ou relatório.
  Este repositório é **público**: revise o diff antes de cada commit.
- Deploy só pelo GitHub Actions.
- Arquivos compartilhados (`package.json`, lockfile, `wrangler*.jsonc`, `.github/**`,
  `tsconfig*`, configs de teste e lint, `shared/contratos/**`, `shared/db/*.ts`,
  `shared/db/migrations/**`, `motor/src/index.ts`, `motor/src/registro.ts`, `src/lib/**`,
  `scripts/**`) só mudam em issue com o rótulo `serial`. Precisou de coluna, evento, rota,
  dependência ou variável nova: pare, abra uma issue `serial` e siga com um dublê do contrato.
- Toda consulta ao banco passa pela camada de dados com dono; repositório novo leva o teste de
  isolamento entre contas (e entre responsáveis, quando couber).
- Tela nova: mockup aprovado pelo fundador antes do código.

## Relatório final de cada issue

O que mudou, o que foi validado (comandos e resultado), branch e PR, se há migration, variável
de ambiente ou dependência nova, e as pendências que pedem decisão do fundador.
