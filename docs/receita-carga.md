# Carga mensal da base da Receita

Como o `pj-closer-receita` (produção) e o `pj-closer-receita-dev` se mantêm atualizados todo mês. Escopo
na task RF2 de [`prd-prospeccao-receita.md`](prd-prospeccao-receita.md); decisões R1.3 a R1.10, R2.6,
R2.7, R3.1, R3.4 e R8.1 de [`decisoes-prospeccao-receita.md`](decisoes-prospeccao-receita.md).

## Peças

| Onde | O quê |
|---|---|
| `.github/workflows/receita.yml` | agendamento (05:00 UTC, todo dia), disparo manual e os quatro jobs |
| `shared/receita/carga/regras.ts` | regras puras (telefone, contador, MEI, porte, natureza, CNAE, titular) e as macros equivalentes do DuckDB |
| `shared/receita/carga/casos.ts` | casos que testam as duas formas das regras |
| `shared/receita/carga/sql-d1.ts` | SQL da carga: inserts em pedaços, tabelas novas, troca, regra do volume |
| `shared/receita/carga/webdav.ts` | endereço da Receita e leitura da listagem |
| `scripts/receita/verificar.ts` | job `verificar`: há mês novo? |
| `scripts/receita/baixar-duckdb.ts`, `conferir-sql.ts`, `processar.ts`, `enviar.ts`, `zip.ts` | job `processar` (VPS) |
| `scripts/receita/carregar.ts`, `wrangler.ts` | job `carregar` |

## Fonte: o WebDAV da Receita

- `https://arquivos.receitafederal.gov.br/` redireciona para o compartilhamento público
  `https://arquivos.receitafederal.gov.br/index.php/s/gn672Ad4CF8N6TK` (Nextcloud).
- WebDAV: `https://arquivos.receitafederal.gov.br/public.php/webdav/`, com o token do
  compartilhamento como usuário e senha vazia. Os meses ficam em `Dados/Cadastros/CNPJ/AAAA-MM/`
  (de `2023-05` em diante).
- Listar (de qualquer máquina, sem segredo):

  ```sh
  curl -s -X PROPFIND -H 'Depth: 1' -u 'gn672Ad4CF8N6TK:' \
    https://arquivos.receitafederal.gov.br/public.php/webdav/Dados/Cadastros/CNPJ/
  ```

- Mês de `2026-11` (publicado em 16/11/2026, entre 10:00 e 10:10 UTC): 37 ZIPs, 6,7 GB. A carga lê
  `Estabelecimentos0..9` (3,4 GB; o `0` sozinho tem 2,3 GB e traz as aberturas recentes),
  `Empresas0..9` (1,3 GB), `Simples` (314 MB), `Municipios` e `Cnaes`. **Nunca lê `Socios*`**, e o
  e-mail do Estabelecimento não é lido.
- Se o endereço mudar, o `verificar` falha com "A Receita respondeu ... O endereço mudou?", a base
  fica no mês anterior e o Telegram avisa. A troca é em `shared/receita/carga/webdav.ts`.

## Os jobs

1. **verificar** (runner do GitHub, ambiente `producao`, só leitura). Lista os meses publicados, lê o
   último mês `ok` em `cargas` da produção e decide. O mês só é processado com todos os grupos de
   arquivos presentes e a pasta parada há 2 h (a Receita sobe os ZIPs um a um). Sem mês novo, o run
   termina verde e nada mais roda.
2. **processar** (`[self-hosted, vps-leve]`, ambiente `receita-vps`). Recebe só
   `R2_RECORTES_ACCESS_KEY_ID`, `R2_RECORTES_SECRET_ACCESS_KEY` e a variável `R2_RECORTES_ENDPOINT`.
   - Baixa o DuckDB `v1.5.6` para a pasta do job e confere o SHA-256 do ZIP.
   - Roda `conferir-sql.ts`: as macros do DuckDB passam pelos mesmos casos das funções em
     TypeScript. Divergiu, o job para.
   - `processar.ts` baixa os ZIPs um por vez (o próximo baixa enquanto o atual é lido), lê cada CSV
     em fluxo (`zip.ts`, inflate do Node) e o entrega ao DuckDB por `/dev/stdin`. **Nenhum CSV vai
     descompactado para o disco**; cada ZIP é apagado depois de lido. No disco ficam no máximo dois
     ZIPs (até 2,7 GB) e o banco do DuckDB.
   - O DuckDB guarda, de cada Estabelecimentos, os telefones de todos os ativos (para achar os de
     contador na base inteira) e os candidatos (ativos, matriz, CNAE aceito, abertos há até 365 dias,
     com telefone válido). Depois junta Empresas (natureza do grupo 2, porte, razão social) e Simples
     (MEI pela data de opção), tira os telefones que aparecem em 5 ou mais empresas ativas e gera os
     dois recortes: produção (Brasil, 365 dias) e dev (SP, 92 dias).
   - Cada recorte vira pedaços `empresas-NNNN.sql.gz` (até 100 mil linhas cada), `municipios-0001`,
     `cnaes-0001` e um `manifesto.json` (totais, medições, SHA-256 de cada pedaço). Os nomes dos
     municípios vêm com acento do IBGE (`servicodados.ibge.gov.br`, dado público); sem casamento ou
     com o IBGE fora, saem do nome da Receita em caixa de título.
   - `enviar.ts` manda tudo ao bucket em `AAAA-MM/<run>-<tentativa>/<alvo>/`, o manifesto por último.
3. **carregar** (runner do GitHub, um job por alvo, ambientes `producao` e `dev`).
   - Abre a carga em `cargas` (`em_andamento`).
   - Se o `processar` não terminou bem, registra `falhou` e sai com erro.
   - Lê o manifesto e aplica a regra do volume (R1.8) antes de importar: com menos da metade das
     empresas da última carga `ok` **do mesmo banco**, registra `recusada`. Na primeira carga não há
     anterior e a regra não se aplica. Produção e dev são independentes.
   - Baixa e confere os pedaços, apaga sobras (`*_nova`, `*_anterior`), cria `empresas_nova`,
     `municipios_nova` e `cnaes_nova` com o DDL lido das tabelas vivas (segue as migrations) e
     importa pedaço a pedaço com `wrangler d1 execute --file`. Cada arquivo é atômico no D1; os
     inserts são `INSERT OR REPLACE`, então repetir um pedaço é seguro (o script repete uma vez).
   - Confere a contagem das três tabelas novas contra o manifesto.
   - Troca num único arquivo importado: `x` vira `x_anterior`, `x_nova` vira `x`, e a carga vira
     `ok`. O D1 aplica o arquivo inteiro ou nada, então a busca nunca vê uma base pela metade.
   - Qualquer falha: apaga as tabelas novas, grava `falhou` ou `recusada` com o motivo em
     `cargas.falha` e sai com erro. A base viva não muda.
4. **avisar** (ambiente `avisos`): qualquer job com falha ou cancelado manda o Telegram com o link
   do run. Inclui a VPS fora do ar: o `processar` fica na fila, o GitHub cancela e o aviso sai (R1.10).

### Índices e a troca

O SQLite mantém o nome dos índices ao renomear a tabela, e o nome é único no banco. Por isso os
índices da tabela nova levam o sufixo da carga: `empresas_busca_idx_c<id>`. Depois da primeira carga,
os índices da tabela viva não se chamam mais `empresas_busca_idx`: uma migration futura que mexa
num índice dessas tabelas precisa achá-lo por `tbl_name` em `sqlite_schema`, não pelo nome.

### Espaço no D1

Entre duas cargas ficam duas cópias (`empresas` e `empresas_anterior`). Durante a carga, as sobras
são apagadas antes da importação, então o máximo também é duas cópias (viva e nova).

## Medições e formato

### Limites do D1 (documentação da Cloudflare, nov/2026)

| Limite | Valor | Como a carga fica abaixo |
|---|---|---|
| Arquivo importado (`d1 execute --file`) | 5 GB (vai pelo R2) | pedaços de 100 mil linhas, cerca de 17 MB de SQL |
| Instrução SQL | 100 KB | `INSERT` de várias linhas com até 90 KB (`BYTES_POR_INSTRUCAO`) |
| Duração de uma consulta | 30 s | importação em pedaços; a troca é só `ALTER TABLE` e roda em segundos |
| Banco | 10 GB | duas cópias de cerca de 0,5 GB cada |

Um arquivo importado é aplicado inteiro ou nada ("if the execution fails to complete, your DB will
return to its original state"). O D1 processa uma consulta por vez: durante a importação de um
pedaço, as buscas esperam na fila (madrugada).

### Medição de 29/11/2026 (mês 2026-11, máquina de desenvolvimento)

Feita com `processar.ts --zips` sobre `Estabelecimentos0` e `1`, as 10 `Empresas` e o `Simples`
(DuckDB 1.5.6, 3 threads, 6 GB). O `Estabelecimentos0` traz as aberturas recentes: o `1` não teve
nenhuma no recorte. A primeira execução real na VPS mede a base inteira e grava os números no
resumo do run e no manifesto.

| Medida | Valor |
|---|---|
| Leitura do `Estabelecimentos0` (2,3 GB comprimido, 7,4 GB de CSV) | 216 s (inclui gravar o CSV temporário, que só existe fora do Linux) |
| Leitura do `Estabelecimentos1` (342 MB, 4,75 milhões de linhas) | 28 s |
| As 10 `Empresas` (1,3 GB) | 178 s |
| `Simples` (314 MB, 3,2 GB de CSV) | 146 s |
| Recorte final no DuckDB | 57 s |
| Geração dos pedaços (os dois alvos) | 238 s |
| Total (sem download) | 14,5 min |
| Telefones de ativos lidos / de contador (5+ empresas) | 13,7 milhões / 108.707 |
| Candidatos / com natureza empresarial / com telefone depois dos contadores | 2.313.310 / 2.290.180 / 2.120.942 |
| Recorte de produção | 2.120.942 empresas, 24 pedaços, 358 MB de SQL, 82 MB comprimido |
| Recorte de dev (SP, 92 dias) | 140.383 empresas, 4 pedaços, 24 MB de SQL, 6 MB comprimido |
| Telefones de contador removidos (produção / dev) | 36.040 / 6.560 |
| Linhas rejeitadas pelo leitor de CSV | 0 |
| Download (6,7 GB, nesta máquina) | cerca de 6 MB/s, 19 min (na VPS, em paralelo à leitura) |

Importação dos 24 pedaços de produção num D1 local do wrangler (mesmo SQLite, sem rede): 557 s no
total, de 3 a 85 s por pedaço; banco final com 448 MB (dados e índices); troca em 3 s; a consulta da
busca (`municipio`, `cnae`, ordem por `tem_celular` e `aberta_em`) usa o índice da tabela trocada.
No D1 remoto cada pedaço ainda passa pelo upload ao R2 e pelo `poll` do wrangler: o tempo real fica
no resumo do job `carregar`.

### Formato escolhido

- Por alvo, `empresas-NNNN.sql.gz` com até 100 mil linhas (cerca de 17 MB de SQL, 3,5 MB
  comprimido), mais `municipios-0001.sql.gz`, `cnaes-0001.sql.gz` e `manifesto.json`.
- Cada pedaço é uma sequência de `INSERT OR REPLACE INTO <tabela>_nova (...) VALUES (...),(...);`
  com até 90 KB por instrução.
- O recorte de produção inteiro caberia num arquivo só (358 MB contra o limite de 5 GB), mas em
  pedaços cada importação fica curta, uma falha de rede refaz só um pedaço, e a fila das buscas
  nunca espera mais que um pedaço. O número de linhas é ajustável (`--linhas-por-pedaco`).
- A estimativa do PRD (5 a 6 milhões de linhas, 2 a 3 GB) ficou bem acima do medido: o recorte de
  12 meses com telefone válido deu 2,1 milhões de linhas e menos de 0,5 GB no banco.

## Roteiro

Todos os disparos são da `main`. Acompanhe com `gh run watch` ou pela página do run.

### Primeira carga no dev (depois do merge)

```sh
gh workflow run receita.yml --ref main -f alvo=dev -f forcar=true
gh run list --workflow receita.yml --limit 1
```

Conferir o banco:

```sh
pnpm exec wrangler d1 execute pj-closer-receita-dev --env dev --remote --command \
  "SELECT id, mes, resultado, total_de_empresas, telefones_de_contador_removidos, falha FROM cargas ORDER BY id DESC LIMIT 5"
pnpm exec wrangler d1 execute pj-closer-receita-dev --env dev --remote --command \
  "SELECT count(*) AS empresas, sum(tem_celular) AS com_celular, sum(mei) AS mei FROM empresas"
```

### Reprocessar (mesmo mês, sem mês novo)

```sh
gh workflow run receita.yml --ref main -f alvo=dev -f forcar=true        # só o dev
gh workflow run receita.yml --ref main -f alvo=producao -f forcar=true   # só a produção
gh workflow run receita.yml --ref main -f alvo=ambos -f forcar=true
```

O run baixa e processa tudo de novo (o recorte de um run não é reaproveitado por outro). Para só
recarregar sem processar, use "Re-run failed jobs" no run original enquanto os objetos estão no
bucket (7 dias): o `carregar` relê o mesmo prefixo.

### Forçar um mês

```sh
gh workflow run receita.yml --ref main -f alvo=dev -f mes=2026-10
```

Com `mes`, o mês pedido é processado mesmo que já tenha sido carregado. A janela de 365 dias conta
a partir do dia do processamento, não do mês.

### Simular a falha e conferir a base anterior

1. Anote o estado atual do dev:

   ```sh
   pnpm exec wrangler d1 execute pj-closer-receita-dev --env dev --remote --command \
     "SELECT (SELECT count(*) FROM empresas) AS empresas, (SELECT max(id) FROM cargas WHERE resultado = 'ok') AS ultima_ok"
   ```

2. Faça a próxima carga ser recusada inflando o total da última carga `ok` (o dev nunca é usado por
   cliente):

   ```sh
   pnpm exec wrangler d1 execute pj-closer-receita-dev --env dev --remote --command \
     "UPDATE cargas SET total_de_empresas = total_de_empresas * 3 WHERE id = (SELECT max(id) FROM cargas WHERE resultado = 'ok')"
   gh workflow run receita.yml --ref main -f alvo=dev -f forcar=true
   ```

3. Esperado: o `carregar (dev)` fica vermelho com "Volume caiu para ...", `cargas` ganha uma linha
   `recusada` com o motivo, não sobra `empresas_nova`, a contagem de `empresas` é a do passo 1 e o
   Telegram avisa.
4. Desfaça o passo 2 (`total_de_empresas / 3` na mesma linha).

Para simular a falha do processamento em vez da recusa, cancele o job `processar` no meio: o
`carregar` registra `falhou` ("O processamento na VPS não terminou") e o Telegram avisa.

### Voltar para a base anterior (à mão)

Enquanto a carga seguinte não roda, a base anterior está em `*_anterior`. Para voltar, num arquivo
só (o D1 aplica tudo ou nada):

```sql
ALTER TABLE empresas RENAME TO empresas_errada;
ALTER TABLE empresas_anterior RENAME TO empresas;
ALTER TABLE municipios RENAME TO municipios_errada;
ALTER TABLE municipios_anterior RENAME TO municipios;
ALTER TABLE cnaes RENAME TO cnaes_errada;
ALTER TABLE cnaes_anterior RENAME TO cnaes;
UPDATE cargas SET resultado = 'falhou', falha = 'Revertida à mão' WHERE id = <id da carga revertida>;
```

```sh
pnpm exec wrangler d1 execute pj-closer-receita --remote --file volta.sql
```

Depois apague as `*_errada`. A próxima carga apaga as sobras sozinha.

### Rodar o processamento fora da VPS (medir)

```sh
# Linux: lê os CSVs por /dev/stdin, como na VPS
node --experimental-strip-types scripts/receita/processar.ts --mes 2026-11 \
  --pasta /tmp/receita --saida /tmp/receita/saida --duckdb /caminho/duckdb
# Com ZIPs já baixados (não fala com a Receita e não os apaga):
#   --zips /pasta/dos/zips
# Fora do Linux, RECEITA_TESTE_LOCAL=1 grava cada CSV num arquivo temporário (só para medir).
```

## Por que a listagem roda na VPS

O servidor da Receita (`arquivos.receitafederal.gov.br`) não responde aos runners do GitHub: a
conexão cai por tempo esgotado fora do Brasil (primeiro disparo, 30/11/2026). Por isso o job
`listar` roda na VPS (`vps-leve`), sem ambiente e sem segredo, e entrega ao `verificar` a lista dos
meses publicados e a situação dos dois mais novos (e do mês pedido em `-f mes=`). O `verificar`
continua no runner do GitHub, com o ambiente `producao`, só para ler `cargas`.
