# Base da interface do PJ Closer

Guia para quem vai construir ou redesenhar uma tela. As fundações (cores, fonte, forma), a casca e
as peças abaixo já existem: use-as em vez de criar outras. A fonte da verdade do desenho é o
[`DESIGN.md`](../../../DESIGN.md) (seções "Fundações", "Vocabulário", "Restrições" e "Registro de
decisões"); os
mockups aprovados ficam em [`docs/telas/redesign/`](../../../docs/telas/redesign/LEIA.md). Se o
mockup e o `DESIGN.md` discordarem, vale o `DESIGN.md`.

## Regras que valem em toda tela

- **Fale como gente.** "Empresas", "conversas", "seu número", "envios pausados". Nada de "lead
  qualificado", "instância", "webhook", "status 500". Nos textos, "bot" e "assistente" são
  "PJ Closer". **Todo texto de tela segue a tabela "Diga / Não diga" da seção "Vocabulário" do
  `DESIGN.md`**: o mesmo termo em todas as telas ("Suporte", "Esperam você", "Pôr em foco",
  "Tentar de novo", "Agora não").
- **Uma ação principal por tela**, embaixo e à vista. Nada flutua por cima do conteúdo no celular.
- **O botão principal é sempre petróleo** (`<Button>` padrão), dentro ou fora do bloco de ouro.
- **O ouro quer dizer "olhe aqui"**: o número que importa, o selo de quem espera, o progresso, a
  palavra de destaque. Nunca é a cor de um botão e não aparece no "tudo em dia".
- **Sobre fundo escuro o botão principal é branco.** Dentro de `bg-petroleo` o `<Button>` padrão já
  sai branco sozinho (veja "Botão").
- **Vermelho só para ação sem volta** (`variant="destructive"`).
- **Botão diz o que faz**: "Buscar empresas", "Sim, pausar". Nunca "OK" ou "Enviar".
- **Texto de 16 px para cima** (`text-base`): corpo e apoio têm o mesmo tamanho, e o apoio se
  diferencia pela cor (`text-muted-foreground`). `text-sm` (14 px) só em selo, legenda e no nome do
  item ativo da barra de baixo; `text-xs` (12 px) só no número dentro do selo.
- **Botão de 48 px, campo de 52 px, alvo de toque de 44 px no mínimo.** As peças já saem assim; não
  diminua.
- **Nada de sombra.** O cartão se separa do fundo pelo contorno. As classes `shadow-*` não têm
  efeito (os tokens de sombra estão zerados em `globals.css`).
- **Toda lista e painel têm vazio, carregando e erro.**
- Teste em 360 a 390 px de largura. Nenhuma tela rola para o lado. Só português. Só tema claro.

## Fundações (`src/app/globals.css`)

Paleta "pedra e petróleo". Use sempre pelo nome da classe, nunca o valor solto.

| Para | Classes | Valor |
|---|---|---|
| Fundo da página | `bg-background` | `#FEFEFE` |
| Cartão | `bg-card` + `border` | `#FFFFFF`, contorno de 1 px `#E3E0D8` |
| Pedra: botão secundário, selo neutro, trilho, esqueleto, bloco discreto | `bg-pedra` (= `bg-muted`, `bg-secondary`) | `#F0EEE8` |
| Texto / texto de apoio | `text-foreground` / `text-muted-foreground` | `#0E2427` / `#586A6B` |
| Petróleo: ação principal, bloco escuro, o que está escolhido | `bg-primary text-primary-foreground`, `bg-petroleo text-white` | `#0E2B2F` |
| Petróleo pressionado | `bg-petroleo-claro` (= `bg-primary-ativo` fora de bloco escuro) | `#1C4247` |
| Texto de apoio sobre petróleo | `text-petroleo-apoio` | `#A9C2C2` |
| Ouro: "olhe aqui" | `bg-ouro text-ouro-tinta` | `oklch(0.82 0.155 84)` / `#2A1C05` |
| Palavra de destaque num título | `<span className="marca-texto">` (marca-texto de ouro atrás da palavra, texto em tinta) | |
| Ícone dourado sobre fundo claro | `text-ouro-escuro` (o `text-ouro` puro não dá contraste). Texto dourado não existe: use o marca-texto | |
| Marca-texto ou destaque suave em ouro | `bg-ouro-claro` | |
| Deu certo | `bg-sucesso-claro` + `text-sucesso` | `#E1F2E8` / `#17613C` |
| Atenção | `bg-atencao-claro` + `text-atencao` | `#FCE9DA` / `#9A4208` |
| Perigo | `bg-perigo-claro` + `text-perigo` | `#FBE5E2` / `#A3221B` |
| Botão sem volta, erro de campo | `bg-destructive`, `text-destructive` | `#B3261E` |
| Faixa de aviso | `bg-faixa text-faixa-texto` | `#FCEFC4` / `#3D2A05` |
| Contorno de cartão / de campo | `border` / `border-input` (1,5 px no campo) | `#E3E0D8` / `#8B9797` |
| Bolinha de estado | `bg-sinal-verde`, `-ambar`, `-vermelho`, `-cinza` | sempre com uma palavra ao lado |

**O que mudou de papel** (os nomes ficaram para as telas antigas não quebrarem):

- `bg-primary` era o ouro e agora é o petróleo; `text-primary-foreground` era tinta escura e agora
  é branco. Texto sobre ouro usa `text-ouro-tinta`, nunca `text-primary-foreground`.
- `bg-terra`, `bg-terra-clara`, `text-terra-texto` e `text-terra-suave` são apelidos de
  `bg-petroleo`, `bg-petroleo-claro`, branco e `text-petroleo-apoio`. Tela nova usa os nomes novos.
- `bg-muted`, `bg-secondary` e `bg-accent` são a pedra.
- `--ring` (o anel de foco `ring-ring`) é petróleo.
- `shadow-cartao` e as demais sombras não desenham nada.

**Fonte:** Plus Jakarta Sans em tudo (`font-sans`; `font-heading` é a mesma fonte e só existe para
as telas antigas). A hierarquia vem do tamanho e do peso:

| Papel | Como |
|---|---|
| Título de tela, 26 px / 700 | `<h1>` (sem classe) |
| Título de seção, 18 px / 700 | `<h2>` (sem classe) |
| Texto e texto de apoio, 16 px | `text-base` (o padrão) |
| Legenda e selo, 14 px | `text-sm` |
| Número de destaque, 60 a 72 px / 800 | `<NumeroDeDestaque>` (`blocos.tsx`) |
| Pergunta do onboarding, 28 px / 800 | `text-[1.75rem] font-extrabold` |

Um `h1` por tela (o `CabecalhoDePagina` cuida disso).

**Forma:**

| Onde | Classe | Canto |
|---|---|---|
| Botão, selo, ficha, item da barra | `rounded-full` | pílula |
| Campo, linha de lista, faixa dentro do conteúdo | `rounded-lg` | 16 px |
| Cartão, recado | `rounded-xl` | 20 px |
| Bloco de destaque, bloco escuro, topo da folha | `rounded-2xl` | 26 px |

Margem lateral de 18 px no celular (`px-4.5`, a `<Pagina>` já dá); 8 px entre itens de lista
(`gap-2`); 16 px entre seções (`gap-4`).

**Foco de teclado:** nos botões, contorno petróleo por fora de um halo de ouro; nos campos, o
contorno vira petróleo com halo de ouro. Em link ou linha feitos à mão:
`outline-none focus-visible:ring-2 focus-visible:ring-ring`.

**Ícones:** `lucide-react`, sempre com `aria-hidden="true"` quando houver texto ao lado.

## Casca e estrutura de uma tela

`src/app/(app)/layout.tsx` monta a `<Casca>`. A página só devolve o conteúdo, começando por
`<Pagina>`:

```tsx
import { CabecalhoDePagina, Pagina, Secao } from '@/components/base/pagina'
import { EstadoVazio } from '@/components/base/estados'

export default function Campanhas() {
  return (
    <Pagina>
      <CabecalhoDePagina titulo="Campanhas" />
      <EstadoVazio titulo="Você ainda não tem campanhas" descricao="..." acao={...} />
    </Pagina>
  )
}
```

**No celular:** no topo só a marca e a pílula do estado do número. Embaixo, a barra de cinco itens
(Início, Buscar, Campanhas, Conversas, Mais): só ícones, o item ativo abre o nome em pílula
petróleo, e Conversas leva o selo de ouro com quantas esperam você. "Mais" abre uma folha com quem
é a pessoa, Agente, Conta, Número (com o estado), Suporte, um fio e "Sair da conta".

**No computador:** a barra vira lateral, com os nomes sempre à vista. Agente e Número vêm logo
abaixo de Conversas; Suporte e a conta ficam no pé dela; não existe "Mais" nem cabeçalho.

**A faixa branca embaixo da barra.** Abaixo da barra de baixo vai sempre uma faixa branca com a
altura da área segura do aparelho (`data-slot="faixa-da-area-segura"`). Sem ela, a barra de
navegação do Safari sobe e desce e a tela pisca. É pedido do dono: **não remova** nem troque por
`padding` transparente.

**A barra de baixo some** com o teclado aberto (variante `teclado-aberto:` do `globals.css`), com
uma conversa aberta no celular (`data-slot="conversa-em-tela-cheia"`) e enquanto a página tiver um
elemento com `data-tela-cheia` (a tela que precisa do fundo inteiro marca um elemento seu).

**O suporte não tem balão flutuante.** Chega-se a ele por "Mais" (no computador, pelo pé da
lateral) e pelas telas de erro. Um link para `#suporte` (`LINK_DO_SUPORTE`, em `suporte.ts`) abre o
chat, que no celular toma a tela inteira. Resposta nova do suporte acende uma bolinha em "Mais" e
na linha Suporte (`PontoDoSuporte`).

| Componente | Arquivo | Para quê |
|---|---|---|
| `Pagina` | `pagina.tsx` | O `<main>` da tela. `largura`: `estreita` (formulário, guia), `normal`, `larga` (quadro do funil), `cheia` (sem margens: caixa de conversas) |
| `CabecalhoDePagina` | `pagina.tsx` | Título, frase de apoio, ações e `voltar` (telas de detalhe) |
| `Secao` | `pagina.tsx` | Bloco com subtítulo dentro da tela |
| `Casca` | `casca.tsx` | Só o layout da área logada usa. Recebe `usuario`, `estadoDoNumero` e `esperamVoce` |
| `IndicadorDoNumero`, `SituacaoDoNumero` | `indicador-do-numero.tsx` | A pílula do cabeçalho e o miolo dela (bolinha + palavra). Estados: `conectado`, `conectando`, `pausado`, `desconectado`, `bloqueado` e `null` (sem número) |
| `BarraInferior`, `BarraLateral` | `barra-inferior.tsx`, `barra-lateral.tsx` | A navegação do celular (com a folha "Mais") e a do computador |
| `NAVEGACAO`, `itemEstaAtivo` | `navegacao.ts` | Itens do menu. O funil (`/funil`) acende "Conversas"; "Suporte" mora em `/ajuda` |
| `PassoAPasso` | `passo-a-passo.tsx` | **Antiga, ainda não redesenhada** (refeita na etapa do onboarding). Layout de onboarding: progresso, uma tarefa por vez, ações fixas embaixo. Fica fora da casca |
| `TelaCentral` | `tela-central.tsx` | **Antiga, ainda não redesenhada** (refeita na etapa de entrar e assinar). Tela avulsa de recado, fora da casca |
| `Logo`, `Simbolo` | `logo.tsx` | A marca (`tom="claro"` sobre fundo escuro) |

Largura `cheia`: no celular a tela ocupa o que sobra abaixo do cabeçalho (altura `h-16`) e a casca
já reserva o espaço da barra de baixo (`5rem` mais a área segura). No computador não há cabeçalho.

**De onde vêm os dados da casca:** o layout lê do banco o estado do número
(`estadoDoNumeroNaPilula`) e quantas conversas esperam você (`contarPrecisaDeVoce`, a mesma conta
da tela de conversas). Os dois valem até a próxima carga do layout.

## Peças

### Botão (`ui/button`)

Pílula de 48 px.

| `variant` | Papel |
|---|---|
| `default` | A ação principal: petróleo com texto branco. Dentro de um bloco escuro sai branco sozinho |
| `secondary` | Secundário: pedra |
| `link` | Terciário: link sublinhado, com 44 px de toque |
| `link-perigo` | O link vermelho de uma saída sem volta que não é a ação da tela ("Cancelar assinatura") |
| `translucido` | O secundário de dentro do bloco escuro ("Pausar"): branco translúcido |
| `destructive` | Vermelho, só para ação sem volta |
| `branco` | Branco à força: a saída dentro de um recado colorido ou de um estado de erro |
| `outline` | Contorno: o secundário de quando o fundo já é pedra (dentro de um bloco `plano`) |
| `ghost` | Sem fundo: botão de ícone, fechar |

`size`: `default` (48 px), `sm` (44 px, para dentro de faixa e de linhas), `lg` (48 px, mais
largo), `icon` (48 × 48).

**Sobre fundo escuro:** `bg-petroleo` (e o `BlocoEscuro`) trocam a cor "principal" para o que está
dentro deles, então o `<Button>` padrão vira branco com texto escuro sem ninguém pedir. Uma
superfície clara dentro do bloco escuro (`bg-card`, `bg-ouro`, `bg-pedra`...) devolve o petróleo.

**Carregando com o verbo:**

```tsx
<Button carregando={salvando && 'Salvando…'} onClick={salvar}>Salvar anotações</Button>
```

O botão trava, liga `aria-busy` e mostra o girador com o verbo. `BotaoDeEnviar` aceita
`enviando="Buscando…"` e a `Confirmacao`, `textoTrabalhando="Pausando…"`. Passar só `true` ainda
funciona (girador no lugar do rótulo, sem mudar a largura), mas tela nova passa o verbo. Numa
lista, só o botão clicado trabalha e os outros ficam `disabled`.

**Link com cara de botão:** `<Link href="/buscar" className={buttonVariants({ variant: 'secondary' })}>`.
`buttonVariants` já devolve as classes com os conflitos do Tailwind resolvidos. Para acrescentar
classes, passe `className` dentro dele ou junte por fora com `cn(buttonVariants(...), 'mt-2')`;
nunca concatene as classes como texto.

### Campo (`ui/input`, `ui/textarea`, `ui/select`)

52 px de altura, contorno de 1,5 px, canto de 16 px, texto de 16 px. No foco, contorno petróleo e
halo de ouro. Com erro (`aria-invalid`), contorno vermelho e a mensagem embaixo do campo, que o
`FormMessage` já põe. Rótulo sempre visível, em cima.

### Cartão (`ui/card`)

Branco, canto de 20 px, contorno de 1 px, sem sombra. `cardVariants` devolve as classes e vai em
qualquer elemento (`li`, `section`, `Link`, `label`); o layout de dentro entra por `className`.

```tsx
<li className={cardVariants({ className: 'flex items-center gap-4' })}>...</li>
<Link href="/campanhas/x" className={cardVariants({ variante: 'clicavel' })}>...</Link>
<label className={cardVariants({ variante: 'selecionavel', marcado })}>...</label>
<div className={cardVariants({ variante: 'plano' })}>...</div>
```

| `variante` | Para quê |
|---|---|
| `padrao` | O cartão |
| `clicavel` | O cartão inteiro é um `Link` ou `button`. Mouse: só o contorno escurece. Pressionado: pedra. Teclado: anel cheio |
| `selecionavel` | Um `label` com caixa de marcar ou opção dentro. Escolhido fica com contorno petróleo (`marcado`, ou sozinho pelo campo de dentro) |
| `plano` | Bloco discreto dentro de outro cartão ou de uma janela: pedra, sem contorno |

`espaco`: `padrao` (`p-4 sm:p-5`), `compacto` (`p-3.5`) ou `nenhum`. Lista de seções (Conta, folha
"Mais") não usa cartão: usa `LinhaDeLista` com `Fio`.

### Bloco de ouro e bloco escuro (`blocos.tsx`)

```tsx
<BlocoDeOuro>
  <NumeroDeDestaque>3</NumeroDeDestaque>
  <p className="mt-2 mb-3.5 text-lg font-bold">empresas esperando a sua resposta</p>
  <Button className="w-full">Responder agora</Button>
</BlocoDeOuro>

<BlocoEscuro>
  <p className="text-petroleo-apoio">Campanha em foco</p>
  <p className="text-xl font-extrabold">Barbearias de Campinas</p>
  <BarraDeProgresso sobre="escuro" valor={18} maximo={40} rotulo="Envios de hoje" />
  <Button>Ver conversas</Button> {/* o principal: sai branco */}
  <Button variant="translucido">Pausar</Button> {/* o secundário do bloco escuro */}
</BlocoEscuro>
```

- `BlocoDeOuro`: o número que importa na tela. No máximo um por tela, e só quando há algo para
  olhar. Conta nova usa o bloco de ouro para o próximo passo.
- `BlocoEscuro`: o que está rodando (campanha em foco, número conectado, preço, chat de suporte).
  Texto de apoio em `text-petroleo-apoio`.
- Os dois têm canto de 26 px e aceitam qualquer atributo de `div`.
- **Título dentro de bloco:** `text-xl font-extrabold` (20 px / 800). Rótulo acima dele em
  `text-sm` com a cor de apoio do bloco. Não invente outro tamanho.
- **Botões dentro do bloco escuro:** o principal é o `<Button>` padrão (sai branco); o secundário é
  `variant="translucido"`. `ghost`, `secondary`, `outline` e `link` não servem sobre petróleo.

### Peças das telas (`pecas.tsx`)

Peças pequenas que mais de uma tela usa. Use estas em vez de desenhar a sua:

| Peça | Para quê |
|---|---|
| `BarraDeProgresso` | Trilho de 10 px com preenchimento em ouro. `sobre="escuro"` dentro do bloco escuro. Sempre com `rotulo` |
| `Ficha`, `Fichas` | Pílula de 44 px em pedra: atalho acima do campo da conversa, sugestão de resposta, filtro. `escolhida` deixa em petróleo. `Fichas` é a fileira que rola de lado |
| `Balao` | Mensagem. `de="empresa"` (branco com contorno, à esquerda), `de="pj-closer"` (pedra, à direita), `de="voce"` (petróleo, à direita). `falhou` e `rodape` (hora, "Não enviada") |
| `Marco` | Pílula no meio da conversa. `tom="ouro"` onde o PJ Closer passou a conversa para você; `neutro` para data e situação; `sucesso` para a venda |
| `CampoDeMensagem` | Campo em pílula com o enviar redondo de 48 px. Rodapé da conversa e do chat de suporte |
| `RodapeDaAcao` | A ação principal fixa embaixo ("Abordar as 38", "Continuar"). Na casca, marque a tela com `data-tela-cheia` para a barra de baixo sair, e reserve `pb-28` no conteúdo |
| `NumerosDoBloco` | Números lado a lado dentro do bloco escuro, um deles em `ouro` |
| `VagaLivre` | Espaço tracejado no lugar de um bloco que ainda não existe |
| `Sanfona` | Pergunta que abre a resposta (dúvidas do Suporte e da página pública), dentro de `<div className="divide-y">` |

Outras que já existem com outro nome: o **seletor de duas posições** é o `Tabs` (`ui/tabs`); a
**linha de escolha** e a **opção com bolinha** são `cardVariants({ variante: 'selecionavel' })`
num `<label>` com o `<input type="radio">` dentro; o **cabeçalho de detalhe** (voltar de 44 px e
título) é o `CabecalhoDePagina` com `voltar`; o **cartão que pede o olho** ("Esperam você") é o
cartão com `className="border-ouro border-[1.5px]"`.

### Linha de lista e fio (`linha-de-lista.tsx`)

```tsx
<LinhaDeLista href="/conta/assinatura" icone={CreditCardIcon} titulo="Assinatura" estado="Ativa" />
<Fio />
<LinhaDeLista href="/conta/avisos" icone={BellIcon} titulo="Avisos e horário" estado="Seg a sex" />
<Fio afastado />
<LinhaDeLista icone={LogOutIcon} titulo="Sair da conta" perigo onClick={sair} />
```

Ícone numa bolinha de pedra, o nome, o estado atual à direita e a seta. Com `href` é link; sem
ele, botão. `perigo` deixa a linha vermelha e sem seta. O `Fio` é recuado: não toca as laterais.

### Selo (`ui/badge`)

Pílula de 28 px com texto de 14 px. `variant`: `neutro` (pedra), `ouro` (quem espera você,
"Respondeu"), `sucesso`, `atencao`, `perigo`, `contorno`. Pílula com número: `contador` (neutro),
`contador-ouro` (o que espera o usuário) e `contador-ligado` (dentro de ficha ou filtro ligado).

### Folha inferior (`ui/sheet`) e janela (`ui/dialog`)

`<SheetContent side="bottom" showCloseButton={false}>` sobe de baixo com os cantos de 26 px no
topo, a alça e o espaço da área segura (no computador fica centralizada, com até 36 rem). O título
(`SheetTitle`) sai em 22 px / 700.

```tsx
<Sheet open={aberta} onOpenChange={setAberta}>
  <SheetContent side="bottom" showCloseButton={false} className="px-4.5 pb-4">
    <SheetTitle>Avisos e horário</SheetTitle>
    {/* campos */}
    <Button carregando={salvando && 'Salvando…'}>Salvar</Button>
  </SheetContent>
</Sheet>
```
 É onde abre um formulário curto (as seções da Conta), uma lista para escolher, a
folha "Mais". `Dialog` é a janela de conteúdo livre: no celular também sobe de baixo; em tela
maior fica no centro. `AlertDialog` exige resposta (use por `Confirmacao`).

### Avisos: qual peça usar

| Situação | Peça |
|---|---|
| A situação da tela ou do app inteiro: sem conexão, o pagamento não passou, o PJ Closer está respondendo, conversa encerrada | **Faixa de aviso** (`FaixaDeAviso`), amarela, colada embaixo do cabeçalho |
| Um problema de um bloco da tela, com a saída: número desconectado, envios pausados, não deu para salvar | **Recado** (`AvisoFixo`), bloco de cor suave dentro do conteúdo |
| Um campo preenchido errado | **Erro de campo**, no próprio campo (`FormMessage`) |
| O resultado de um clique, e só ele ("Campanha pausada.", "Não foi possível salvar.") | **Aviso rápido** (`avisar`), que some sozinho. Nunca para a situação da tela, nunca com botão |

```tsx
// Antes da <Pagina>, para ficar colada no cabeçalho:
<FaixaDeAviso titulo="O pagamento não passou." acao={<Link className={buttonVariants({ size: 'sm' })} href="/assinar">Pagar a assinatura</Link>}>
  Os envios estão parados.
</FaixaDeAviso>

<AvisoFixo tom="atencao" titulo="Envios pausados" acao={<Button variant="branco">Conectar de novo</Button>}>
  Seu número desconectou do WhatsApp.
</AvisoFixo>

avisar.sucesso('Campanha pausada.')
avisar.erro('Não foi possível salvar.', 'Confira sua internet e tente de novo.')
```

- `FaixaDeAviso`: `titulo` (em negrito), o texto e `acao`. `colada={false}` é a mesma faixa dentro
  do conteúdo, com cantos.
- `AvisoFixo` (o recado): `tom` = `info` (pedra), `sucesso`, `atencao`, `perigo`; sem borda. A
  saída dentro dele é o botão `branco`. Problema do número vai em recado vermelho ou laranja no
  topo da tela.
- `avisar` (sonner): tem `sucesso`, `erro`, `atencao`, `info`. Só em componente de navegador. O
  `<Toaster>` fica nos layouts das áreas internas; a página pública e o login não têm.

**Sem conexão:** a casca já mostra a faixa "Sem conexão, mostrando o de 14:05" em toda tela da
área logada quando o aparelho fica sem internet (`FaixaSemConexao`); a tela não precisa fazer nada.
Lista que se atualiza sozinha (swr com `refreshInterval`) não troca o que está na
tela por um erro. Mostra a faixa "Sem conexão, mostrando o de 14:05":

```tsx
const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao()
const { data, error } = useSWR(url, buscar, { refreshInterval, onSuccess: marcarAtualizacao })

<DadoDesatualizado falhou={!!error} temDado={!!data} ultimaEm={ultimaEm} colada />
```

`colada` é para quando ela é o primeiro elemento da tela; sem ela, sai com cantos, dentro do
conteúdo.

### Vazio, carregando e erro (`estados.tsx`)

```tsx
<EstadoVazio icone={MegaphoneIcon} titulo="..." descricao="..." acao={<Button>...</Button>} />
<EstadoDeErro aoTentarDeNovo={() => mutate()} />   // textos padrão; passe titulo/descricao se souber o motivo
<EsqueletoDeTela />                                 // loading.tsx de uma tela sem esqueleto próprio
<EsqueletoDeLista linhas={5} />                     // conversas, empresas, campanhas
<EsqueletoDeBloco className="h-[150px] rounded-2xl" />
<Carregando texto="Buscando empresas…" />
```

- **Carregando é esqueleto**, não girador: blocos na cor pedra com o tamanho e o canto dos blocos
  que vão chegar. A casca aparece na hora; só o miolo fica em esqueleto. Monte o esqueleto da sua
  tela com `EsqueletoDeBloco` (ou `Skeleton`), no tamanho dos blocos de verdade. Estado parcial
  mexe só no seu bloco.
- Em página de servidor, `loading.tsx` devolve `<Pagina>` com o esqueleto dentro.
- Estado vazio diz o que vai aparecer ali e oferece o próximo passo. Sem ouro.
- Erro explica e aponta a saída, sem culpar o usuário e sem código técnico. Erro de tela inteira já
  é tratado por `src/app/error.tsx`; página inexistente, por `src/app/not-found.tsx`.

### A assistente (`ilustracao.tsx`)

A ilustração, nos momentos decididos em 10/12 (`DESIGN.md`, "Escopo reduzido") e com os tamanhos de
`design/telas/ilustracao-no-app.html`. As 7 poses ficam em `public/ilustracao/<pose>.webp`.

```tsx
<Ilustracao pose="esperando" tamanho="g" movimento="flutua" />   // vazio que abre a tela
<Ilustracao pose="preocupada" tamanho="m" />                    // erro (no lugar do triângulo)
<Ilustracao pose="preocupada" tamanho="p" />                    // ao lado da saída num recado
<Ilustracao pose="comemorando" tamanho="gg" prioridade />       // comemoração, primeira dobra
<Ilustracao pose="curiosa" tamanho="pp" movimento="nenhum" />   // rosto de quem atende no suporte
```

- **Poses:** `comemorando`, `curiosa`, `dormindo`, `esperando`, `espiando`, `buscando`,
  `preocupada`.
- **Tamanho** é a largura: `pp` 44, `p` 78, `m` 120, `g` 170, `gg` 220, ou um número. A altura sai
  da proporção da pose e a imagem já nasce com o tamanho final.
- **Movimento:** `entra` (padrão, um pulinho), `flutua` (pulinho e flutuação lenta; só em vazio e
  espera) ou `nenhum`. Com "reduzir movimento" ela fica parada.
- `alt=""` por padrão: ela enfeita um texto que já diz tudo.
- Nunca é indicador de estado, nunca entra na conversa com a empresa e nunca vai em esqueleto de
  carregamento.

### Telas de entrada (`../entrada/`)

Entrar, o começo em conversa e o Assinar usam outra linguagem (`design/telas/app.css` e
`design/telas/guia.html`), com tokens próprios num escopo só delas: `[data-tela='entrada']` em
`globals.css` (`--entrada-petroleo`, `--entrada-ouro`, `--entrada-fundo`...). **Não use estas
peças nem estes tokens na área logada**, e não use as peças da área logada dentro delas.

| Arquivo | Peças |
|---|---|
| `tela.tsx` | `TelaDeEntrada` (a raiz: liga os tokens; `tom` claro ou escuro; `doca` do computador), `Doca`, `CaixaDoComputador`, `TituloDaCaixa`, `MeioDaTela`, `PeDaTela`, `ErroDoPe`, `TopoDeEntrada`, `TopoDaConversa`, `CabecalhoEscuro`, `Progresso`, `Carregando`, `Nota`, `MolduraDoQr` |
| `botoes.tsx` | `Botao` / `classesDoBotao` (tom `ouro`, `escuro`, `branco`, `contorno`; `largura="cheia"`; `esperando="Salvando…"`), `Circulo` / `classesDoCirculo`, `Selo` |
| `campos.tsx` | `Campo` (com `erro`), `Toques` e `Toque` (com `escolhido`), `Abas` (tom escuro ou claro) |
| `conversa.tsx` | `Conversa`, `FalaDaAssistente` (com `erro`), `FalaSua`, `MensagemPronta`, `BarraDeEnvio` |
| `blocos.tsx` | `Bloco` (150 px na largura toda: número ou frase, legenda e assistente), `EscolhaDePlano` |

```tsx
<TelaDeEntrada tom="escuro" doca={<Doca pose="curiosa" titulo="Seu vendedor no WhatsApp" texto="..." />}>
  <div className="flex flex-1 flex-col lg:hidden">
    <MeioDaTela pose="curiosa" titulo="Seu vendedor no WhatsApp" texto="..." />
    <PeDaTela>
      <Botao tom="branco" largura="cheia" className="justify-center">Entrar com Google</Botao>
    </PeDaTela>
  </div>
  <CaixaDoComputador>...</CaixaDoComputador>{/* só no computador */}
</TelaDeEntrada>
```

- Ouro é a ação principal da tela (no máximo uma); escuro é a comum; sobre fundo escuro a comum é
  branca; contorno é a secundária. O escolhido é sempre escuro cheio.
- Celular: texto de 16 px para cima (14 px só em selo, legenda e nota). Computador: 13 a 15 px.
- Estados (guia, quadros 02 a 04): mouse em cima clareia ou escurece um pouco; apertado encolhe 3%;
  foco do teclado em anel de ouro (escuro sobre ouro); desligado apagado; esperando mantém o
  tamanho e mostra o verbo.

### Confirmação (`confirmacao.tsx`)

Antes de qualquer ação que pesa. O título é a pergunta e o botão repete o verbo.

```tsx
<Confirmacao
  aberta={aberta}
  aoMudar={setAberta}
  titulo="Arquivar esta campanha?"
  descricao="Ela sai da lista e não volta a rodar."
  textoConfirmar="Sim, arquivar"
  textoTrabalhando="Arquivando…"
  perigosa
  aoConfirmar={async () => { await arquivar(); avisar.sucesso('Campanha arquivada.') }}
/>
```

`perigosa` (botão vermelho) só quando não tem volta. `aoConfirmar` pode ser assíncrona. Se lançar
erro, a janela fica aberta e o usuário é avisado.

### Formulário com validação (`formulario.tsx`)

react-hook-form + zod. As mensagens de erro ficam no esquema, em português, dizendo como corrigir.

```tsx
'use client'
const esquema = z.object({
  nicho: z.string().trim().min(2, 'Diga que tipo de empresa você procura.'),
  cidade: z.string().trim().min(2, 'Diga a cidade.'),
  semSite: z.boolean(),
})

const formulario = useFormulario(esquema, { nicho: '', cidade: '', semSite: true })

<Formulario formulario={formulario} aoEnviar={async (valores) => { ... }}>
  <CampoDeTexto nome="nicho" rotulo="Tipo de empresa" placeholder="Ex.: barbearia" />
  <CampoDeTexto nome="cidade" rotulo="Cidade" ajuda="Uma cidade por busca." />
  <CampoDeMarcar nome="semSite" rotulo="Só empresas sem site" />
  <BotaoDeEnviar enviando="Buscando…">Buscar empresas</BotaoDeEnviar>
</Formulario>
```

- Campos prontos: `CampoDeTexto`, `CampoDeTextoLongo`, `CampoDeEscolha` (com `<option>`),
  `CampoDeMarcar`. Todos têm rótulo visível, `ajuda` opcional e a mensagem de erro ligada ao campo.
- Campo diferente: monte com `FormField`, `FormItem`, `FormLabel`, `FormControl`, `FormMessage`
  de `components/ui/form` (veja como `CampoDeTexto` faz).
- Erro que vem do servidor: `formulario.setError('cidade', { message: '...' })`; erro de salvar, em
  recado acima do botão.
- A validação de verdade continua no servidor (rota de API ou ação). O formulário só ajuda.

## Componentes de `components/ui/`

| Arquivo | O que tem |
|---|---|
| `button` | `Button` e `buttonVariants` (veja "Botão") |
| `input`, `textarea`, `select`, `label` | Campos soltos. `Select` é o `<select>` nativo com a cara dos demais |
| `checkbox`, `switch` | Caixa de marcar e chave liga/desliga (`checked`, `onCheckedChange`); ligadas ficam em petróleo |
| `form` | Peças do formulário (use por `base/formulario`) |
| `card` | `cardVariants` e `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter` |
| `badge` | Selo em pílula e contadores |
| `tabs` | Seletor de posições em pílula (`Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`); a escolhida fica em petróleo |
| `dialog` | Janela com conteúdo livre (sobe de baixo no celular) |
| `alert-dialog` | Janela que exige resposta (use por `base/confirmacao`) |
| `sheet` | Folha lateral ou de baixo (`side`) |
| `dropdown-menu` | Menu de ações. Item que navega: `<DropdownMenuItem render={<Link href="..." />}>` |
| `avatar`, `skeleton` | Foto ou iniciais (petróleo), bloco de carregamento (pedra) |
| `sonner` | O `Toaster` (já montado; use `avisar`) |

São componentes shadcn sobre Base UI: para compor com outro elemento usa-se `render={<Link />}`,
não `asChild`.

## Ganchos (`hooks/`)

- `useSair()`: `{ sair, saindo }`. Encerra a sessão e volta para `/entrar`.

## O que ainda é provisório

- **O miolo das telas** (Início, Buscar, Campanhas, Conversas, Número, Conta, Suporte, onboarding,
  `/assinar`, página pública) ainda tem o layout antigo, só com as cores, a fonte e as peças novas.
  Cada uma é redesenhada na sua etapa, a partir do mockup em `docs/telas/redesign/`.
- A tela de Suporte ainda é a de Ajuda (`/ajuda`), só com o nome novo e o chat no topo. O chat
  (`components/suporte/chat-de-suporte.tsx`) ainda tem o desenho antigo.
- `busca-em-etapas/` ainda tem o desenho antigo (ouro em botão, `bg-terra`).
- As páginas vazias da T01 (`<main>` sem classe, "Em construção") ganham largura e cara de estado
  vazio por um bloco marcado como provisório no `globals.css`. Ao construir a tela, troque por
  `<Pagina>`.
- `/funil` continua existindo como rota; a navegação aponta para Conversas e o acende também em
  `/funil`.
