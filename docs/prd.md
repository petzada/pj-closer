# PRD: PJ Closer

Versão 1.4, de 17/12/2026. Dono: marct.co. Origem: o estudo
[`estudo.md`](estudo.md), que traz a pesquisa, a conta de margem
e as decisões D1 a D27 do fundador, todas tomadas por enquete e com contra-argumentação
registrada. Em conflito com o estudo, vale este PRD. Em conflito com o código do Garimpo, vale este
PRD para o PJ Closer.

**O que mudou da 1.3 para a 1.4** (rodada 27): o Typesafe (modelo Jev) entra na bancada B2B como
candidato só para as classificações do agente; produção só depois da revisão dupla do DPA.

**O que mudou da 1.2 para a 1.3** (rodada 26): dados do LinkedIn pelo Monid na fase B, depois de
pesquisa (RF80); contato do decisor sob demanda como extra (RF81); LinkedIn como canal na fase C
(RF82, E29).

**O que mudou da 1.1 para a 1.2** (rodadas 21 a 25, nada mais em aberto):
- Preços, extras, anual, minutos, add-on de e-mail, garantia e indicação fechados (seção 3.1).
- Domínio `pjcloser.com`, mesma conta Cloudflare da marct, Receita por binding, CNPJ e gateways da
  marct, mesma conta do WhatsMiau.
- Jurídico redigido pela IA com revisão dupla, sem advogado por enquanto.
- Agentes autônomos até a produção, com as travas da seção 13.1. Sem prazo fixo: as semanas viram
  ordem.

**O que mudou da 1.0 para a 1.1** (rodadas 16 a 20):
- Sem teste grátis: o pagamento acontece no fim do onboarding e a garantia do 1º mês faz o papel
  do teste.
- O e-mail frio saiu da fase A.
- Os clientes da fase A pagam preço cheio.
- O cliente escolhe se o agente se apresenta como assistente.
- Oito objeções novas e sete features novas.
- Venda no chat, Instagram e Outlook foram para a fase C.
- Entraram o mapa do produto completo (seção 5) e a quebra em marcos, épicos e issues
  (seção 13).

Este repositório é a fonte de verdade do PJ Closer. O backlog (marcos, épicos e issues da
seção 13) vive nas issues do GitHub; cada issue traz o contexto para um agente de código
trabalhar sozinho. O Garimpo, de onde o PJ Closer é fork, fica no repositório privado
`marct-tecnologia/garimpo`.

---

## 0. Como o agente usa este documento

1. Leia este PRD inteiro. Depois leia as seções do estudo citadas em cada requisito.
2. O PJ Closer é um **fork do Garimpo** (D6.4). Antes de portar algo, leia a decisão
   correspondente em `docs/decisoes-garimpo.md` do Garimpo e preserve o comportamento, a menos que
   este PRD diga outra coisa. Requisito marcado "herdado" já existe no Garimpo: adapte, não
   reescreva.
3. Pegue uma issue da seção 13 por vez. Cada issue diz os caminhos que pode criar ou alterar. Fora
   deles, só leitura. Issue que precisa de coluna, evento, rota ou dependência nova para e pede uma
   issue serial (a regra do Garimpo para arquivos compartilhados vale igual).
4. Tudo em português do Brasil, como no Garimpo: interface, mensagens, commits, comentários e
   nomes de código.
5. Se surgir uma dúvida que este PRD não resolve, registre em `docs/pendencias.md` a opção seguida
   e siga a mais conservadora. Nunca invente preço, prazo ou texto jurídico.
6. Nunca chame API real em teste. Nunca envie WhatsApp, e-mail ou ligação de verdade. Nunca
   imprima segredos.

---

## 1. Contexto e objetivo

Três consultorias pediram para revender o Garimpo a empresas. O fundador decidiu não usar
consultorias nem agências como canal (D2.4, D12.2). No lugar disso, cria uma marca própria,
vendida direto a empresas que vendem para empresas, que faz o trabalho do SDR e da agência de
outbound.

**Tese:** "o SDR que prospecta sozinho". O PJ Closer:
- acha as empresas certas;
- aborda no WhatsApp, por e-mail e por ligação;
- atende quem chega sozinho;
- qualifica pelos critérios da empresa;
- põe a reunião (ou o orçamento) na mão de um responsável (D8.1).

**Espaço de mercado (estudo, 9.2):** nenhum concorrente brasileiro junta estas cinco coisas:
- base própria de empresas (Receita + Google Maps);
- agente que aborda a frio no WhatsApp;
- atendimento de quem chega sozinho;
- reunião na agenda externa do responsável;
- plano mensal sem fidelidade, com preço publicado.

A Leads2b é a referência mais próxima e falha em quatro pontos:
- o agente dela só atende quem chega sozinho; o outbound está "em breve";
- a reunião vira só uma atividade no CRM dela;
- ela tira o número do app do WhatsApp;
- só libera o agente a partir de R$ 1.697.

**Sucesso em 12 meses:** R$ 30 mil de MRR, cerca de 40 clientes (D15.4).

---

## 2. Glossário

| Termo | Significado |
|---|---|
| **Conta** | Uma empresa cliente do PJ Closer. Uma conta, uma empresa (D12.2). |
| **Gestor** | Usuário que configura e vê tudo na conta (D5.4). |
| **Responsável** | Usuário que recebe reuniões e orçamentos e vê só os seus. É o closer. |
| **Agente** | Uma linha de prospecção: um número de WhatsApp, um perfil de abordagem e uma cadência; a partir da fase B, também caixas de e-mail e minutos de ligação. É a unidade do plano (D6.1). |
| **Empresa abordada** | Empresa ativa, com WhatsApp verificado ou e-mail válido, que recebeu a primeira mensagem. Só ela consome a cota (D8.3). |
| **Lead** | Empresa na lista de uma conta, abordada ou não. |
| **Inbound** | Lead que chegou sozinho: pelo WhatsApp da empresa, pelo chat no site ou pelo formulário/Lead Ads. |
| **Desfecho** | O que o agente entrega ao responsável: reunião ou orçamento coletado (D12.3, D20.3). |
| **Ficha** | Resumo que o responsável recebe: empresa, CNPJ, sócio, porte, respostas, objeções, trecho da conversa e por que topou. |
| **Roleta** | Regra que escolhe o responsável de cada desfecho (D3.2). |
| **Playbook de setor** | Pacote pronto de ICP, perguntas, objeções e textos para um setor (D4.1). |
| **Gatilho** | Mudança de uma empresa na carga mensal da Receita que dispara abordagem: nova filial, capital, sócio ou CNAE (D20.1). |
| **Fases A, B, C** | Própria venda; antes da abertura; depois da abertura (seção 6). |

---

## 3. Decisões fechadas

| Tema | Decisão | Ref. |
|---|---|---|
| Canal de venda | Direto à empresa, sem consultorias, agências nem afiliados | D2.4, D12.2, D20.2 |
| Marca | PJ Closer, independente. Rodapé e Termos citam a marct.co; o Garimpo não aparece | D13.1, D13.2 |
| Código | Fork do Garimpo em repositório separado. Divide com o Garimpo só a base da Receita | D6.4, D17.2 |
| Público | Empresas B2B pequenas e médias. Playbooks de contabilidade, SST e corretoras, mais o modo horizontal | D1.3, D4.1 |
| Desfecho | Reunião na agenda do responsável, depois de qualificar. Orçamento na fase B; venda no chat na C | D2.1, D12.3, D20.3 |
| Canais de saída | WhatsApp (A); e-mail, agente de voz e discador (B) | D11.1, D17.3b |
| Inbound | WhatsApp (A); chat no site, formulário e Lead Ads (B); Instagram (C) | D10.3, D20.3 |
| Número | Qualquer número, inclusive o principal, na API não oficial, com aviso e aceite | D2.2, D4.2 |
| Agenda | Google + Meet (A), agenda própria (B), Outlook/Teams (C) | D3.3, D20.3 |
| Responsáveis | Um ou vários, com roleta já na fase A | D3.2, D18.4 |
| Identidade do agente | O cliente escolhe por agente: "pessoa da empresa" ou "assistente". Nunca afirma ser humano e confirma que é automatizado se perguntarem | D13.3, D16.4 |
| Controle da IA | Só usa o que a empresa cadastrou; temas proibidos; o gestor aprova as 20 primeiras conversas | D9.1 |
| Base | Receita + Google Maps + site da empresa. Lista própria por planilha (B). LinkedIn pelo Monid (B, depois de pesquisa); contato pago só sob demanda (B) | D9.3, D20.1, D26 |
| Várias contas no mesmo alvo | Sem limite; o painel do dono acompanha | D17.1 |
| Preço | Por agentes + empresas abordadas por mês, usuários incluídos, todos os recursos em todos os planos. Referência R$ 297 / 697 / 1.497 | D6.1, D18.2 |
| Ligação | Franquia de minutos por plano, mais minuto extra | D17.4 |
| E-mail frio | Na fase B, por infraestrutura própria de caixas (nunca pela MillionSend) | D17.3b |
| Contrato | Mensal sem fidelidade; anual opcional (B) | D8.4 |
| Compra | Sem teste. Paga no fim do onboarding, antes do 1º envio; garantia do 1º mês | D16.3, D10.2 |
| Clientes da fase A | Preço cheio, garantia valendo | D16.2 |
| Suporte | Atendente de IA para todos; gerente de conta a partir do Crescimento (B) | D9.2 |
| LGPD | Termos, DPA e LIA com revisão dupla da IA; saída na conversa; supressão global; página de remoção | D7.4, D9.4 |
| Celular do responsável | WhatsApp + web responsiva; sem app de loja | D10.4 |
| Própria venda (fase A) | O agente leva ao link de cadastro, sem demo | D16.1 |
| Ordem da fase A | Tudo pronto junto antes da própria venda; nada sai da fase A | D18.3, D18.4 |

### 3.1 Decisões de execução (rodadas 21 a 25)

| Tema | Decisão | Ref. |
|---|---|---|
| Infraestrutura | Mesma conta Cloudflare da marct; Receita do Garimpo por binding, só leitura; Workers, bancos e filas próprios | D21.1 |
| Domínio | `pjcloser.com` principal; outros redirecionam | D21.2 |
| Quem cobra | CNPJ da marct; AbacatePay (cartão) e Woovi (Pix) com contas ou chaves separadas; mesmo emissor de nota | D21.3 |
| Base do fork | `main` do Garimpo no dia da M0.1 | D21.4 |
| Planos | R$ 297 / 697 / 1.497 | D22.1 |
| Extras | Agente R$ 197/mês; +500 empresas R$ 97/mês | D22.2 |
| Anual | 20% de desconto | D22.3 |
| Garantia | 100% da 1ª mensalidade, pedida em até 7 dias depois do fim do 1º mês | D22.4 |
| Indicação | 50% de uma mensalidade de quem indicou, quando a indicada paga o 2º mês | D22.4 |
| Voz e telefonia | Escolhidos na fase B, por issue de pesquisa no E13 | D23.1 |
| Minutos | 0 / 300 / 1.000 por plano; extra R$ 0,90 | D23.2 |
| Add-on de e-mail | Google Workspace; R$ 197/mês por domínio com 3 caixas | D23.3, D23.4 |
| Jurídico | IA redige e faz duas revisões independentes a cada mudança; aprovação automática; sem advogado por enquanto | D24.1 |
| Autonomia | Agentes mesclam e publicam em produção, com as travas da seção 13.1 | D24.2 |
| Cronograma | Sem prazo fixo; semanas viram ordem | D24.3 |
| Operação | Sentry (projeto novo), Telegram do fundador, MillionSend (e-mail da plataforma), mesma conta do WhatsMiau; suporte passa ao fundador pelo Telegram | D24.4 |
| Modelos de IA | Bancada B2B compara Haiku e Sonnet e decide por cenário. Nas classificações (intenção, nota de ICP, decisor do LinkedIn, qualificação, saída, contador) o Jev do Typesafe também disputa; regra fixa de saída sempre na frente; produção só depois da revisão dupla do DPA | D25.1, D27 |
| LinkedIn | Dados pelo Monid na fase B (decisor, abertura, qualificação), se a pesquisa achar o decisor em ≥ 40%; canal de envio na fase C; contato pago sob demanda em pacote de 100 a ≥ 2,5× o custo | D26 |
| Contas com aprovação externa | Os agentes pedem ao fundador quando chegar a hora; Google em modo de teste na fase A | D25.2 |

---

## 4. Público, vitrine e promessa

- **Comprador:** dono ou gestor comercial de empresa B2B com 1 a 30 vendedores, com ou sem CRM.
- **Usuários:** o gestor, que configura e acompanha, e os responsáveis, que recebem e conduzem as
  reuniões.
- **Contra quem:**
  - SDR CLT: R$ 8 mil a 9,5 mil por mês;
  - agência de outbound: R$ 2,5 mil a 15 mil por mês;
  - Leads2b, Leads Per Hour e Exact Spotter.
- **Frase central:** "Acha as empresas, chama no WhatsApp e põe a reunião na sua agenda."
- **Vitrine, quatro cartões (D18.1):**
  1. acha as empresas certas;
  2. aborda no WhatsApp sem perder o número;
  3. reunião direto na agenda;
  4. sem fidelidade + garantia.
- **Promessa:**
  - reuniões com empresas do seu perfil, sem contratar SDR e sem fidelidade;
  - primeiras conversas no 1º dia;
  - 1ª reunião esperada em até 14 dias;
  - mensalidade devolvida se não sair reunião no 1º mês, dentro das condições.
- **O que a página nunca promete:** fechamento (o nome diz *closer*, D13.1). Também não promete
  devolução em 14 dias: a garantia é do mês.
- **Objeções que a página e o produto respondem:** as 15 do estudo (9.3) e as 8 da rodada 19. Por
  exemplo:
  - sem renovação surpresa;
  - o agente trabalha sozinho;
  - pronto em 15 minutos;
  - cota só por abordagem entregue;
  - usuários incluídos;
  - tudo exportável;
  - IA que só fala o que a empresa aprovou;
  - conversa simulada antes de pagar;
  - reunião ruim não conta;
  - o vendedor assume com um toque.

---

## 5. Mapa do produto completo

Descreve o PJ Closer com as fases A, B e C implementadas. Serve para conferir se a direção está
certa. Entre colchetes, a fase em que cada peça entra.

### 5.1 As jornadas

**Comprar e configurar (gestor, ~15 minutos)**
1. Chega pela página, por abordagem do próprio PJ Closer ou por indicação de um cliente [A; a
   indicação na B].
2. Cria a conta com o CNPJ.
3. Cola o site. A IA monta a oferta, o setor, o playbook, o ICP, as perguntas e os temas
   proibidos, e a pessoa corrige [A].
4. Vê quantas empresas existem no ICP e uma amostra. Vê também quantas têm WhatsApp verificado,
   com aviso se o setor for fraco no WhatsApp [A].
5. Vê uma conversa simulada do agente com uma empresa real da amostra [A].
6. Conecta o WhatsApp (com aviso se for o número principal) e o Google Agenda [A]. Na fase B
   também caixas de e-mail; na C, o Outlook.
7. Paga (cartão ou Pix). O primeiro envio sai [A].

**Prospectar (agente, todo dia)**
1. Escolhe empresas do ICP [A], dos gatilhos da Receita [B] ou da lista própria importada [B].
2. Valida o contato e descarta inválidos, inativos e contadores, que não gastam cota [A].
3. Aborda no WhatsApp [A], depois no e-mail [B], depois liga com o agente de voz [B], seguindo a
   cadência. A abertura vencedora sai do A/B [B].
4. Conversa, qualifica e responde objeções só com a base aprovada [A]. Nas 20 primeiras conversas,
   o gestor aprova cada resposta [A].
5. Encaminha conforme a resposta:
   - quem diz "não quero" sai na hora e entra na supressão global [A];
   - quem diz "agora não" volta em 60 a 90 dias [B];
   - quem não decide é convidado a indicar quem decide [B].
6. Quem está qualificado ganha 2 ou 3 horários reais; o agente cria o evento com o Meet e manda a
   ficha ao responsável da roleta [A]. Na fase B, o desfecho pode ser orçamento coletado [B].

**Atender quem chega (agente, em segundos)**
- Pelo WhatsApp da empresa [A], pelo chat no site e pelo formulário/Lead Ads [B], ou pelo
  Instagram [C].
- O fluxo é o mesmo: qualifica e entrega o desfecho.

**Conduzir a reunião (responsável, no celular)**
- Recebe a ficha no WhatsApp e no e-mail [A].
- Recebe lembretes; o lead recebe confirmação e lembretes de 24 h e 1 h. Quem falta é
  reagendado [A].
- Assume qualquer conversa com um toque, e o agente para [A].
- Depois da reunião, marca o resultado: aconteceu, não apareceu, reunião ruim (com motivo),
  proposta, fechou ou perdeu [A].
- Na fase B, o negócio segue no CRM, com etapas e valor [B]. Na fase C, vira cliente ou pedido no
  ERP [C].

**Acompanhar (gestor)**
- Painel de resultado [A]:
  - abordadas, respostas, reuniões e comparecimento;
  - custo por reunião;
  - progresso das condições da garantia;
  - saúde de cada número.
- Relatório semanal no WhatsApp [B].
- Exportação a qualquer hora [A]. Webhook [A]. RD Station e Pipedrive [C].

**Pagar e ficar**
- Mensal sem fidelidade, com aviso antes de cada renovação [A].
- Anual opcional [B].
- Garantia do 1º mês [A].
- Crédito por indicar cliente [B].
- Gerente de conta a partir do Crescimento [B].

### 5.2 Os módulos no estado final

| Módulo | Peças |
|---|---|
| Conta | CNPJ, gestor, responsáveis, convites, papéis |
| Onboarding | Leitura do site, perfil, ICP sugerido, amostra, estimativa de WhatsApp, conversa simulada, pagamento |
| Base | Receita, Maps, site, filtros, decisor, contador, validação, supressão, lista própria [B], gatilhos [B], análise de mercado completa [B], análise da carteira [B] |
| Agentes | Número com proteção, identidade, cadência, saúde, caixas de e-mail [B], minutos [B] |
| Conversa | Qualificação, base aprovada, temas proibidos, aprovação inicial, passagem, assumir com um toque, saída, retomada [B], indicação do decisor [B], A/B da abertura [B] |
| Canais | WhatsApp [A]; e-mail, voz e discador [B]; chat no site e formulário/Lead Ads [B]; Instagram [C] |
| Agenda | Google [A]; agenda própria [B]; Outlook [C]; lembretes, no-show |
| Desfechos | Reunião [A]; orçamento e catálogo [B]; venda no chat [C] |
| Responsáveis | Roleta, ficha, resultado, reunião ruim |
| Resultado | Funil, painel, garantia, exportação, webhook [A]; relatório semanal [B]; CRM em ondas [B]; CRM completo, ERP, RD e Pipedrive [C] |
| Comercial | Planos, pagamento, garantia, custo medido [A]; anual, indicação, gerente de conta [B] |
| Plataforma | Painel do dono, suporte de IA, página pública e LGPD [A]; páginas por setor e Termos finais [B]; API oficial do WhatsApp [C] |

### 5.3 Conferência da direção

- **Coerente:**
  - o produto final cobre as cinco peças do espaço vazio do mercado;
  - responde às 23 objeções;
  - mantém uma métrica de cobrança só: empresas abordadas.
- **Tensões aceitas pelo fundador, registradas no estudo:**
  - sem teste nem demo (D16.1, D16.3): a conversão fica na página, no onboarding e na garantia;
  - sem limite de contas no mesmo alvo (D17.1);
  - fase A inteira na semana 4 (D18.3, D18.4);
  - fase B maior que na 1.0 (D20.3).
- **O que decide se a direção segue:**
  - os números da fase A (seção 10): reuniões por 100 abordadas nas contas dos clientes,
    pagamento no onboarding, garantias acionadas;
  - o prazo real da fase B.

---

## 6. Escopo por fase

| Módulo | Fase A: própria venda | Fase B: antes da abertura | Fase C: depois |
|---|---|---|---|
| Base | Receita + Maps + site, filtros, decisor, contador, validação, supressão | Lista própria, gatilhos, análise completa e da carteira | — |
| Canais de saída | WhatsApp | E-mail frio, agente de voz, discador | API oficial do WhatsApp (complemento) |
| Inbound | WhatsApp da empresa | Chat no site, formulário e Lead Ads | Instagram Direct |
| Conversa | Qualificação, base aprovada, aprovação das 20 primeiras, passagem, assumir, saída, identidade | Retomada do "agora não", indicação do decisor, A/B da abertura | — |
| Agenda | Google + Meet, lembretes, no-show | Agenda própria | Outlook/Teams |
| Desfechos | Reunião, reunião ruim | Orçamento, catálogo | Venda no chat |
| Responsáveis | Roleta, ficha, resultado | — | — |
| Resultado | Funil, painel, progresso da garantia, exportação, webhook | Relatório semanal, primeiras ondas do CRM | CRM completo, ERP, RD, Pipedrive |
| Comercial | Planos, pagamento no onboarding, garantia, custo medido | Anual, cliente indica cliente, gerente de conta, minutos de ligação | — |
| Onboarding | Site → perfil → amostra → estimativa de WhatsApp → conversa simulada → conexões → pagamento | Caixas de e-mail no onboarding | — |
| Jurídico e página | Página de venda, remoção, segurança e LGPD, Termos provisórios | Termos, DPA e LIA finais (revisão dupla); páginas por setor | — |

---

## 7. Requisitos funcionais

Cada requisito tem identificador, fase e critérios de aceite (CA). Os números da 1.0 foram
mantidos. Os novos começam em RF64.

### 7.1 Conta, usuários e papéis

- **RF1 (A) Cadastro e conta.** Cadastro por e-mail e senha ou pelo Google. Uma conta por empresa,
  com CNPJ. O primeiro usuário é o gestor.
  - CA: sem CNPJ válido não há conta.
  - CA: o mesmo CNPJ não abre duas contas.
- **RF2 (A) Papéis.**
  - O gestor configura tudo e vê tudo.
  - O responsável vê e conduz só o que é dele.
  - Usuários são incluídos no plano, sem cobrança por assento.
  - CA: teste de isolamento entre responsáveis, além do teste entre contas.
- **RF3 (A) Convite.** O gestor convida responsáveis por e-mail. O responsável informa o WhatsApp
  dele e conecta a agenda.

### 7.2 Onboarding

- **RF4 (A) Começo pelo site.**
  - Entrada: o site (ou o Instagram) e o CNPJ.
  - A IA propõe oferta, setor, playbook, ICP, perguntas e temas proibidos, e a pessoa corrige
    (D14.1).
  - CA: do cadastro ao agente pronto em até 15 minutos.
  - CA: teto de leituras de site, de redações e de conversas simuladas por dia e por IP.
- **RF5 (A) Primeira lista.** Mostra o total do ICP e uma amostra; a pessoa ajusta e aprova
  (D14.3).
- **RF64 (A) Estimativa de WhatsApp.**
  - Mostra a parcela da amostra com WhatsApp verificado.
  - Abaixo de um limite configurável (padrão 30%), avisa que o setor é fraco no WhatsApp e que o
    e-mail e a ligação chegam na fase B (objeção 21).
- **RF65 (A) Conversa simulada.**
  - Antes de pagar, a pessoa vê o agente abordando e respondendo a uma empresa real da amostra,
    com os textos dela.
  - A pessoa pode pedir outra variação ou ajustar o perfil.
  - Nada é enviado (objeção 16).
- **RF6 (A) Conexões obrigatórias.** O WhatsApp e o Google Agenda de pelo menos um responsável
  (D14.2).
- **RF7 (A) Pagamento.**
  - Plano escolhido, cartão ou Pix, no fim do onboarding. O pagamento libera o primeiro envio.
  - Sem teste (D16.3).
  - A garantia aparece em uma frase no checkout.

### 7.3 Base de empresas

- **RF8 (A) Fontes, herdado.**
  - Receita: empresas ativas, CNAE, porte, abertura, capital, Simples/MEI, matriz/filial,
    município, QSA.
  - Maps: nota, avaliações, site, telefone.
  - Site da empresa: e-mail e WhatsApp publicados.
  - Banco da Receita dividido com o Garimpo (D17.2).
- **RF9 (A) Filtros.**
  - CNAE (com sugestão por setor).
  - Região: UF, cidade, raio, CEP.
  - Porte, idade da empresa, capital, Simples/MEI (MEI fora por padrão), matriz/filial.
  - Site, nota e avaliações no Maps.
  - Listas salvas.
- **RF10 (A) Decisor.** O sócio-administrador do QSA dá o nome usado na personalização.
- **RF11 (A) Contador.** Telefone ou e-mail repetido em muitos CNPJs é marcado e não é abordado
  como dono.
- **RF12 (A) Validação.**
  - O WhatsApp é verificado antes de a empresa contar na cota.
  - Inativa, inválida e contador não consomem cota (D8.3).
- **RF13 (A) Supressão.**
  - A conta importa os clientes atuais para não abordá-los.
  - A supressão global vale entre contas do PJ Closer, não com o Garimpo (D17.2).
- **RF66 (B) Lista própria.**
  - Importa planilha .csv ou .xlsx (lida no navegador, como no Garimpo) para abordar contatos de
    feira, evento ou base antiga.
  - Passa pela mesma validação e supressão.
  - Origem do dado gravada como "importação".
- **RF67 (B) Gatilhos da Receita.**
  - A cada carga mensal, detecta mudanças: nova filial, aumento de capital, entrada ou saída de
    sócio, CNAE novo.
  - O gestor escolhe quais gatilhos viram abordagem, com abertura que cita a mudança.
- **RF14 (B) Análise de mercado completa.** Totais, mapa, top CNAEs, capital e idade médios,
  abertas no período, presença no Maps e no site, e quantas já estão no funil.
  - Inclui a análise da carteira importada para sugerir o ICP (D8.2).
- **RF80 (B) Dados do LinkedIn** (D26.1, D26.2), pelo Monid, só se a pesquisa da M3 passar da
  meta (decisor certo em ≥ 40% das empresas-alvo com mais de 10 funcionários).
  - Busca o decisor por cargo (comercial, compras ou sócio) na empresa e lê o perfil público.
  - Usos: o agente pede pelo decisor pelo nome e cargo; a abertura cita o cargo (entra no A/B do
    RF73); a qualificação usa o porte real e a equipe de vendas antes de gastar envio.
  - Só dado profissional; origem gravada por empresa; teto de custo por conta e por consulta
    (`maxCost`); custo incluído nos planos.
- **RF81 (B) Contato do decisor sob demanda** (D26.4). E-mail ou telefone por fornecedor pago,
  só para empresa sem WhatsApp verificado ou a pedido do cliente, em pacote de 100 contatos com
  preço de pelo menos 2,5× o custo medido (referência R$ 147).

### 7.4 Agentes e número

- **RF15 (A) Agente, herdado.**
  - Número, perfil, cadência, dias e horário.
  - Proteção do número do Garimpo: rampa de 30 por dia até o 3º dia e 40 a partir do 4º; ritmos;
    pausas; retomadas intercaladas.
- **RF16 (A) Qualquer número.** O gestor pode conectar qualquer número.
  - Para o número principal: aviso específico e aceite gravado.
  - A tela recomenda um número dedicado.
- **RF17 (A) Saúde do número, herdado.** Painel por agente, aviso imediato no WhatsApp do gestor e
  reconexão.
- **RF18 (A) Identidade.** Por agente, o gestor escolhe entre "pessoa da empresa" (nome definido
  por ele) e "assistente da empresa".
  - Piso nos dois: nunca afirma ser humano e confirma que é atendimento automatizado se
    perguntarem (D16.4).
  - "PJ Closer" nunca aparece para o lead.
- **RF68 (A) Vários números por conta.**
  - Cada agente tem o seu número.
  - Se um cair, os outros seguem.
  - Plano B público na página (objeção 22).

### 7.5 Cadência e canais

- **RF19 (A) Cadência.**
  - Na fase A, só passos de WhatsApp: abertura e até 2 retomadas em 7 a 10 dias, com parada em
    qualquer "não".
  - Na fase B, o gestor intercala WhatsApp, e-mail e ligação.
- **RF20 (B) E-mail frio.**
  - Caixas Google Workspace ou Microsoft 365 de um domínio secundário, nunca a caixa do dia a dia
    nem a MillionSend.
  - Duas formas: o cliente conecta as dele, ou o add-on do PJ Closer: domínio e 3 caixas Google
    Workspace por R$ 197/mês (D23.3, D23.4).
  - SPF, DKIM e DMARC conferidos; aquecimento; teto por caixa; descadastro em todo e-mail.
  - CA: sem DNS conferido, o passo de e-mail fica desligado.
- **RF21 (B) Agente de voz.**
  - Liga quando WhatsApp e e-mail não responderam; qualifica e marca.
  - Número de telefone por conta.
  - Provedor de voz e telefonia escolhido por issue de pesquisa no começo do E13 (D23.1).
  - Pesquisa regulatória (Anatel) feita pela IA com revisão dupla antes da primeira ligação (D24.1).
- **RF22 (B) Discador.** Botão de ligar para o gestor ou o responsável, com gravação e transcrição
  anexadas ao lead.
- **RF69 (B) Minutos.** Franquia de 0 / 300 / 1.000 minutos (Inicial, Crescimento, Escala), minuto
  extra a R$ 0,90 e consumo no painel (D17.4, D23.2).

### 7.6 Inbound

- **RF23 (A) WhatsApp da empresa.** O número conectado atende quem chama, com o mesmo agente e o
  mesmo desfecho, em até 30 segundos.
- **RF24 (B) Chat no site.** Balão instalável que agenda ali mesmo ou leva ao WhatsApp.
- **RF25 (B) Formulário e Lead Ads.** O agente chama o lead em segundos pelo WhatsApp.
- **RF26 (C) Instagram Direct.** Pela API oficial da Meta.
- **RF82 (C) LinkedIn como canal** (D26.3). Convite e mensagem pela conta do cliente, com
  ferramenta de automação à parte, teto baixo por dia e aviso claro do risco à conta dele.

### 7.7 Conversa e controle da IA

- **RF27 (A) Qualificação.** 3 ou 4 perguntas e critérios de corte; o desfecho só vem com o lead
  qualificado.
- **RF28 (A) Base aprovada.** O agente só usa o que foi cadastrado e respeita os temas proibidos.
- **RF29 (A) Aprovação inicial.**
  - Nas 20 primeiras conversas de cada agente, cada resposta vai ao gestor no WhatsApp.
  - O gestor pode liberar o agente antes das 20.
  - CA: nada sai sem aprovação enquanto a aprovação estiver ligada.
  - CA: um aviso novo a cada 15 minutos de pendência.
- **RF30 (A) Passagem ao humano, herdado.** Com o histórico.
- **RF70 (A) Assumir com um toque.**
  - O responsável ou o gestor responde "assumo" à ficha ou ao aviso, ou toca no painel.
  - O agente para naquela conversa até ser devolvido (objeção 20).
- **RF31 (A) Saída.** O "não quero" encerra tudo e entra na supressão global. A primeira mensagem
  não leva "responda SAIR".
- **RF71 (B) Retomada do "agora não".**
  - Recusa temporária ("agora não", "talvez ano que vem") é classificada à parte da recusa.
  - Volta à fila em 60 a 90 dias, com abertura que lembra a conversa.
- **RF72 (B) Indicação do decisor.**
  - Quem responde e não decide é convidado a indicar quem decide.
  - O indicado é abordado citando quem indicou.
  - Generaliza o RF11.
- **RF73 (B) A/B da abertura.**
  - O agente alterna variações da primeira mensagem e fica com a de maior taxa de resposta depois
    de uma amostra mínima.
  - O gestor vê as variações e o placar.

### 7.8 Agenda e desfechos

- **RF32 (A) Google Agenda.** Horários livres reais, 2 ou 3 opções em até 72 horas, evento com o
  Meet (ou endereço, ou telefone) e convite ao lead.
- **RF33 (A) Confirmação e lembretes.** Lembretes de 24 h e 1 h; troca de horário pelo agente.
- **RF34 (A) No-show.**
  - Mensagem com 2 novos horários de 5 a 10 minutos depois do horário perdido.
  - Nova tentativa em 48 h.
  - Depois disso, entra na retomada (RF71) quando ela existir.
- **RF35 (B) Agenda própria.** Para quem não usa agenda externa: o responsável define a
  disponibilidade no painel.
- **RF74 (C) Outlook/Teams.** Mesmo comportamento do RF32.
- **RF36 (B) Orçamento.** O agente coleta quantidade, especificação, prazo e local, e passa o
  pedido de orçamento no lugar da reunião.
- **RF38 (B) Catálogo.** Produtos, preços e condições que o agente apresenta.
- **RF37 (C) Venda no chat.** Link de pagamento cadastrado por produto, acompanhado até o pago.

### 7.9 Responsáveis

- **RF39 (A) Roleta.**
  - Rodízio entre responsáveis, com filtro opcional por região e segmento.
  - Sem horário em 72 h, passa ao próximo.
  - Sem ninguém disponível, avisa o gestor.
- **RF40 (A) Ficha.** No WhatsApp e no e-mail do responsável, a cada desfecho.
- **RF41 (A) Resultado.** O responsável marca: aconteceu, não apareceu, reunião ruim, proposta,
  fechou ou perdeu (com motivo).
- **RF75 (A) Reunião ruim.**
  - Exige motivo: não decide, fora do perfil, sem necessidade, sem orçamento, outro.
  - Não conta no painel de reuniões nem na garantia.
  - Os motivos aparecem ao gestor com a sugestão de ajuste na qualificação (objeção 17).

### 7.10 Resultado

- **RF42 (A) Funil.** Lead → abordado → respondeu → qualificado → desfecho → resultado.
- **RF43 (A) Painel.**
  - Por agente, setor e período: abordadas, respostas, qualificadas, reuniões marcadas e
    realizadas (sem as ruins), comparecimento e custo por reunião.
  - Primeiro dia: progresso de hoje ("38 abordadas, 4 respostas") para cumprir "primeiras
    conversas no 1º dia" (objeção 18).
- **RF76 (A) Progresso da garantia.** As condições do RF54 aparecem no painel com o progresso de
  cada uma e a data-limite (objeção 19).
- **RF44 (A) Exportação.** Leads, conversas e desfechos em CSV a qualquer momento.
- **RF48 (A) Webhook.** Evento a cada desfecho e resultado, assinado e com nova tentativa.
- **RF77 (B) Relatório semanal.** Toda segunda, às 8 h, o gestor recebe no WhatsApp abordadas,
  respostas, reuniões, comparecimento e custo por reunião da semana, com o link do painel.
- **RF45 (B) CRM, primeiras ondas.** Etapas depois da reunião, negócio com valor, responsável e
  motivo de perda.
- **RF46 (C) CRM completo.** Orçamentos, metas, tarefas e painéis gerenciais.
- **RF47 (C) ERP.** Importa a carteira e envia o negócio fechado como cliente ou pedido (Omie,
  Bling e outros).
- **RF49 (C) RD Station CRM e Pipedrive nativos.**

### 7.11 Comercial

- **RF50 (A) Planos.** Todos os recursos em todos os planos (D18.2). Preços fechados (D22.1):

  | Plano | Referência | Agentes | Empresas abordadas/mês | Minutos (B) | Gerente de conta (B) |
  |---|---|---|---|---|---|
  | Inicial | R$ 297 | 1 | 500 | 0 | não |
  | Crescimento | R$ 697 | 2 | 1.500 | 300 | sim |
  | Escala | R$ 1.497 | 5 | 4.000 | 1.000 | sim |

  Extras: agente adicional R$ 197/mês; +500 empresas abordadas R$ 97/mês; minuto extra R$ 0,90 (B);
  add-on de e-mail R$ 197/mês (B).
- **RF51 (A) Mensal sem fidelidade.**
  - Escrito no topo da página de preço e nos Termos.
  - Aviso antes de cada renovação; histórico de cobranças visível.
  - Nenhum botão ou convite para cancelar por iniciativa do produto (regra do fundador).
- **RF52 (A) Meios.** Cartão e Pix, cobrança no CNPJ, nota fiscal.
- **RF54 (A) Garantia do 1º mês.**
  - Condições: ICP aprovado; número conectado o mês inteiro, salvo queda avisada; agenda
    conectada; ao menos 300 empresas abordadas.
  - Se nenhuma reunião boa (sem as ruins) acontecer no mês, 100% da 1ª mensalidade volta, a pedido
    feito em até 7 dias depois do fim do 1º mês (D22.4).
  - A devolução é manual, pelo fundador.
  - Vale para os clientes da fase A (D16.2).
  - CA: o painel do dono lista quem cumpre as condições e chega ao fim do mês sem reunião.
- **RF53 (B) Anual opcional.** 20% de desconto (D22.3), no cartão, com aviso antes de renovar.
- **RF78 (B) Cliente indica cliente.**
  - Link de indicação na conta.
  - Quando a indicada paga o 2º mês, quem indicou ganha crédito de 50% de uma mensalidade do
    plano dele (D22.4).
- **RF55 (A) Custo medido, herdado.** IA, Maps, conexão e, na fase B, e-mail e ligação, por conta e
  por mês.

### 7.12 Suporte e operação

- **RF56 (A) Suporte, herdado.** Atendente de IA no app, com passagem ao fundador pelo Telegram e
  prazo público (D24.4).
- **RF57 (B) Gerente de conta.** A partir do Crescimento: implantação assistida e revisão mensal.
- **RF58 (A) Painel do dono, herdado.** Inclui:
  - contas, MRR, custo e margem por conta;
  - saúde dos números;
  - reuniões e reuniões ruins por conta;
  - garantias a pagar;
  - quantas contas abordaram o mesmo CNPJ por semana (D17.1).

### 7.13 LGPD e página pública

- **RF59 (A) Origem do dado** em cada lead: Receita, Maps, site, importação ou inbound.
- **RF60 (A) Página pública de remoção**, com prazo e confirmação; o pedido entra na supressão
  global.
- **RF79 (A) Página de segurança e LGPD.**
  - Papéis: o cliente é controlador da abordagem; o PJ Closer é operador. A base da Receita é
    tratada na LIA.
  - DPA para baixar.
  - Redigido pela IA com duas revisões independentes, aprovação automática (objeção 23, D24.1).
- **RF61 (B) Termos, política, DPA e LIA finais**, redigidos pela IA com duas revisões
  independentes (D24.1).
- **RF62 (A) Página de venda.**
  - Frase central e os quatro cartões da vitrine.
  - Como funciona, preço publicado, "sem fidelidade", garantia em uma frase e promessa de prazo.
  - Comparação de custo por reunião com SDR e agência.
  - Plano B do número.
- **RF63 (B) Páginas por setor**: contabilidade, SST e corretoras.

---

## 8. Requisitos não funcionais

- **Isolamento.**
  - Toda consulta passa pela camada de dados com dono (herdado).
  - Repositório novo leva teste de isolamento entre contas e entre responsáveis.
- **Proteção do número.**
  - Nenhuma mudança de rampa, teto ou ritmo sem decisão registrada.
  - Inbound, outbound e retomadas dividem o teto do número.
- **Desempenho.**
  - Resposta ao inbound em até 30 segundos.
  - Leitura do site em até 60 segundos.
  - Conversa simulada em até 20 segundos.
- **Repetição:** todo evento da fila aguenta entrega repetida (herdado).
- **Segredos:** tokens de Google, Microsoft, Meta e e-mail cifrados, nunca em log.
- **Custo.**
  - Teto diário de IA por conta.
  - Alerta quando uma conta passar de 30% da mensalidade em custo variável.
  - Teto do que se gasta antes do pagamento, por IP e por dia.
- **Stack:** a do Garimpo (Workers, D1 com Drizzle, Next.js com OpenNext, motor com fila,
  WhatsMiau), com dev e produção pelo GitHub Actions.

---

## 9. Modelo de dados

Mostra o que é novo em relação ao Garimpo. As tabelas da fase A nascem todas na issue M0.3, para
que os épicos rodem em paralelo sem disputar migrations.

**Fase A (M0.3)**
- `contas`: com CNPJ obrigatório.
- `usuarios_da_conta`: papel gestor ou responsável, WhatsApp.
- `agentes`: a partir de `vendedores`; identidade, perfil, cadência.
- `passos_da_cadencia`.
- `agendas_conectadas`: provedor, responsável, token cifrado.
- `desfechos`: tipo, lead, responsável, horário, estado, resultado, motivo da reunião ruim.
- `regras_da_roleta`.
- `fila_de_aprovacao`.
- `supressao_global`.
- `simulacoes`: conversas simuladas do onboarding, com teto.
- `garantias`: mês, condições, resultado, devolução.
- `webhooks`.
- `entradas_inbound`: só WhatsApp na fase A.

**Fase B (M3.0)**
- `caixas_de_envio`.
- `ligacoes` e `minutos_por_mes`.
- `orcamentos`, `catalogo`.
- `negocios`, `etapas`.
- `gatilhos` e `mudancas_da_receita`.
- `importacoes`.
- `variacoes_de_abertura`.
- `indicacoes_de_decisor`.
- `indicacoes_de_cliente` e `creditos`.
- `disponibilidade` (agenda própria).
- `assinaturas_anuais`.

**Fase C**
- `integracoes_erp`, `integracoes_crm`, `contas_meta`.

---

## 10. Métricas e metas

| Métrica | Meta | Onde se mede |
|---|---|---|
| Reuniões boas por 100 empresas abordadas | ≥ 2 | contas dos clientes (D15.1, D16.1) |
| Comparecimento | ≥ 70% | contas dos clientes |
| Custo variável por reunião | < R$ 30 | contas dos clientes |
| Própria venda: abordadas → cadastros → pagantes | medir | conta do PJ Closer |
| Onboarding: cadastro → pagamento | medir (substitui o teste, D16.3) | funil do onboarding |
| Clientes pagantes | 20 em 30 dias depois do fim da fase A | D15.2, D18.3 |
| Garantias pagas | < 20% dos clientes do mês | painel do dono |
| MRR | R$ 30 mil (~40 clientes) | 12 meses (D15.4) |
| Margem bruta depois de taxa e imposto | ≥ 60% | sempre |

Se a fase A bater as metas, a meta de 12 meses é revista para cima. Se as garantias passarem de
20%, para tudo e revê a qualificação e o ICP antes de seguir com a fase B.

---

## 11. Fluxo da fase A

1. A conta do próprio PJ Closer aborda empresas B2B no WhatsApp com o link de cadastro.
2. A empresa se cadastra com o CNPJ e cola o site. A IA monta o perfil e a pessoa corrige.
3. Vê o total, a amostra, a estimativa de WhatsApp e uma conversa simulada.
4. Conecta o WhatsApp e o Google Agenda.
5. Escolhe o plano e paga. O agente começa na rampa: 30 por dia até o 3º dia, 40 depois.
6. As 20 primeiras conversas passam pela aprovação do gestor no WhatsApp.
7. Lead qualificado → horários → evento no Google Agenda → ficha ao responsável da roleta →
   lembretes → reunião → resultado (ou "reunião ruim").
8. O painel mostra o dia, o mês, o custo por reunião e o progresso da garantia.

---

## 12. Riscos aceitos

- **Sem teste nem demo** (D16.1, D16.3): a conversão depende da página, da conversa simulada e da
  garantia. Medir cadastro → pagamento desde o primeiro dia.
- **Número principal na API não oficial** (D2.2): mitigado por aviso, aceite, número dedicado
  recomendado, vários números e o plano B.
- **Várias contas no mesmo alvo** (D17.1): o painel do dono mede. Reabrir se as quedas de número
  subirem.
- **Fase A inteira antes da própria venda** (D18.3, D18.4): sem dados da própria venda até lá.
- **Sem advogado** (D24.1): o risco jurídico fica com a marct; reavaliar antes da ligação ou a
  qualquer notificação.
- **Produção autônoma** (D24.2): mitigada pelas travas da seção 13.1.
- **Fase B maior** (D20.3): ver a ordem de corte na seção 13.
- **Garantia sem teste** (D16.3): pode virar o teste de quem não quer ficar. As condições do RF54
  e a meta de garantias abaixo de 20% controlam isso.
- **Fork** (D6.4): portes manuais.
- **Gerente de conta** (D9.2): hoje é o fundador.
- **Nome** (D13.1): "closer" promete fechamento; a página não promete.

---

## 13. Marcos, épicos e issues

### 13.1 Como paralelizar

- **M0 é serial e curto.** Prepara o fork, a infraestrutura, o esquema inteiro da fase A, os
  contratos (eventos e estados) e o desenho. Assim cada épico da fase A tem as tabelas e os tipos
  de que precisa e não toca em arquivo compartilhado.
- **Os épicos da fase A (E1 a E11) rodam em paralelo**, um agente por épico, cada um nos seus
  caminhos. A dependência entre épicos passa pelos contratos de M0.4. Quem depende do outro usa
  um dublê do contrato até o outro chegar.
- **Arquivos compartilhados** (os da lista do `AGENTS.md` do Garimpo) só mudam em issue serial
  (`S`). Épico que precisar de algo novo abre uma issue `S` e segue com dublê.
- **Cada issue:** uma branch, um PR pronto, só squash.
- **Autonomia (D24.2):** os agentes mesclam e publicam em produção sem pedir, com estas travas:
  merge só com CI verde e revisão às cegas; produção só com a fumaça verde; migration destrutiva
  só com snapshot antes; problema em produção se resolve revertendo o app, nunca o banco; aviso ao
  fundador no Telegram a cada produção.
- **Jurídico (D24.1):** toda mudança em Termos, política, LGPD, DPA ou LIA passa por duas revisões
  independentes de IA antes do merge.
- **Contas com aprovação externa (D25.2):** o agente pede ao fundador (Google, Meta, domínio) e
  segue com dublê.
- **Sem prazo (D24.3):** as semanas abaixo são ordem, não data.
- **Tela nova:** mockup aprovado antes do código (issue de desenho no M0.5 ou no início do épico).

### 13.2 M0: fundação (semana 1, serial)

| Issue | O quê | Depende de |
|---|---|---|
| M0.1 | Criar o repositório do fork a partir de um commit marcado da `main` do Garimpo. Remover o que não é do PJ Closer (sites, parceiros, planos e textos do Garimpo, landing). Renomear. Trazer o código sem o histórico do git, com varredura de segredos. Novo `AGENTS.md` a partir do do Garimpo | — |
| M0.2 | Infraestrutura dev e produção: Workers, D1, fila, domínio `pjcloser.co` (ou o comprado), segredos, `entrega.yml` e `deploy.yml`, binding da Receita dividida com o Garimpo (D17.2) | M0.1 |
| M0.3 | Esquema e migrations de toda a fase A (seção 9), camada de dados com dono, `testarIsolamento` entre contas e entre responsáveis | M0.1 |
| M0.4 | Contratos: eventos do motor (desfecho criado, resultado marcado, aprovação pendente, assumir, gatilho de garantia), estados (desfecho, aprovação, garantia), rotas do motor reservadas por módulo | M0.3 |
| M0.5 | `DESIGN.md` da marca e mockups da fase A: onboarding (7 quadros), painel, desfechos, configuração do agente, página de venda, LGPD. Aprovação do fundador | M0.1 (em paralelo a M0.2–M0.4) |

### 13.3 M1: fase A (semanas 2 a 4, épicos em paralelo)

Caminhos propostos no fork. Cada épico é dono dos seus.

- **E1 Conta e papéis** (`shared/conta/`, `src/app/(app)/equipe/`, `shared/db/repos/conta/`)
  - E1.1 Cadastro com CNPJ (RF1)
  - E1.2 Papéis e guarda por papel (RF2)
  - E1.3 Convite de responsável (RF3)
- **E2 Onboarding** (`src/app/(onboarding)/`, `shared/onboarding/`)
  - E2.1 Leitura do site e perfil (RF4)
  - E2.2 Primeira lista e amostra (RF5), usando a busca do E3 pelo contrato
  - E2.3 Estimativa de WhatsApp (RF64)
  - E2.4 Conversa simulada com teto (RF65)
  - E2.5 Conexões obrigatórias e pagamento no fim (RF6, RF7), usando E9
- **E3 Base e busca** (`shared/base/`, `shared/receita/`, `shared/places/`)
  - E3.1 Filtros novos e listas salvas (RF9)
  - E3.2 Decisor do QSA (RF10)
  - E3.3 Contador (RF11)
  - E3.4 Validação sem cota (RF12)
  - E3.5 Importar clientes para suprimir e supressão global (RF13)
  - E3.6 Origem do dado (RF59)
- **E4 Agentes e número** (`shared/agentes/`, `motor/src/campanha/`, `shared/regras/` só leitura)
  - E4.1 Agente a partir de vendedores (RF15)
  - E4.2 Qualquer número com aceite (RF16)
  - E4.3 Identidade (RF18)
  - E4.4 Vários números e plano B (RF68)
  - E4.5 Cadência só WhatsApp (RF19)
- **E5 Conversa** (`shared/agente/`, `motor/src/conversa/`)
  - E5.1 Qualificação configurável (RF27)
  - E5.2 Base aprovada e temas proibidos (RF28)
  - E5.3 Aprovação das 20 primeiras (RF29)
  - E5.4 Assumir com um toque (RF70)
  - E5.5 Saída e supressão global (RF31)
  - E5.6 Inbound no WhatsApp (RF23)
  - E5.7 Bancada do agente B2B: cenários de contador, "não decido", "agora não", "é robô?",
    preço e prazo proibidos
    e escolha do modelo por decisão: Haiku e Sonnet na escrita; Haiku, Sonnet e Jev (Typesafe)
    nas classificações (D25.1, D27)
- **E6 Agenda** (`shared/agenda/`, `motor/src/agenda/`)
  - E6.1 Google OAuth e horários livres (RF32)
  - E6.2 Evento com Meet e convite
  - E6.3 Confirmação e lembretes (RF33)
  - E6.4 No-show (RF34)
- **E7 Responsáveis** (`shared/responsaveis/`, `motor/src/desfechos/`)
  - E7.1 Roleta (RF39)
  - E7.2 Ficha no WhatsApp e no e-mail (RF40)
  - E7.3 Resultado e reunião ruim (RF41, RF75)
- **E8 Resultado** (`src/app/(app)/painel/`, `shared/resultado/`)
  - E8.1 Funil e painel com o dia (RF42, RF43)
  - E8.2 Progresso da garantia (RF76)
  - E8.3 Exportação (RF44)
  - E8.4 Webhook (RF48)
- **E9 Comercial** (`shared/assinatura/`, `shared/pagamento/`, `shared/custo/`)
  - E9.1 Planos e checkout (RF50, RF52)
  - E9.2 Renovação com aviso, sem fidelidade (RF51)
  - E9.3 Garantia: condições e lista para o dono (RF54)
  - E9.4 Custo medido (RF55)
- **E10 Página pública e LGPD** (`src/app/(publico)/`, `src/app/(legal)/`, `src/content/`)
  - E10.1 Página de venda (RF62)
  - E10.2 Remoção (RF60)
  - E10.3 Segurança e LGPD (RF79)
  - E10.4 Termos e política provisórios
- **E11 Operação** (`src/app/(admin)/`, `shared/suporte/`)
  - E11.1 Painel do dono (RF58)
  - E11.2 Suporte de IA com textos do PJ Closer (RF56)

**Dependências principais:**
- E2 usa E3 (amostra), E4 (simulação), E6 (agenda) e E9 (pagamento) pelos contratos.
- E7 usa E6.
- E8 lê o que E5, E6 e E7 gravam.
- Todos começam juntos no dia 1 da semana 2.

**Fechamento da M1 (semana 4):**
- teste de fumaça do caminho cadastro → onboarding → pagamento → primeiro envio no simulador;
- revisão às cegas;
- produção.

### 13.4 M2: própria venda e 20 clientes (semanas 5 a 8, operação)

- M2.1 Configurar a conta do próprio PJ Closer: ICP de empresas B2B dos três setores, desfecho
  com link de cadastro (D16.1).
- M2.2 Medir o funil do onboarding e da própria venda todo dia.
- M2.3 Atender os primeiros clientes e registrar os pedidos deles para ordenar a fase B.
- **Gate:** metas da seção 10 lidas aos 30 dias; tabela de preço fechada com o custo real.

### 13.5 M3: fase B (semanas 5 a 12, em paralelo com a M2)

M3.0 é serial e vem primeiro: esquema e contratos de toda a fase B (seção 9). Depois, os épicos
rodam em paralelo.

- **E12 E-mail frio:** caixas do cliente por OAuth, add-on de domínio e caixas, DNS, aquecimento,
  teto, descadastro, passo de e-mail na cadência, caixas no onboarding (RF20)
- **E13 Ligação:** provedor de voz e telefonia, agente de voz, discador com gravação e transcrição,
  minutos e extra (RF21, RF22, RF69). Começa pela pesquisa de provedor (D23.1) e pela pesquisa
  regulatória da Anatel com revisão dupla (D24.1)
- **E14 Inbound fora do WhatsApp:** chat no site, formulário e Lead Ads (RF24, RF25)
- **E15 Agenda própria** (RF35)
- **E16 Análise de mercado completa e da carteira** (RF14)
- **E17 Orçamento e catálogo** (RF36, RF38)
- **E18 CRM, primeiras ondas** (RF45)
- **E19 Inteligência de prospecção:** lista própria (RF66), gatilhos da Receita (RF67), A/B da
  abertura (RF73), retomada do "agora não" (RF71), indicação do decisor (RF72), dados do LinkedIn
  (RF80) e contato sob demanda (RF81). O LinkedIn começa pela issue de pesquisa (D26.1)
- **E20 Comercial B:** anual (RF53), cliente indica cliente (RF78), relatório semanal (RF77),
  rotina do gerente de conta (RF57)
- **E21 Jurídico e páginas:** Termos, DPA e LIA finais com revisão dupla (RF61); páginas por setor (RF63)

**Ordem de prioridade da fase B** (sem prazo fixo, D24.3, a lista ordena; se um dia for preciso
cortar, é a ordem de corte):
1. catálogo;
2. agenda própria;
3. A/B da abertura;
4. discador (o agente de voz fica);
5. análise completa (a do onboarding fica);
6. gatilhos da Receita.

**Nunca cortar:** E21, anual, garantia, orçamento e e-mail frio.

### 13.6 M4: abertura ao público

Gate:
- textos jurídicos finais com revisão dupla (D24.1);
- garantia nos Termos;
- suporte com prazo público;
- painel do dono com margem por conta;
- garantias pagas abaixo de 20%;
- fumaça dos canais da fase B no simulador.

### 13.7 M5: fase C (depois da abertura, por pedido dos clientes)

- E22 Outlook/Teams (RF74)
- E23 Instagram Direct (RF26)
- E24 Venda no chat (RF37)
- E25 CRM completo (RF46)
- E26 ERP (RF47)
- E27 RD Station e Pipedrive (RF49)
- E28 API oficial do WhatsApp como complemento
- E29 LinkedIn como canal (RF82)

---

## 14. Fora do escopo

- Venda por consultorias, revenda, white label, plano para agências e afiliados (D2.4, D12.2,
  D20.2).
- Fornecedor pago de enriquecimento fora dos usos do RF80 e do RF81 (D9.3, D26).
- Gatilho "contratando vendedor" por vagas (D26.2).
- E-mail frio pela MillionSend ou por qualquer provedor transacional (D17.3b).
- Teste grátis (D16.3).
- Demo com o fundador na própria venda (D16.1).
- Limite de contas por empresa-alvo (D17.1).
- App nativo de loja (D10.4).
- Integração com gateways do cliente na venda no chat.
- Botão ou convite para cancelar por iniciativa do produto.

---

## 15. Pendências

Nenhuma decisão de produto, preço, fornecedor ou processo está em aberto (frente 4 do estudo).
Restam só ações do fundador, pedidas pelos agentes quando chegar a hora (D25.2):

- Busca no INPI (classes 9, 35 e 42) e compra de `pjcloser.com` (e, se quiser, `.com.br` e `.co`
  para redirecionar). Pedida na M0.2.
- Ambientes `dev` e `producao` com os segredos no GitHub deste repositório. Pedidos na M0.2.
- Google Cloud: app OAuth do escopo de agenda e, depois, a verificação do Google. Pedidos no E6.1.
- Contas ou chaves separadas na AbacatePay e na Woovi. Pedidas no E9.1.
- App da Meta para Lead Ads. Pedido no E14.
- Provedor de voz e telefonia: escolhido pela pesquisa no início do E13.
