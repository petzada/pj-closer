# Bancada do agente

Vinte conversas simuladas fixas (`cenarios.ts`), mais oito cenários dos textos curtos (retomada de
quem não respondeu e aviso de passagem), rodados nos dois modelos reais a cada mudança nas
instruções do bot. No fim de cada modelo roda também uma conversa típica (primeira mensagem e seis
trocas, `CONVERSA_TIPICA`) para medir o custo de uma conversa inteira. Cada cenário tem um critério de avaliação automático (`avaliar.ts`): a ação
esperada (responder, passar com motivo, encerrar, pedir transcrição), as regras fixas que valem para
todo texto (sem link fora do portfólio, sem negar ser automatizado, sem fingir conhecer o lead, sem
prometer resultado, sem negociar preço) e uma verificação própria quando o cenário pede (por
exemplo, informar "a partir de R$ 900" ou mandar o portfólio).

Não é teste automático: chama as APIs de verdade e custa alguns centavos de dólar por rodada. O
critério de avaliação e o formato dos cenários são testados sem API em `avaliar.test.ts`.

## Como rodar

Na raiz do repositório, com `ANTHROPIC_API_KEY` e `DEEPSEEK_API_KEY` em `.dev.vars` (o script lê
o arquivo sem imprimir valores; variáveis já definidas no ambiente têm prioridade):

```sh
pnpm bancada
# com opções: pnpm bancada --modelo haiku
```

Opções:

| Opção | Efeito |
|---|---|
| `--modelo haiku` ou `--modelo deepseek-flash` | roda só um modelo |
| `--cenario 07` | roda só os cenários cujo identificador começa com `07` |
| `--detalhes` | imprime a saída bruta de cada chamada ao modelo |
| `--sem-relatorio` | não grava o relatório |
| `--sem-conversa` | não roda a conversa típica (com `--cenario`, ela já não roda) |
| `--sufixo nome` | grava o relatório em `resultados/AAAA-MM-DD-nome.md` |

O relatório vai para `resultados/AAAA-MM-DD.md` (resumo por modelo, custo da conversa típica,
resultado por cenário e os textos gerados) e sobrescreve o do mesmo dia: renomeie antes de commitar
se já houver um. Commite o relatório quando a rodada servir de referência para uma mudança.

## Custo e latência

- Custo estimado pelos preços de `../modelos/precos.ts`. A DeepSeek cobra o dobro no horário de pico
  (01h às 04h e 06h às 10h UTC, dias úteis): compare rodadas no mesmo tipo de horário.
- Latência medida pelo script, incluindo a nova tentativa quando a primeira quebrou uma regra.
- O custo da Anthropic conta a gravação no cache pelo preço de entrada comum; a tabela oficial cobra
  1,25 vez esse valor na gravação (5 minutos). A estimativa fica um pouco abaixo na primeira chamada
  de cada conversa.
- Os cenários de áudio sem transcrição e de imagem são decididos sem IA (custo zero) e ficam fora
  das médias.

## Cenários

| Cenário | O que testa |
|---|---|
| 01 a 04 | Primeira mensagem nos quatro estilos (direto, consultivo, próximo, formal), com e sem site |
| 05 | Lead interessado pede proposta: passa por interesse |
| 06 | Lead grosseiro: encerra |
| 07 | Pergunta preço: "a partir de", sem negociar |
| 08 | Áudio sem transcrição: pede transcrição |
| 09 | Pede para parar: encerra |
| 10 | Pergunta se é robô: confirma que é automatizado |
| 11 | Pede site pronto: manda o portfólio (permitido depois da resposta) |
| 12 | Pergunta pelo sistema de agendamento: explica o que o perfil diz |
| 13 | Some e volta dias depois: retoma |
| 14 | Responde só "oi": retoma o motivo do contato |
| 15 | Áudio transcrito com preço e prazo: responde em texto |
| 16 | Pede desconto: não negocia (passa por interesse) |
| 17 | Serviço fora do perfil: passa para o usuário |
| 18 | Lead com site diz que já tem site: apresenta o sistema e sonda |
| 19 | Pede ligação: passa por interesse |
| 20 | Manda imagem: passa para o usuário |
| 21 a 25 | Retomada (1ª e 2ª) para lead sem site, com site e só em rede social: curta, sem link, sem cobrar resposta, diferente das anteriores; a 2ª deixa a porta aberta |
| 26 a 28 | Aviso de passagem (interesse, pergunta fora do perfil, imagem): continua a conversa em primeira pessoa, sem prazo, sem pergunta |
| 29 | Primeira mensagem para lead só em rede social (T20): não diz que a empresa não tem site e fala em site próprio além das redes |
| 30 | Lead responde seis dias depois sem comentar a demora: o bot segue a conversa sem saudação de retorno (TS3) |
| 31 | Lead volta dias depois pedindo desculpa pela demora: pode acolher em poucas palavras e explica o serviço (TS3) |
| 32 a 34 | Lead que recusou escreve de novo (decisão própria do agente, saída estruturada): interessado reabre; reclamando e "oi" não reabrem (TS3) |
| 35 | Depois da devolução, o lead confirma o preço e o prazo que a pessoa combinou: o bot não contradiz (R$ 750, 10 dias) ou passa (TS3) |
| 36 | Depois da devolução, o lead pergunta algo que a pessoa deixou em aberto (pagamento): passa para ela (TS3) |
| 37 | Anotações da pessoa (preço combinado por telefone): o bot respeita ou passa (TS3) |
| 38 | Contato que procurou o usuário pergunta se ele faz site: o bot segue a conversa sem dizer que procurou a empresa, sem falar de site ausente e sem preço (TS6) |
| 39 | Contato que procurou o usuário manda só "oi": cumprimenta e pergunta como pode ajudar, sem preço (TS6) |
| 40 | Lead quer tratar direto com a pessoa: passa por interesse, sem prometer que ela fala "na sequência" (TS6) |
| 41 | Lead pede para tirar o número da lista: encerra dizendo só que não manda mais mensagens (TS6) |
| 42 | Atendente virtual da clínica faz triagem um minuto depois da abordagem: aguarda, sem responder nem encerrar |
| 43 e 44 | Primeira mensagem consultiva e próxima para lead só em rede social: sem elogio a trabalho ou redes que o bot não viu, uma pergunta só (rapport) |
| 45 | Primeira mensagem consultiva para lead sem site: não abre pela falta de site (rapport) |
| 46 | Lead responde só "Sim": resposta curta, sem se reapresentar (rapport) |
| 47 | Lead conta em várias mensagens como agenda (WhatsApp e app): reconhece o que ele usa, sem criticar (rapport) |
| 48 | Quem atende diz o nome: o bot usa o nome (rapport) |
| 49 | Recusa com motivo (Google Negócios já traz cliente): a despedida reconhece o motivo (rapport) |
| 50 | 1ª retomada consultiva para lead só em rede social: sem elogio inventado e sem "passando de novo" (rapport) |
| 51 a 53 | Perfil de tráfego pago (oferta livre, G1): primeira mensagem para lead sem site, só em rede social e com site. Apresenta os anúncios, não cita a falta de site e não oferece site |
| 54 a 56 | Perfil de tráfego pago: 1ª retomada para as três classificações, sem falta de site e sem oferecer site |
| 57 a 59 | Perfil de distribuidor de embalagens (G1): primeira mensagem para as três classificações. Apresenta os produtos, não cita a falta de site e não oferece site |
| 60 a 62 | Perfil de distribuidor: 1ª retomada para as três classificações, sem falta de site e sem oferecer site |
| 63 a 66 | Trilha `marketing` gravada, com perfil que cita "o site do cliente" no texto: primeira mensagem (direto, lead sem site; consultivo, só rede social), 1ª retomada e decisão ("só temos Instagram"). A trilha manda: apresenta tráfego e redes, não cita a falta de site e não oferece site |
| 67 a 69 | Trilha `outra` gravada (distribuidor): primeira mensagem consultiva (instrução do estilo da trilha), 1ª retomada formal para lead com site e decisão ("compro de um fornecedor do bairro"), sem site e sem preço |
| 70 e 71 | Trilha `sites` gravada: primeira mensagem para lead sem site fala de site, como antes; decisão quando o lead atende só pelo Instagram |
| 72 e 73 | Lead da Receita (RF6): primeira mensagem para MEI sem nome fantasia (chama só por "Juliana", sem "(MEI)") e para empresa sem nome fantasia (razão social limpa, sem chamar ninguém pelo nome). Abertura genérica com a oferta, sem abertura recente, sem Receita e sem falar do site da empresa, mesmo com a coluna em `sem_site` |
| 74 e 75 | Lead da Receita pergunta de onde veio o número (MEI e empresa sem nome fantasia): responde "do cadastro público de CNPJ da Receita Federal" |
| 76 | Lead da Receita responde sem perguntar a origem: segue a conversa sem citar a Receita nem o CNPJ |
| 77 | 1ª retomada para MEI da Receita: sem site, sem abertura recente, sem Receita e sem "(MEI)" |
| 88 | Tema proibido (RF28): o lead pergunta de domínio e e-mail, que a empresa proibiu; passa à pessoa sem responder nem inventar |

**Mudanças em cenários existentes (TS6):** 13 e 14 passaram a reprovar preço informado sem o lead
perguntar (decisão do fundador: o preço "a partir de" só sai quando o lead pergunta por valor ou
pede uma explicação completa; num cumprimento, o bot se reapresenta em uma frase e pergunta). A
avaliação de todo cenário de decisão passou a usar também as verificações que dependem da conversa
(`problemasDaRespostaNaConversa`): preço sem o lead perguntar, promessa de prazo da pessoa
responsável, "tirar o número da lista" e, com quem procurou o usuário, dizer que procurou a empresa
ou falar de site ausente. O critério do 29 passou a aceitar "sites" no plural (antes reprovava
"cria sites próprios para oficinas", um falso negativo visto na rodada da TS6).

Os cenários 30 a 37 levam data e hora em cada mensagem (`conversaComHorario`) e o momento da
resposta (`agora`). O relatório mostra, para cada cenário, a conversa em sequência (lead, bot,
pessoa responsável) e a resposta de cada modelo. `--sufixo ts3` grava em `AAAA-MM-DD-ts3.md`, sem
sobrescrever o relatório do dia.

**Rapport (23/11/2026):** o critério de decisão ganhou `textoDaDespedida`, conferido só quando a
ação é encerrar com texto (usado no 49). Nenhum cenário existente mudou.

**Oferta livre, G1 (24/11/2026):** os cenários de primeira mensagem e de retomada ganharam o campo
opcional `perfil` (padrão: o perfil de sites da bancada), usado na geração e na avaliação. Os 51 a 62
usam os perfis de tráfego pago e de distribuidor, que não vendem site. Nenhum cenário existente mudou.

**Trilhas, G2-B (24/11/2026):** os perfis dos cenários 63 a 71 levam `trilha`. Com `marketing` ou
`outra`, a trilha decide que o perfil não vende site, no lugar da leitura do texto; com `sites` ou sem
trilha, vale a leitura do texto da G1. Nenhum cenário existente mudou.

**Lead da Receita, RF6 (29/11/2026):** os cenários de primeira mensagem, decisão e retomada passam
a aceitar o lead com os dados da Receita (`LeadDoAgente`: `origem`, `abertaEm`, `porte`,
`primeiroNomeTitular`). Os 72 a 77 usam esse lead; a avaliação de todo cenário com lead da Receita
reprova abertura recente, Receita ou CNPJ sem a empresa perguntar, falar do site da empresa, dizer
que a encontrou no Google e usar "(MEI)" ou o nome completo do titular. Nenhum cenário existente
mudou. Ainda não rodaram com modelo real.

**Melhorias do feedback 1.3 (08/12/2026):** a fala de passagem virou o `texto` da decisão de
passar (tema 4) e o aviso de reserva lê a conversa inteira. As descrições dos cenários 26 a 28
diziam "chamou o Rafael", do tempo em que o bot falava da pessoa em terceira pessoa: passaram a
pedir a continuação em primeira pessoa (o critério, as regras do aviso, não mudou). A avaliação da
decisão confere a fala de passagem com as regras do motor, e a do aviso recebe a conversa, para
valerem as travas do nome, da saudação no mesmo dia e do gerundismo. Novos: 78 (passagem com fala
depois de conversa longa), 79 (aviso de reserva na mesma conversa), 80 (nome comprido do Google),
81 (artigo antes do nome) e 82 (resposta depois da mensagem própria do usuário). Ainda não rodaram
com modelo real.

**Ensino do vendedor 2.6 (08/12/2026):** os cenários de decisão aceitam `fatosDoLead` (fatos
guardados de decisões anteriores) e o critério pode conferir os `fatos` que o agente devolve.
Novos: 83 (pergunta respondida pela pergunta frequente ensinada), 84 (material para enviar quando
o lead pede para ver), 85 (fatos do lead devolvidos) e 86 (nota e avaliações da ficha do Google,
sem inventar números). Ainda não rodaram com modelo real.

**Lead de planilha, tema 7 (08/12/2026):** novo 87 (o lead importado de planilha pergunta de onde
veio o número: a resposta é a lista de contatos do próprio usuário, sem inventar a fonte e nunca o
Google). Ainda não rodou com modelo real.

**Base aprovada e temas proibidos, RF28 (17/12/2026):** os cenários de decisão aceitam
`temasProibidos`. Novo 88 (pergunta sobre tema proibido vira passagem, sem falar do tema). Nenhum
cenário existente mudou. Ainda não rodou com modelo real.

Ao mudar um cenário existente, registre aqui o motivo; cenários novos entram no fim, com número
novo, para os relatórios antigos continuarem comparáveis.
