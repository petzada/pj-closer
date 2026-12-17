-- Banco e contratos pedidos pelos épicos da M1 (S1, #104). Só expand: tabelas novas e coluna com
-- padrão. Espelha `shared/db/esquema.ts`.
--
-- Planos da fase A (RF50): `assinaturas.plano` e `pagamentos.plano` passam a gravar `inicial`,
-- `crescimento` ou `escala`. Nada é reescrito aqui: as linhas antigas (`essencial`, `completo`) e o
-- padrão da coluna (`essencial`) ficam como estão, e o código traduz na leitura (`lerPlanoGravado`),
-- para a versão anterior do app continuar lendo o banco se for preciso reverter.

-- Agentes além dos do plano (RF50, R$ 197/mês cada), cobrados com a mensalidade.
ALTER TABLE `assinaturas` ADD `agentes_adicionais` integer DEFAULT 0 NOT NULL;

-- Pagamentos do checkout da fase A (RF7, RF52; E9.1).
CREATE TABLE `pagamentos_do_checkout` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`posicao` integer NOT NULL,
	`plano` text NOT NULL,
	`meio` text NOT NULL,
	`agentes_adicionais` integer DEFAULT 0 NOT NULL,
	`pacotes_de_empresas_extras` integer DEFAULT 0 NOT NULL,
	`valor_centavos` integer NOT NULL,
	`estado` text DEFAULT 'aguardando' NOT NULL,
	`pix_copia_e_cola` text,
	`pix_expira_em` integer,
	`pix_id_no_provedor` text,
	`pix_mandato_cancelado_em` integer,
	`cobranca_no_cartao` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `pagamentos_do_checkout_posicao_uq` ON `pagamentos_do_checkout` (`conta_id`,`posicao`) WHERE `estado` <> 'descartada';
CREATE UNIQUE INDEX `pagamentos_do_checkout_pago_uq` ON `pagamentos_do_checkout` (`conta_id`) WHERE `estado` = 'paga';
CREATE INDEX `pagamentos_do_checkout_mandato_idx` ON `pagamentos_do_checkout` (`conta_id`,`posicao`) WHERE `pix_id_no_provedor` is not null and `pix_mandato_cancelado_em` is null;

-- Listas salvas da base (RF9, E3.1): filtros com nome, por conta.
CREATE TABLE `listas_salvas` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`nome` text NOT NULL,
	`filtros` text NOT NULL,
	`criada_em` integer NOT NULL,
	`atualizada_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `listas_salvas_conta_idx` ON `listas_salvas` (`conta_id`,`atualizada_em`);

-- Aceite do número principal por agente (RF16, E4.2): agente, usuário e texto mostrado no aceite.
-- O índice único dos aceites da conta passa a valer só sem agente (troca de índice, sem tocar em
-- linha: todas as de hoje têm `vendedor_id` nulo, e o `insert ... on conflict do nothing` da versão
-- anterior do app continua igual); o aceite por agente ganha o próprio índice.
ALTER TABLE `aceites` ADD `vendedor_id` text REFERENCES vendedores(id) ON DELETE cascade;
ALTER TABLE `aceites` ADD `usuario_id` text REFERENCES usuarios_da_conta(id) ON DELETE set null;
ALTER TABLE `aceites` ADD `texto` text;
DROP INDEX `aceites_conta_tipo_versao_uq`;
CREATE UNIQUE INDEX `aceites_conta_tipo_versao_uq` ON `aceites` (`conta_id`,`tipo`,`versao`) WHERE `vendedor_id` is null;
CREATE UNIQUE INDEX `aceites_agente_tipo_versao_uq` ON `aceites` (`conta_id`,`vendedor_id`,`tipo`,`versao`) WHERE `vendedor_id` is not null;
