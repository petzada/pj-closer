# PJ Closer: regras do repositório

PJ Closer (`pjcloser.com`) é o SDR que prospecta sozinho: acha as empresas certas, aborda no
WhatsApp, qualifica e põe a reunião na agenda do vendedor. Vale para gente e para agentes de
código. Tudo em português do Brasil: interface, mensagens, commits (Conventional Commits),
comentários e nomes de código. Sem troca de idioma.

## Antes de mexer

1. Leia [`docs/prd.md`](docs/prd.md). Em conflito com qualquer outro documento, vale ele.
2. Leia a issue inteira. Ela diz o que fazer, os caminhos que você pode criar ou alterar, de que
   depende e os critérios de aceite. Fora desses caminhos, só leitura. Tasks paralelas não dividem
   arquivo.
3. Requisito marcado "herdado" já existe no código (a base veio do Garimpo, na M0.1): porte e
   adapte, não reescreva.
4. As tasks e pendências vivem só nas issues do GitHub (`gh issue list`); não há arquivo de tasks
   no repositório.

## Regras

- Uma branch por issue a partir de `origin/main`; PR pronto (não draft) contra a `main`, só
  squash. Para atualizar a branch, `git merge origin/main`, nunca rebase com force-push.
- **Autonomia (PRD, seção 13.1):** você mescla e publica em produção sem pedir, com as travas:
  merge só com CI verde e revisão às cegas; produção só com a fumaça verde; migration destrutiva
  só com snapshot antes (`docs/restauracao-d1.md`); problema em produção se resolve revertendo o
  app, nunca o banco; aviso ao fundador no Telegram a cada produção.
- **Jurídico:** toda mudança em Termos, política, LGPD, DPA ou LIA passa por duas revisões
  independentes de IA antes do merge. Sem advogado por enquanto.
- Conta externa que só o fundador abre (domínio, Google, Meta, gateways): peça a ele na issue e
  siga com um dublê.
- Sem banco local e sem Docker. Testes com banco usam o D1 local e descartável do ambiente de
  testes de Workers.
- Nunca `--no-verify`. vitest sempre com `--run`. Um job pesado por vez na máquina.
- Testes nunca chamam API real (WhatsApp, IA, Maps, Google, pagamento) nem enviam mensagem.
- Segredos só em `.dev.vars` (ignorado pelo git). Nunca em código, commit, log ou relatório.
  Este repositório é **público**: revise o diff antes de cada commit (nada de ID de produção,
  e-mail, telefone, CNPJ ou dado real de cliente; use dados fictícios óbvios).
- Deploy só pelo GitHub Actions. Ninguém publica do notebook.
- Toda consulta ao banco passa pela camada de dados com dono; repositório novo leva o teste de
  isolamento entre contas (e entre responsáveis, quando couber).
- Tela nova só com mockup aprovado pelo fundador em `design/telas/` (ver "Interface").

## Dono por caminho

- **Arquivos compartilhados:** `package.json`, lockfile, `wrangler*.jsonc` (raiz, `motor/` e
  `simulador/`), `.github/**`, `tsconfig*`, configs de teste e lint, `shared/contratos/**`,
  `shared/db/*.ts`, `shared/db/migrations/**`, `shared/db/testes/**`, `motor/src/index.ts`,
  `motor/src/registro.ts`, `motor/src/modulo.ts`, `src/lib/**` e `scripts/**`. Só mudam em issue
  com o rótulo `serial`. Precisou de coluna, evento, rota, dependência ou variável nova: pare, abra
  uma issue `serial` e siga com um dublê do contrato.
- **Épicos da fase A (PRD, seção 13.3).** Cada épico é dono dos seus caminhos (a tela, a rota de
  API e o módulo do motor de cada um; mockup em `design/telas/` entre parênteses):

  | Épico | Caminhos |
  |---|---|
  | E1 Conta e papéis | `shared/conta/`, `shared/db/repos/conta/`, `src/app/(app)/equipe/` (menos `roleta/`), `src/app/api/equipe/`, `src/app/(app)/conta/`, `src/app/api/conta/` (`equipe.html`) |
  | E2 Onboarding | `src/app/(onboarding)/`, `shared/onboarding/`, `src/app/api/onboarding/` (`onboarding.html`) |
  | E3 Base e busca | `shared/base/`, `shared/receita/`, `shared/places/`, `shared/cotas/`, `src/app/api/cidades/`, `src/app/(app)/buscar/`, `src/app/(app)/empresas-novas/`, `src/app/api/busca/`, `src/app/api/receita/`, `src/app/api/empresas/`, `src/app/api/importacao/` |
  | E4 Agentes e número | `shared/agentes/`, `shared/vendedores/`, `motor/src/campanha/`, `src/app/(app)/vendedores/`, `src/app/(vendedor)/`, `src/app/(app)/numero/`, `src/app/(app)/campanhas/`, `src/app/api/vendedores/`, `src/app/api/numero/`, `src/app/api/campanhas/` (quadro "Identidade" de `agente.html`; `shared/regras/` só leitura) |
  | E5 Conversa | `shared/agente/`, `motor/src/conversa/`, `motor/src/avisos/` (aprovação das 20 primeiras, assumir, saída e inbound passam por lá), `src/app/(app)/agente/`, `src/app/(app)/conversas/`, `src/app/api/conversas/`, `src/app/api/agente/`, `src/app/api/teste-do-vendedor/` (`agente.html` menos a identidade; quadro "Assumir conversa" de `desfechos.html`) |
  | E6 Agenda | `shared/agenda/`, `motor/src/agenda/`, `src/app/api/agenda/` |
  | E7 Responsáveis | `shared/responsaveis/`, `motor/src/desfechos/`, `src/app/(app)/reunioes/`, `src/app/api/reunioes/`, `src/app/(app)/equipe/roleta/`, `src/app/api/roleta/` (`desfechos.html`: reuniões, ficha e resultado; quadro "Roleta" de `equipe.html`) |
  | E8 Resultado | `shared/resultado/`, `motor/src/webhooks/`, `src/app/(app)/painel/`, `src/app/(app)/funil/`, `src/app/api/painel/`, `src/app/api/funil/`, `src/app/api/exportacao/`, `src/app/api/webhooks/` (`painel.html`) |
  | E9 Comercial | `shared/assinatura/`, `shared/pagamento/`, `shared/custo/`, `motor/src/cobranca/` (renovação, RF51), `motor/src/garantia/`, `src/app/assinar/`, `src/app/api/assinatura/`, `src/app/api/pagamento/`, `src/app/api/adicionais/` |
  | E10 Página pública e LGPD | `src/app/(publico)/`, `src/app/(legal)/`, `src/content/`, `src/app/api/remocao/` (`pagina-de-venda.html`, `remocao.html`, `lgpd.html`) |
  | E11 Operação | `src/app/(admin)/`, `shared/suporte/`, `src/app/api/admin/`, `src/app/api/suporte/` |

  O que não está na tabela nem nos arquivos compartilhados (por exemplo `src/app/(app)/inicio/`,
  `motor/src/passagem/`, `motor/src/manutencao/`, `shared/email/`) não tem épico dono: muda só em
  issue `serial` ou combinada na issue com o épico que precisar. Um épico que precise de pasta de
  outro (o E9 na conferência de pagamento de `motor/src/avisos/`, por exemplo) pede ao dono na issue
  e segue com um dublê.

  Quem depende de outro épico usa o contrato da M0.4 (`shared/contratos/`) e um dublê até o outro
  chegar. Os dublês (`shared/contratos/dubles.ts`) só entram em teste: o lint barra a importação
  fora de `*.test.*` e de `testes/`.

## Estrutura

```
src/                      Worker "pj-closer-web": interface Next.js com OpenNext
  app/(auth|onboarding|app|vendedor|admin|legal)/, app/assinar/, app/api/<area>/
  app/c/[codigo]/         link curto dos avisos de interessado (abre a conversa)
  components/ui/ (shadcn), components/base/ (casca e padrões), components/suporte/
  content/legal/          Termos e política (dublês até o E10.4) e dados da empresa
  lib/                    sessão, login e ambiente
motor/                    Worker "pj-closer-motor"
  src/index.ts            despacho de rotas, agendador e fila
  src/registro.ts         tabela de módulos, rotinas, eventos e rotas
  src/<modulo>/           campanha, avisos, passagem, saude, manutencao, cobranca, email,
                          emails-do-vendedor, recuperacao, triagem, alertas (Telegram do
                          fundador), suporte (suporte ao vivo); da fase A, reservados na M0.4:
                          conversa, agenda, desfechos, webhooks, garantia
shared/contratos/         tipos comuns (eventos, ambiente, estados)
shared/db/                esquema, migrations, camada de dados com dono; repos/<area>/; testes/;
                          receita/ (esquema do banco da Receita do Garimpo, só leitura)
shared/whatsapp/          provedor (WhatsMiau)
shared/regras/            regras puras de proteção do número
shared/agente/            IA: modelos, instruções, entrevista, decisão de resposta
shared/suporte/           suporte ao vivo: atendente de IA, ficha da conta, casos ao fundador
shared/agentes-chat/      cliente do MCP do suporte ao vivo
shared/places/            busca no Google Maps
shared/receita/           empresas novas da Receita: busca (interface); a carga mensal é do Garimpo
shared/planilha/          importação de planilha (regras puras; lida no navegador)
shared/cotas/             cota de busca (Google e Receita) e trava de estoque
shared/vendedores/        vendedores adicionais
shared/assinatura/        estados de assinatura e capacidade (planos e preços: dublê até o E9.1)
shared/pagamento/         AbacatePay e Woovi
shared/custo/             tabela de preços do custo variável por cliente
shared/email/             e-mails (MillionSend): textos, modelos e envio
shared/telegram/          avisos ao fundador no Telegram (bot e chat vêm de segredos)
shared/sentry/            opções do Sentry e envio por envelope (interface)
shared/numero-pessoal/, aviso-de-interessado/, aviso-de-protecao/, aviso-de-fila/
e2e/                      teste de fumaça (Playwright)
simulador/                Worker "pj-closer-simulador": WhatsMiau e Woovi de mentira, só do dev
docs/                     PRD, estudo, deploy e restauração do D1
design/                   mockups aprovados (`design/telas/`, regras em `design/LEIA.md`)
```

## Banco de dados

- **D1 (SQLite)** descrito com **Drizzle** em `shared/db/esquema.ts`. Migrations são SQL à mão em
  `shared/db/migrations/NNNN_nome.sql` (a base é `0001_esquema_inicial.sql`), aplicadas pelo
  `entrega.yml` (dev) e pelo `deploy.yml` (produção). `pnpm db:sql` imprime o SQL de referência;
  `shared/db/esquema.test.ts` falha se esquema e migrations divergirem.
- **Dono obrigatório por construção** (`shared/db/dono.ts`). Ninguém abre o D1 direto (o lint barra
  `drizzle-orm/d1` e `.prepare(` fora de `shared/db/`). As portas:
  - `daConta(d1, contaId)`: tabelas de cliente; filtro `conta_id` e conta na inserção embutidos.
  - `global(d1)`: tabelas sem dono (`TABELAS_GLOBAIS` em `shared/db/esquema.ts`: bloqueios,
    reservas, verificações de WhatsApp, avisos recebidos, rotinas, configurações, CNPJs
    suprimidos e afins).
  - `entreContas(d1, motivo)`: todas as contas, só em rotinas da plataforma (agendador, expurgo,
    painel administrativo, entrada de avisos). Nunca em rota chamada pelo usuário. **Exceção única:**
    a sessão (`src/lib/sessao.ts`) acha a conta de quem entrou por `vinculoAtivoDoLogin` e
    `vinculoInativoDoLogin` (`shared/db/repos/conta/usuarios.ts`), com o login autenticado como
    única chave. Ninguém mais chama essas duas.
  - `daReceita(d1)`: o banco da Receita (binding `RECEITA`, só na interface), só leitura. É o banco
    do Garimpo (`garimpo-receita`; no dev, `garimpo-receita-dev`), e o esquema e a carga mensal são
    dele (`docs/deploy.md`). O esquema fica espelhado em `shared/db/receita/esquema.ts` e
    `shared/db/receita/migrations/` (numeração independente), que só valem para o D1 local dos
    testes: migration nova ali só depois de aplicada no Garimpo.
- `contas.id` = `user.id`; o usuário mais antigo é o fundador (`contas.papel`). `user`, `session`,
  `account` e `verification` são do Better Auth e só ele escreve nelas.
- Repositório novo: copie `shared/db/repos/contas/contas.ts` e acrescente o teste de isolamento com
  `testarIsolamento` (exemplo em `contas.test.ts`).
- Convenções: horários em ms desde 1970 (UTC); telefones só dígitos com DDI; dinheiro em centavos;
  estados e tipos são texto validado pelos tipos de `shared/contratos` (sem `check` no banco).
- Migrations em expand/contract: expand (tabela, coluna anulável ou com padrão) entra direto;
  contract (drop, rename, troca de tipo) só num PR posterior, depois do deploy sem uso da estrutura
  antiga, com snapshot antes (`docs/restauracao-d1.md`).
- Reconstruir tabela (o SQLite não muda nulidade nem chave): no D1, o `DROP TABLE` de uma tabela
  com filhas dispara o `ON DELETE CASCADE`/`SET NULL` delas mesmo com `PRAGMA defer_foreign_keys`,
  e o `foreign_keys = OFF` não vale na migration. Troque os ids da tabela antiga antes do drop e
  confira as chaves no fim; crie índice provisório nas chaves das filhas que não têm índice. Meça
  com o volume de produção antes.
- Número da migration: confira o próximo livre na main na hora do merge, não ao abrir o PR.
  `shared/db/numeracao-das-migrations.test.ts` falha com número repetido ou pulado. Migration já
  aplicada no dev ou na produção nunca é renomeada (o wrangler registra pelo nome).

## Deploy

Dois ambientes, os dois pelo GitHub Actions a partir da `main` (IDs da Cloudflare: M0.2):
- **Desenvolvimento** (`dev.pjcloser.com`, atrás do Cloudflare Access): a cada CI verde na main, o
  `entrega.yml` compila a interface e o motor uma vez, guarda o pacote (30 dias) e o publica em dev,
  com banco (`pj-closer-dev`) e fila próprios. WhatsApp e Pix vão para o simulador; painel em
  `simulador.dev.pjcloser.com`. Sem e-mail, Telegram e cartão.
- **Produção** (`pjcloser.com`): `gh workflow run deploy.yml --ref main` promove o mesmo pacote que
  está no dev, sem compilar (`-f commit=<sha>` escolhe outro; `-f sem_dev=true` aceita pacote que
  não foi ao dev). Aplica as migrations, publica os dois Workers, sobe os segredos e confere que os
  dois `/saude` respondem com o commit (`versao`).

Problema em produção se resolve revertendo o app, nunca o banco: `gh workflow run reverter.yml
--ref main` (release anterior dos dois Workers, sem build). Só squash na main; os segredos ficam
nos ambientes do GitHub (nenhum no nível do repositório).

## Motor

- Um gatilho de um minuto roda as rotinas de `ROTINAS` (`motor/src/registro.ts`) e grava a última
  execução de cada módulo em `rotinas`. Sem Durable Objects.
- **Horário agendado é "não antes de", com precisão de um minuto.** Compare com
  `agendado <= agora`, nunca por igualdade.
- Fila `pj-closer-avisos` carrega os `EventoDoMotor` (`shared/contratos/eventos.ts`). Motor e
  interface publicam por `env.FILA_AVISOS`; só o motor consome. Entrega "pelo menos uma vez": todo
  tratamento aguenta repetição. Atraso: `delaySeconds`.
- Rotas HTTP: `GET /saude` e `POST /avisos/<provedor>/<segredo>`. Um módulo preenche `rotina`,
  `evento` e `aviso` em `motor/src/<nome>/index.ts`, sem tocar no registro.

## Interface

- Sem `middleware`/`proxy` (o OpenNext não suporta em modo Node): a guarda é no servidor, por
  `src/lib/sessao.ts`. Páginas e layouts: `exigirConta()`, `exigirContaPronta()` ou
  `exigirFundador()`; rotas de API: `comConta(...)` ou `comFundador(...)`; ações de servidor chamam
  `exigirConta()` na primeira linha (o layout não protege ações nem rotas).
- **Papel na conta (RF2).** A sessão acha a conta pelo `usuarios_da_conta` (linha ativa do login;
  sem ela, o dono da conta) e expõe `contaId`, `usuarioId` e `papel` (`gestor` ou `responsavel`).
  **Toda guarda, por padrão, só deixa passar o gestor** (404 na página, 403 na rota). O responsável
  entra só onde a guarda o lista: `exigirContaPronta({ papeis: ['gestor', 'responsavel'] })`,
  `comLeitura(tratar, { papeis: [...] })`, ou as só dele, `exigirResponsavel()` e
  `comResponsavel(...)`. Onde os dois entram, passe `visaoDaSessao(sessao)` ao repositório com duas
  visões (desfechos, agendas): o gestor vê tudo, o responsável só o que é dele. Login removido não
  entra nem ganha conta própria: a página manda a `/entrar?motivo=removido` e a rota responde 403
  com `MENSAGEM_DE_ACESSO_REMOVIDO`.
- O `contaId` e o `usuarioId` saem sempre da sessão, nunca do corpo do pedido nem da URL. O
  `vendedorId` pode vir da URL ou de cookie, mas é sempre conferido contra a conta da sessão.
- Recursos do Worker no servidor: `ambiente()` de `src/lib/ambiente.ts`.
- **Tela nova só com mockup aprovado em `design/telas/`**, pelo `DESIGN.md` (tokens em
  `design/telas/tokens.css`, peças em `design/telas/app.css`). Mudou o desenho, muda lá primeiro.
  A marca e as ilustrações do código ainda são marcadores (`src/components/base/ilustracao.tsx` e
  `logo.tsx`, `TODO(M0.5)`): a issue que levar o `DESIGN.md` ao código troca.

## Testes

- `*.test.ts` em `shared/` e `motor/` roda no runtime dos Workers com D1 descartável; em `src/`,
  `*.test.ts(x)` roda em jsdom e `*.workers.test.ts` no runtime dos Workers. Testes com o SDK do
  Sentry: `motor/**/*.sdk.test.ts` (projeto `sentry`, ver `vitest.config.mts`).
- **O que merece teste:** regra de proteção do número (`shared/regras/`), dinheiro e assinatura,
  isolamento de conta (`testarIsolamento` em repositório novo), tratamento de aviso e de evento do
  motor (inclusive repetição), decisão do agente e correção de bug (um teste que falhava antes).
- **O que não merece:** componente que só exibe o que recebe, texto e classe de CSS, o mesmo
  caminho repetido com outro valor, função de uma linha, o que o typecheck já garante e o que o
  teste de fumaça já percorre. O teste de fumaça (`e2e/`) fica em poucos caminhos.
- Gates: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:related`, `pnpm build`,
  `pnpm build:motor`, `pnpm e2e` (só no CI ou sob demanda).

## Segredos

- Ficam em `.dev.vars` (ignorado pelo git). Nunca imprimir, copiar para código, commit, log ou
  relatório. `node scripts/credenciais.mjs` mostra só o que falta; `node scripts/telegram.mjs` liga
  os avisos do Telegram (bot e chat do fundador só em segredo); `node scripts/segredos-github.mjs`
  copia para o GitHub; o `deploy.yml` sobe aos Workers.
- Lista tipada em `shared/contratos/ambiente.ts`. Os opcionais (IA, Maps, pagamento, Sentry) podem
  estar vazios: o código que depende deles falha com mensagem clara.

## Fora do escopo (PRD, seção 14; não reintroduzir)

- Venda por consultorias, revenda, white label, plano para agências, parceiros e afiliados.
- Fornecedor pago de enriquecimento fora dos usos do RF80 e do RF81.
- Gatilho "contratando vendedor" por vagas.
- E-mail frio pela MillionSend ou por qualquer provedor transacional.
- Teste grátis.
- Demo com o fundador na própria venda.
- Limite de contas por empresa-alvo.
- App nativo de loja.
- Integração com gateways do cliente na venda no chat.
- Botão ou convite para cancelar por iniciativa do produto.
- Também saíram na M0.1 e não voltam sem decisão no PRD: criador de sites, indicação, promoções,
  rastreio da Meta, inglês na interface e Durable Objects.

## Relatório final de cada issue

O que mudou, o que foi validado (comandos e resultado), branch e PR, se há migration, variável
de ambiente ou dependência nova, e as pendências que pedem decisão do fundador.
