# Conversas (T21)

`repositorioDeConversas(d1, contaId)` em `conversas.ts`; envio pela caixa de entrada em `envio.ts`.

## Regra de todo envio

Grave a mensagem **antes** de chamar o provedor e confirme **depois**, com o identificador que ele
devolver. É esse identificador que faz o eco do envio (aviso `fromMe`) ser reconhecido como eco. Se
o envio não for registrado, o eco vira "mensagem digitada pelo usuário no aparelho" e cala o bot.

```ts
const { mensagem } = await repo.prepararEnvio(conversaId, { autor, texto, iniciadaPeloBot }, agora)
try {
  const { idProvedor } = await provedor.enviarTexto(instancia, { para, texto })
  await repo.confirmarEnvio(mensagem.id, idProvedor, agora)
} catch (erro) {
  await repo.registrarFalhaDoEnvio(mensagem.id, String(erro))
  throw erro
}
```

Com `id` fixo em `prepararEnvio`, a nova tentativa acha a mesma mensagem (`nova: false`) e usa
`reivindicarReenvio(id, agora)` para reenviar sem duplicar.

## Campanhas (T20)

- `abrirConversaDoBot({ leadId, campanhaId, telefone, nomeDoContato?, jid? }, agora)`: antes da
  abordagem. Idempotente; estágio `na_fila`; converte conversa externa do mesmo telefone.
- `prepararEnvio(conversaId, { autor: 'bot', texto, iniciadaPeloBot: true }, agora)` e
  `confirmarEnvio(mensagemId, idProvedor, agora)`: a confirmação de mensagem iniciada pelo bot
  passa a conversa a `abordado`, grava `abordadoEm`, conta em `mensagensDoBot` e marca o lead como
  abordado. Atalho quando o envio já aconteceu: `registrarEnvioDoBot(conversaId, { texto,
  idProvedor, iniciadaPeloBot }, agora)`.
- Retomada: confira antes `conversa.respondeuEm === null && conversa.encerradaEm === null`
  (o lead que respondeu não recebe retomada). Depois de confirmar a retomada,
  `registrarRetomada(conversaId, agora)` soma uma em `retomadas`.
- `encerrarSemResposta(conversaId, agora)`: encerra por silêncio depois da 2ª retomada (não faz
  nada se o lead respondeu ou se já estava encerrada).
- `jaTemConversa(telefone)`: uma conversa por empresa por conta. Abordada, com alguma mensagem ou
  encerrada, em qualquer estágio, conta; aberta para uma abordagem que nunca saiu, não.

## Contexto do agente (TS3)

- `historico(conversaId)`: a conversa inteira, sem limite (a tela usa `mensagensDaConversa`, que
  traz as 500 mais recentes). O agente mascara dados sensíveis antes de mandar ao modelo; o banco
  guarda o original.
- Lead volta depois do encerramento: `reabrirAposSilencio(conversaId, agora)` (encerrada por
  silêncio; o módulo de avisos chama ao receber a mensagem) e `reabrirAposRecusa(conversaId,
  agora)` (só depois de o agente ver interesse claro; tira o número do bloqueio que esta conta
  gerou e devolve `null` se outra conta bloqueou). As duas devolvem a reserva ao lead.
- `encerradaPorRecusa(conversa)`: a mensagem nova do lead vai para a avaliação do agente.
- `encerrarPorRecusa(..., { bloquearParaTodos: true })`: se o lead tem CNPJ (da Receita, ou do
  Google enriquecido), o CNPJ entra em `cnpjs_suprimidos` (`pedido_de_parar`) no mesmo lote do
  bloqueio do telefone (R5.4). `reabrirAposRecusa` não desfaz a supressão. Pedido de apagamento:
  `docs/supressao-cnpj.md`.

## Anotações (para a tela da conversa)

- `lerAnotacoes(conversaId)`: texto livre (vazio quando não há); `null` se a conversa não é da
  conta.
- `salvarAnotacoes(conversaId, texto, agora)`: substitui; texto vazio apaga; até
  `TAMANHO_MAXIMO_DAS_ANOTACOES` (4.000) caracteres, acima disso lança `ErroDasAnotacoes` com a
  mensagem pronta para a tela. Devolve `false` se a conversa não é da conta.
- As anotações entram no contexto do bot (mascaradas), como anotações da pessoa responsável, e o
  bot as respeita como o que ela escreve na conversa.

## Conversa de quem o bot não abordou (TS4a)

- Nasce com `origem = 'externa'`, sem estágio e com o usuário falando: fica na tela "Outras
  conversas" (`naoAbordados()` ou `listar({ noFunil: false })`) e o bot nunca responde ali.
- `colocarNoFluxo(conversaId, agora)` (botão "Colocar no fluxo"): estágio `respondeu`, usuário
  falando, reserva do telefone para a conta (como `reabrirAposSilencio` faz). A origem continua
  `externa`: é a marca de "contato que chamou você" e o que a deixa fora dos "abordados". Devolve
  `null` se a conversa não é externa, já está no fluxo, está encerrada ou é de outra conta.
- No fluxo, `devolverAoBot`, `marcarFechado`, `marcarPerdido`, `passarAoUsuario` e
  `encerrarPorRecusa` (bloqueio global) valem como nas demais. `botPodeResponder` só é verdadeiro
  depois de posta no fluxo E devolvida ao bot.
- `postaNoFluxo(conversa)` e `estaNoFunil(conversa)`: funções puras para quem decide pela conversa
  (motor de avisos, rotas).

## Passagem (T22)

- Recebe `passagem.pedida` (`contaId`, `conversaId`, `motivo`, `resumo`). A conversa já está com
  `precisaDoUsuario = true` e `falando = 'usuario'`.
- Aviso ao lead ("a pessoa responsável foi chamada"): `prepararEnvio` com `autor: 'sistema'` e
  `confirmarEnvio`, como acima.
- Mensagem humana (caixa de entrada ou aparelho) zera `precisaDoUsuario`: é o sinal de "assumida".

## Telas (T25, T26)

- Leitura: `listar({ estagio?, origem?, noFunil?, precisaDoUsuario?, antesDe?, depoisDe?,
  limite? })`, `naoAbordados()`, `mensagensDaConversa(conversaId)`, `contarPrecisaDeVoce()`,
  `contarPorEstagio()` e `contarMarcos(desde | null)`: numa consulta só, `{ abordados,
  responderam, interessados, fechados }` das conversas do funil (as do bot e as postas no
  fluxo), pelos horários (`abordadoEm`, `respondeuEm`, `interessadoEm`; fechados = estágio
  `fechado` pela `encerradaEm`; venda fechada sem passagem por interesse também conta como
  interessado). `desde` conta só os marcos a partir desse instante; `null` = tudo.
- `noFunil: true` é a caixa de entrada e o quadro (do bot ou postas no fluxo); `false`, "Outras
  conversas".
- Paginação da caixa: passe em `depoisDe` o `cursorDaCaixa(ultimaConversaDaPagina)` (horário e
  id). Só `antesDe` (horário) continua aceito, mas pula conversas que empatam no horário.
- Escrita: `marcarLida`, `devolverAoBot(conversaId, agora)` (quem chama publica
  `passagem.devolvida`), `marcarFechado(conversaId, valorCentavos | null, agora)`,
  `marcarPerdido(conversaId, agora)` e
  `enviarMensagemDoUsuario(d1, provedor, contaId, { conversaId, texto }, agora)`.
