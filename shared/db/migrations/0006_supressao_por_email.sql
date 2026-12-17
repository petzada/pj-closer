-- Supressão por e-mail dos clientes atuais (RF13; S6, #124; decisão na #124). Só expand: coluna
-- anulável e índice novo. Espelha `shared/db/esquema.ts`.

-- E-mail do cliente atual importado, em minúsculas: o lead com o mesmo e-mail não é abordado.
ALTER TABLE `empresas_ocultas` ADD `email` text;
CREATE UNIQUE INDEX `empresas_ocultas_conta_email_uq` ON `empresas_ocultas` (`conta_id`,`email`) WHERE "empresas_ocultas"."email" is not null;
