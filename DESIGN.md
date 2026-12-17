# PJ Closer: design

> **Rascunho: direção a escolher pelo fundador.**
> As três direções estão em [`design/direcoes.html`](design/direcoes.html). Depois da escolha,
> este arquivo fica só com a direção aprovada, os componentes e os mockups da fase A.

Marca independente. Nada do Garimpo: sem mascote, sem dourado, sem tons terrosos.

## Princípios

1. **Pouco texto.** Uma ideia por bloco. Se dá para cortar, corta.
2. **Cartões com título curto.** De uma a três palavras, e o número ou a ação logo abaixo.
3. **Nada esticado.** Conteúdo com largura contida (até 1040 px); linha de texto com até 60
   caracteres.
4. **Desconto em %.** Nunca em reais nem em "meses grátis".
5. **Sem trilha de passos longa.** Um passo por tela, com "2 de 7" no máximo. Nada de régua com
   sete bolinhas.
6. **Um número manda em cada cartão.** O resto é apoio, em tamanho de texto.
7. **Uma cor de ação por tela.** O botão primário aparece uma vez; o resto é secundário.
8. **Sem enfeite.** Sem emoji como rótulo, sem gradiente, sem brilho, sem texto em maiúsculas
   espaçadas.
9. **Todo estado desenhado.** Vazio, carregando e erro existem em cada tela.
10. **Celular primeiro para o responsável.** A ficha e o "Assumir" cabem numa tela de celular.

## Tom de voz

- Direto, na segunda pessoa: "você", "sua agenda", "seu número".
- Sem jargão. "Empresas abordadas", não "leads prospectados"; "reunião marcada", não "SQL".
- Verbo no começo dos botões: "Começar agora", "Abrir conversa", "Assumir".
- Frase central, sem mexer: "Acha as empresas, chama no WhatsApp e põe a reunião na sua agenda."
- Nunca promete fechamento. A garantia é do 1º mês, sempre com "dentro das condições".
- Preço sem rodeio: R$ 297, R$ 697 e R$ 1.497 por mês, sem fidelidade.
- Erro diz o que houve e o que fazer: "O WhatsApp desconectou. Conecte de novo."
- O agente nunca diz que é humano.

## Direções

As três usam a mesma escala: espaço em múltiplos de 4 px, texto de 16 px, altura de linha 1,5,
botão com 44 px de altura.

### Direção A: Tinta

Azul-tinta sobre cinza frio. Cantos suaves, cara de ferramenta de trabalho confiável.

| Token | Valor |
|---|---|
| Fundo | `#F5F7FA` |
| Superfície | `#FFFFFF` |
| Texto | `#111A2C` |
| Texto suave | `#5B667A` |
| Linha | `#DDE3EC` |
| Primária | `#1D4ED8` (hover `#1A43BA`) |
| Apoio | `#E8EEFC` |
| Confirmado | `#0B7A55` (selo: fundo `#DDF3EA`, texto `#0B5C41`) |
| Títulos | Manrope 700 |
| Texto | Inter 400/500/600 |
| Raio | 12 px nos cartões, 8 px nos botões |
| Borda | 1 px |

### Direção B: Agenda

Verde-floresta com títulos serifados. Cantos quase retos, cara de escritório sério. O hero da
página de venda é um bloco verde cheio com texto branco.

| Token | Valor |
|---|---|
| Fundo | `#F3F5F2` |
| Superfície | `#FFFFFF` |
| Texto | `#14211B` |
| Texto suave | `#5A6B62` |
| Linha | `#D7DED9` |
| Primária | `#14532D` (hover `#0F4124`) |
| Apoio | `#E3EEE7` |
| Confirmado | `#1F7A4D` |
| Títulos | Source Serif 4 600 |
| Texto | IBM Plex Sans 400/500/600 |
| Raio | 4 px nos cartões, 3 px nos botões |
| Borda | 1 px |

### Direção C: Placar

Preto no branco com um único acento coral. Bordas marcadas e números em destaque, em fonte
monoespaçada.

| Token | Valor |
|---|---|
| Fundo | `#FFFFFF` |
| Superfície | `#FFFFFF` |
| Texto | `#0B0B0C` |
| Texto suave | `#5F6168` |
| Linha | `#0B0B0C` (interna `#D4D4D8`) |
| Primária | `#0B0B0C` (hover `#2A2A2E`) |
| Apoio | `#F4F4F5` |
| Acento suave | `#FDECEC` |
| Acento | `#D93036` |
| Títulos | Space Grotesk 700 |
| Texto | Inter 400/500/600 |
| Números | IBM Plex Mono 600 |
| Raio | 2 px |
| Borda | 1,5 px |

## O que falta (fase 2, depois da escolha)

- Tokens finais e componentes (botão, cartão, campo, selo, ficha, conversa, estados).
- Mockups numerados da fase A, em `design/`, sem PNG versionado.
- Aprovação do fundador registrada na issue M0.5.
