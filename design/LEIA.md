# Mockups do PJ Closer

Telas da fase A em HTML, para o fundador aprovar antes do código. As regras de estilo estão no
[`DESIGN.md`](../DESIGN.md).

## Como abrir

Abra qualquer arquivo de `telas/` no navegador. O topo de cada página leva às outras. As fontes
vêm do Google Fonts, então precisa de internet.

| Arquivo | O que mostra |
|---|---|
| `telas/onboarding.html` | Os 7 passos, do CNPJ ao pagamento |
| `telas/painel.html` | Dia, mês, custo por reunião, garantia e números |
| `telas/desfechos.html` | Reuniões, ficha, resultado e assumir conversa |
| `telas/agente.html` | Identidade, perguntas, base, temas proibidos e aprovação |
| `telas/equipe.html` | Gestor, responsáveis, convite com papel, roleta e a chegada do convidado |
| `telas/clientes-atuais.html` | Importação dos clientes atuais por planilha e a lista de quem nunca é abordado |
| `telas/descida-de-plano.html` | Aviso da descida de plano e a escolha dos agentes que ficam |
| `telas/assinar.html` | `/assinar` de quem volta ou renova: plano, extras, Pix Automático e cartão |
| `telas/pagina-de-venda.html` | A página pública, seção por seção |
| `telas/remocao.html` | Pedido público de remoção |
| `telas/lgpd.html` | Segurança e LGPD |
| `telas/tokens.css` | Os tokens (cores, tipo, espaço, raios, sombra, movimento) |
| `telas/app.css` | As peças, feitas só com os tokens |

## Regras dos quadros

1. Cada tela é um **quadro** numerado (`01`, `02`...) com título curto. A numeração recomeça em
   cada arquivo.
2. Para comentar, cite arquivo e número: "painel 01", "onboarding 06".
3. Um quadro mostra uma tela ou um estado, nunca dois assuntos.
4. Os três últimos quadros de cada arquivo são os estados **vazio**, **erro** e **carregando**.
5. A largura do quadro é a da tela real: 1040 px no app, 560 px no onboarding e nas páginas
   públicas simples, 390 px no celular, 1200 px na página de venda.
6. A nota ao lado do título explica o que não dá para ver no desenho. Uma frase.
7. Dados sempre fictícios e óbvios: "Contábil Exemplo", "(00) 90000-0001", `exemplo.com.br`.
8. Nenhuma imagem versionada. O que for figura é feito em HTML e CSS.
9. Quadro novo usa as classes do `app.css`. Faltou uma peça: crie no `app.css` e registre no
   `DESIGN.md`, sem estilo solto no HTML.
10. A borda cônica aparece em um elemento por arquivo, no máximo.
