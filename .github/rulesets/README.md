# Regras da main

`main-protection.json` é a fonte do ruleset da main no GitHub (D6, 24/11/2026; aplicado na M0.2).
Mudou o arquivo? Aplique com:

```sh
id=$(gh api repos/petzada/pj-closer/rulesets --jq '.[] | select(.name=="main-protection") | .id')
gh api -X PUT repos/petzada/pj-closer/rulesets/$id --input .github/rulesets/main-protection.json
```

- PR obrigatório, sem aprovação (o fundador trabalha sozinho) e só squash, com histórico linear.
- Os jobs do `ci.yml` verdes para mesclar: `estatico`, `testes`, `fumaca` e `qualidade` (o que junta
  os três). Job pulado conta como verde (PR em draft). Sem exigir a branch atualizada com a main: a
  proteção fica no CI do push da main (lint, typecheck e testes), sem o qual o `entrega.yml` não
  compila o pacote que o `deploy.yml` promove, e no alerta do Telegram quando ele fica vermelho
  (`alertas.yml`).
- Quem tem papel de administrador no repositório pode mesclar um PR sem os checks
  (`bypass_actors`, papel 5, só em pull request): é o caminho do agente orquestrador e de
  emergência. Use só com o CI verde.
- Sem force-push e sem apagar a main, para ninguém (o bypass não vale fora de PR).

Os ambientes `producao`, `dev` e `avisos` (Settings > Environments) aceitam só a main; os segredos
ficam neles (`node scripts/segredos-github.mjs`, lista em `docs/deploy.md`).

Repositório público: job disparado por `pull_request` roda sempre no runner do GitHub, nunca em
runner próprio (`ci.yml`).
