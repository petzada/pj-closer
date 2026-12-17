# Restauração do banco (D1 Time Travel)

O backup do PJ Closer é a restauração nativa do D1, sem rotina própria (`docs/prd.md`). Este guia
diz como consultar um ponto de restauração e como restaurar o banco `pj-closer` (id
`<preencher na M0.2>`).

## O que o Time Travel garante

- Sempre ligado, sem custo. No plano Workers Paid (o do PJ Closer), dá para voltar a **qualquer
  minuto dos últimos 30 dias**. Só a partir da criação do banco: antes disso não há ponto (a
  consulta devolve erro 7500).
- A restauração é **no próprio banco e destrutiva**: tudo o que foi gravado depois do ponto escolhido
  some. Consultas em andamento são canceladas com erro. Não existe "restaurar numa cópia" (o recurso
  de clonar ainda não existe na Cloudflare).
- Toda restauração devolve o **bookmark do estado de antes**: dá para desfazer a restauração com ele.
- Exige Wrangler 3.4 ou mais novo (o repositório usa o 4).

## Consultas (seguras)

```sh
npx wrangler d1 info pj-closer                       # versão de produção e data de criação
npx wrangler d1 time-travel info pj-closer           # bookmark atual
npx wrangler d1 time-travel info pj-closer --timestamp=<AAAA-MM-DDTHH:MM:SSZ>   # bookmark de um horário
```

## Quem pode rodar

Os comandos agem no banco de produção pela conta da Cloudflare. Rode do notebook do fundador com o
Wrangler logado (`npx wrangler login`) ou com `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` no
ambiente. Consultar (`info`) é seguro; **restaurar (`restore`) só o fundador decide**.

## Passo a passo da restauração

1. **Ache o horário certo.** Defina o último momento bom (em UTC). Brasília é UTC−3: 14:00 em
   Brasília são 17:00 UTC.

2. **Pare o que escreve no banco.** Pause as campanhas de todas as contas pelo painel
   administrativo (ação "Pausar envios") ou, se for grave, desligue o gatilho do motor no painel da
   Cloudflare (Workers > `pj-closer-motor` > Settings > Triggers > remova o cron `* * * * *`, anotando
   o valor para recolocar). Avisos do WhatsApp e de pagamento que chegarem durante a restauração
   podem se perder: os provedores costumam reenviar, mas confira depois.

3. **Anote o ponto de agora (para poder desfazer):**

   ```sh
   npx wrangler d1 time-travel info pj-closer
   ```

   Guarde o bookmark que aparecer.

4. **Consulte o ponto de destino** (não muda nada):

   ```sh
   npx wrangler d1 time-travel info pj-closer --timestamp=<AAAA-MM-DDTHH:MM:SSZ>
   ```

5. **Restaure** (destrutivo; confirme o horário antes):

   ```sh
   npx wrangler d1 time-travel restore pj-closer --timestamp=<AAAA-MM-DDTHH:MM:SSZ>
   # ou, com o bookmark do passo 4:
   npx wrangler d1 time-travel restore pj-closer --bookmark=<bookmark>
   ```

   O Wrangler pede confirmação e, no fim, mostra o bookmark de antes da restauração. Guarde-o.

6. **Confira.** Abra `https://pjcloser.com/api/saude` (deve dar 200 depois que o motor rodar),
   o painel administrativo (`/admin` e `/admin/motor`) e algumas contas. Se precisar, conte linhas:

   ```sh
   npx wrangler d1 execute pj-closer --remote --command "select count(*) from contas"
   ```

7. **Religue** o cron do motor (se desligou) e retome os envios pelo painel.

8. **Migrations:** se o ponto restaurado é de antes de uma migration já aplicada, o banco volta sem
   ela, mas o código no ar espera a estrutura nova. Rode o deploy de novo
   (`gh workflow run deploy.yml --ref <branch publicada>`): ele aplica as migrations que faltarem.
   Como as migrations do PJ Closer são só de acréscimo (expand/contract), reaplicar é seguro.

## Desfazer uma restauração

```sh
npx wrangler d1 time-travel restore pj-closer --bookmark=<bookmark de antes, do passo 3 ou 5>
```

## O que não está coberto

- Mais de 30 dias para trás: não há cópia. Se um dia for preciso, a Cloudflare indica exportar o D1
  para o R2 com Workflows; não foi feito (decisão: sem rotina própria de backup).
- Restaurar uma conta só: não existe. A restauração vale para o banco inteiro.

## Migration destrutiva: snapshot antes

O problema em produção se resolve revertendo o app (`gh workflow run reverter.yml --ref main`),
nunca o banco (`AGENTS.md`, autonomia). Migration destrutiva (drop de tabela ou coluna, reconstrução
de tabela) só entra com o ponto guardado logo antes do `deploy.yml` que a leva à produção:

1. Confira que ela já rodou no dev (`entrega.yml` verde e a migration em `d1_migrations` do
   `pj-closer-dev`).
2. Guarde o ponto: `npx wrangler d1 time-travel info pj-closer` (anote o bookmark e o horário UTC).
3. Rode o deploy e confira as contagens das tabelas tocadas antes e depois.
4. Anote no PR a primeira release que conhece o esquema novo: o `reverter.yml` não pode voltar para
   antes dela.

Se der errado depois de aplicada, corrija para a frente; o `restore` com o bookmark (só o fundador
decide) apaga tudo o que foi gravado depois.
