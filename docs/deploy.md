# Deploy: dev e produção

Como o PJ Closer vai ao ar (M0.2). Tudo pelo GitHub Actions, a partir da `main`; ninguém publica do
notebook. O repositório é **público**: nenhum ID da Cloudflare, segredo ou subdomínio da conta entra
nele nem nos logs.

## Caminho do código

1. PR verde (`ci.yml`: `estatico`, `testes`, `fumaca` e `qualidade`) e mesclado com squash.
2. CI do push na `main` verde → `entrega.yml`:
   - `build`: compila a interface (OpenNext) e o motor uma vez e guarda o pacote por 30 dias;
   - `dev`: publica o pacote no dev (interface, motor e simulador) e confere o `/saude` dos dois
     Workers com o commit.
3. Produção, por promoção manual do mesmo pacote: `gh workflow run deploy.yml --ref main`
   (`-f commit=<sha>` escolhe outro; `-f sem_dev=true` aceita pacote que não foi ao dev). Aplica as
   migrations do `pj-closer`, publica motor e interface, sobe os segredos, confere o `/saude` e
   avisa o fundador no Telegram.
4. Problema em produção: `gh workflow run reverter.yml --ref main` (release anterior dos dois
   Workers, sem build). O banco nunca volta. Depois dos rollbacks, confere que o `/saude` dos dois
   responde e avisa o fundador no Telegram (sem o bot, só um aviso no log).

Falhas do CI da main, da entrega, do deploy e da reversão avisam no Telegram (`alertas.yml`,
ambiente `avisos`).

## Recursos na Cloudflare

Conta da marct (D21.1). Workers, bancos e filas próprios; a base da Receita é a do Garimpo.

| Recurso | Produção | Dev |
|---|---|---|
| Worker da interface | `pj-closer-web` | `pj-closer-web-dev` |
| Worker do motor | `pj-closer-motor` | `pj-closer-motor-dev` |
| Simulador (WhatsMiau e Woovi) | — | `pj-closer-simulador` |
| D1 do PJ Closer (binding `DB`) | `pj-closer` | `pj-closer-dev` |
| D1 da Receita (binding `RECEITA`, só leitura) | `garimpo-receita` (do Garimpo) | `garimpo-receita-dev` (do Garimpo) |
| Fila de avisos | `pj-closer-avisos` | `pj-closer-avisos-dev` |
| KV do simulador (binding `ESTADO`) | — | `pj-closer-simulador` |

Os bancos do PJ Closer ficam na região ENAM, a mesma dos bancos da Receita do Garimpo. Sem fila de
mensagens mortas (o Garimpo também não tem; o motor reenvia até 5 vezes).

### Como os IDs entram

Os `wrangler*.jsonc` guardam marcadores (`<preencher na M0.2>` e `preencher-na-m0-2`). No CI, depois
do `pnpm install`, `node scripts/wrangler-do-ambiente.mjs dev|producao`:

- acha cada recurso **pelo nome** na API da Cloudflare (D1, KV e o subdomínio do workers.dev), com o
  `CLOUDFLARE_API_TOKEN` do ambiente;
- mascara cada valor no log (`::add-mask::`) antes de qualquer saída. O wrangler imprime as
  variáveis e o ID do KV na tabela de bindings; com a máscara, saem como `***`;
- reescreve os três arquivos na cópia do runner (JSON puro) e exporta `URL_INTERFACE`,
  `URL_SAUDE_INTERFACE` e `URL_SAUDE_MOTOR` para os passos seguintes;
- falha com mensagem clara se faltar o token, a conta ou algum recurso.

Os IDs não ficam em variável do GitHub de propósito: valor de `vars` aparece sem máscara no
cabeçalho de cada passo, e o log de repositório público é público.

### Base da Receita (D21.1)

O binding `RECEITA` da interface aponta para os bancos do Garimpo, só leitura (porta `daReceita`).
Os nomes `pj-closer-receita*` e o `migrations_dir` do `wrangler.jsonc` valem só para o D1 local
(testes e fumaça); no deploy o script troca o nome e tira o `migrations_dir`. Nenhum workflow do PJ
Closer aplica migration ou escreve nos bancos do Garimpo: o esquema (`0001_base.sql`, o mesmo de
`shared/db/receita/migrations/`, conferido na M0.2) e a carga mensal são do Garimpo. O
`receita.yml` herdado saiu.

Mudança no esquema da Receita passa a ser combinada com o Garimpo: migration nova em
`shared/db/receita/migrations/` só depois de aplicada lá.

## Domínio

Rotas no jsonc: `pjcloser.com` (interface), `dev.pjcloser.com` (interface do dev) e
`simulador.dev.pjcloser.com` (painel do simulador). A variável `DOMINIO_ATIVO` de cada ambiente do
GitHub liga as rotas:

- `DOMINIO_ATIVO=sim`: publica com as rotas (a zona `pjcloser.com` precisa estar ativa na conta).
- Qualquer outro valor (hoje `nao`): as rotas saem, a interface publica no workers.dev e o
  `SITE_URL` dos dois Workers passa a ser esse endereço. O painel do simulador fica fora do ar (ele
  só atende no domínio próprio); a API dele segue no workers.dev.

Quando o domínio chegar: zona ativa na conta, `gh variable set DOMINIO_ATIVO --env dev --body sim` e
o mesmo em `producao`, Cloudflare Access em `dev.pjcloser.com` e `simulador.dev.pjcloser.com` (com
"bypass" em `dev.pjcloser.com/api/saude`), e os endereços de retorno do login do Google trocados.

## Variáveis dos ambientes do GitHub

Não são segredo (aparecem no log).

| Variável | Ambiente | Valor |
|---|---|---|
| `DOMINIO_ATIVO` | `dev` e `producao` | `sim` com a zona ativa; hoje `nao` |
| `DEV_PROTEGIDO` | `dev` | `sim` depois de ligar o Cloudflare Access no dev (no domínio ou, sem ele, no workers.dev dos Workers do dev). Sem isso o dev não publica |
| `RUNNER_CI` | repositório | `vps` manda o CI do push e do disparo manual para os runners próprios; PR sempre no GitHub |
| `RUNNER_LEVE` | repositório | `vps` manda `alertas.yml` e `resumo.yml` para os runners próprios |

## Segredos

Só nos ambientes do GitHub, nunca no repositório (`node scripts/segredos-github.mjs` copia do
`.dev.vars`; `node scripts/credenciais.mjs` mostra o que falta). A entrega e o deploy conferem tudo
logo depois do checkout, antes de tocar na Cloudflare: obrigatório vazio derruba o job com a lista
do que falta; opcional vazio só gera aviso e fica de fora dos Workers.

### `producao` (`deploy.yml`, `reverter.yml`)

| Segredo | | Para quê |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | obrigatório | Deploy, D1, filas e busca dos IDs (permissões abaixo) |
| `CLOUDFLARE_ACCOUNT_ID` | obrigatório | Conta da marct (já gravado na M0.2) |
| `AUTH_SECRET` | obrigatório | Sessões do Better Auth |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | obrigatório | Login do Google |
| `WHATSMIAU_API_KEY` | obrigatório | WhatsMiau (mesma conta do Garimpo, D24.4) |
| `WHATSMIAU_WEBHOOK_SECRET`, `EMAIL_WEBHOOK_SECRET` | obrigatório | Caminho secreto dos avisos que chegam ao motor |
| `ANTHROPIC_API_KEY` | opcional | IA (Claude) |
| `DEEPSEEK_API_KEY` | opcional | IA herdada do Garimpo |
| `GOOGLE_MAPS_API_KEY` | opcional | Busca no Google Maps |
| `SENTRY_DSN` | opcional | Projeto novo `pj-closer` no Sentry (D24.4) |
| `MILLIONSEND_API_KEY` | opcional | E-mail da plataforma, domínio `pjcloser.com` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | opcional | Aviso a cada produção e reversão e avisos do motor ao fundador |
| `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET`, `ABACATEPAY_PUBLIC_KEY` | opcional | Cartão (E9) |
| `WOOVI_APP_ID`, `WOOVI_WEBHOOK_PUBLIC_KEY` | opcional | Pix (E9) |
| `AGENTES_CHAT_TOKEN`, `AGENTES_CHAT_ACESSO_ID`, `AGENTES_CHAT_ACESSO_SEGREDO` | opcional | Suporte ao vivo (só o motor) |
| `CHAVE_DE_CIFRAGEM` | opcional | Cifragem do token da agenda (E6) e do segredo do webhook (E8), nos dois Workers. 32 bytes em base64, gerada pelo `credenciais.mjs`. Trocar invalida o que já está cifrado |
| `CHAVE_DO_IP` | opcional | HMAC do IP no teto de uso antes do pagamento (E2), só a interface. Gerada pelo `credenciais.mjs` |

O motor recebe também `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (os mesmos do login), como
opcionais, para renovar o token da agenda do responsável (E6).

### `dev` (`entrega.yml`)

Os mesmos de produção, menos e-mail, Telegram e cartão (nada sai do dev). WhatsApp e Pix vão para
o simulador, então as chaves deles no dev são do simulador (valores gerados, não os reais).

| Segredo | | Para quê |
|---|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | obrigatório | Como em produção (a conta já foi gravada) |
| `AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | obrigatório | Login (o Google pode ser o mesmo de produção) |
| `WHATSMIAU_API_KEY` | obrigatório | Chave que o simulador do WhatsMiau confere |
| `WHATSMIAU_WEBHOOK_SECRET`, `EMAIL_WEBHOOK_SECRET` | obrigatório | Avisos que chegam ao motor do dev |
| `WOOVI_APP_ID` | obrigatório | Chave que o simulador da Woovi confere |
| `WOOVI_CHAVE_PRIVADA`, `WOOVI_WEBHOOK_PUBLIC_KEY` | obrigatório | Par que assina os avisos do simulador da Woovi |
| `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `GOOGLE_MAPS_API_KEY`, `SENTRY_DSN` | opcional | Iguais aos de produção |
| `AGENTES_CHAT_TOKEN`, `AGENTES_CHAT_ACESSO_ID`, `AGENTES_CHAT_ACESSO_SEGREDO` | opcional | Suporte ao vivo com o token de serviço do Access do dev |
| `CHAVE_DE_CIFRAGEM`, `CHAVE_DO_IP` | opcional | Como em produção, com valores próprios do dev (`CHAVE_DE_CIFRAGEM_DEV` e `CHAVE_DO_IP_DEV` no `.dev.vars`) |

### `avisos` (`alertas.yml`, `resumo.yml`)

`TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` (`node scripts/telegram.mjs` prepara).

### Permissões do `CLOUDFLARE_API_TOKEN`

Token da conta da marct, um por ambiente ou o mesmo nos dois:

- Conta: Workers Scripts (editar), D1 (editar), Workers KV Storage (editar), Queues (editar),
  Account Settings (ler).
- Zona `pjcloser.com`, quando existir: Workers Routes (editar), DNS (editar) e Zone (ler), para os
  domínios próprios.

A permissão de D1 vale para a conta inteira (a Cloudflare não restringe por banco): o token também
alcança os bancos do Garimpo. Os workflows do PJ Closer só leem o ID do `garimpo-receita*`; nenhum
aplica migration ou escreve neles.

## Runners

Repositório público: job disparado por `pull_request` roda sempre no `ubuntu-24.04` do GitHub (um PR,
de fork inclusive, nunca executa código num runner próprio). Entrega, deploy e reversão rodam no
GitHub. Os runners da VPS (`RUNNER_CI`, `RUNNER_LEVE`) só pegam o push da `main`, o disparo manual e
os workflows de aviso.

## Para ligar

O que falta do fundador (pedido na issue #2):

1. Ambiente `dev`: os segredos obrigatórios da tabela acima; depois, Cloudflare Access no dev e
   `DEV_PROTEGIDO=sim`. O próximo push na main publica o dev.
2. Ambiente `producao`: os segredos obrigatórios e, para o aviso de cada produção, o Telegram.
   Depois, `gh workflow run deploy.yml --ref main`.
3. Ambiente `avisos`: o Telegram.
4. Domínio `pjcloser.com` na conta e `DOMINIO_ATIVO=sim` (seção "Domínio").
