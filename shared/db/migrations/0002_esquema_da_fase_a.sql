-- Esquema da fase A (M0.3, PRD seção 9): todas as tabelas e colunas que os épicos E1 a E11 usam,
-- para que rodem em paralelo sem disputar migrations. Só expand: tabelas novas e colunas anuláveis
-- ou com padrão. Espelha `shared/db/esquema.ts`; os valores fechados ficam em
-- `shared/db/contratos-da-fase-a.ts` (dublê até a M0.4). Sem `check` no banco.
-- Horários em milissegundos desde 1970 (UTC); dinheiro em centavos; telefones só com dígitos e DDI.

-- Tabelas herdadas: colunas novas ----------------------------------------------------------------

-- RF1: CNPJ da conta (obrigatório na conta nova, conferido no código) e único entre as contas.
ALTER TABLE `contas` ADD `cnpj` text;
ALTER TABLE `contas` ADD `razao_social` text;
ALTER TABLE `contas` ADD `site` text;
CREATE UNIQUE INDEX `contas_cnpj_uq` ON `contas` (`cnpj`) WHERE `cnpj` is not null;

-- Agente (a partir de `vendedores`): aceite do número principal (RF16) e liberação da aprovação (RF29).
ALTER TABLE `vendedores` ADD `numero_principal_aceito_em` integer;
ALTER TABLE `vendedores` ADD `aprovacao_liberada_em` integer;

-- Perfil do agente: identidade (RF18), setor, playbook e ICP (RF4, RF5), qualificação (RF27) e
-- temas proibidos (RF28).
ALTER TABLE `perfis_dos_vendedores` ADD `identidade` text;
ALTER TABLE `perfis_dos_vendedores` ADD `setor` text;
ALTER TABLE `perfis_dos_vendedores` ADD `playbook` text;
ALTER TABLE `perfis_dos_vendedores` ADD `icp` text;
ALTER TABLE `perfis_dos_vendedores` ADD `icp_aprovado_em` integer;
ALTER TABLE `perfis_dos_vendedores` ADD `perguntas_de_qualificacao` text DEFAULT '[]' NOT NULL;
ALTER TABLE `perfis_dos_vendedores` ADD `temas_proibidos` text DEFAULT '[]' NOT NULL;

-- Leads: e-mail, origem do dado (RF59), decisor (RF10), contador (RF11) e validação (RF12).
ALTER TABLE `leads` ADD `email` text;
ALTER TABLE `leads` ADD `origens_do_dado` text;
ALTER TABLE `leads` ADD `decisor_nome` text;
ALTER TABLE `leads` ADD `decisor_qualificacao` text;
ALTER TABLE `leads` ADD `contador_marcado_em` integer;
ALTER TABLE `leads` ADD `validacao` text DEFAULT 'pendente' NOT NULL;
ALTER TABLE `leads` ADD `validado_em` integer;

-- Clientes atuais importados para não abordar (RF13), na mesma tabela das empresas ocultas.
ALTER TABLE `empresas_ocultas` ADD `cnpj` text;
ALTER TABLE `empresas_ocultas` ADD `motivo` text DEFAULT 'excluida' NOT NULL;
CREATE UNIQUE INDEX `empresas_ocultas_conta_cnpj_uq` ON `empresas_ocultas` (`conta_id`,`cnpj`);

-- Pacotes extras de +500 empresas abordadas (RF50).
ALTER TABLE `assinaturas` ADD `pacotes_de_empresas_extras` integer DEFAULT 0 NOT NULL;

-- Tabelas novas ----------------------------------------------------------------------------------

CREATE TABLE `usuarios_da_conta` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`usuario_id` text,
	`papel` text NOT NULL,
	`nome` text,
	`email` text NOT NULL,
	`whatsapp` text,
	`estado` text DEFAULT 'convidado' NOT NULL,
	`convite_hash` text,
	`convidado_em` integer,
	`aceito_em` integer,
	`removido_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`usuario_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE UNIQUE INDEX `usuarios_da_conta_email_uq` ON `usuarios_da_conta` (`conta_id`,`email`) WHERE `removido_em` is null;
CREATE UNIQUE INDEX `usuarios_da_conta_usuario_uq` ON `usuarios_da_conta` (`usuario_id`) WHERE `usuario_id` is not null and `removido_em` is null;
CREATE UNIQUE INDEX `usuarios_da_conta_convite_uq` ON `usuarios_da_conta` (`convite_hash`);
CREATE INDEX `usuarios_da_conta_papel_idx` ON `usuarios_da_conta` (`conta_id`,`papel`,`estado`);

CREATE TABLE `passos_da_cadencia` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`ordem` integer NOT NULL,
	`canal` text DEFAULT 'whatsapp' NOT NULL,
	`tipo` text NOT NULL,
	`espera_dias` integer DEFAULT 0 NOT NULL,
	`texto` text,
	`ativo` integer DEFAULT true NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `passos_da_cadencia_ordem_uq` ON `passos_da_cadencia` (`vendedor_id`,`ordem`);

CREATE TABLE `agendas_conectadas` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`responsavel_id` text NOT NULL,
	`provedor` text DEFAULT 'google' NOT NULL,
	`email` text,
	`calendario_id` text,
	`token_cifrado` text NOT NULL,
	`escopos` text,
	`estado` text DEFAULT 'conectada' NOT NULL,
	`conectada_em` integer NOT NULL,
	`expirada_em` integer,
	`removida_em` integer,
	`erro` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`responsavel_id`) REFERENCES `usuarios_da_conta`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `agendas_conectadas_viva_uq` ON `agendas_conectadas` (`responsavel_id`,`provedor`) WHERE `removida_em` is null;
CREATE INDEX `agendas_conectadas_conta_idx` ON `agendas_conectadas` (`conta_id`,`estado`);

CREATE TABLE `desfechos` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`tipo` text DEFAULT 'reuniao' NOT NULL,
	`vendedor_id` text NOT NULL,
	`lead_id` text,
	`conversa_id` text,
	`responsavel_id` text,
	`agenda_id` text,
	`estado` text DEFAULT 'marcado' NOT NULL,
	`inicio_em` integer,
	`fim_em` integer,
	`local` text,
	`evento_externo_id` text,
	`remarcado_de` text,
	`ficha_enviada_em` integer,
	`confirmado_em` integer,
	`lembrete_24h_em` integer,
	`lembrete_1h_em` integer,
	`tentativas_de_no_show` integer DEFAULT 0 NOT NULL,
	`resultado` text,
	`motivo_da_reuniao_ruim` text,
	`motivo_da_perda` text,
	`resultado_em` integer,
	`resultado_por` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`responsavel_id`) REFERENCES `usuarios_da_conta`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`agenda_id`) REFERENCES `agendas_conectadas`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`remarcado_de`) REFERENCES `desfechos`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`resultado_por`) REFERENCES `usuarios_da_conta`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE INDEX `desfechos_responsavel_idx` ON `desfechos` (`conta_id`,`responsavel_id`,`inicio_em`);
CREATE INDEX `desfechos_conta_estado_idx` ON `desfechos` (`conta_id`,`estado`,`inicio_em`);
CREATE INDEX `desfechos_estado_inicio_idx` ON `desfechos` (`estado`,`inicio_em`);
CREATE INDEX `desfechos_conversa_idx` ON `desfechos` (`conversa_id`);
CREATE UNIQUE INDEX `desfechos_conversa_aberto_uq` ON `desfechos` (`conversa_id`) WHERE `conversa_id` is not null and `estado` in ('marcado', 'confirmado', 'remarcado', 'sem_responsavel');
CREATE UNIQUE INDEX `desfechos_evento_externo_uq` ON `desfechos` (`conta_id`,`evento_externo_id`) WHERE `evento_externo_id` is not null;

CREATE TABLE `regras_da_roleta` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`responsavel_id` text NOT NULL,
	`ativa` integer DEFAULT true NOT NULL,
	`regioes` text DEFAULT '[]' NOT NULL,
	`segmentos` text DEFAULT '[]' NOT NULL,
	`ultimo_desfecho_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`responsavel_id`) REFERENCES `usuarios_da_conta`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `regras_da_roleta_responsavel_uq` ON `regras_da_roleta` (`responsavel_id`);

CREATE TABLE `fila_de_aprovacao` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`conversa_id` text NOT NULL,
	`texto_proposto` text NOT NULL,
	`texto_final` text,
	`estado` text DEFAULT 'pendente' NOT NULL,
	`decidida_por` text,
	`decidida_em` integer,
	`avisos` integer DEFAULT 0 NOT NULL,
	`ultimo_aviso_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decidida_por`) REFERENCES `usuarios_da_conta`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE INDEX `fila_de_aprovacao_conta_idx` ON `fila_de_aprovacao` (`conta_id`,`estado`,`criado_em`);
CREATE INDEX `fila_de_aprovacao_agente_idx` ON `fila_de_aprovacao` (`vendedor_id`,`estado`);
CREATE INDEX `fila_de_aprovacao_aviso_idx` ON `fila_de_aprovacao` (`estado`,`ultimo_aviso_em`);
CREATE INDEX `fila_de_aprovacao_conversa_idx` ON `fila_de_aprovacao` (`conversa_id`);
CREATE UNIQUE INDEX `fila_de_aprovacao_pendente_uq` ON `fila_de_aprovacao` (`conversa_id`) WHERE `estado` = 'pendente';

CREATE TABLE `simulacoes` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`cnpj` text,
	`nome_da_empresa` text NOT NULL,
	`falas` text NOT NULL,
	`variacao` integer DEFAULT 1 NOT NULL,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `simulacoes_conta_idx` ON `simulacoes` (`conta_id`,`criado_em`);

CREATE TABLE `garantias` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`assinatura_id` text,
	`pagamento_id` text,
	`inicio_em` integer NOT NULL,
	`fim_em` integer NOT NULL,
	`pedir_ate` integer NOT NULL,
	`condicoes` text,
	`reunioes_boas` integer DEFAULT 0 NOT NULL,
	`estado` text DEFAULT 'em_andamento' NOT NULL,
	`pedida_em` integer,
	`devolvida_em` integer,
	`valor_devolvido_centavos` integer,
	`devolvida_por` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assinatura_id`) REFERENCES `assinaturas`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`pagamento_id`) REFERENCES `pagamentos`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`devolvida_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE UNIQUE INDEX `garantias_conta_uq` ON `garantias` (`conta_id`);
CREATE INDEX `garantias_estado_idx` ON `garantias` (`estado`,`fim_em`);

CREATE TABLE `webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`url` text NOT NULL,
	`segredo_cifrado` text NOT NULL,
	`eventos` text DEFAULT '[]' NOT NULL,
	`ativo` integer DEFAULT true NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `webhooks_conta_idx` ON `webhooks` (`conta_id`);

CREATE TABLE `entregas_de_webhook` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`webhook_id` text NOT NULL,
	`evento` text NOT NULL,
	`chave` text NOT NULL,
	`corpo` text NOT NULL,
	`estado` text DEFAULT 'pendente' NOT NULL,
	`tentativas` integer DEFAULT 0 NOT NULL,
	`proxima_tentativa_em` integer,
	`ultimo_status` integer,
	`erro` text,
	`entregue_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `entregas_de_webhook_chave_uq` ON `entregas_de_webhook` (`webhook_id`,`chave`);
CREATE INDEX `entregas_de_webhook_vez_idx` ON `entregas_de_webhook` (`estado`,`proxima_tentativa_em`);
CREATE INDEX `entregas_de_webhook_conta_idx` ON `entregas_de_webhook` (`conta_id`,`criado_em`);

CREATE TABLE `entradas_inbound` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`canal` text DEFAULT 'whatsapp' NOT NULL,
	`conversa_id` text,
	`lead_id` text,
	`telefone` text,
	`estado` text DEFAULT 'recebida' NOT NULL,
	`recebida_em` integer NOT NULL,
	`respondida_em` integer,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE INDEX `entradas_inbound_conta_idx` ON `entradas_inbound` (`conta_id`,`recebida_em`);
CREATE INDEX `entradas_inbound_conversa_idx` ON `entradas_inbound` (`conversa_id`);

CREATE TABLE `pedidos_de_remocao` (
	`id` text PRIMARY KEY NOT NULL,
	`protocolo` text NOT NULL,
	`telefone` text,
	`cnpj` text,
	`email` text,
	`estado` text DEFAULT 'recebido' NOT NULL,
	`recebido_em` integer NOT NULL,
	`confirmado_em` integer
);

CREATE UNIQUE INDEX `pedidos_de_remocao_protocolo_uq` ON `pedidos_de_remocao` (`protocolo`);
CREATE INDEX `pedidos_de_remocao_estado_idx` ON `pedidos_de_remocao` (`estado`,`recebido_em`);

CREATE TABLE `uso_por_ip` (
	`ip_hmac` text NOT NULL,
	`dia` text NOT NULL,
	`item` text NOT NULL,
	`quantidade` integer DEFAULT 0 NOT NULL,
	`atualizado_em` integer NOT NULL,
	PRIMARY KEY(`ip_hmac`, `dia`, `item`)
);

CREATE INDEX `uso_por_ip_dia_idx` ON `uso_por_ip` (`dia`);

-- Conversa: responsável (RF2, RF39) e qualificação (RF27, RF42). Depois de `usuarios_da_conta`.
ALTER TABLE `conversas` ADD `responsavel_id` text REFERENCES `usuarios_da_conta`(`id`) ON UPDATE no action ON DELETE set null;
ALTER TABLE `conversas` ADD `qualificado_em` integer;
ALTER TABLE `conversas` ADD `qualificacao` text;
CREATE INDEX `conversas_responsavel_idx` ON `conversas` (`conta_id`,`responsavel_id`,`ultima_mensagem_em`);

-- Toda conta que já existe ganha o gestor que a criou, com o mesmo id da conta (`gestorPrincipalDa`).
INSERT INTO `usuarios_da_conta` (`id`, `conta_id`, `usuario_id`, `papel`, `nome`, `email`, `estado`, `aceito_em`, `criado_em`, `atualizado_em`)
SELECT c.`id`, c.`id`, c.`id`, 'gestor', u.`name`, lower(u.`email`), 'ativo', c.`criado_em`, c.`criado_em`, c.`atualizado_em`
FROM `contas` c JOIN `user` u ON u.`id` = c.`id`
WHERE true
ON CONFLICT DO NOTHING;
