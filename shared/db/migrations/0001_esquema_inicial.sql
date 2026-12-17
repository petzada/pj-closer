-- Esquema inicial do PJ Closer, consolidado a partir das 78 migrations do projeto de origem
-- (base: commit 36d961b9f516a711f0fc366db7ffd373beb81970), sem as tabelas e colunas de sites,
-- parceiros, indicação, promoções e medição de anúncios (M0.1). Espelha `shared/db/esquema.ts`; o teste
-- `shared/db/esquema.test.ts` confere que os dois batem. Daqui para a frente, só migrations novas
-- (0002 em diante), sempre expand/contract.
-- Horários em milissegundos desde 1970 (UTC); dinheiro em centavos; telefones só com dígitos e DDI.

CREATE TABLE "user" (
  "id" text not null primary key,
  "name" text not null,
  "email" text not null unique,
  "emailVerified" integer not null,
  "image" text,
  "createdAt" date not null,
  "updatedAt" date not null
);

CREATE TABLE "session" (
  "id" text not null primary key,
  "expiresAt" date not null,
  "token" text not null unique,
  "createdAt" date not null,
  "updatedAt" date not null,
  "ipAddress" text,
  "userAgent" text,
  "userId" text not null references "user" ("id") on delete cascade
);

CREATE TABLE "account" (
  "id" text not null primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" text not null references "user" ("id") on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" date,
  "refreshTokenExpiresAt" date,
  "scope" text,
  "password" text,
  "createdAt" date not null,
  "updatedAt" date not null
);

CREATE TABLE "verification" (
  "id" text not null primary key,
  "identifier" text not null,
  "value" text not null,
  "expiresAt" date not null,
  "createdAt" date not null,
  "updatedAt" date not null
);

CREATE INDEX "session_userId_idx" on "session" ("userId");

CREATE INDEX "account_userId_idx" on "account" ("userId");

CREATE INDEX "verification_identifier_idx" on "verification" ("identifier");

CREATE TABLE `contas` (
  `id` text PRIMARY KEY NOT NULL,
  `papel` text DEFAULT 'cliente' NOT NULL,
  `whatsapp_pessoal` text,
  `onboarding_etapa` text DEFAULT 'aceite' NOT NULL,
  `onboarding_concluido_em` integer,
  `cancelada_em` integer,
  `apagar_em` integer,
  `criado_em` integer NOT NULL,
  `atualizado_em` integer NOT NULL, `redacoes_dia` text, `redacoes_no_dia` integer DEFAULT 0 NOT NULL, `origem` text, `ofertas_recusadas_em` integer, `teste` integer DEFAULT 0 NOT NULL, `trial_ate` integer, `ultimo_acesso_em` integer, `exclusao_pedida_em` integer,
  FOREIGN KEY (`id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE TABLE `aceites` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `tipo` text NOT NULL,
  `versao` text NOT NULL,
  `aceito_em` integer NOT NULL,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `aceites_conta_tipo_versao_uq` ON `aceites` (`conta_id`,`tipo`,`versao`);

CREATE TABLE `verificacoes_de_whatsapp` (
  `telefone` text PRIMARY KEY NOT NULL,
  `tem_whatsapp` integer NOT NULL,
  `jid` text,
  `verificado_em` integer NOT NULL
);

CREATE TABLE `bloqueios` (
  `telefone` text PRIMARY KEY NOT NULL,
  `motivo` text NOT NULL,
  `origem_conta` text,
  `criado_em` integer NOT NULL
);

CREATE TABLE `reservas` (
  `telefone` text PRIMARY KEY NOT NULL,
  `reservada_por` text NOT NULL,
  `estado` text DEFAULT 'ativa' NOT NULL,
  `reservada_em` integer NOT NULL,
  `expira_em` integer,
  FOREIGN KEY (`reservada_por`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `reservas_reservada_por_idx` ON `reservas` (`reservada_por`);

CREATE INDEX `reservas_expira_idx` ON `reservas` (`expira_em`);

CREATE TABLE `buscas` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `nicho` text NOT NULL,
  `cidade` text NOT NULL,
  `sem_site` integer DEFAULT 1 NOT NULL,
  `resultados_brutos` integer DEFAULT 0 NOT NULL,
  `resultados_aproveitaveis` integer DEFAULT 0 NOT NULL,
  `numeros_verificados` integer DEFAULT 0 NOT NULL,
  `criado_em` integer NOT NULL, `chamadas_ao_maps` integer DEFAULT 1 NOT NULL, `resultados_sem_site` integer DEFAULT 0 NOT NULL, `resultados_so_rede_social` integer DEFAULT 0 NOT NULL, `verificacao` text DEFAULT 'ok' NOT NULL, fonte TEXT NOT NULL DEFAULT 'google', filtros TEXT,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `buscas_conta_criado_idx` ON `buscas` (`conta_id`,`criado_em`);

CREATE TABLE `leads` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `busca_id` text,
  `lugar_id` text NOT NULL,
  `nome` text NOT NULL,
  `telefone` text NOT NULL,
  `categoria` text,
  `cidade` text,
  `tem_site` integer DEFAULT 0 NOT NULL,
  `avaliacoes` integer DEFAULT 0 NOT NULL,
  `prioridade` integer DEFAULT 0 NOT NULL,
  `abordado_em` integer,
  `criado_em` integer NOT NULL, `classificacao_de_site` text DEFAULT 'sem_site' NOT NULL, `whatsapp` text DEFAULT 'confirmado' NOT NULL, `origem_do_telefone` text DEFAULT 'google' NOT NULL, `telefone_do_google` text, origem TEXT NOT NULL DEFAULT 'google', cnpj TEXT, aberta_em INTEGER, porte TEXT, primeiro_nome_titular TEXT, `vendedor_id` text REFERENCES `vendedores`(`id`), `endereco` text, `bairro` text, `horario` text, `nota` real, `nome_na_conversa` text, `genero_do_nome` text, `nicho_da_busca` text, `nome_editado_em` integer, `triagem` text DEFAULT 'sem_triagem' NOT NULL, `motivo_da_triagem` text, `site_url` text, `maps_url` text, `observacao_da_planilha` text, `triagem_tentada_em` integer, `triagem_tentativas` integer DEFAULT 0 NOT NULL,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`busca_id`) REFERENCES `buscas`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE UNIQUE INDEX `leads_conta_telefone_uq` ON `leads` (`conta_id`,`telefone`);

CREATE INDEX `leads_conta_lugar_idx` ON `leads` (`conta_id`,`lugar_id`);

CREATE INDEX `leads_expurgo_idx` ON `leads` (`abordado_em`,`criado_em`);

CREATE TABLE `mensagens` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `conversa_id` text NOT NULL,
  `autor` text NOT NULL,
  `tipo` text DEFAULT 'texto' NOT NULL,
  `estado` text NOT NULL,
  `texto` text,
  `transcricao` text,
  `midia` text,
  `id_provedor` text,
  `iniciada_pelo_bot` integer DEFAULT 0 NOT NULL,
  `erro` text,
  `horario_provedor` integer,
  `criado_em` integer NOT NULL, `recebida_pelo_vendedor_id` text,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `mensagens_conta_id_provedor_uq` ON `mensagens` (`conta_id`,`id_provedor`);

CREATE INDEX `mensagens_conversa_idx` ON `mensagens` (`conversa_id`,`criado_em`);

CREATE INDEX `mensagens_iniciadas_idx` ON `mensagens` (`conta_id`,`iniciada_pelo_bot`,`criado_em`);

CREATE TABLE `passagens` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `conversa_id` text NOT NULL,
  `motivo` text NOT NULL,
  `resumo` text NOT NULL,
  `estado` text DEFAULT 'aberta' NOT NULL,
  `avisado_em` integer,
  `lead_avisado_em` integer,
  `lembrete_2h_em` integer,
  `lembrete_dia_seguinte_em` integer,
  `assumida_em` integer,
  `devolvida_em` integer,
  `criado_em` integer NOT NULL,
  `atualizado_em` integer NOT NULL, `resumo_do_lead` text,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `passagens_conta_estado_idx` ON `passagens` (`conta_id`,`estado`);

CREATE INDEX `passagens_conversa_idx` ON `passagens` (`conversa_id`);

CREATE INDEX `passagens_abertas_idx` ON `passagens` (`estado`,`criado_em`);

CREATE TABLE `assinaturas` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `estado` text NOT NULL,
  `meio` text NOT NULL,
  `provedor` text,
  `preco_centavos` integer NOT NULL,
  `fundador` integer DEFAULT 0 NOT NULL,
  `id_do_cliente_no_provedor` text,
  `id_no_provedor` text,
  `iniciada_em` integer,
  `periodo_ate` integer,
  `proxima_cobranca_em` integer,
  `nova_tentativa_em` integer,
  `vencida_em` integer,
  `cancelada_em` integer,
  `encerrada_em` integer,
  `criado_em` integer NOT NULL,
  `atualizado_em` integer NOT NULL, `ciclo` text DEFAULT 'mensal' NOT NULL, `plano` text DEFAULT 'essencial' NOT NULL, `descida_do_plano_em` integer, `preco_antes_do_completo_centavos` integer, `completo_de_cortesia_em` integer,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `assinaturas_conta_uq` ON `assinaturas` (`conta_id`);

CREATE INDEX `assinaturas_estado_idx` ON `assinaturas` (`estado`,`periodo_ate`);

CREATE INDEX `assinaturas_cobranca_idx` ON `assinaturas` (`proxima_cobranca_em`);

CREATE TABLE `pagamentos` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `assinatura_id` text NOT NULL,
  `provedor` text NOT NULL,
  `meio` text NOT NULL,
  `id_no_provedor` text,
  `valor_centavos` integer NOT NULL,
  `estado` text DEFAULT 'pendente' NOT NULL,
  `tentativa` integer DEFAULT 1 NOT NULL,
  `periodo_de` integer,
  `periodo_ate` integer,
  `pago_em` integer,
  `falhou_em` integer,
  `reembolsado_em` integer,
  `erro` text,
  `criado_em` integer NOT NULL,
  `atualizado_em` integer NOT NULL, `ciclo` text DEFAULT 'mensal' NOT NULL, `parcelas` integer DEFAULT 1 NOT NULL, `plano` text, `tipo` text DEFAULT 'mensalidade' NOT NULL,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`assinatura_id`) REFERENCES `assinaturas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `pagamentos_provedor_id_uq` ON `pagamentos` (`provedor`,`id_no_provedor`);

CREATE INDEX `pagamentos_conta_idx` ON `pagamentos` (`conta_id`,`criado_em`);

CREATE INDEX `pagamentos_assinatura_idx` ON `pagamentos` (`assinatura_id`);

CREATE TABLE `avisos_recebidos` (
  `id` text PRIMARY KEY NOT NULL,
  `provedor` text NOT NULL,
  `id_no_provedor` text NOT NULL,
  `instancia` text,
  `tipo` text,
  `corpo` text NOT NULL,
  `estado` text DEFAULT 'recebido' NOT NULL,
  `tentativas` integer DEFAULT 0 NOT NULL,
  `erro` text,
  `recebido_em` integer NOT NULL,
  `processado_em` integer
);

CREATE UNIQUE INDEX `avisos_recebidos_provedor_id_uq` ON `avisos_recebidos` (`provedor`,`id_no_provedor`);

CREATE INDEX `avisos_recebidos_estado_idx` ON `avisos_recebidos` (`estado`,`recebido_em`);

CREATE TABLE `rotinas` (
  `modulo` text PRIMARY KEY NOT NULL,
  `ultima_execucao_em` integer NOT NULL,
  `duracao_ms` integer NOT NULL,
  `ultimo_erro` text,
  `ultimo_erro_em` integer
);

CREATE INDEX `leads_conta_whatsapp_idx` ON `leads` (`conta_id`,`whatsapp`,`criado_em`);

CREATE TABLE `acoes_administrativas` (
  `id` text PRIMARY KEY NOT NULL,
  `tipo` text NOT NULL,
  `conta_alvo` text,
  `telefone` text,
  `detalhe` text,
  `autor` text NOT NULL,
  `criado_em` integer NOT NULL
);

CREATE INDEX `acoes_administrativas_criado_idx` ON `acoes_administrativas` (`criado_em`);

CREATE TABLE `emails` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `tipo` text NOT NULL,
  `chave` text NOT NULL,
  `dados` text,
  `estado` text DEFAULT 'pendente' NOT NULL,
  `tentativas` integer DEFAULT 0 NOT NULL,
  `enviar_a_partir_de` integer NOT NULL,
  `id_no_provedor` text,
  `erro` text,
  `enviado_em` integer,
  `criado_em` integer NOT NULL,
  `atualizado_em` integer NOT NULL, `entrega` text, `entrega_em` integer, `aberto_em` integer, `clicado_em` integer,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `emails_conta_chave_uq` ON `emails` (`conta_id`,`chave`);

CREATE INDEX `emails_estado_idx` ON `emails` (`estado`,`enviar_a_partir_de`);

CREATE TABLE `alertas_da_plataforma` (
  `chave` text PRIMARY KEY NOT NULL,
  `criado_em` integer NOT NULL,
  `enviado_em` integer
);

CREATE TABLE `ofertas_de_recuperacao` (
  `id` text PRIMARY KEY NOT NULL,
  `conta_id` text NOT NULL,
  `numero` integer NOT NULL,
  `percentual` integer NOT NULL,
  `token` text NOT NULL,
  `valida_ate` integer NOT NULL,
  `paga_em` integer,
  `criado_em` integer NOT NULL,
  `atualizado_em` integer NOT NULL,
  FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `ofertas_de_recuperacao_conta_numero_uq` ON `ofertas_de_recuperacao` (`conta_id`,`numero`);

CREATE INDEX `ofertas_de_recuperacao_prazo_idx` ON `ofertas_de_recuperacao` (`numero`,`valida_ate`);

CREATE TABLE `avisos_ao_fundador` (
  `chave` text PRIMARY KEY NOT NULL,
  `texto` text NOT NULL,
  `tentativas` integer DEFAULT 0 NOT NULL,
  `erro` text,
  `enviado_em` integer,
  `criado_em` integer NOT NULL
);

CREATE INDEX `avisos_ao_fundador_pendentes_idx` ON `avisos_ao_fundador` (`enviado_em`,`criado_em`);

CREATE TABLE `configuracoes` (
  `chave` text PRIMARY KEY NOT NULL,
  `valor` text NOT NULL,
  `atualizado_em` integer NOT NULL
);

CREATE TABLE `passos_do_pagamento` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`passo` text NOT NULL,
	`vezes` integer DEFAULT 1 NOT NULL,
	`detalhe` text,
	`primeira_em` integer NOT NULL,
	`ultima_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `passos_do_pagamento_conta_passo_uq` ON `passos_do_pagamento` (`conta_id`,`passo`);

CREATE INDEX `passos_do_pagamento_passo_idx` ON `passos_do_pagamento` (`passo`,`primeira_em`);

CREATE TABLE `motivos_de_saida` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`origem` text NOT NULL,
	`motivo` text NOT NULL,
	`comentario` text,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `motivos_de_saida_conta_idx` ON `motivos_de_saida` (`conta_id`);

CREATE INDEX `motivos_de_saida_criado_idx` ON `motivos_de_saida` (`criado_em`);

CREATE INDEX `emails_id_no_provedor_idx` ON `emails` (`id_no_provedor`);

CREATE TABLE `uso_por_mes` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`mes` text NOT NULL,
	`item` text NOT NULL,
	`chamadas` integer DEFAULT 0 NOT NULL,
	`tokens_entrada` integer DEFAULT 0 NOT NULL,
	`tokens_em_cache` integer DEFAULT 0 NOT NULL,
	`tokens_saida` integer DEFAULT 0 NOT NULL,
	`quantidade` integer DEFAULT 0 NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `uso_por_mes_conta_mes_item_uq` ON `uso_por_mes` (`conta_id`,`mes`,`item`);

CREATE INDEX `uso_por_mes_mes_idx` ON `uso_por_mes` (`mes`);

CREATE TABLE `conversas_de_suporte` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`estado` text DEFAULT 'com_atendente' NOT NULL,
	`pagina` text,
	`caso` text,
	`motivo_do_caso` text,
	`pergunta_do_caso` text,
	`caso_aberto_em` integer,
	`caso_enviado_em` integer,
	`caso_tentativas` integer DEFAULT 0 NOT NULL,
	`caso_erro` text,
	`caso_canal` text,
	`caso_mensagem` text,
	`respondido_pelo_fundador_em` integer,
	`motivo_do_fim` text,
	`encerrada_em` integer,
	`nota` integer,
	`resolvido` integer,
	`comentario` text,
	`avaliada_em` integer,
	`ultima_mensagem_em` integer NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL, `caso_tarefas` text, `caso_reconfirmacao_em` integer, `lida_pelo_fundador_em` integer, `fundador_no_controle_desde` integer, `esperando_fundador_desde` integer, `ultimo_aviso_ao_fundador_em` integer, `avisos_ao_fundador_na_espera` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `conversas_de_suporte_aberta_uq` ON `conversas_de_suporte` (`conta_id`) WHERE "conversas_de_suporte"."estado" <> 'encerrada';

CREATE UNIQUE INDEX `conversas_de_suporte_caso_uq` ON `conversas_de_suporte` (`caso`);

CREATE INDEX `conversas_de_suporte_conta_idx` ON `conversas_de_suporte` (`conta_id`,`criado_em`);

CREATE INDEX `conversas_de_suporte_estado_idx` ON `conversas_de_suporte` (`estado`,`ultima_mensagem_em`);

CREATE TABLE `mensagens_de_suporte` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`conversa_id` text NOT NULL,
	`autor` text NOT NULL,
	`texto` text NOT NULL,
	`repassada_em` integer,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversa_id`) REFERENCES `conversas_de_suporte`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `mensagens_de_suporte_conversa_idx` ON `mensagens_de_suporte` (`conversa_id`,`criado_em`);

CREATE INDEX `mensagens_de_suporte_limite_idx` ON `mensagens_de_suporte` (`conta_id`,`autor`,`criado_em`);

CREATE TABLE `ofertas_de_permanencia` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`assinatura_id` text NOT NULL,
	`percentual` integer NOT NULL,
	`preco_base_centavos` integer NOT NULL,
	`aceita_em` integer,
	`recusada_em` integer,
	`valida_ate` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assinatura_id`) REFERENCES `assinaturas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `ofertas_de_permanencia_conta_uq` ON `ofertas_de_permanencia` (`conta_id`);

CREATE TABLE `descontos_de_permanencia` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`oferta_id` text NOT NULL,
	`ordem` integer NOT NULL,
	`valor_centavos` integer NOT NULL,
	`estado` text NOT NULL,
	`pagamento_id` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL, `adicional_id` text REFERENCES `adicionais`(`id`) ON DELETE cascade,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`oferta_id`) REFERENCES `ofertas_de_permanencia`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pagamento_id`) REFERENCES `pagamentos`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE INDEX `descontos_de_permanencia_conta_idx` ON `descontos_de_permanencia` (`conta_id`,`estado`);

CREATE INDEX `descontos_de_permanencia_estado_idx` ON `descontos_de_permanencia` (`estado`,`atualizado_em`);

CREATE TABLE `devolucoes_de_pix` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`origem` text NOT NULL,
	`referencia` text NOT NULL,
	`valor_centavos` integer,
	`pagamento_id` text,
	`estado` text NOT NULL,
	`forma` text,
	`devolvida_em` integer,
	`devolvida_por` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pagamento_id`) REFERENCES `pagamentos`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE UNIQUE INDEX `devolucoes_de_pix_origem_uq` ON `devolucoes_de_pix` (`origem`,`referencia`);

CREATE INDEX `devolucoes_de_pix_estado_idx` ON `devolucoes_de_pix` (`estado`,`criado_em`);

CREATE INDEX `devolucoes_de_pix_pagamento_idx` ON `devolucoes_de_pix` (`pagamento_id`);

CREATE INDEX `leads_conta_cnpj_idx` ON `leads` (`conta_id`,`cnpj`);

CREATE INDEX `buscas_conta_fonte_criado_idx` ON `buscas` (`conta_id`,`fonte`,`criado_em`);

CREATE TABLE `empresas_vistas` (
	`conta_id` text NOT NULL,
	`cnpj` text NOT NULL,
	`criado_em` integer NOT NULL,
	PRIMARY KEY(`conta_id`, `cnpj`),
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `empresas_vistas_criado_idx` ON `empresas_vistas` (`criado_em`);

CREATE TABLE `cnpjs_suprimidos` (
	`cnpj` text PRIMARY KEY NOT NULL,
	`motivo` text NOT NULL,
	`criado_em` integer NOT NULL
);

CREATE TABLE `sugestoes_de_atividades` (
	`nicho` text PRIMARY KEY NOT NULL,
	`cnaes` text NOT NULL,
	`criado_em` integer NOT NULL
);

CREATE TABLE `vendedores` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`papel` text NOT NULL,
	`nome` text NOT NULL,
	`janela_dias` text DEFAULT '[1,2,3,4,5]' NOT NULL,
	`janela_inicio_minutos` integer DEFAULT 540 NOT NULL,
	`janela_fim_minutos` integer DEFAULT 1080 NOT NULL,
	`contato_confirmado_em` integer,
	`comemoracao_vista_em` integer,
	`oferta_aceita_em` integer,
	`estado` text DEFAULT 'ativo' NOT NULL,
	`encerrado_em` integer,
	`apagado_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `vendedores_conta_idx` ON `vendedores` (`conta_id`,`papel`);

CREATE UNIQUE INDEX `vendedores_principal_uq` ON `vendedores` (`conta_id`) WHERE `papel` = 'principal';

CREATE TABLE `perfis_dos_vendedores` (
	`vendedor_id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`nome_de_apresentacao` text,
	`respostas` text DEFAULT '{}' NOT NULL,
	`texto` text,
	`estilos` text DEFAULT '[]' NOT NULL,
	`preco_a_partir_de_centavos` integer,
	`portfolio_url` text,
	`revisado_em` integer,
	`trilha` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL, `como_eu_falo` text, `garantia` text, `condicoes` text, `material_para_enviar` text, `perguntas_frequentes` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `perfis_dos_vendedores_conta_idx` ON `perfis_dos_vendedores` (`conta_id`);

CREATE TABLE `estados_de_envio_dos_vendedores` (
	`vendedor_id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`proximo_envio_em` integer,
	`fase_da_rampa` integer DEFAULT 1 NOT NULL,
	`limite_por_saude` integer DEFAULT 30 NOT NULL,
	`dias_seguidos` integer DEFAULT 0 NOT NULL,
	`ultima_avaliacao_em` integer,
	`abordagens_recentes` text,
	`fase_desde` integer,
	`limite_reduzido` integer,
	`iniciadas_no_dia` integer DEFAULT 0 NOT NULL,
	`dia_da_contagem` text,
	`pausado` integer DEFAULT false NOT NULL,
	`motivo_da_pausa` text,
	`pausado_em` integer,
	`ultimo_envio_em` integer,
	`atualizado_em` integer NOT NULL, `ritmo_de_envio` text DEFAULT 'automatico' NOT NULL, `aviso_de_fila_em` integer, `motivo_do_aviso_de_fila` text,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `estados_de_envio_dos_vendedores_vencidos_idx` ON `estados_de_envio_dos_vendedores` (`pausado`,`proximo_envio_em`);

CREATE INDEX `estados_de_envio_dos_vendedores_conta_idx` ON `estados_de_envio_dos_vendedores` (`conta_id`);

CREATE TABLE `adicionais` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`origem` text NOT NULL,
	`estado` text DEFAULT 'pendente' NOT NULL,
	`cancelado_em` integer,
	`meio` text,
	`provedor` text,
	`preco_centavos` integer NOT NULL,
	`periodo_ate` integer,
	`proxima_cobranca_em` integer,
	`nova_tentativa_em` integer,
	`id_no_provedor` text,
	`id_do_cliente_no_provedor` text,
	`vencido_em` integer,
	`encerrado_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL, `final_do_cartao` text, `recorrencia_encerrada` text,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `adicionais_vendedor_uq` ON `adicionais` (`vendedor_id`);

CREATE INDEX `adicionais_conta_estado_idx` ON `adicionais` (`conta_id`,`estado`);

CREATE INDEX `adicionais_cobranca_idx` ON `adicionais` (`proxima_cobranca_em`);

CREATE INDEX `adicionais_provedor_idx` ON `adicionais` (`provedor`,`id_no_provedor`);

CREATE TABLE `pagamentos_de_adicionais` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`adicional_id` text NOT NULL,
	`provedor` text NOT NULL,
	`meio` text NOT NULL,
	`id_no_provedor` text,
	`valor_centavos` integer NOT NULL,
	`estado` text DEFAULT 'pendente' NOT NULL,
	`tentativa` integer DEFAULT 1 NOT NULL,
	`periodo_de` integer,
	`periodo_ate` integer,
	`pago_em` integer,
	`falhou_em` integer,
	`reembolsado_em` integer,
	`erro` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`adicional_id`) REFERENCES `adicionais`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `pagamentos_de_adicionais_provedor_id_uq` ON `pagamentos_de_adicionais` (`provedor`,`id_no_provedor`);

CREATE INDEX `pagamentos_de_adicionais_conta_idx` ON `pagamentos_de_adicionais` (`conta_id`,`criado_em`);

CREATE INDEX `pagamentos_de_adicionais_adicional_idx` ON `pagamentos_de_adicionais` (`adicional_id`);

CREATE UNIQUE INDEX `descontos_de_permanencia_oferta_ordem_uq` ON `descontos_de_permanencia` (`oferta_id`,`ordem`) WHERE `adicional_id` is null;

CREATE UNIQUE INDEX `descontos_de_permanencia_adicional_ordem_uq` ON `descontos_de_permanencia` (`oferta_id`,`adicional_id`,`ordem`) WHERE `adicional_id` is not null;

CREATE INDEX `avisos_recebidos_contato_idx` ON `avisos_recebidos` (json_extract(`corpo`, '$.contato.telefone'));

CREATE TABLE "fila_de_envio" (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`campanha_id` text NOT NULL,
	`lead_id` text NOT NULL,
	`conversa_id` text,
	`tipo` text DEFAULT 'abordagem' NOT NULL,
	`estado` text DEFAULT 'pendente' NOT NULL,
	`nao_antes_de` integer,
	`tentativas` integer DEFAULT 0 NOT NULL,
	`texto` text,
	`id_provedor` text,
	`erro` text,
	`motivo_do_cancelamento` text,
	`pego_em` integer,
	`enviado_em` integer,
	`criado_em` integer NOT NULL, `texto_do_usuario` text, `texto_do_usuario_salvo_em` integer,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`campanha_id`) REFERENCES `campanhas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `fila_de_envio_lead_tipo_uq` ON `fila_de_envio` (`conta_id`,`lead_id`,`tipo`);

CREATE INDEX `fila_de_envio_vez_idx` ON `fila_de_envio` (`conta_id`,`estado`,`nao_antes_de`);

CREATE INDEX `fila_de_envio_campanha_idx` ON `fila_de_envio` (`campanha_id`,`estado`);

CREATE INDEX `fila_de_envio_tipo_estado_enviado_idx` ON `fila_de_envio` (`tipo`,`estado`,`enviado_em`);

CREATE TABLE "eventos_de_saude" (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`conexao_id` text,
	`conversa_id` text,
	`tipo` text NOT NULL,
	`detalhe` text,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conexao_id`) REFERENCES `conexoes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE INDEX `eventos_de_saude_conta_tipo_idx` ON `eventos_de_saude` (`conta_id`,`tipo`,`criado_em`);

CREATE INDEX `eventos_de_saude_tipo_idx` ON `eventos_de_saude` (`tipo`,`criado_em`);

CREATE TABLE "conexoes" (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`provedor` text DEFAULT 'whatsmiau' NOT NULL,
	`instancia` text NOT NULL,
	`estado` text DEFAULT 'criada' NOT NULL,
	`numero` text,
	`conectada_em` integer,
	`desconectada_em` integer,
	`reconectada_em` integer,
	`numero_a_conferir_desde` integer,
	`motivo_da_queda` text,
	`removida_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE UNIQUE INDEX `conexoes_instancia_uq` ON `conexoes` (`instancia`);

CREATE UNIQUE INDEX `conexoes_viva_por_vendedor_uq` ON `conexoes` (`vendedor_id`) WHERE `removida_em` is null;

CREATE TABLE "campanhas" (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`nome` text NOT NULL,
	`nicho` text,
	`cidade` text,
	`estilo` text NOT NULL,
	`abordagem_propria` text,
	`prioridade` integer DEFAULT 0 NOT NULL,
	`estado` text DEFAULT 'ativa' NOT NULL,
	`pausada_em` integer,
	`em_foco` integer DEFAULT 0 NOT NULL,
	`foco_automatico_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL, `origem` text DEFAULT 'busca' NOT NULL, `reabastecer` integer DEFAULT 0 NOT NULL, `fonte` text,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE INDEX `campanhas_conta_estado_idx` ON `campanhas` (`conta_id`,`estado`,`prioridade`);

CREATE TABLE "conversas" (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`lead_id` text,
	`campanha_id` text,
	`telefone` text,
	`jid` text,
	`nome_do_contato` text,
	`origem` text DEFAULT 'bot' NOT NULL,
	`estagio` text,
	`falando` text DEFAULT 'bot' NOT NULL,
	`pausado_ate` integer,
	`precisa_do_usuario` integer DEFAULT 0 NOT NULL,
	`mensagens_do_bot` integer DEFAULT 0 NOT NULL,
	`retomadas` integer DEFAULT 0 NOT NULL,
	`valor_da_venda_centavos` integer,
	`abordado_em` integer,
	`respondeu_em` integer,
	`interessado_em` integer,
	`encerrada_em` integer,
	`motivo_do_encerramento` text,
	`ultima_mensagem_em` integer,
	`ultima_mensagem_previa` text,
	`nao_lidas` integer DEFAULT 0 NOT NULL,
	`anotacoes` text DEFAULT '' NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL, `fatos_do_lead` text,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`campanha_id`) REFERENCES `campanhas`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE UNIQUE INDEX `conversas_conta_telefone_uq` ON `conversas` (`conta_id`,`telefone`);

CREATE INDEX `conversas_conta_jid_idx` ON `conversas` (`conta_id`,`jid`);

CREATE INDEX `conversas_caixa_idx` ON `conversas` (`conta_id`,`ultima_mensagem_em`);

CREATE INDEX `conversas_funil_idx` ON `conversas` (`conta_id`,`estagio`,`ultima_mensagem_em`);

CREATE INDEX `conversas_precisa_idx` ON `conversas` (`conta_id`,`precisa_do_usuario`);

CREATE INDEX `conversas_lead_idx` ON `conversas` (`lead_id`);

CREATE INDEX `fila_de_envio_tipo_estado_vez_idx` ON `fila_de_envio` (`tipo`,`estado`,`nao_antes_de`);

CREATE INDEX `conversas_de_suporte_espera_idx` ON `conversas_de_suporte` (`esperando_fundador_desde`);

CREATE TABLE `empresas_ocultas` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`telefone` text,
	`lugar_id` text,
	`nome` text NOT NULL,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `empresas_ocultas_conta_telefone_uq` ON `empresas_ocultas` (`conta_id`,`telefone`);

CREATE UNIQUE INDEX `empresas_ocultas_conta_lugar_uq` ON `empresas_ocultas` (`conta_id`,`lugar_id`);

CREATE TABLE `perguntas_sem_resposta` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`conversa_id` text,
	`pergunta` text NOT NULL,
	`chave` text NOT NULL,
	`estado` text DEFAULT 'aberta' NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversa_id`) REFERENCES `conversas`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE UNIQUE INDEX `perguntas_sem_resposta_chave_uq` ON `perguntas_sem_resposta` (`conta_id`,`vendedor_id`,`chave`);

CREATE INDEX `perguntas_sem_resposta_lista_idx` ON `perguntas_sem_resposta` (`conta_id`,`vendedor_id`,`estado`,`criado_em`);

CREATE INDEX `perguntas_sem_resposta_conversa_idx` ON `perguntas_sem_resposta` (`conversa_id`);

CREATE TABLE `registros_de_cobranca` (
	`id` text PRIMARY KEY NOT NULL,
	`tipo` text NOT NULL,
	`origem_id` text NOT NULL,
	`valor_centavos` integer NOT NULL,
	`pago_em` integer NOT NULL,
	`meio` text NOT NULL,
	`provedor` text NOT NULL,
	`id_no_provedor` text,
	`estado` text NOT NULL,
	`expira_em` integer NOT NULL,
	`criado_em` integer NOT NULL
);

CREATE UNIQUE INDEX `registros_de_cobranca_origem_uq` ON `registros_de_cobranca` (`tipo`,`origem_id`);

CREATE INDEX `registros_de_cobranca_expira_idx` ON `registros_de_cobranca` (`expira_em`);

CREATE TABLE `marcas_de_teste_gratis` (
	`hash` text PRIMARY KEY NOT NULL,
	`tipo` text NOT NULL,
	`expira_em` integer NOT NULL,
	`criado_em` integer NOT NULL
);

CREATE INDEX `marcas_de_teste_gratis_expira_idx` ON `marcas_de_teste_gratis` (`expira_em`);

CREATE TABLE `uso_por_dia` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`dia` text NOT NULL,
	`item` text NOT NULL,
	`quantidade` integer DEFAULT 0 NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `uso_por_dia_conta_dia_item_uq` ON `uso_por_dia` (`conta_id`,`dia`,`item`);

CREATE TABLE `trocas_de_cartao` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`assinatura_id` text NOT NULL,
	`chave` text NOT NULL,
	`valor_centavos` integer NOT NULL,
	`estado` text DEFAULT 'pendente' NOT NULL,
	`id_do_cliente_no_provedor` text,
	`cobranca_id` text,
	`estorno_pedido_em` integer,
	`estornada_em` integer,
	`erro` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assinatura_id`) REFERENCES `assinaturas`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `trocas_de_cartao_chave_uq` ON `trocas_de_cartao` (`chave`);

CREATE INDEX `trocas_de_cartao_conta_idx` ON `trocas_de_cartao` (`conta_id`,`criado_em`);

CREATE INDEX `campanhas_reabastecer_idx` ON `campanhas` (`reabastecer`,`estado`);

CREATE TABLE `reabastecimentos_das_campanhas` (
	`campanha_id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`vendedor_id` text NOT NULL,
	`plano` text NOT NULL,
	`situacao` text,
	`buscas` integer DEFAULT 0 NOT NULL,
	`adicionadas` integer DEFAULT 0 NOT NULL,
	`ultima_busca_em` integer,
	`falhas_seguidas` integer DEFAULT 0 NOT NULL,
	`proxima_tentativa_em` integer,
	`reservado_em` integer,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`campanha_id`) REFERENCES `campanhas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conta_id`) REFERENCES `contas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vendedor_id`) REFERENCES `vendedores`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE INDEX `reabastecimentos_das_campanhas_conta_idx` ON `reabastecimentos_das_campanhas` (`conta_id`,`vendedor_id`);

INSERT INTO "configuracoes" VALUES('receita_ligada','desligada',0);
