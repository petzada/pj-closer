-- Validação dos leads (S6, #124). Só expand: coluna anulável. Espelha `shared/db/esquema.ts`.

-- Última tentativa de validar o lead que continuou pendente (RF12): o repositório real das
-- tentativas (`shared/db/repos/base/validacao.ts`) no lugar do dublê em memória.
ALTER TABLE `leads` ADD `validacao_tentada_em` integer;
