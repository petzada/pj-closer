-- Banco da Receita (`pj-closer-receita` e `pj-closer-receita-dev`): recorte mensal das empresas
-- recém-abertas (docs/prd.md, RF1). Só a carga mensal (RF2, pelo wrangler)
-- escreve aqui; os Workers só leem, pela porta `daReceita` de shared/db/dono.ts.
--
-- A carga importa em tabelas novas (`empresas_nova`, ...) e troca de uma vez, renomeando dentro de
-- um lote. As tabelas abaixo são o formato que a troca precisa manter.

-- Empresas ativas, matrizes, de natureza empresarial, abertas nos últimos 12 meses, com telefone.
CREATE TABLE `empresas` (
	`cnpj` text PRIMARY KEY NOT NULL,
	`nome_fantasia` text,
	`razao_social` text NOT NULL,
	`primeiro_nome_titular` text,
	`cnae` text NOT NULL,
	`municipio` text NOT NULL,
	`bairro` text,
	`aberta_em` integer NOT NULL,
	`telefone_1` text,
	`telefone_2` text,
	`tem_celular` integer NOT NULL DEFAULT 0,
	`porte` text NOT NULL,
	`natureza` text NOT NULL,
	`mei` integer NOT NULL DEFAULT 0
);
CREATE INDEX `empresas_busca_idx` ON `empresas` (`municipio`,`cnae`,`tem_celular` desc,`aberta_em` desc);
CREATE INDEX `empresas_cnae_idx` ON `empresas` (`cnae`,`aberta_em`);
CREATE TABLE `municipios` (
	`codigo` text PRIMARY KEY NOT NULL,
	`nome` text NOT NULL,
	`uf` text NOT NULL,
	`nome_normalizado` text NOT NULL
);
CREATE INDEX `municipios_nome_idx` ON `municipios` (`nome_normalizado`);
CREATE TABLE `cnaes` (
	`codigo` text PRIMARY KEY NOT NULL,
	`descricao` text NOT NULL
);
CREATE TABLE `cargas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mes` text NOT NULL,
	`inicio_em` integer NOT NULL,
	`fim_em` integer,
	`resultado` text NOT NULL,
	`total_de_empresas` integer,
	`telefones_de_contador_removidos` integer,
	`falha` text
);
CREATE INDEX `cargas_inicio_idx` ON `cargas` (`inicio_em`);
