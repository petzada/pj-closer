# PJ Closer: design

Painel de trabalho sobre branco: listas densas, pílulas de estado, números grandes e títulos
pesados. A marca é PJ Closer, independente, com logotipo de texto.

- Tokens em [`design/telas/tokens.css`](design/telas/tokens.css).
- Peças em [`design/telas/app.css`](design/telas/app.css).
- Mockups e regras dos quadros em [`design/LEIA.md`](design/LEIA.md).
- Mockups aprovados pelo fundador em 17/12/2026.

## Princípios

1. **Pouco texto.** Uma ideia por bloco. Se dá para cortar, corta.
2. **Cartões com título curto.** De uma a quatro palavras; o número ou a ação vem logo abaixo.
3. **Nada esticado.** App com até 1040 px, formulário com até 560 px, linha de texto com até 60
   caracteres.
4. **Desconto em %.** Nunca em reais nem em "meses grátis".
5. **Sem trilha de passos longa.** Um passo por tela, com "2 de 7" no canto. Nada de régua de
   bolinhas.
6. **Um número manda em cada cartão.** O resto é legenda.
7. **Um botão cheio por tela.** O resto é fantasma.
8. **Cor com função.** Violeta é marca, azul é interação, verde é feito, magenta é problema. O
   resto é cinza.
9. **Plano.** Cartão se separa por borda ou por fundo, não por sombra.
10. **Todo estado desenhado.** Vazio, erro e carregando existem em cada tela.
11. **Celular primeiro para o responsável.** A ficha e o "Assumir" cabem numa tela de 390 px.

## Tom de voz

- Direto, na segunda pessoa: "você", "sua agenda", "seu número".
- Sem jargão: "empresas abordadas", "reunião marcada", "perfil". Nunca "lead" na interface do
  gestor, nem "SQL", "ICP" ou "pipeline".
- Botão começa com verbo: "Começar agora", "Assumir conversa", "Tentar de novo".
- Frase central, sem mexer: "Acha as empresas, chama no WhatsApp e põe a reunião na sua agenda."
- Nunca promete fechamento. A garantia é do 1º mês e sempre leva "dentro das condições".
- Preço sem rodeio: R$ 297, R$ 697 e R$ 1.497 por mês, sem fidelidade.
- Erro diz o que houve e o que fazer: "O número da Marina desconectou. Reconectar."
- Vazio diz o que vai aparecer ali e quando.
- O agente nunca diz que é humano. "PJ Closer" nunca aparece para quem é abordado.
- Nenhum botão ou convite para cancelar.

## Tokens

### Cores

| Token | Valor | Uso |
|---|---|---|
| `--cor-tela` | `#ffffff` | Fundo das telas e dos cartões |
| `--cor-cartao` | `#f8f9fa` | Cartão cinza, fundo da conversa, tags |
| `--cor-faixa` | `#e9ebf0` | Faixa de seção, quando precisar quebrar o branco |
| `--cor-chip` | `#eeeeee` | Selo neutro, esqueleto, trilho da barra |
| `--cor-escuro-1` → `--cor-escuro-2` | `#111111` → `#000000` | Cartão escuro de destaque (gradiente a 24%) |
| `--cor-tinta` | `#202020` | Texto e preenchimento do botão cheio |
| `--cor-display` | `#090c1d` | Títulos e números grandes |
| `--cor-texto-2` | `#646464` | Texto de apoio |
| `--cor-texto-3` | `#838383` | Só placeholder e desabilitado |
| `--cor-texto-escuro` | `#b3b3b3` | Apoio sobre o cartão escuro |
| `--cor-borda` | `#e8e8e8` | Borda padrão de cartão |
| `--cor-borda-fina` | `#d4d4d4` | Borda de campo e de botão fantasma |
| `--cor-borda-baixa` | `#b3b3b3` | Borda em hover |
| `--cor-estrutura` | `#2a2a2a` | Hover do botão cheio, borda do aviso |
| `--cor-marca` | `#6647f0` | Logotipo e selos curtos. Nunca em botão |
| `--cor-acao` | `#0091ff` | Foco, check, contorno interativo |
| `--cor-acao-texto` | `#0069c2` | Texto de link (o `#0091ff` não tem contraste para texto) |
| `--cor-acao-suave` | `#e5f4ff` | Selo "em andamento" |
| `--cor-feito` | `#6ee7b7` | Selo "feito" |
| `--cor-feito-forte` | `#00c07a` | Barra completa, aviso de sucesso |
| `--cor-erro` / `--cor-erro-suave` | `#c4185c` / `#fff0f6` | Erro, atraso, queda |
| `--gradiente-conico` | violeta → magenta → laranja → azul | Borda de um único elemento por página |

### Tipografia

| Papel | Fonte | Tamanho | Peso | Entrelinha | Tracking |
|---|---|---|---|---|---|
| Display (`.t-display`) | Plus Jakarta Sans | 80 px | 800 | 1,05 | -0,04em |
| Título grande (`.t-g`) | Plus Jakarta Sans | 60 px | 800 | 1,08 | -0,04em |
| Título de seção (`.t-1`) | Plus Jakarta Sans | 48 px | 700 | 1,15 | -0,04em |
| Título de tela (`.t-2`) | Plus Jakarta Sans | 34 px | 700 | 1,2 | -0,023em |
| Título de cartão (`.t-3`) | Plus Jakarta Sans | 20 px | 700 | 1,3 | -0,02em |
| Título curto (`.t-4`) | Plus Jakarta Sans | 16 px | 700 | 1,35 | -0,015em |
| Número (`.numero`) | Plus Jakarta Sans | 60 px (34 no `--m`) | 700 | 1 | -0,04em |
| Botão | Plus Jakarta Sans | 14 px | 700 | 1,2 | -0,01em |
| Texto | Inter | 16 px (14 no `.p`) | 400 a 600 | 1,5 | -0,01em |
| Rótulo e selo | JetBrains Mono | 12 px | 500 a 600 | 1,4 | 0 |

- Escala: 14 / 16 / 20 / 34 / 48 / 60 / 80. Os títulos acima de 34 px encolhem com a largura.
- O hero da página de venda usa 60 px, não 80: a frase central é longa e a coluna é contida.
- Rótulos em mono ficam em minúsculas, sem espaçamento extra.

### Espaço

- Base 4 px: 4, 8, 12, 16, 20, 24, 28, 40, 48, 80.
- Dentro de um bloco: 8 a 12 px. Entre blocos de uma tela: 24 px. Entre seções: 80 px.
- Padding de cartão: 28 px (16 px no compacto, 40 px no grande).
- Larguras: página 1200 px, app 1040 px, formulário 560 px, celular 390 px.
- Abaixo de 760 px, toda grade vira uma coluna.

### Raios

| Onde | Valor |
|---|---|
| Botão, selo, tag, pílula de navegação, barra | 9999 px |
| Campo | 9 px |
| Cartão, aviso, balão de conversa | 12 px |
| Print do produto | 16 px |
| Cartão grande e moldura de tela | 20 px |

### Sombra

Uma só, `--sombra-print`, no exemplo do painel dentro do hero. Nenhum outro elemento tem sombra.

### Movimento

| Token | Valor | Uso |
|---|---|---|
| `--mov-entrar` | 0,45 s `cubic-bezier(0.33, 1, 0.68, 1)` | Conteúdo que entra |
| `--mov-estado` | 0,25 s, mesma curva | Chave, troca de estado |
| `--mov-hover` | 0,15 s | Hover |
| `--mov-giro` | 3 s linear | Volta da borda cônica |

- Uma animação contínua por tela: a borda cônica ou, enquanto carrega, o esqueleto.
- Com `prefers-reduced-motion`, tudo para.

## Componentes

Estados: padrão, hover, foco, desabilitado, carregando e erro. O foco é sempre um contorno de
2 px em `--cor-acao`, afastado 2 px.

| Peça | Classe | Padrão | Hover | Desabilitado | Carregando | Erro |
|---|---|---|---|---|---|---|
| Botão cheio | `.bt` | Pílula `#202020`, texto branco, 44 px de altura | Fundo `#2a2a2a` | Fundo `#eeeeee`, texto `#838383` | `.is-carregando`: giro antes do texto, que vira gerúndio ("Salvando") | Não muda; o erro aparece num aviso ao lado |
| Botão fantasma | `.bt--fantasma` | Transparente, borda `#d4d4d4` | Fundo 4% preto, borda `#b3b3b3` | Borda `#e8e8e8`, texto `#838383` | Igual ao cheio | Igual ao cheio |
| Botão de ação | `.bt--fantasma.bt--acao` | Borda `#0091ff` | Fundo `#e5f4ff` | Igual ao fantasma | Igual | Igual |
| Botão pequeno | `.bt--p` | 32 px de altura, dentro de listas | Do tipo | Do tipo | Do tipo | Do tipo |
| Borda cônica | `.conica` | Anel de 2 px girando em volta do botão cheio | Do botão | Não se usa | Não se usa | Não se usa |
| Campo | `.campo` + `.entrada` | Borda `#d4d4d4`, raio 9 px, rótulo acima | Borda `#b3b3b3` | Fundo `#f8f9fa` | Campo desabilitado e botão carregando | `.is-erro`: borda magenta e `.campo-erro` abaixo, com o que fazer |
| Escolha em cartão | `.escolha` | Borda `#e8e8e8` | Borda `#b3b3b3` | Opacidade 50% | Não tem | Aviso abaixo do grupo |
| Escolha em pílula | `.escolha--pilula` | Contorno; marcada fica `#202020` | Borda `#b3b3b3` | Opacidade 50% | Não tem | `.campo-erro` abaixo |
| Chave | `.chave` | Trilho `#d4d4d4`; ligada `#202020` | Não muda | Opacidade 50% | Não tem | Volta ao estado anterior, com aviso |
| Selo de estado | `.selo` + `--feito`, `--andamento`, `--atraso`, `--marca`, `--contorno` | Pílula mono de 12 px | Não é clicável | Não tem | Não tem | `--atraso` |
| Tag | `.tag` | Pílula `#f8f9fa` | Não muda | Não tem | Não tem | Não tem |
| Tag ativa | `.tag.is-ativa` | Texto e borda azuis | Não muda | Não tem | Não tem | Não tem |
| Cartão | `.cartao` + `--c`, `--cinza`, `--escuro`, `--g`, `--destaque` | Borda `#e8e8e8`, raio 12 px, sem sombra | Não muda | Não tem | `.esqueleto` no lugar do conteúdo | `.vazio` com "Tentar de novo" |
| Número | `.numero` + `.legenda` | 60 px sobre legenda de 16 px | Não muda | Não tem | `.esqueleto--n` | Traço no lugar do número |
| Lista | `.linhas` | Linhas com divisória `#e8e8e8` | Não muda | Não tem | Linhas de esqueleto | Aviso acima da lista |
| Lista de checks | `.checks` | Check azul de 18 px; `.is-pendente` fica vazado | Não muda | Não tem | Não tem | Não tem |
| Barra | `.barra` | Trilho `#eeeeee`, preenchimento `#202020` | Não muda | Não tem | Não tem | `--atraso` em magenta |
| Aviso | `.aviso` | Borda `#2a2a2a`, marca "!" | Não muda | Não tem | Não tem | `.aviso--erro` (magenta); `.aviso--ok` (verde) |
| Vazio | `.vazio` | Título de 20 px, uma frase e um botão | Do botão | Não tem | Não tem | Mesmo arranjo, com "Tentar de novo" |
| Esqueleto | `.esqueleto` | Blocos `#eeeeee` pulsando | Não muda | Não tem | É o próprio estado | Não tem |
| Conversa | `.conversa` + `.msg` | Quem é abordado em branco; agente em `#202020` | Não muda | Não tem | Não tem | Selo `--atraso` no balão que não saiu |
| Avatar | `.avatar`, `.avatares` | Círculo de 32 px com iniciais; grupo sobreposto em 8 px | Não muda | Não tem | Não tem | Não tem |
| Barra do app | `.barra-app` + `.nav` | Logotipo, pílulas de navegação, avatar | Pílula com fundo 4% preto | Não tem | Não tem | Não tem |
| Logotipo | `.marca` | "PJ" em pílula violeta + "Closer" em Plus Jakarta 800 | Não muda | Não tem | Não tem | Não tem |
| Print | `.print` | Tela do produto com `--sombra-print` | Não muda | Não tem | Esqueleto dentro | Não tem |

Regras de uso:

- **Selos:** "feito" para o que terminou bem, "andamento" para o que espera alguém, "atraso" para
  o que caiu ou passou do tempo, "marca" para o que vem do PJ Closer ou do papel de gestor,
  neutro para o resto.
- **Aviso** (borda escura) é para o que a pessoa precisa saber antes de seguir: WhatsApp abaixo
  de 30%, número principal. **Erro** (magenta) é para o que deu errado.
- **Cartão escuro:** um por tela, para o número que mais importa.
- **Ficha:** selo, nome da empresa, quatro dados (`.dados`), o que a pessoa disse (`.checks`) e
  dois botões.

## O que não fazer

- Violeta ou azul em botão cheio. O botão cheio é sempre `#202020`.
- `#000000` em texto ou em fundo grande, fora do cartão escuro.
- Sombra em cartão, botão ou campo.
- Gradiente decorativo em cartão ou fundo de seção. Os únicos são a borda cônica e o cartão
  escuro.
- Mais de uma borda cônica por página, ou borda cônica em tela de erro.
- Raios misturados no mesmo nível: pílula é pílula, cartão é 12 px.
- Plus Jakarta Sans abaixo de 14 px; Inter em título.
- Texto em maiúsculas espaçadas, emoji como rótulo ou ícone.
- Mais de dois níveis de superfície na mesma seção.
- Trilha de passos, carrossel, texto de apoio com mais de duas linhas num cartão.
- Desconto em reais; promessa de fechamento; garantia sem "dentro das condições".
- Ilustração genérica ou foto de banco: o que ilustra a página é a tela do produto.
- Imagem versionada no repositório.
- Mascote, dourado ou tons terrosos.
