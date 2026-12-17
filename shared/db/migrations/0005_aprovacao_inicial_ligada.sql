-- Aprovação das 20 primeiras conversas de cada agente ligada na plataforma (RF29; S6, #124). Só dado:
-- grava a chave `aprovacao_das_20_primeiras` (`shared/db/repos/aprovacao/aprovacao.ts`). Não
-- sobrescreve um valor já gravado à mão.
INSERT OR IGNORE INTO `configuracoes` (`chave`, `valor`, `atualizado_em`) VALUES ('aprovacao_das_20_primeiras', 'ligado', 0);
