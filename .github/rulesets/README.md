# Regras da main

`main-protection.json` é a fonte do ruleset da main no GitHub (D6, 24/11/2026). Mudou o arquivo?
Aplique com:

```sh
gh api -X PUT repos/petzada/pj-closer/rulesets/<id do ruleset> --input .github/rulesets/main-protection.json
```

- PR obrigatório, sem aprovação (o fundador trabalha sozinho) e só squash, com histórico linear.
- `qualidade` (o job do `ci.yml` que junta `estatico`, `testes` e `fumaca`) verde para mesclar, sem exigir a branch atualizada com a main:
  o plano Team não tem fila de merge em repositório privado, e exigir a branch em dia dobraria os
  runs numa VPS que já tem fila. A proteção fica no CI do push da main (lint, typecheck e testes),
  sem o qual o `entrega.yml` não compila o pacote que o `deploy.yml` promove, e no alerta do
  Telegram quando ele fica vermelho (`alertas.yml`).
- Sem force-push e sem apagar a main.

Os ambientes `producao`, `dev`, `avisos` e `receita-vps` (Settings > Environments) aceitam só a
main; os segredos ficam neles (`node scripts/segredos-github.mjs`).
