# Garimpo para empresas: estudo de mercado e decisões

**Início:** 17/12/2026. **Status:** frente 1 fechada (7 rodadas, 17/12/2026); frente 2 fechada (rodadas 8 a 12); direção
consolidada na seção 10. Nome, acesso, metas e PRD ficam para o fim, depois da frente 2.
**Objetivo (revisto na rodada 2):** criar uma marca nova, vendida direto a empresas que precisam
prospectar outras empresas, com um SDR de IA que prospecta, atende, qualifica e marca a reunião na
agenda de um responsável. Ela compete com as consultorias e agências de outbound em vez de usá-las
como canal. O Garimpo segue para freelancers. Terminar num PRD. Cada resposta do fundador entra na seção "Decisões", com a contra-argumentação registrada.

---

## 1. O Garimpo de hoje (ponto de partida)

- **O que é:** um vendedor que prospecta no WhatsApp. Busca empresas no Google Maps e na base de
  CNPJs recém-abertos da Receita, aborda com um agente de IA que fala em primeira pessoa como o
  usuário, conversa até o interesse e passa a conversa a ele.
- **Quem usa:** quem vende para empresa local (sites, sistemas, tráfego, social media, automação,
  produto físico). Na prática, freelancer, dev e agência pequena. base pequena de assinantes
  (número citável, 30/11).
- **Preço:** Essencial R$ 47,90 e Completo R$ 97/mês; vendedor adicional R$ 29,90 (até 3 por
  conta, cada um com número, agente, campanhas e ritmo próprios).
- **Proteção do número:** API não oficial (WhatsMiau, R$ 12 por instância), aquecimento, teto de
  ~40 primeiros contatos por dia por número, ritmos e pausas.
- **O que já existe e serve ao B2B:** vendedores por conta (seção 16), busca por CNAE/cidade nas
  empresas novas da Receita, importação de planilha, aviso de interessado no WhatsApp pessoal,
  suporte ao vivo, programa de parceiros com 30% vitalício (seção 22).
- **O que não existe:** time com papéis (gestor vê vendedores), número da empresa com vários
  atendentes, integração com CRM, nota fiscal e cobrança por CNPJ/boleto, relatório gerencial,
  contrato e DPA, marca do cliente (white label).
- **Experiência anterior:** em 26–30/11 houve um PRD de white label para um consultor (pasta
  `garimpo-whitelabel/`), com Caminho A (marct.co opera, cobra por cliente ativo) e Caminho B
  (código vendido + manutenção de R$ 990/mês). Os clientes desse consultor eram empresas
  recém-abertas que vendem B2B (uniformes, tapetes, brindes). É o terceiro pedido do mesmo tipo.

## 2. A pergunta de fundo

Quando uma consultoria diz "quero vender o Garimpo para empresas", ela pode estar pedindo coisas
muito diferentes:

1. **Indicação:** levar o cliente ao Garimpo e ganhar comissão (o que já existe: 30%).
2. **Revenda com serviço:** vender o Garimpo junto com a consultoria dela (implantação, ICP,
   mensagem, acompanhamento) e cobrar o cliente por fora.
3. **Operação gerenciada:** a consultoria opera o Garimpo pelo cliente (pré-vendas terceirizada,
   SDR como serviço) e entrega conversas ou reuniões.
4. **Marca própria:** o Garimpo com a marca da consultoria (white label), que vira produto dela.
5. **Empresa como usuária direta:** a empresa B2B assina um "Garimpo para empresas" com time,
   gestor e relatórios, e a consultoria só implanta.

O estudo existe para descobrir qual delas (ou que combinação) vale construir.

## 3. Pesquisa de mercado (17/12/2026)

Fontes nos relatórios dos pesquisadores; preços são de páginas comerciais (referência, não
auditoria). "n/e" = não encontrado.

### 3.1 O que a empresa B2B paga hoje para gerar clientes

| Alternativa | Custo | O que entrega |
|---|---|---|
| SDR CLT | salário médio R$ 4.739 + 70–100% de encargos = **R$ 8–9,5 mil/mês**, rampa de ~90 dias | 10–15 reuniões/mês com quota plena → **R$ 550–1.100 por reunião** |
| SDR freelancer | R$ 1.500–6.000/mês | prospecção e agendamento |
| Outbound terceirizado (agência) | R$ 2.490–15.000/mês; gerenciado R$ 10–30 mil; setup R$ 1.990–5.000 | 3–30 reuniões/mês; por reunião realizada R$ 150–990 (TwoPixels: R$ 3.490 fixo + R$ 490–990 por reunião) |
| Consultoria comercial | diagnóstico R$ 1.500–6.000; fee R$ 5–15 mil/mês + success fee | ICP, playbook, scripts, cadência, CRM, painel, rotina de gestão |
| Base de CNPJ (Speedio, Econodata) | R$ 719–1.379/mês por 300–1.000 empresas, fidelidade de 12 meses | só o dado (≈ R$ 1–2,40 por empresa), sem abordagem |
| Pré-vendas (Exact Spotter, Ramper) | R$ 799–2.302/mês + implantação de R$ 5.000 | cadência e roteiro, o humano faz o trabalho |
| CNPJ + agente de IA + WhatsApp (Leads2b) | Essencial R$ 967 (2 usuários, 500 créditos, Agente SDR); R$ 1.697 (6 usuários); R$ 2.997 (8 usuários) | o concorrente mais próximo do Garimpo para empresas |
| "SDR de IA no WhatsApp" BR | ProspectAI R$ 297–1.197; Conectalead R$ 128–480; LeadCNPJ R$ 580; Dialogra ≥ R$ 599; Toolzz ≥ R$ 999; SDR Agent R$ 1.499 + R$ 5.000 de setup | planos maiores: mais números, API para CRM, gerente dedicado |
| AI SDR global (11x, AiSDR, Artisan) | US$ 1,50 por contato a US$ 3.750+/mês | e-mail e LinkedIn; nenhum faz WhatsApp |

**Leitura:** o Garimpo cobra R$ 47,90–97, um décimo do que a empresa já paga pela alternativa mais
barata com agente. Um plano empresarial de R$ 500–2.000 por mês cabe com folga contra R$ 8–9,5 mil
de um SDR.

### 3.2 Como consultorias e SaaS de vendas montam parceria

| Modelo | Exemplos | Números |
|---|---|---|
| Indicação/afiliado | HubSpot, RD, Pipedrive, Agendor, Meetime | 20–30% recorrente, quase sempre com prazo (RD 12 meses; HubSpot até 3 anos). **Os 30% vitalícios do Garimpo já estão no topo.** |
| Revenda | Kommo, Ploomes, Pipedrive Solution Provider | Kommo: parceiro compra com **35% de desconto** (50% após US$ 10 mil), cobra o cliente, vitalício; serviços 100% do parceiro |
| Níveis (tiers) | HubSpot (5 níveis), RD (Bronze a Diamante), Pipedrive | sobe por receita gerida e certificação; benefício alto = leads repassados, diretório, MDF, gerente dedicado |
| White label / "SaaS mode" | GoHighLevel (US$ 497/mês), Zaia (R$ 990 por 10 slots), Conexão Azul (R$ 1.450), Bradial (R$ 16,90 por usuário) | agência define plano e preço, repassa uso com markup de 2–4x; **60–70% das agências do GHL nunca passam de 10 clientes** |

**Leitura:** a consultoria não ganha dinheiro com comissão; ganha com **serviço**: setup e
implantação (R$ 2–20 mil), operação mensal (R$ 2,5–15 mil) e, às vezes, por reunião. Para isso ela
precisa de três coisas que o Garimpo não tem: **ver e operar a conta do cliente** (painel
multi-cliente), **cobrar o cliente** (revenda ou faturamento dela) e **um resultado que ela possa
vender** (reunião ou lead qualificado, com relatório).

### 3.3 Mercado e canal

- 24–25 milhões de empresas ativas; 93,8% micro e pequenas; 12,6 milhões de MEI; só 107–213 mil
  médias e grandes. Quantas vendem B2B: n/e (estimável pela base da Receita, por CNAE, sem MEI).
- ~4,6 milhões de aberturas em 2025 (o fluxo das "Recém-abertas").
- WhatsApp é o melhor canal para lead novo para 75% das equipes (RD Panorama 2026); 68% das
  conversas no WhatsApp já são ativas (a empresa puxa); 57% das empresas **não** usam a API oficial.
- Benchmarks nacionais de resposta a frio, conversão em reunião e ciclo B2B: n/e. **Os dados do
  próprio Garimpo são o benchmark que ninguém tem.**

### 3.4 Riscos que mudam de tamanho quando o cliente é empresa

- **Número banido:** a FAQ do WhatsApp proíbe mensagens automáticas e clientes não oficiais. Para
  freelancer é o chip dele; para empresa pode ser o número institucional. Precisa de número dedicado
  de prospecção e cláusula de risco no contrato.
- **API oficial não resolve a prospecção fria:** exige opt-in e template, custa ~R$ 0,32 por
  mensagem de marketing e, desde 15/01/2026, proíbe "IA de uso geral" (bot de vendas segue
  permitido). Serve depois que o lead respondeu ou para quem já é cliente, não para abrir a
  conversa.
- **LGPD:** legítimo interesse com LIA documentado, origem do dado, identificação na mensagem,
  opt-out e supressão; telefone de MEI e de sócio é dado pessoal. Empresa vai pedir DPA. Parecer
  jurídico recomendado.
- **CDC:** entre empresas, só com vulnerabilidade provada (STJ, finalista mitigada).

### 3.5 Verticais, fluxo do SDR e concorrentes diretos (pesquisa da rodada 3)

**Ranking de verticais para um SDR de IA no WhatsApp** (achável por CNAE/Maps/CNPJ novo, dono
decide, venda pede reunião, LTV paga R$ 150–500 por reunião, cultura de prospecção):

| # | Vertical | Por quê | Gatilho empresa nova | Quanto pagaria por reunião (estim.) |
|---|---|---|---|---|
| 1 | Contabilidade | honorário R$ 150–1.500/mês, LTV R$ 15–40 mil; sócio decide; contador reclama de falta de processo comercial | **sim, o mais forte** (troca de contador nos 3 primeiros meses) | R$ 150–300 |
| 2 | SST / medicina do trabalho | NR-1 com riscos psicossociais em fiscalização desde 26/05/2026; contrato anual | sim (1º funcionário) | R$ 150–250 |
| 3 | Energia (solar comercial, mercado livre) | projeto de R$ 50–500 mil; ~10 mil migrações em 2026 | não | R$ 300–800 |
| 4 | Corretoras (saúde PME, benefícios, seguros) | comissão vitalícia; já vivem de WhatsApp ativo | sim (2 vidas já fecham) | R$ 150–300 |
| 5 | Segurança eletrônica | setor de R$ 14 bi (+16%); reunião = visita técnica | parcial (inauguração) | R$ 150–300 |
| 6 | Software para PME (ERP, PDV, ponto) | cultura de demo; comprador sofisticado | sim | — |
| 7 | Telecom / internet empresarial | contrato de 12–36 meses | sim | menor |
| 8 | Terceirização / limpeza / facilities | contrato de R$ 3–50 mil/mês | não | R$ 400–1.000 |

- **Venda que fecha no chat, sem reunião:** certificado digital, banco PJ, maquininha (gatilho
  empresa nova, ticket baixo). Pedem um modo "fechar no WhatsApp" com link de compra.
- **Venda por orçamento ou catálogo:** uniformes, EPI, brindes, gráficas, distribuidor food service.
  Pedem um modo "orçamento/pedido" em vez de reunião.
- Empresas novas úteis ao B2B: ME + EPP ≈ 1,13 milhão por ano (≈ 95 mil por mês); MEI raramente
  compra B2B de ticket alto.

**Fluxo completo de um SDR (o que automatizar)**
1. ICP e lista: CNAE, porte, raio, idade da empresa, regime, sinais do Maps. 100% automatizável.
2. Decisor: sócio-administrador no QSA (nome para personalizar). O telefone da Receita muitas vezes
   é do contador que abriu a empresa: detectar "sou o contador".
3. Personalização: nome do sócio, bairro, tempo de empresa, gancho do setor (ex.: NR-1).
4. Cadência: follow-ups trazem ~59% das respostas (dados de e-mail); após o 3º toque sobem os
   pedidos de saída. Hipótese para WhatsApp: 3 toques em 7–10 dias, parada em qualquer "não".
5. Qualificação: 3–4 perguntas configuráveis por vertical (necessidade agora, quem decide, prazo,
   porte como proxy de verba) e critérios de corte.
6. Objeções: biblioteca por vertical, incluindo "quem te passou meu número?" (origem pública e saída).
7. Agendamento: 2–3 horários concretos (melhor que link no WhatsApp), reunião em até 72 h
   (no-show 12,4% em 0–7 dias contra 23% em 8+), evento na agenda com Meet ou endereço,
   confirmação ativa e lembrete 24 h e 1 h (−28 a −40% de no-show). Mediana de no-show B2B 13,5%;
   outbound frio 25–35%.
8. Handoff: ficha ao responsável (empresa, CNPJ, sócio, porte, respostas, objeções, trecho da
   conversa, por que topou).
9. No-show: mensagem 5–10 min depois com 2 novos horários; nova tentativa em 48 h; nutrição em
   30–60 dias.
10. Inbound: responder em até 5 min aumenta 100x a chance de contato (InsideSales); só 7,7% das
    empresas respondem em 5 min.

**Agenda e CRM:** Google domina a PME pequena, Microsoft aparece em quem já é Windows; 51% das
empresas não usam CRM; entre as que usam: Pipedrive 16%, RD CRM 15%, HubSpot 13%. Ordem sugerida:
ficha + lista própria no MVP, depois RD e Pipedrive, depois webhook.

**Concorrentes diretos**
- **Leads Per Hour (BR):** o mais próximo; IA do primeiro contato ao agendamento, e-mail e WhatsApp;
  R$ 1.347 / R$ 3.729 / R$ 4.921 por mês, **contrato anual**, venda por demo, mira time de pré-vendas
  já montado.
- **Leads2b (BR):** base CNPJ + CRM + Agente SDR + WhatsApp; R$ 367 / 967 / 1.697 / 2.997.
- **RD Station** (criador de agentes, out/2026) e **Agendor Ava** (agente interno, não prospecta):
  vizinhos que podem virar concorrentes.
- **Kits de WhatsApp com IA** (Kommo, Wati, SleekFlow) e freelancers de "SDR no n8n": demanda
  confirmada, atendida por gambiarra; não geram lista nem fazem outbound.
- **Fora:** Artisan (US$ 2–5 mil/mês, anual), MeetChase (US$ 39 + US$ 250 por reunião realizada,
  sem anual), agências pay-per-meeting (US$ 250–900 por reunião).
- **Lacuna:** ninguém no Brasil une base própria (Maps + CNPJ novo), outbound no WhatsApp, inbound
  e agenda do dono, com preço em reais para PME e sem fidelidade.

**Como a PME compra:** até ~R$ 500/mês compra sozinha; de R$ 1–5 mil quer demo curta ou setup
assistido; acima, piloto. Concorrentes usam demo + anual; a brecha é mensal sem fidelidade.
Anúncio: Meta é o canal de volume (custo por lead B2B ~US$ 140, contra LinkedIn US$ 202 e Google
US$ 524, dados globais); páginas por vertical e associações setoriais (Sescon, CRCs, ABESE).
O próprio produto marca as demos da marca nova: a melhor demonstração possível.

### 3.6 Leads2b como referência (planos e soluções, lidos em 17/12/2026)

**Planos** (mensal, Básico e Essencial sem fidelidade; anual até 15% menor; teste de 7 dias sem
cartão que volta ao Grátis):

| Plano | Preço | Usuários | Créditos de prospecção | Créditos de IA | Diferencial |
|---|---|---|---|---|---|
| Grátis | R$ 0 | 1 | 10 | 100 | CRM, inbox |
| Básico | R$ 367 | 1 | 200 | 500 | mercado-alvo, enriquecimento, automação de e-mail |
| Essencial | R$ 967 | 2 | 500 | 3.800 | agentes de IA, conversa no WhatsApp, API e webhooks, Pipedrive e RD |
| Profissional | R$ 1.697 | 6 | 1.500 | 5.000 | **Agente SDR**, automação de WhatsApp, distribuição de limite, Health Score, ERPs |
| Avançado | R$ 2.997 | 8 | 3.000 | 8.000 | metas, scripts, gerente de contas |
| Enterprise | sob consulta | — | 10.000 | — | contrato sob medida |

Usuário extra R$ 99–249; 100 créditos de prospecção R$ 179 (excedente R$ 1,99); API oficial do
WhatsApp R$ 499; Smart Coach R$ 899. **O Agente SDR só entra no plano de R$ 1.697.**

**O que a Leads2b é:** um CRM com base de empresas, automação de e-mail e WhatsApp e IA por cima.
Não lista setores; vende por caso de uso.

**Mapa para a marca nova** (adotar, adaptar ou deixar de fora):

| Recurso da Leads2b | Marca nova |
|---|---|
| Mercado-alvo a partir dos melhores clientes | **adaptar:** importar a lista de clientes e sugerir o ICP (CNAE, porte, região) |
| Base de empresas e revelação por crédito | **adotar com o que já existe:** Maps + Receita; o plano mede empresas abordadas, não "revelação" |
| Enriquecimento | **adaptar:** sócio do QSA, porte, idade, site, nota do Maps, sem pagar fornecedor |
| Agentes de IA e Agente SDR | **núcleo:** já no plano de entrada (lá só a partir de R$ 1.697) |
| Inbox, distribuidor de leads, formulários, Meta Ads | **adaptar ao inbound:** formulário, link, anúncio de cadastro e número entram no agente; roleta de responsáveis |
| Calendário, videoconferência | **núcleo:** agenda própria + Google/Microsoft com Meet/Teams |
| Formulários de qualificação | **núcleo:** perguntas e critérios de corte do gestor |
| CRM com funis, orçamentos, metas, Health Score | **fora da 1.0:** lista de reuniões e resultado de cada uma; o CRM da empresa recebe por webhook |
| API, webhooks, Pipedrive, RD | **depois do MVP**, nessa ordem |
| Automação de e-mail, landing pages, VoIP, transcrição | **fora** (o canal é WhatsApp) |
| Dashboards | **adaptar:** abordadas, respostas, qualificadas, reuniões, comparecimento, custo por reunião |
| Usuários e papéis | **adaptar:** dono/gestor e responsáveis (closers) |

## 4. Diagnóstico: por que o Garimpo de hoje não é o que a empresa precisa

O Garimpo foi desenhado para "uma pessoa que vende para empresa local". A empresa B2B muda quase
todos os eixos:

| Eixo | Garimpo hoje (freelancer) | Empresa B2B |
|---|---|---|
| Quem decide a compra | o próprio usuário | dono ou gestor comercial; quem opera é o vendedor |
| Alvo | empresa local pelo nicho e cidade no Maps | ICP por CNAE, porte, região, tempo de abertura, regime, e o **decisor** (sócio do QSA) |
| Resultado | "interessado" passado ao usuário | **reunião qualificada** na agenda do vendedor, com critérios escritos |
| Número | o chip do usuário, qualquer um | números dedicados de prospecção por vendedor; número institucional protegido |
| Time | até 3 vendedores numa conta, sem gestor | gestor + N vendedores, papéis, carteira, território, roleta |
| Quem não abordar | bloqueio manual | base de clientes e de oportunidades do CRM como supressão |
| Onde o lead vai | aviso no WhatsApp pessoal | CRM da empresa (RD, Pipedrive, HubSpot, Ploomes, Agendor) por webhook ou integração |
| Mensagem | agente fala como o usuário, solto | tom de marca, mensagem aprovada pelo gestor, auditoria |
| Prova de valor | conversas | relatório: abordadas, respostas, interessados, reuniões, custo por reunião |
| Cobrança | Pix/cartão no CPF | CNPJ, nota fiscal, boleto, contrato anual |
| Compromisso | assinatura mensal | implantação + fee; fidelidade aceita (é o padrão do setor) |
| Quem implanta | o usuário sozinho | a consultoria (é onde ela ganha) |

## 5. Caminhos possíveis (hipóteses para as enquetes)

**Forma do produto**
- **F1, workspace Empresa no Garimpo:** mesmo app e marca, um plano "Empresas" que liga time,
  gestor, CRM, relatórios e faturamento. Menor custo; risco de a marca "para freelancer" afastar a
  empresa.
- **F2, marca e entrada próprias, mesmo motor:** outra landing, outro onboarding e outra cobrança
  (por exemplo `empresas.garimpo...` ou marca nova), mesmo banco e motor. Posicionamento limpo; mais
  telas.
- **F3, produto separado só pelo canal:** sem venda direta à empresa; só consultorias vendem e
  implantam.

**Modelo de canal (o que a consultoria vende)**
- **C1, indicação (hoje):** 30% vitalício. Não resolve o pedido.
- **C2, parceiro certificado com revenda:** desconto sobre a lista (35–50%), painel multi-cliente,
  a consultoria cobra o cliente e fica com 100% da implantação e da operação.
- **C3, operação gerenciada:** a consultoria opera as contas dos clientes e vende reunião ou fee;
  o Garimpo entrega o painel de operador e os relatórios.
- **C4, marca própria:** a consultoria vende com a marca dela (o caminho de novembro).

**O que o produto entrega**
- **R1:** interessado passado ao vendedor (hoje).
- **R2:** lead qualificado por critérios definidos pelo gestor.
- **R3:** reunião marcada na agenda do vendedor.

**Preço** (a decidir): por número/vendedor (R$ 300–600 cada), por pacote de empresas abordadas,
por lead qualificado ou reunião, ou plano por faixa de time + implantação.

### 5.1 Conta de margem: por agente e empresas abordadas ou por usuário e créditos

Estimativa com os custos do Garimpo (`shared/custo/precos.ts` e seção 6 das decisões): conexão
WhatsMiau R$ 12 por número; IA hoje R$ 15–30 por cliente com um número (Haiku e DeepSeek);
Google Maps US$ 35 por mil chamadas (≈ R$ 0,19 por chamada, com até 20 empresas); Receita sem custo
por consulta; Cloudflare quase fixo. Câmbio R$ 5,40. **A medir no piloto.**

**Custo de um agente (um número) por mês, na capacidade cheia:** o teto de ~40 primeiros contatos
por dia dá ~800 empresas abordadas em 22 dias úteis. Com cadência de 3 toques, qualificação e
agendamento (conversas mais longas que no Garimpo), a IA fica em ~R$ 0,04–0,06 por empresa abordada.

| Item | Por empresa abordada | Por agente cheio (800/mês) |
|---|---|---|
| IA (abordagem, follow-ups, conversa, agendamento) | R$ 0,04–0,06 | R$ 32–48 |
| Busca (Maps; Receita grátis) | R$ 0,01–0,02 | R$ 8–16 |
| E-mail de cadência | ~R$ 0,005 | ~R$ 4 |
| Conexão WhatsApp | — | R$ 12 |
| **Total variável** | **≈ R$ 0,07–0,10** | **≈ R$ 56–80** |
| Usuário (login, telas) | — | ≈ R$ 0 |

Inbound soma IA por conversa recebida (≈ R$ 0,05–0,15 cada); precisa de franquia por plano.

**Comparação dos dois modelos**

| | Agentes + empresas abordadas | Usuários + créditos (Leads2b) |
|---|---|---|
| Custo acompanha a receita? | **sim**: cada empresa abordada custa ≈ R$ 0,08; o preço por empresa fica ~10x acima | não: o usuário custa zero e o crédito de IA é opaco |
| Margem bruta típica (antes de taxa e imposto) | ~75–85% em todos os planos (estável) | 90%+ em plano com poucos créditos usados; cai em cliente que usa muito IA |
| Clareza para o comprador | alta: "1 agente aborda até 800 empresas por mês" | baixa: "créditos de IA" confundem (a Leads2b nem define o que consome) |
| Casa com o produto? | sim: o teto por número é físico (proteção do número) | não: mais usuário não gera mais reunião |
| Atrito na roleta | nenhum: responsáveis entram sem pagar | cobrar por closer desestimula distribuir reunião |
| Expansão de receita | mais agentes e pacotes de empresas | mais assentos e créditos |

**Exemplo de tabela agressiva** (abaixo da Leads2b, que só tem Agente SDR a partir de R$ 1.697):

| Plano | Preço | Agentes | Empresas abordadas/mês | Usuários | Custo variável | Margem bruta* |
|---|---|---|---|---|---|---|
| Inicial | R$ 297 | 1 | 500 | 3 | ≈ R$ 50 | ≈ 71% |
| Crescimento | R$ 697 | 2 | 1.500 | 10 | ≈ R$ 145 | ≈ 67% |
| Escala | R$ 1.497 | 5 | 4.000 | ilimitados | ≈ R$ 380 | ≈ 63% |

\* Depois de taxa de cartão (~5,8%) e imposto (6% no Simples a partir de jan/2027); sem CAC, suporte
e desenvolvimento. Extras: agente adicional e pacote de +500 empresas.

**Leitura:** os dois modelos têm margem alta; a diferença é que **por agente e empresas abordadas
a margem é previsível e o preço explica o valor**, enquanto usuário e crédito ganham mais só em
quem usa pouco. Recomendação: cobrar por agentes + empresas abordadas, com usuários generosos
incluídos e franquia de conversas de inbound.

## 6. Decisões (por enquete)

### Rodada 1 (17/12/2026): o pedido das consultorias

- **D1.1, o pedido:** revender o Garimpo a empresas que vendem B2B. Uma consultoria quer vender o
  Garimpo junto com a consultoria dela; outra quer oferecer o Garimpo às empresas em vez de
  construir uma solução própria. Leitura do fundador: o Garimpo de hoje não reflete o que a empresa
  precisa, e o B2B pede mais automação e um produto moldado a ele.
- **D1.2, cliente final:** indústria e distribuidor, serviço B2B e empresas recém-abertas.
- **D1.3, porte:** mistura de pequena (1–5 vendedores, sem gestor) e média (gestor com time e CRM).
- **D1.4, apetite:** produto novo se o estudo mostrar mercado (páginas, app, cobrança próprios).
- **Contraponto registrado:** com a base pequena de assinantes do Garimpo, um produto novo divide a atenção do fundador e o
  B2C ainda está achando o preço (tabela de 11/12). A favor: o ticket empresarial é 10x maior e há
  três canais pedindo. Por isso a recomendação é **mesmo motor, entrada própria**, e começar por
  um piloto com as consultorias antes de construir tudo. O porte misto pede que o produto funcione
  sem gestor (pequena) e com gestor (média): dois níveis de plano, não dois produtos.

### Rodada 2 (17/12/2026): resultado, número, forma e canal

- **D2.1, resultado:** reunião marcada na agenda do responsável da empresa, depois de qualificar
  pelos critérios dela.
- **D2.2, número:** qualquer número, como hoje; a empresa decide e assume o risco.
  - **Contraponto:** para freelancer o banimento custa um chip; para empresa pode custar o número
    que recebe clientes. Mantida a escolha, o PRD vai pedir: aviso de risco forte na conexão,
    número dedicado como recomendação padrão da tela, cláusula de risco no contrato e, para o
    inbound, a alternativa da API oficial (rodada 3).
- **D2.3, forma:** **marca nova separada**, com nome e domínio próprios, posicionada só para
  empresa, sobre o mesmo motor do Garimpo.
  - **Contraponto:** marca nova começa sem SEO, sem prova social e sem o alcance do viral; a favor,
    a marca Garimpo fala com freelancer e afastaria o dono de empresa. Motor, proteção do número e
    dados da Receita são reaproveitados.
- **D2.4, canal (resposta livre do fundador):** nada de vender por consultorias. A marca nova vende
  **direto à empresa** e toma o mercado das consultorias e agências de outbound. O estudo passa a
  mirar onde a empresa que prospecta outras empresas precisa disso e como automatizar o máximo do
  SDR: prospecção, atendimento dos leads e marcação de reuniões na agenda de um responsável, que
  assume a partir da reunião.
  - **Contraponto:** o canal das consultorias era aquisição grátis; venda direta B2B tem custo de
    aquisição maior e ciclo mais longo que o B2C. Consultorias e agências viram concorrentes ou,
    mais tarde, clientes (agência de outbound usando o produto para atender os clientes dela). O
    programa de parceiros de 30% segue valendo só para o Garimpo.
  - **Efeito:** os caminhos C2–C4, F1 e F3 da seção 5 ficam descartados.

### Rodada 3 (17/12/2026): escopo do SDR

- **D3.1, inbound:** ativo e inbound desde o início. O agente também atende quem chega sozinho
  (anúncio, site, Instagram) e marca reunião.
  - **Contraponto:** o inbound chega pelo número institucional; ligá-lo na API não oficial arrisca
    justamente o número que recebe clientes. Só que o inbound é o caso em que a **API oficial é
    permitida e segura** (o lead puxou a conversa; resposta de serviço é grátis em 24 h).
    Recomendação: outbound por números dedicados (não oficial) e inbound pela API oficial no número
    da empresa. Vai para enquete (rodada 4).
- **D3.2, responsáveis:** um ou vários, com roleta (rodízio, região ou segmento), cada um com sua
  agenda.
- **D3.3, agenda:** Google Agenda + Meet, Outlook/Teams e uma agenda dentro do produto (para quem
  não usa nenhuma).
  - **Contraponto:** três integrações na 1.0 é muito. Ordem recomendada: agenda própria + Google na
    1.0, Outlook em seguida.
- **D3.4, preço (resposta livre do fundador):** planos do básico ao avançado inspirados nos da
  Leads2b (R$ 367 / 967 / 1.697 / 2.997, por usuários e créditos), montados conforme as features
  existirem, com preço **mais agressivo** que o deles, desde que com boa margem depois de testes de
  custo.
  - **Contraponto:** em B2B, preço baixo demais sinaliza amador e não paga a venda assistida (demo,
    setup). A Leads2b vende crédito de dado; a marca nova vende reunião, que vale R$ 150–1.100 para
    o comprador. Sugestão: ancorar o discurso no custo por reunião contra SDR e agência e ficar
    abaixo da Leads2b no preço de entrada. O custo real por agente (IA, WhatsMiau, Maps, Receita)
    precisa ser medido antes de fechar a tabela.

### Rodada 4 (17/12/2026): setores, inbound, desfechos e venda

- **D4.1, setores:** contabilidade, SST e corretoras com playbook pronto **e** um modo horizontal
  (qualquer B2B, perfil genérico que a empresa preenche). Usar as soluções da Leads2b como
  referência para enriquecer features e casos de uso (seção 3.6).
  - **Contraponto:** horizontal desde o início dilui a mensagem dos anúncios e das páginas. Proposta:
    a página principal fala com qualquer empresa B2B, e as páginas e anúncios por setor começam pelos
    três.
- **D4.2, número do inbound:** tudo na API não oficial, inclusive o número principal da empresa.
  - **Contraponto (forte):** é o número que recebe clientes; banido, a empresa para de atender. O
    PRD vai prever: aviso de risco específico ao conectar o número que recebe clientes, aceite
    explícito, ritmo de envio do outbound sempre separado do inbound e, mais tarde, a API oficial
    como complemento pago (a Leads2b vende assim: R$ 499 por 500 templates e 3.000 mensagens).
- **D4.3, desfechos além da reunião** (orçamento, venda no chat): decidir depois, com mais dados.
- **D4.4, como vender:** self-service com teste, como o Garimpo, sem demo obrigatória.
  - **Contraponto:** o self-service limita o preço de entrada a uns R$ 500 e pede onboarding que
    deixa o agente pronto sozinho (ICP, qualificação, agenda). A Leads2b também faz assim: teste de 7
    dias sem cartão e plano grátis. Os planos de cima podem ganhar implantação assistida opcional.

### Rodada 5 (17/12/2026): CRM, canais, unidade do plano e papéis

- **D5.1, CRM:** CRM completo como a Leads2b (funis, orçamentos, metas, tarefas).
  - **Contraponto (forte):** é o maior aumento de escopo do estudo inteiro e coloca a marca nova de
    frente com RD, Pipedrive, Agendor, Ploomes e a própria Leads2b, que têm anos de CRM. O
    diferencial que ninguém tem é o SDR que acha, aborda e agenda; o CRM é onde todos já estão. A
    recomendação é fasear: 1.0 com o funil que o SDR alimenta (lead → conversa → qualificado →
    reunião → resultado) e o resto do CRM em ondas, medindo quantos clientes não têm CRM (51% no
    mercado). Vai para enquete (rodada 6).
- **D5.2, canais:** WhatsApp + e-mail.
  - **Contraponto:** e-mail estava fora do escopo do Garimpo; aqui é marca nova, então vale como
    exceção registrada. E-mail frio pede domínios de envio separados do domínio da empresa,
    aquecimento, SPF/DKIM/DMARC, opt-out em toda mensagem e controle de reputação; o e-mail da
    Receita muitas vezes é do contador. Proposta: e-mail como toque da cadência quando o WhatsApp não
    responde ou não existe, nunca o canal principal.
- **D5.3, unidade do plano:** o fundador pediu a conta de margem antes de decidir (seção 5.1).
- **D5.4, papéis:** gestor (configura agentes, ICP, roleta; vê tudo) e responsáveis (recebem e veem
  só as reuniões e conversas deles).

### Rodada 6 (17/12/2026): unidade, CRM em ondas, e-mail e código

- **D6.1, unidade do plano:** agentes + empresas abordadas por mês, com usuários incluídos (conta da
  seção 5.1). A tabela-exemplo (R$ 297 / 697 / 1.497) é ponto de partida, não preço fechado.
- **D6.2, CRM:** em ondas. A 1.0 traz o funil que o SDR alimenta (lead → conversa → qualificado →
  reunião → resultado); orçamentos, metas e tarefas nas ondas seguintes, até o CRM completo.
- **D6.3, e-mail:** canal igual ao WhatsApp, com cadências multicanal configuráveis pelo gestor e
  domínio da própria empresa.
  - **Contraponto:** enviar frio pelo domínio principal da empresa arrisca o e-mail do dia a dia
    dela (o mesmo problema do número, agora no e-mail). O PRD vai exigir subdomínio ou domínio
    secundário de envio, SPF/DKIM/DMARC conferidos antes do primeiro envio, aquecimento, teto por
    caixa e opt-out em toda mensagem; e o custo de envio entra na conta de empresas abordadas. O
    e-mail da Receita muitas vezes é do contador: a cadência precisa tratar "não sou o dono".
- **D6.4, código:** repositório separado, um fork do Garimpo.
  - **Contraponto:** cada melhoria do motor, do agente e da proteção do número passa a ser portada à
    mão nos dois lados (o PRD do white label de novembro previa o mesmo "porte registrado"). A favor:
    o modelo de dados muda muito (conta com vários usuários e papéis, agendas, e-mail, CRM) e o
    Garimpo fica livre disso. Para reduzir o custo: fork a partir de um commit marcado da `main`,
    registro de portes e, se doer, extrair depois as peças comuns (proteção do número, provedor de
    WhatsApp, Receita) para um pacote compartilhado.

### Rodada 7 (17/12/2026): teste, lançamento, integrações e jurídico

- **D7.1, teste:** 7 dias com cartão, com cota limitada de empresas abordadas no período.
- **D7.2, lançamento:** primeiro na própria venda: a marca nova prospecta empresas B2B para vender
  a si mesma antes de abrir ao público.
  - **Contraponto:** é a melhor prova e gera os primeiros números reais (resposta, reunião,
    comparecimento, custo), mas só para um ICP (quem compraria a marca nova), não para contabilidade,
    SST e corretoras. E combina mal com a venda self-service se o desfecho for "reunião com o
    fundador": o objetivo do agente nessa fase deve ser **levar ao teste** (link do cadastro), com a
    demo só para quem pedir. Depois dessa fase, um piloto curto com clientes dos três setores antes
    da abertura continua recomendado.
- **D7.3, integrações:** webhook genérico na 1.0 (serve Zapier, Make e qualquer CRM); RD Station CRM
  e Pipedrive nativos em seguida.
- **D7.4, jurídico:** Termos de uso e DPA próprios, teste de legítimo interesse (LIA) documentado e
  parecer de advogado antes de abrir.

## 7. Esboço do produto (base do PRD)

**Retrato congelado no fim da frente 1 (17/12/2026).** As decisões da frente 2 entram na seção 9 e
podem rever este esboço; onde conflitarem, vale a frente 2.

Consolidado das rodadas 1 a 7. Nome provisório: **marca nova**.

- **O que é:** um SDR de IA vendido direto a empresas que vendem para empresas. Acha empresas
  (Google Maps, base da Receita, lista importada), aborda no WhatsApp e no e-mail, atende quem chega
  sozinho, qualifica pelos critérios da empresa e marca a reunião na agenda de um responsável.
- **Para quem:** empresas B2B pequenas e médias. Playbooks prontos para contabilidade, SST e
  corretoras; modo horizontal para qualquer B2B.
- **Contra quem:** SDR CLT (R$ 8–9,5 mil/mês), agências de outbound e consultorias de pré-vendas
  (R$ 2,5–15 mil/mês), Leads Per Hour (anual, a partir de R$ 1.347) e Leads2b (Agente SDR só a partir
  de R$ 1.697).
- **Núcleo da 1.0:**
  1. ICP por setor, CNAE, porte, raio e idade da empresa; decisor pelo QSA; supressão de clientes.
  2. Agentes (um número cada) com ritmo e proteção herdados do Garimpo; qualquer número, com aviso.
  3. Cadências WhatsApp + e-mail configuráveis pelo gestor (domínio da empresa, com as travas da
     D6.3).
  4. Inbound: formulário, link, anúncio e número da empresa entram no agente, resposta em segundos.
  5. Qualificação configurável (perguntas e critérios de corte).
  6. Agendamento: agenda própria + Google Agenda/Meet + Outlook/Teams; 2–3 horários em até 72 h;
     confirmação e lembretes 24 h e 1 h; reengajamento de no-show.
  7. Roleta de responsáveis; ficha de passagem no WhatsApp e no e-mail.
  8. Funil próprio (lead → conversa → qualificado → reunião → resultado) e painel de resultados
     (abordadas, respostas, qualificadas, reuniões, comparecimento, custo por reunião).
  9. Papéis: gestor e responsáveis.
  10. Webhook para CRM externo.
- **Ondas seguintes:** RD e Pipedrive nativos; CRM completo (orçamentos, metas, tarefas); outros
  desfechos (orçamento, venda no chat), se os dados pedirem; API oficial do WhatsApp como
  complemento.
- **Preço:** agentes + empresas abordadas por mês, usuários incluídos; referência R$ 297 / 697 /
  1.497, abaixo da Leads2b, a fechar com o custo medido.
- **Venda:** self-service, teste de 7 dias com cartão; o próprio produto prospecta os primeiros
  clientes.
- **Código:** fork do Garimpo em repositório separado.
- **Jurídico:** Termos, DPA, LIA e parecer antes de abrir.

## 8. Perguntas abertas

- Nome, domínio e identidade visual da marca nova.
- Preço final por plano e cota de teste, depois de medir custo e conversão na fase da própria venda.
- Onboarding self-service: como o agente fica pronto sozinho (ICP sugerido pela lista de clientes,
  perguntas de qualificação por setor, conexão de agenda e número).
- Regras da roleta (rodízio, região, segmento, carga) e o que acontece quando o responsável não tem
  horário em 72 h.
- Franquia de conversas de inbound por plano.
- Metas de sucesso da fase da própria venda e do piloto (taxa de resposta, reunião por 100 empresas,
  comparecimento, custo por reunião).
- Ordem das ondas do CRM.
- Quem cuida do suporte e da operação da marca nova (o fundador sozinho?) e como ela divide atenção
  com o Garimpo.

## 9. Frente 2: Leads2b, concorrentes e objeções (aberta em 17/12/2026)

**Pedido do fundador:** mapear tudo o que a Leads2b oferece, o tamanho dela, as reclamações dos
clientes dela e de CRMs (Reclame Aqui, fóruns, avaliações) e os concorrentes parecidos; ver o que
eles fazem mal para melhorar e o que fazem bem para incluir. A marca nova vai atuar explicitamente
no espaço vazio: **base própria de empresas + abordagem no WhatsApp + atendimento de quem chega
sozinho + reunião na agenda, sem fidelidade.** Só depois de esgotar a frente 2 vêm nome, acesso,
metas e PRD.

### 9.1 Leads2b por dentro (pesquisa de 17/12/2026)

**Empresa:** Curitiba, fundada no fim de 2016 (Eduardo Langowski, CEO; Leonardo De Bona; Vinicius
Ruoso, ex-dono da ReceitaWS, que a Leads2b comprou). Captou ~R$ 34,5 mi (R$ 4,5 mi anjos; R$ 10 mi
ABseed e Order em jan/2020; R$ 20 mi Série A da Crescera em mai/2022). Clientes: +1.000 (2020),
~2.000 PMEs com tíquete médio de **R$ 1.300/mês** (2022, meta de 4.000), e o site de 2026 ainda diz
"+2 mil". Equipe no LinkedIn: 117 (2022) → 91 (2023) → 82 (2024). Abriu franquia em 2025 (a partir de
R$ 60 mil). Receita estimada ~R$ 31 mi/ano em 2022 (2.000 × R$ 1.300; conta nossa). **Leitura:**
base parada há 4 anos e equipe encolhendo; o reposicionamento "GTM IA All-in-one" é a aposta.

**Produto, módulo por módulo**
- **Base de empresas:** 28 mi de CNPJs ativos; filtros de UF a CEP, CNAE, funcionários e faturamento
  estimados (beta), natureza, sócio, data de abertura, porte, matriz/filial, site, capital social,
  Simples/MEI; listas salvas.
- **Análise de mercado ("Gestor de Mercado"):** com filtros aplicados mostra totais, capital, idade
  média, cidades, top 10 CNAEs, mapa do Brasil, abertas no ano, presença em redes, quantas já estão no
  funil; analisa a carteira atual do cliente para achar o ICP. **Ponto forte real.**
- **Revelar:** e-mails e telefones "validados por robôs", de "dados públicos na internet"; consome
  crédito (R$ 1,99 o extra; expira no mês).
- **Agente SDR:** só o papel **"SDR Inbound"**; o **"BDR Outbound" está "em breve"** (não prospecta a
  frio). WhatsApp pela API oficial e chat do site; qualificação, tom, critérios de reunião, passagem
  ao humano, lembretes. Agenda: a reunião **vira atividade no CRM**; "integração com agendas externas
  em breve". Só do plano Profissional (R$ 1.697) para cima, consumindo créditos de IA.
- **WhatsApp:** só API oficial. Exige Business Manager verificado e CNPJ, **apagar a conta do número
  e o número deixa de funcionar no app**; add-on pago por templates e mensagens; chatbot visual sem
  IA que só responde quem puxa a conversa. Termos: banimento é responsabilidade do cliente.
- **CRM:** funis, playbooks, orçamentos, pedidos, metas, dashboards, Health Score; ERPs (Omie, Bling,
  Siger, WinThor, Alterdata), Lead Ads, Gmail/Outlook, API e webhooks; migração de Pipedrive e RD.
- **Marketing:** landing pages, Smart Forms, fluxos de e-mail, rastreio, jornadas.
- **Outros:** VoIP com transcrição, LIA (copiloto no CRM), Smart Insights, Smart Coach (R$ 899),
  Smart Badge (crachá que grava venda presencial), extensão do Chrome, app iOS fraco (sem as
  conversas de WhatsApp), filtro Anvisa.
- **Fluxo:** teste de 7 dias sem cartão → plano Grátis → buscar → revelar → funil → o **humano**
  dispara template, e-mail ou ligação → chatbot ou Agente SDR inbound atende → reunião no CRM.

**Contrato (Termos de 17/07/2023):** renovação automática com 30 dias de aviso (9.1), contrato que
não pode ser rompido na vigência (9.2), multa sem percentual definido (4.5), pagamentos não
reembolsáveis (4.5, 9.4). "Sem fidelidade" só aparece no Básico e no Essencial. Mensal só no cartão.

**Reclamações:** Reclame Aqui "sem reputação definida", 173 reclamações no total; categorias
"Cancelamento" (19), "Não consigo cancelar" (12), "Propaganda enganosa" (9). Casos: multa de 30% no
plano GTM Profissional; renovação anual sem estorno; multa de mais de R$ 5 mil depois de prometer
cancelar sem multa; boletos automáticos após o pedido de cancelamento; "não entregam o básico";
falhas de implantação; dados pessoais não removidos. B2B Stack 3,9 (8 avaliações): custo-benefício,
interface pouco intuitiva, suporte lento, falta de plano para pequena empresa, "contatos incorretos
ou sem poder de decisão" (precisava de um SDR só para triar). Capterra: "muito fraco como CRM",
"engessada". Resposta média de 27 dias (mai–out/2026).

### 9.2 Concorrentes parecidos (pesquisa de 17/12/2026)

| Empresa | Base própria | WhatsApp | Agente IA | Agenda | CRM | Entrada | Fidelidade | Reclamação marcante |
|---|---|---|---|---|---|---|---|---|
| Leads2b | sim | oficial, add-on | só inbound | interna | sim | R$ 367 (agente R$ 1.697) | renovação travada | cancelamento e multa |
| Econodata | sim (4 mil clientes) | não | não | não | não | proposta | semestral/anual | dados velhos; LGPD (RA 5,4, 2.435 reclamações) |
| Speedio | sim | não | não | não | não | ~R$ 719 | 12 meses no avançado | multa e crédito retido (R$ 1.200 por 8 de 600 consultas) |
| Ramper (+Lahar) | sim | ? | ? | ? | sim | R$ 799 | ? | leads inválidos gastam crédito; caro |
| Exact Spotter (RD) | à parte | oficial, pago por envio | SDR Virtual (R$ 55 por 20 qualificações) | sim | sim | R$ 896 + R$ 5 mil de implantação | anual | integração ruim até com a RD |
| Meetime | não | na cadência | ? | ? | não | R$ 348 (anual) | ? | relatórios fracos |
| Leads Per Hour | sim | sim | vários | **sim** | não | por reunião (Growth até 50/mês) | mensal; Enterprise 12 meses | sem avaliação pública |
| SocialHub | Receita + sócio | sim | chatbot | ? | kanban | R$ 299 | **nenhuma** | — |
| cnpj.biz | Receita (72 mi) | oficial ou QR | assistentes | só Calendly | kanban | grátis / R$ 50 por 100 créditos | ? | — |
| Agendor Intelligence | sim | à parte | Ava (interna) | sim | sim | por usuário, mín. 4 | nenhuma; 7 dias sem cartão | renovação automática |
| EmpresAqui | sim | não | não | não | não | R$ 99,90/mês | anual **sem renovação automática** | — |

**Ninguém junta, com evidência pública:** base Receita + Maps, agente que aborda a frio no WhatsApp,
atendimento de quem chega, reunião na agenda do responsável e plano mensal sem fidelidade com preço
publicado. Mais perto: Leads Per Hour (sem base local declarada, preço confuso), SocialHub e cnpj.biz
(sem agenda própria nem outbound por IA).

**Tendência:** cobrança por resultado (LPH por reunião, Exact por qualificação).

### 9.3 Objeções do mercado (CRMs, WhatsApp, IA, bases), ranqueadas

| # | Objeção | Evidência | Como a marca nova neutraliza |
|---|---|---|---|
| 1 | "Vão me cobrar depois de cancelar / renovar sem avisar" | tema nº 1 da RD (RA 6,9), Agendor, Leads2b, Kommo | sem renovação surpresa: aviso antes de toda renovação, histórico de cobranças visível |
| 2 | "Vou ficar preso em fidelidade e multa" | Leads2b 30%, Ploomes, Speedio, Nectar, Busca Cliente (24 meses) | mensal sem fidelidade escrito no topo e nos Termos; anual opcional |
| 3 | "Meu número vai ser banido" | reclamações de bloqueio de WhatsApp +152% em 2026 | proteção do número herdada do Garimpo, painel de saúde, aviso; número continua no celular |
| 4 | "A equipe não vai usar o sistema" | >80% ainda em planilha; 58% veem CRM como controle | o agente trabalha sozinho; o humano só aparece na reunião |
| 5 | "O suporte some" | Kommo 5,0 e 44% de solução; Ploomes ~30 dias; Leads2b 27 dias | suporte humano no WhatsApp com prazo público |
| 6 | "Vão perceber que é robô" | só 20% gostam de resolver tudo com bot; 63% querem humano fácil | conversa curta, passagem ao humano com histórico, reunião como desfecho |
| 7 | "A IA vai falar besteira" | KPMG, UnB (sem pesquisa específica) | responde só com o que a empresa aprovou, temas proibidos, modo de aprovação nos primeiros dias, tudo auditável |
| 8 | "A base é velha / telefone do contador" | Econodata, Ramper, Leads2b | só CNPJ ativo, checa WhatsApp antes de contar, detecta contador, não cobra contato inválido |
| 9 | "Implantar é caro e demorado" | HubSpot, Exact (R$ 5 mil), Kommo, Leads2b | pronto em 15 minutos, primeira abordagem no mesmo dia |
| 10 | "Preço por usuário explode" | HubSpot Pro 10 usuários US$ 900 | usuários incluídos (D6.1) |
| 11 | "O WhatsApp integrado vive caindo" | Kommo, Zenvia | monitor da conexão e aviso na hora (já existe no Garimpo) |
| 12 | "Vou perder meus dados ou meu número" | Kommo retém dados; Zenvia prende o número | exportação a qualquer hora; o número é sempre da empresa |
| 13 | "Isso é legal? LGPD" | Speedio e Econodata com pedidos de remoção | LIA publicado, saída na primeira mensagem, supressão global, origem do dado em cada lead |
| 14 | "Créditos e custos escondidos" | Leads2b (crédito, IA, WhatsApp à parte), Exact | preço fechado que inclui mensagens e IA; o que o plano mede é uma coisa só |
| 15 | "Vou queimar minha marca com spam" | 18% bloqueiam marca desconhecida; maioria aceita 1 mensagem por semana | personalização, poucas retomadas, parada no "não" |

### 9.4 Mapa: copiar, superar, evitar

**Copiar (o que eles fazem bem)**
- Análise de mercado visual e ICP a partir da carteira atual (Leads2b).
- Filtros ricos da Receita: sócio, data de abertura, capital, Simples/MEI, matriz/filial (Leads2b,
  Econodata).
- Contatos validados antes de usar (Speedio).
- Qualificação configurável, critérios de reunião, lembretes contra falta e jornadas por "reunião
  marcada" e "no-show" (Leads2b, Exact).
- Histórico único do lead passado ao vendedor (Exact, LPH).
- Integrações com ERPs brasileiros e importação de Pipedrive e RD (Leads2b), em onda futura.
- Teste sem atrito (Leads2b e Agendor: 7 dias sem cartão; plano grátis).

**Superar (o que está "em breve" ou mal resolvido neles)**
- Agente que **aborda a frio sozinho** (o BDR Outbound da Leads2b não existe).
- Reunião no **Google Agenda/Outlook** do responsável, com roleta (na Leads2b é atividade no CRM).
- WhatsApp que **continua no celular** e sem custo por template (na Leads2b o número sai do app).
- Agente desde o plano de entrada (na Leads2b só a partir de R$ 1.697).
- Base Receita **+ Google Maps** (eles têm só CNPJ).
- Preço fechado sem créditos que expiram nem extras.

**Evitar (o que gera as reclamações)**
- Renovação travada, multa, boleto depois do pedido de saída, estorno negado.
- Crédito pago por contato inválido.
- Implantação paga e demorada.
- Suporte de semanas.
- "Em breve" vendido como pronto (propaganda enganosa é a 3ª categoria da Leads2b).
- Pedido de remoção de dados sem resposta.

### Rodada 8 (17/12/2026): posição, análise de mercado, cota e contrato

- **D8.1, posição:** "o SDR que prospecta sozinho": acha as empresas, chama no WhatsApp e põe a
  reunião na sua agenda. Ataca o que a Leads2b ainda não tem (outbound por IA e agenda externa).
- **D8.2, análise de mercado:** completa, igual à da Leads2b (mapa, top CNAEs, abertas no ano,
  cruzamento com o funil, análise da carteira atual para sugerir o ICP).
  - **Contraponto:** é o módulo que eles levaram anos para fazer e não é o que vende a marca nova
    (a posição é o SDR). Para não atrasar o lançamento, o PRD vai separar a versão que entra no
    onboarding (importar clientes, ICP sugerido, tamanho do mercado) das telas de análise completas,
    que podem sair logo depois sem segurar a 1.0. Nossa base tem uma vantagem a mostrar no mapa: o
    Google Maps (nota, avaliações, site) somado à Receita.
- **D8.3, cota justa:** só conta como empresa abordada a empresa ativa, com WhatsApp verificado
  (ou e-mail válido), que recebeu a primeira mensagem. Contador detectado e número inválido não
  consomem cota.
- **D8.4, contrato:** mensal sem fidelidade + anual opcional com desconto, com aviso antes de
  renovar; dito no topo da página e nos Termos.
  - **Nota:** "sem fidelidade" é posição de venda; não implica botão ou convite para cancelar
    (regra do fundador).
- **Contraponto à D7.1 (registro, sem reabrir):** Leads2b e Agendor dão 7 dias **sem** cartão e a
  Leads2b tem plano grátis. O teste com cartão da marca nova fica mantido; vale medir na fase da
  própria venda quantos param no cartão.

### Rodada 9 (17/12/2026): controle da IA, suporte, contatos e saída

- **D9.1, controle da IA:** o agente só usa o que a empresa cadastrou (oferta, preços, temas
  proibidos); nas primeiras 20 conversas o gestor aprova cada resposta antes de sair, depois libera.
  - **Contraponto:** a fila de aprovação atrasa respostas e pode esfriar lead que respondeu rápido.
    O PRD vai prever aviso ao gestor no WhatsApp a cada resposta pendente, prazo curto e a opção de
    liberar antes das 20.
- **D9.2, suporte:** atendente de IA para todos e **gerente de conta a partir do plano do meio**.
  - **Contraponto:** gerente de conta é gente; hoje é só o fundador. A R$ 697 por mês, cada gerente
    atende bem umas 40–60 contas antes de virar gargalo. O PRD vai definir o que o gerente faz
    (implantação assistida, revisão mensal de resultado) e um prazo público de resposta para todos,
    que neutraliza a objeção nº 5 mesmo no plano de entrada.
- **D9.3, contatos:** Receita + Google Maps + site da empresa (e-mail e WhatsApp lidos do site), com
  validação própria e detecção de contador; sem fornecedor pago.
- **D9.4, saída (LGPD):** qualquer "não quero" para tudo na hora e entra na supressão de todas as
  contas; página pública de remoção com prazo; a primeira mensagem não leva "responda SAIR".

### Rodada 10 (17/12/2026): ligação, garantia, entradas do inbound e celular

- **D10.1, ligação:** na 1.0.
  - **Contraponto:** é o terceiro canal antes de o primeiro estar provado no B2B. Ligação tem custo
    por minuto (telefonia + voz da IA), regras da Anatel contra chamadas abusivas e o prefixo 0303
    de telemarketing ativo (a conferir se vale para B2B), e número de telefone próprio por cliente.
    Falta decidir se é discador para humano ou agente de voz (rodada 11).
- **D10.2, garantia:** se o agente configurado não marcar nenhuma reunião no primeiro mês, a
  mensalidade volta. O PRD define "configurado" (ICP, número aquecido, agenda conectada, cota mínima
  abordada) para a garantia não virar brecha.
- **D10.3, entradas do inbound:** WhatsApp da empresa, chat no site, formulário e Lead Ads da Meta,
  Instagram Direct.
  - **Nota:** Instagram Direct e Lead Ads usam APIs oficiais da Meta (aprovação do app, conta
    profissional), diferente do WhatsApp não oficial.
- **D10.4, celular do responsável:** ficha, lembrete e mudanças no WhatsApp dele; painel web bom
  no celular; sem app de loja.

### Rodada 11 (17/12/2026): tipo de ligação e corte da 1.0

- **D11.1, ligação:** os dois: agente de voz (liga quando WhatsApp e e-mail não respondem, qualifica
  e marca) e discador para humano (botão de ligar com gravação e transcrição).
- **D11.2, corte da 1.0:** núcleo do SDR primeiro, para a fase da própria venda: base Receita + Maps
  (+ site), outbound WhatsApp e e-mail, qualificação, Google Agenda, ficha no WhatsApp, painel de
  resultado. Ligação, Instagram, Outlook, análise de mercado completa e CRM entram em ondas **antes
  da abertura ao público**.
  - **Efeito:** a D10.1 ("ligação na 1.0") passa a valer como "ligação antes da abertura", não na
    fase da própria venda.
- **D11.3, temas a abrir antes de fechar a direção:** integrações com ERP, multiempresa/agências e
  venda no chat e orçamento (rodada 12).

### Rodada 12 (17/12/2026): ERP, agências e desfechos

- **D12.1, ERP:** carteira e pedidos. Importa os clientes do ERP (ICP e supressão) e o negócio
  fechado vira cliente ou pedido no ERP (Omie, Bling e outros). Entra junto com o CRM completo.
- **D12.2, agências:** não atender. Uma conta, uma empresa; nada de plano ou painel multi-cliente.
  - **Nota:** coerente com a D2.4 (tomar o mercado das agências). Agência que abrir uma conta por
    cliente não é barrada, mas não ganha produto próprio.
- **D12.3, desfechos:** além da reunião, orçamento coletado, venda no chat (link de pagamento ou
  compra, acompanhado até o pago) e catálogo de produtos e preços.
- **D12.4, quando:** antes da abertura ao público (revê a D4.3).
  - **Contraponto:** soma três desfechos à lista do "antes da abertura", que já tem ligação (voz e
    discador), Instagram, chat no site, formulário e Lead Ads, Outlook, análise completa e ondas do
    CRM. Cada item atrasa a primeira receita pública. Venda no chat depende do meio de pagamento de
    cada cliente: começar por link cadastrado por produto, sem integrar gateways.

## 10. Direção consolidada (fim da frente 2, 17/12/2026)

Vale sobre o esboço da seção 7 onde conflitarem.

**Tese:** "o SDR que prospecta sozinho". Uma marca nova, vendida direto a empresas que vendem para
empresas, que acha as empresas (Receita + Google Maps + site), aborda no WhatsApp, no e-mail e por
ligação, atende quem chega sozinho, qualifica e põe a reunião (ou o orçamento, ou a venda) na mão de
um responsável. Ocupa o espaço que nenhum concorrente cobre: a Leads2b ainda não faz outbound por
IA nem agenda externa e tira o número do app; Econodata e Speedio só vendem dado; Exact e Meetime
dependem do humano; Leads Per Hour não tem base local nem preço claro.

**Fase A: própria venda** (a marca nova vende a si mesma)
- Base Receita + Maps + site, filtros ricos, detecção de contador, validação de WhatsApp e e-mail.
- Agentes por número (proteção do Garimpo), qualquer número com aviso; cadências WhatsApp + e-mail
  com domínio de envio separado.
- Qualificação configurável, base aprovada, temas proibidos e aprovação das 20 primeiras conversas.
- Google Agenda + Meet, 2–3 horários em até 72 h, confirmação e lembretes, no-show.
- Roleta de responsáveis; ficha e avisos no WhatsApp; painel web bom no celular.
- Funil próprio e painel de resultado; gestor e responsáveis; webhook.
- Saída na conversa, supressão global, página de remoção.

**Fase B: antes da abertura ao público**
- Ligação: agente de voz e discador com gravação e transcrição.
- Inbound: chat no site, formulário e Lead Ads, Instagram Direct (WhatsApp já na fase A).
- Outlook/Teams e agenda própria.
- Análise de mercado completa (mapa, CNAEs, abertas no ano, carteira).
- Desfechos: orçamento, venda no chat, catálogo.
- Primeiras ondas do CRM.
- Termos, DPA, LIA e parecer; preço final medido; garantia do 1º mês; gerente de conta.

**Fase C: depois da abertura**
- CRM completo (orçamentos, metas, tarefas) e ERP (carteira e pedidos).
- RD Station e Pipedrive nativos.

**Comercial:** mensal sem fidelidade + anual opcional; teste de 7 dias com cartão; cota conta só
abordagem entregue; plano por agentes + empresas abordadas, usuários incluídos, referência R$ 297 /
697 / 1.497; garantia de devolução se não marcar reunião no 1º mês; IA + humano no suporte e
gerente de conta do plano do meio para cima; sem agências.

**Risco principal registrado:** a fase B é grande (três canais, quatro entradas, três agendas,
três desfechos, análise completa). O produto que vende já está na fase A; a abertura ao público
depende de a fase B caber num prazo que o fundador aceite. Os números da fase A (resposta, reunião,
comparecimento, custo por reunião) decidem o preço e a ordem da fase B.

**Próximo passo (só depois do aval do fundador):** nome e domínio, acesso (onboarding), metas e PRD.


## 11. Nome, acesso e metas (17/12/2026)

### Rodada 13: nome e família

- **D13.1, nome:** **PJ Closer** (resposta livre do fundador: "pj.closer"). Não existe domínio
  `.closer`; a leitura é a marca "PJ Closer". Domínios livres em 17/12/2026: **pjcloser.co**,
  **pjcloser.com.br** e **pjcloser.com** (o `.ai` não pôde ser conferido por limite de consulta).
  Nomes considerados e recusados: Olheiro, Batedora, Leadeira, Filão, Batedor, Arpão, Tarimba,
  Engenho.
  - **Contraponto:** no mercado, *closer* é o humano que fecha, e o produto é o SDR que entrega a
    reunião ao closer (D2.1); o nome promete o fechamento, que fica com a empresa. A favor: "PJ" diz
    B2B de cara e "closer" vende o resultado que o dono quer. A promessa pública precisa dizer
    "reuniões e vendas" sem garantir fechamento (como no Garimpo, venda é prova social, não
    promessa). Antes de registrar: busca no INPI (classes 9, 35 e 42) e compra dos três domínios.
- **D13.2, família:** marca independente; só o rodapé e os Termos citam a marct.co; o Garimpo não
  aparece.
- **D13.3, persona do agente:** para o lead, o agente fala como alguém da empresa cliente (nome que
  ela define), como a primeira pessoa do Garimpo; "PJ Closer" só aparece para quem compra.

### Rodada 14: acesso (onboarding)

- **D14.1, começo:** a pessoa cola o site (ou Instagram) e o CNPJ; a IA lê e monta oferta, setor,
  ICP sugerido e perguntas de qualificação; a pessoa só corrige. Neutraliza a objeção nº 9.
- **D14.2, obrigatório antes do 1º envio:** WhatsApp conectado e Google Agenda de pelo menos um
  responsável. E-mail de envio e os demais responsáveis podem vir depois.
  - **Nota:** sem domínio de e-mail configurado, a cadência começa só no WhatsApp e o painel avisa
    o que falta para ligar o e-mail (D6.3 continua valendo quando ligar).
- **D14.3, primeira lista:** com o ICP sugerido, o produto mostra quantas empresas existem e uma
  amostra; a pessoa ajusta os filtros e aprova.
- **D14.4, cartão:** no fim, antes do primeiro envio. A pessoa vê o agente pronto e a lista; o
  cartão libera o envio e começa o teste de 7 dias.
  - **Contraponto:** quem configura e não põe o cartão já gastou IA (leitura do site, montagem do
    perfil, amostra da lista). Teto de configurações por dia e por IP, como o teto de redações do
    perfil no Garimpo.

### Rodada 15: metas

- **D15.1, prova do produto (fase A):** 2 reuniões a cada 100 empresas abordadas, com
  comparecimento de pelo menos 70% e custo variável abaixo de R$ 30 por reunião.
- **D15.2, clientes na fase A:** 20 pagantes em 30 dias, conquistados pelo próprio PJ Closer.
- **D15.3, prazo:** fase A pronta e vendendo em 4 semanas; abertura ao público em 12 semanas.
  - **Contraponto:** a fase B tem ligação (voz e discador), três entradas de inbound, Outlook,
    análise completa, três desfechos e as primeiras ondas do CRM. Em 8 semanas não cabe tudo com
    qualidade. O PRD traz a ordem de corte da fase B caso o prazo aperte (o que sai primeiro para a
    fase C sem adiar a abertura).
- **D15.4, receita em 12 meses:** R$ 30 mil de MRR (~40 clientes a ~R$ 700).
  - **Nota:** a meta de 20 clientes na fase A já é metade dela; se a fase A bater a meta, rever a
    de 12 meses para cima.

## 12. Frente 3: brechas, lacunas e objeções (17/12/2026)

Revisão do PRD 1.0 atrás de incoerências entre decisões, escopo sem dono e objeções que a frente 2
não cobriu. Vale sobre o PRD onde conflitar; o PRD é atualizado no fim da frente.

### Rodada 16: coerência da fase A e do teste

- **D16.1, desfecho do próprio PJ Closer na fase A:** só o link de cadastro, sem demo com o
  fundador.
  - **Contraponto:** a fase A deixa de exercitar a reunião, que é o fluxo principal. A meta D15.1
    (2 reuniões por 100 abordadas) passa a ser medida **nas contas dos clientes**, não na própria
    venda; os primeiros números de reunião chegam só depois das primeiras vendas. A própria venda
    mede outra coisa: abordagens → respostas → cadastros → pagantes.
- **D16.2, clientes da fase A:** preço cheio, garantia do 1º mês já valendo. Sem desconto de
  fundador.
- **D16.3, teste:** **sem teste**; a garantia do 1º mês faz o papel dele. Revê a D7.1 e a D14.4:
  o pagamento (cartão ou Pix) acontece no fim do onboarding e libera o primeiro envio.
  - **Contraponto:** sem teste e sem demo, a pessoa paga R$ 297 ou mais sem ver uma conversa nem
    falar com ninguém. Toda a conversão fica na página, no onboarding (que já mostra o agente
    montado e a lista antes de pagar) e na garantia. A garantia precisa estar escrita em uma frase
    na página e no checkout, e as condições (D10.2) precisam ser poucas e verificáveis pelo
    próprio painel, senão vira disputa. A devolução continua manual pelo fundador.
- **D16.4, o agente é IA?:** o cliente escolhe por agente entre "fala como pessoa da empresa" e
  "se apresenta como assistente". Piso fixo nos dois: nunca afirma ser humano e confirma que é
  atendimento automatizado se perguntarem. O parecer revisa quando o Marco da IA sair.


### Rodada 17: lacunas de escopo

- **D17.1, várias contas no mesmo alvo:** sem limite; cada conta aborda quem quiser.
  - **Contraponto:** empresa nova da Receita é o alvo de todas as contabilidades. Sem teto, ela
    pode receber várias abordagens no mesmo dia, denunciar, e a queda bate no número de cada
    cliente (que vê só a própria conta). Mitigação sem limitar o cliente: o painel do dono mede
    quantas contas abordaram o mesmo CNPJ por semana, e a supressão global continua valendo para
    quem disse "não" a qualquer conta. Reabrir se as denúncias subirem.
- **D17.2, o que divide com o Garimpo:** só a base da Receita (uma carga mensal). Supressão,
  código, contas, cobrança e bancos de clientes separados.
  - **Nota:** dividir o banco da Receita exige o mesmo projeto Cloudflare (binding) ou uma cópia
    lida pelo PJ Closer; decidir na criação do fork.
- **D17.3, e-mail frio:** pergunta refeita (rodada 17b). Os termos da MillionSend (seção 4,
  atualizados em 18/10/2026) exigem consentimento e vetam listas compradas, alugadas ou raspadas;
  ela roda sobre o AWS SES, que tem a mesma regra.
- **D17.4, ligação:** franquia de minutos por plano + minuto extra.
- **D17.3b, e-mail frio (refeita):** fora da fase A. A fase A é só WhatsApp; o e-mail entra na fase
  B, com a infraestrutura escolhida até lá (add-on com domínio e caixas fornecidos ou caixas do
  cliente). MillionSend descartada para e-mail frio; segue só nos e-mails da plataforma.
  - **Efeito:** revê a D6.3 e a D14.2 na fase A (o onboarding não mostra e-mail como pendência).

### Rodada 18: vitrine, planos e ordem da fase A

- **D18.1, vitrine:** quatro recursos (o fundador escolheu os quatro): acha as empresas certas;
  aborda no WhatsApp sem perder o número; reunião direto na agenda; sem fidelidade + garantia.
  Cabem como quatro cartões ilustrados de título curto (régua de landing do Garimpo).
- **D18.2, planos:** todos os recursos em todos os planos; mudam agentes, empresas abordadas,
  minutos de ligação e gerente de conta. Ataca a Leads2b, que só libera o agente a partir de
  R$ 1.697.
- **D18.3, ordem da fase A:** tudo pronto junto na semana 4; a própria prospecção começa só com o
  produto inteiro.
  - **Contraponto:** perde duas semanas de dados da própria venda. Os 20 pagantes em 30 dias
    (D15.2) passam a correr das semanas 5 a 8, e a fase B (semanas 5 a 12) corre ao mesmo tempo que
    as primeiras vendas e o suporte delas, com um fundador só.
- **D18.4, cortes da fase A:** nada sai (roleta, aprovação das 20 primeiras e webhook ficam).
  Risco de prazo aceito.

### Rodada 19: objeções que a frente 2 não cobriu

Todas as oito entram, com a resposta no produto:

| # | Objeção | Resposta no produto | Fase |
|---|---|---|---|
| 16 | "Vou pagar sem ver funcionar" (nasce da D16.3) | antes de pagar, o onboarding mostra uma conversa simulada do agente com uma empresa real da lista, com os textos do cliente | A |
| 17 | "Reunião com quem não decide" | o responsável marca "reunião ruim" com motivo; não conta no painel nem na garantia; o motivo ajusta a qualificação | A |
| 18 | "Quanto tempo até a 1ª reunião?" | promessa na página (primeiras conversas no 1º dia, 1ª reunião em até 14 dias) e painel diário de progresso | A |
| 19 | "A garantia tem pegadinha" | condições no painel com o progresso de cada uma | A |
| 20 | "Já tenho vendedor, vai brigar com ele" | o responsável assume qualquer conversa com um toque no WhatsApp e o agente para | A |
| 21 | "Meu decisor não está no WhatsApp" | o onboarding estima quantas empresas da lista têm WhatsApp verificado e avisa quando o setor é fraco | A |
| 22 | "E se o WhatsApp não oficial cair de vez?" | plano B público: vários números por conta; API oficial como complemento, antecipada da fase C se a Meta apertar | A (texto), C (API) |
| 23 | "Quem responde pela LGPD?" | página de segurança e LGPD com papéis e DPA para baixar; texto provisório na fase A | A |

- **Contraponto:** a 18 é promessa pública de prazo. "1ª reunião em até 14 dias" tem de caber na
  garantia (D10.2): se a reunião não vier em 14 dias, a página não pode sugerir devolução nesse
  prazo; a garantia segue sendo do 1º mês. A conversa simulada (16) gasta IA antes do pagamento:
  entra no teto de configurações por dia (D14.4).
- **Pedido do fundador ao fim da rodada:** mais uma rodada de brechas, features fora do escopo e
  cortes para o lançamento; depois, o mapa do produto 100% implementado e o PRD quebrado em marcos,
  épicos e issues paralelizáveis.

### Rodada 20: features novas e cortes para a abertura

- **D20.1, features novas (fase B):** gatilhos da Receita (abordagem quando a empresa abre filial,
  muda capital, sócio ou CNAE); lista própria por planilha para abordar; A/B automático da
  abertura; relatório semanal no WhatsApp do gestor.
- **D20.2, features novas (fase B):** indicação do decisor (generaliza o caso do contador);
  retomada do "agora não" em 60 a 90 dias; cliente indica cliente (crédito na mensalidade).
  Afiliados ficam fora (a D2.4 segue inteira).
- **D20.3, saem da fase B para a C:** venda no chat, Instagram Direct, Outlook/Teams.
  Ficam na B: catálogo, agenda própria, discador, agente de voz, primeiras ondas do CRM.
  - **Contraponto:** a fase B perdeu três itens e ganhou nove (sete features novas, o e-mail frio
    vindo da fase A e o orçamento que já estava). Ficou maior do que era. Com fase A inteira na
    semana 4 (D18.3, D18.4) e um fundador só, as 8 semanas da fase B só cabem com épicos em
    paralelo desde o primeiro dia (PRD 1.1, seção 13). A ordem de corte da fase B fica no PRD
    para quando o prazo apertar.

**Fim da frente 3. O PRD 1.1 ([`prd.md`](prd.md)) aplica as rodadas 16 a 20,
traz o mapa do produto completo e a quebra em marcos, épicos e issues.**

## 13. Frente 4: tudo fechado para executar (17/12/2026)

Últimos pontos abertos antes do desenvolvimento: contas, preços, fornecedores, processo e
cronograma. O PRD 1.2 aplica as rodadas 21 a 25.

### Rodada 21: contas, domínio, empresa e base

- **D21.1, Cloudflare:** mesma conta da marct; o PJ Closer lê o banco da Receita do Garimpo por
  binding, só leitura. Workers, bancos e filas próprios.
- **D21.2, domínio principal:** **pjcloser.com** (o `.com.br` e o `.co`, se comprados, redirecionam).
  - **Contraponto:** empresa brasileira confia mais em `.com.br`; mitigado pelo redirecionamento.
- **D21.3, cobrança:** CNPJ da marct, AbacatePay (cartão) e Woovi (Pix), com contas ou chaves
  separadas do Garimpo; nota fiscal pelo mesmo emissor.
- **D21.4, base do fork:** a `main` do Garimpo no dia em que a M0.1 rodar; o hash fica na issue.

### Rodada 22: preços e valores

- **D22.1, planos:** R$ 297 / 697 / 1.497 (Inicial, Crescimento, Escala), já na fase A.
- **D22.2, extras:** agente adicional R$ 197/mês; +500 empresas abordadas R$ 97/mês.
- **D22.3, anual:** 20% de desconto (fase B, cartão).
- **D22.4, garantia e indicação:** garantia de 100% da 1ª mensalidade, pedida em até 7 dias depois
  do fim do 1º mês; indicação vale 50% de uma mensalidade de quem indicou, quando a indicada paga o
  2º mês.

### Rodada 23: fornecedores da fase B

- **D23.1, voz e telefonia:** decidir na fase B; o E13 começa por uma issue de pesquisa que compara
  preço, qualidade da voz em português e número brasileiro.
- **D23.2, minutos:** franquia 0 / 300 / 1.000 por plano; minuto extra R$ 0,90.
- **D23.3, caixas do add-on de e-mail:** Google Workspace; o PJ Closer compra o domínio e cria as
  caixas.
- **D23.4, preço do add-on:** R$ 197/mês por domínio com 3 caixas (~2.500 e-mails/mês).

### Rodada 24: processo, jurídico e cronograma

- **D24.1, jurídico:** a IA redige Termos, política, página de LGPD, DPA e LIA e **revisa duas
  vezes** (duas revisões independentes) sempre que mexer nesses textos; aprovação automática; sem
  advogado por enquanto. Vale também para a pesquisa regulatória da ligação (Anatel).
  - **Contraponto:** sem parecer, o risco fica com a marct: base da Receita com dado de sócio
    (pessoa física), abordagem fria e, na fase B, ligação automatizada. O gate da abertura (M4)
    troca o parecer pela dupla revisão; reavaliar o advogado antes da ligação e se surgir
    reclamação formal ou notificação.
- **D24.2, autonomia:** tudo autônomo, inclusive produção. Os agentes mesclam e publicam.
  - **Contraponto:** produção mexe em números de WhatsApp e dinheiro de clientes. Mitigação nas
    regras: merge só com CI verde e revisão às cegas; produção só com a fumaça verde; migration
    destrutiva só com snapshot antes; reverter pelo workflow do app, nunca pelo banco; aviso ao
    fundador no Telegram a cada produção.
- **D24.3, cronograma:** começar agora e seguir sem prazo fixo até a implementação completa. As
  semanas do PRD viram ordem, não data; a ordem de corte da fase B deixa de ser necessária e vira
  só ordem de prioridade.
- **D24.4, operação:** reaproveita do Garimpo Sentry (projeto novo), avisos no Telegram,
  MillionSend só para e-mail da plataforma (domínio pjcloser.com) e a **mesma conta** do WhatsMiau.
  O agentes.chat não foi escolhido: a passagem do suporte de IA ao fundador vai pelo Telegram.

### Rodada 25: últimos pontos

- **D25.1, modelos:** a bancada B2B (E5.7) compara Haiku e Sonnet nas conversas e decide por
  cenário, pelo custo e pela taxa de acerto.
- **D25.2, contas com fila de aprovação:** os agentes pedem ao fundador quando chegar a hora
  (verificação do Google para o escopo de agenda; app da Meta para Lead Ads). Até a verificação, o
  app do Google roda em modo de teste (até 100 usuários), o que cobre a fase A.
- **D25.3, PR no Garimpo:** fechar sem mesclar; a fonte de verdade é este repositório.
- **D25.4, execução:** uma sessão orquestradora no repositório pj-closer roda a M0 e depois os
  épicos em paralelo, marco a marco, até a produção.

**Fim da frente 4: nada de produto, preço, fornecedor ou processo ficou em aberto para começar.**

### Rodada 26: dados do LinkedIn pelo Monid (17/12/2026)

O Monid (monid.ai) é um intermediário pago por uso para centenas de fontes de dados. A API de
LinkedIn lê perfis públicos (busca por cargo, empresa e local; perfil com cargos e histórico), não
traz e-mail nem telefone e não envia mensagem. Grátis: 30 buscas e 30 perfis por dia por
workspace (serve para teste, não para clientes). Pago: ~US$ 0,005 por busca e ~US$ 0,003 por
perfil, cerca de R$ 0,05 por empresa. Os termos põem no cliente a responsabilidade por LGPD e pelo
uso dos dados; não há declaração de cobertura do Brasil.

- **D26.1, entrada:** sim, na fase B, depois de uma issue de pesquisa. A D9.3 fica revista: o
  enriquecimento pago entra só nos usos abaixo.
  - **Meta da pesquisa:** com o crédito grátis, medir em 200 empresas-alvo brasileiras com mais de
    10 funcionários a cobertura de perfis e a taxa de decisor certo (cargo comercial, de compras ou
    sócio). Vira recurso só se o decisor certo aparecer em pelo menos 40% delas.
  - **Contraponto:** dado raspado por terceiros e sem termo de cobertura do Brasil; o risco de LGPD
    é maior que o da Receita (registro público). Mitigação: só dado profissional (nome, cargo,
    empresa), base legal de legítimo interesse na LIA, origem gravada por empresa e saída na
    conversa como hoje.
- **D26.2, usos:** pedir pelo decisor certo (nome e cargo), personalizar a abertura (entra no A/B)
  e qualificar antes de abordar (porte real e equipe de vendas). O gatilho "contratando vendedor"
  ficou de fora. Custo incluído nos planos (~R$ 0,05 por empresa).
- **D26.3, LinkedIn como canal de envio:** fase C, com ferramenta de automação à parte.
  - **Contraponto:** automação de convite e mensagem viola os termos do LinkedIn e pode derrubar a
    conta pessoal do cliente. Na fase C: teto baixo por dia, aviso claro ao cliente e conta dele,
    nunca do PJ Closer.
- **D26.4, e-mail e telefone do decisor por fornecedor pago:** só sob demanda, como extra pago
  (empresa sem WhatsApp verificado ou a pedido do cliente). Pacote de 100 contatos com preço de
  pelo menos 2,5 vezes o custo medido na pesquisa (referência: ~R$ 0,54 por contato, pacote a
  R$ 147).

### Rodada 27: Typesafe (modelo Jev) como decisor das classificações (17/12/2026)

A documentação (docs.typesafe.ai) mostra que o Typesafe **não enriquece**: não acha empresa,
decisor, e-mail nem telefone. O modelo Jev responde perguntas tipadas sobre um texto que você já
tem (escolha entre opções, nota, sim/não com probabilidade, posição numa imagem), em ~0,3 s.
Preço: US$ 0,042 por milhão de tokens de entrada (saída grátis; 50% de desconto até 31/12/2026),
cerca de 25 vezes menos que o Haiku. Processa nos EUA; o DPA e os termos não foram lidos; retenção
zero só no plano enterprise. O enriquecimento continua com Receita, Maps, site e Monid (D26).

- **D27.1, papel:** candidato na bancada B2B (E5.7), só para **classificar**. A escrita das
  mensagens segue com Haiku ou Sonnet (D25.1). Entra em cada decisão só se empatar ou ganhar no
  acerto em português.
- **D27.2, decisões em disputa:** intenção da resposta do lead (interessado, agora não, não, pede
  humano, "é robô?", "não decido"); nota de ICP antes de abordar; decisor certo no LinkedIn (RF80);
  qualificação da conversa antes de marcar; e também o pedido de saída e a detecção de contador.
  - **Contraponto (saída e contador):** o pedido de saída é obrigação de LGPD e protege o número;
    um falso negativo custa caro. Mitigação: a regra fixa de palavras de saída do Garimpo continua
    na frente de qualquer modelo; o Jev só decide o que a regra não pegou, e a bancada exige para
    essas duas decisões zero falso negativo nos cenários de saída.
- **D27.3, quando e condição:** entra na bancada já na fase A; vai à produção só depois de a IA
  revisar duas vezes o DPA, o MCA e a política de privacidade do Typesafe (D24.1) e de ele entrar
  na lista de suboperadores da página de LGPD (RF79). Sem dado pessoal enviado antes disso.

