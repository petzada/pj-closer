// O modelo único de todos os e-mails (redesign de 10/12/2026, `design/telas/emails.html`, quadros
// 01 a 06): cartão branco de 600 px com cantos de 28 px; faixa petróleo no topo com a assistente e a
// palavra "PJ Closer"; um título, as frases e um botão em pílula; rodapé com "Dúvidas? Responda este
// e-mail." e o motivo do envio (e o descadastro, nos e-mails em nome do Marcio).
//
// Botão de ouro nos avisos comuns. Quando o envio parou ou o dinheiro não passou (`parou`): selo
// vermelho dizendo o que parou, a assistente preocupada na faixa e o botão escuro.
//
// Tudo em tabela e estilo inline (Gmail e Outlook ignoram flexbox e muito do `<style>`); o `<style>`
// só ajusta o celular (quadro 05). Fonte do aparelho, uma imagem só (a assistente, em PNG, no endereço fixo
// de produção) e todo texto escapado.
import {
  CANTO_DO_BLOCO_PX,
  CANTO_PX,
  CORES_DO_EMAIL as C,
  ENDERECO_DA_ILUSTRACAO,
  FONTE_DO_EMAIL as FONTE,
  LARGURA_DA_ILUSTRACAO_PX,
  LARGURA_PX,
  PILULA,
  POSES_DA_ILUSTRACAO,
  type PoseDaIlustracao,
} from './estilo'
import { escaparHtml, linhaEmHtml } from './html'

export type BlocoDoEmail =
  /** Parágrafo comum. Quebra de linha vira `<br>`; endereços `http(s)://` viram link. */
  | { tipo: 'paragrafo'; texto: string }
  /** Números grandes lado a lado (até 3), no bloco de ouro. */
  | { tipo: 'numeros'; itens: { valor: string; rotulo: string }[] }
  /** Bloco cinza com título e itens marcados. */
  | { tipo: 'destaque'; titulo: string; itens: string[] }
  /** O botão que leva ao que resolve (um por e-mail). */
  | { tipo: 'botao'; texto: string; link: string }
  /** Assinatura do fundador. */
  | { tipo: 'assinatura'; nome: string; cargo: string }

export interface EmailNoModelo {
  /** Texto que a caixa de entrada mostra ao lado do assunto. Não aparece no corpo. */
  previa?: string
  /** O que parou ("Envios parados", "Cobrança recusada"): selo vermelho e botão escuro. */
  parou?: string
  /** Pose da assistente na faixa. Sem ela: preocupada quando parou, espiando nos outros. */
  pose?: PoseDaIlustracao
  titulo?: string
  blocos: BlocoDoEmail[]
  /** Linhas pequenas do rodapé (o motivo do envio, o descadastro, a empresa). */
  rodape: string[]
  /**
   * A frase de dúvidas do rodapé, quando o texto traz mais que a resposta ao e-mail (o WhatsApp do
   * suporte). Sem ela: "Dúvidas? Responda este e-mail."
   */
  duvidas?: string
}

const LINK = `color:${C.tinta};text-decoration:underline;`
const LINK_DO_RODAPE = `color:${C.apoio};text-decoration:underline;`

/** Distância entre as peças do miolo (px), como o `gap` do `.eb`. */
const ESPACO = 16

function paragrafo(texto: string, topo: number): string {
  const linhas = texto.split('\n').map((l) => linhaEmHtml(l, LINK))
  return `<p style="margin:${topo}px 0 0;font-family:${FONTE};font-size:16px;line-height:25px;color:${C.tinta};">${linhas.join('<br>\n')}</p>`
}

/** O bloco de ouro com os números. */
function numeros(itens: { valor: string; rotulo: string }[], topo: number): string {
  const largura = Math.floor(100 / Math.max(1, itens.length))
  const celulas = itens
    .map(
      (item, i) =>
        `<td width="${largura}%" valign="top" style="padding:20px 8px;text-align:center;${i < itens.length - 1 ? `border-right:1px solid ${C.ouroEscuro};` : ''}">` +
        `<div style="font-family:${FONTE};font-size:26px;line-height:30px;font-weight:500;color:${C.textoNoOuro};">${escaparHtml(item.valor)}</div>` +
        `<div style="margin-top:6px;font-family:${FONTE};font-size:13px;line-height:18px;color:${C.textoNoOuro};">${escaparHtml(item.rotulo)}</div>` +
        `</td>`,
    )
    .join('')
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.ouro}" style="margin:${topo}px 0 0;border-radius:${CANTO_DO_BLOCO_PX}px;background:${C.ouro};">` +
    `<tr>${celulas}</tr></table>`
  )
}

/** Bloco cinza com título e itens marcados. */
function destaque(titulo: string, itens: string[], topo: number): string {
  const linhas = itens
    .map(
      (item) =>
        `<tr><td valign="top" width="24" style="padding:4px 0;font-family:${FONTE};font-size:16px;line-height:25px;color:${C.tinta};">&#10003;</td>` +
        `<td style="padding:4px 0;font-family:${FONTE};font-size:16px;line-height:25px;color:${C.tinta};">${linhaEmHtml(item, LINK)}</td></tr>`,
    )
    .join('')
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.suave}" style="margin:${topo}px 0 0;background:${C.suave};border-radius:${CANTO_DO_BLOCO_PX}px;">` +
    `<tr><td style="padding:20px 24px;">` +
    `<div style="margin:0 0 6px;font-family:${FONTE};font-size:18px;line-height:24px;font-weight:500;color:${C.tinta};">${escaparHtml(titulo)}</div>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0">${linhas}</table>` +
    `</td></tr></table>`
  )
}

/** O botão em pílula, de 54 px: ouro nos avisos comuns, escuro quando algo parou. */
function botao(texto: string, link: string, escuro: boolean, topo: number): string {
  const fundo = escuro ? C.tinta : C.ouro
  const cor = escuro ? C.branco : C.textoNoOuro
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:${topo}px 0 0;">` +
    `<tr><td bgcolor="${fundo}" style="border-radius:${PILULA};background:${fundo};">` +
    `<a href="${escaparHtml(link)}" style="display:inline-block;padding:17px 26px;font-family:${FONTE};font-size:16px;line-height:20px;font-weight:500;color:${cor};text-decoration:none;border-radius:${PILULA};">${escaparHtml(texto)}&nbsp;&nbsp;&rarr;</a>` +
    `</td></tr></table>`
  )
}

function assinatura(nome: string, cargo: string, topo: number): string {
  return (
    `<p style="margin:${topo}px 0 0;font-family:${FONTE};font-size:16px;line-height:25px;color:${C.tinta};">` +
    `${escaparHtml(nome)}<br><span style="font-size:14px;color:${C.apoio};">${escaparHtml(cargo)}</span></p>`
  )
}

function bloco(b: BlocoDoEmail, topo: number, escuro: boolean): string {
  switch (b.tipo) {
    case 'paragrafo':
      return paragrafo(b.texto, topo)
    case 'numeros':
      return numeros(b.itens, topo)
    case 'destaque':
      return destaque(b.titulo, b.itens, topo)
    case 'botao':
      // O botão fica um pouco mais longe do texto (`.eb .pb { margin-top: 8px }`).
      return botao(b.texto, b.link, escuro, topo === 0 ? 0 : topo + 8)
    case 'assinatura':
      return assinatura(b.nome, b.cargo, topo)
  }
}

/** A linha de saída do rodapé vira o link "Não quero mais receber" (quadro 04). */
const DESCADASTRO =
  /^(?:Não quero mais receber estes e-mails:|Não quer receber ofertas\?)\s+(https?:\/\/\S+)$/

function rodape(linhas: string[]): string {
  const partes: string[] = []
  for (const linha of linhas.map((l) => l.trim()).filter(Boolean)) {
    const saida = DESCADASTRO.exec(linha)
    if (saida && partes.length > 0) {
      // Na mesma linha do motivo, como no desenho.
      partes[partes.length - 1] +=
        ` <a href="${escaparHtml(saida[1])}" style="${LINK_DO_RODAPE}">Não quero mais receber</a>.`
    } else if (saida) {
      partes.push(
        `<a href="${escaparHtml(saida[1])}" style="${LINK_DO_RODAPE}">Não quero mais receber</a>.`,
      )
    } else {
      partes.push(linhaEmHtml(linha, LINK_DO_RODAPE))
    }
  }
  return partes.join('<br>\n')
}

/** Só ajustes do celular (quadro 05): menos margem dos lados e o título menor. */
const ESTILO_DO_CELULAR =
  '<style>@media only screen and (max-width:480px){' +
  '.fora{padding:12px 8px!important}' +
  '.eh{padding:24px 24px!important}' +
  '.eb{padding:32px 24px 28px!important}' +
  '.ef{padding:0 24px 28px!important}' +
  '.eb h1{font-size:26px!important;line-height:31px!important}' +
  '}</style>'

/** O HTML completo do e-mail no modelo único. Função pura. */
export function htmlDoModelo(email: EmailNoModelo): string {
  const escuro = Boolean(email.parou)
  const pose: PoseDaIlustracao = email.pose ?? (escuro ? 'preocupada' : 'espiando')
  const alturaDaIlustracao = POSES_DA_ILUSTRACAO[pose]

  const miolo: string[] = []
  const topo = () => (miolo.length === 0 ? 0 : ESPACO)
  if (email.parou) {
    miolo.push(
      `<div style="margin:0;"><span style="display:inline-block;padding:0 12px;border-radius:${PILULA};background:${C.vermelho};font-family:${FONTE};font-size:12px;line-height:24px;font-weight:600;color:${C.branco};white-space:nowrap;">${escaparHtml(email.parou)}</span></div>`,
    )
  }
  if (email.titulo) {
    miolo.push(
      `<h1 style="margin:${topo()}px 0 0;font-family:${FONTE};font-size:30px;line-height:36px;font-weight:500;letter-spacing:-0.6px;color:${C.tinta};">${escaparHtml(email.titulo)}</h1>`,
    )
  }
  for (const b of email.blocos) miolo.push(bloco(b, topo(), escuro))

  const linhasDoRodape = rodape(email.rodape)

  return [
    '<!doctype html>',
    '<html lang="pt-BR">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    // Só tema claro: o cliente não inverte as cores.
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">',
    `${email.titulo ? `<title>${escaparHtml(email.titulo)}</title>` : ''}${ESTILO_DO_CELULAR}</head>`,
    `<body style="margin:0;padding:0;background:${C.fundo};">`,
    // Prévia da caixa de entrada: escondida no corpo.
    ...(email.previa
      ? [
          `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escaparHtml(email.previa)}</div>`,
        ]
      : []),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.fundo}" style="background:${C.fundo};">`,
    `<tr><td class="fora" align="center" style="padding:24px 12px;">`,
    `<table class="em" role="presentation" width="${LARGURA_PX}" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.cartao}" style="width:100%;max-width:${LARGURA_PX}px;background:${C.cartao};border-radius:${CANTO_PX}px;">`,
    // Faixa petróleo com a assistente e a palavra "PJ Closer".
    `<tr><td class="eh" bgcolor="${C.tinta}" style="background:${C.tinta};border-radius:${CANTO_PX}px;padding:24px 36px;">`,
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>',
    `<td valign="middle" style="padding:0 12px 0 0;"><img src="${ENDERECO_DA_ILUSTRACAO}/${pose}.png" width="${LARGURA_DA_ILUSTRACAO_PX}" height="${alturaDaIlustracao}" alt="" style="display:block;border:0;width:${LARGURA_DA_ILUSTRACAO_PX}px;height:${alturaDaIlustracao}px;"></td>`,
    `<td valign="middle" style="font-family:${FONTE};font-size:20px;line-height:24px;font-weight:500;color:${C.branco};">PJ Closer</td>`,
    '</tr></table>',
    '</td></tr>',
    // Miolo: selo, título, frases e o botão.
    `<tr><td class="eb" style="padding:36px 36px 30px;">`,
    ...miolo,
    '</td></tr>',
    // Rodapé: dúvidas e o motivo do envio.
    `<tr><td class="ef" style="padding:0 36px 32px;font-family:${FONTE};font-size:13px;line-height:20px;color:${C.apoio};">`,
    escaparHtml(email.duvidas ?? 'Dúvidas? Responda este e-mail.'),
    ...(linhasDoRodape
      ? [`<div style="margin-top:6px;font-size:12px;line-height:18px;">${linhasDoRodape}</div>`]
      : []),
    '</td></tr>',
    '</table>',
    '</td></tr></table>',
    '</body>',
    '</html>',
  ].join('\n')
}

/** O título do e-mail a partir do assunto: sem o "PJ Closer:" do começo e sem ponto final. */
export function tituloDoAssunto(assunto: string): string {
  const titulo = assunto
    .replace(/^PJ Closer:\s*/, '')
    .replace(/\.$/, '')
    .trim()
  return titulo.charAt(0).toLocaleUpperCase('pt-BR') + titulo.slice(1)
}

/** O que o texto não diz sozinho: o título, o botão e se algo parou. */
export interface ModeloDoTexto {
  titulo?: string
  botao?: { texto: string; link: string }
  parou?: string
  pose?: PoseDaIlustracao
}

/** Fecho e assinatura que o modelo já mostra (o rodapé tem "Dúvidas? Responda este e-mail."). */
const INICIO_DO_FECHO = /^(Dúvidas\?|Qualquer dúvida)/
const ASSINATURAS = new Set(['Marcio', 'PJ Closer', 'Equipe PJ Closer', 'Fundador do PJ Closer'])
/** Chamada curta para o link ("Para conferir:"): o botão diz o mesmo e ela sai do HTML. */
const CHAMADA_CURTA = 40

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * A chamada que apontava para o link do botão: curta sai, longa vira frase com ponto final.
 * `manter`: a chamada fica mesmo curta (a linha seguinte começa com "Ou …" e depende dela).
 */
function semOLink(chamada: string, manter = false): string | null {
  const base = chamada.trim().replace(/:$/, '').trim()
  if (base.length < CHAMADA_CURTA && !manter) return null
  return /[.!?]$/.test(base) ? base : `${base}.`
}

/** A linha seguinte é a alternativa da chamada ("Ou direto no WhatsApp…"). */
function alternativa(linha: string | undefined): boolean {
  return /^Ou\s/.test(linha?.trim() ?? '')
}

/** Os parágrafos do corpo, já sem o link que virou botão. */
function paragrafosDoCorpo(linhas: string[], modelo: ModeloDoTexto): string[][] {
  const blocos: string[][] = [[]]
  for (const linha of linhas) {
    if (linha.trim() === '') {
      if (blocos.at(-1)?.length) blocos.push([])
    } else {
      blocos.at(-1)?.push(linha)
    }
  }
  const paragrafos = blocos.filter((b) => b.length > 0)

  // O título não se repete na primeira linha.
  if (modelo.titulo && paragrafos[0]?.[0]?.trim() === modelo.titulo.trim()) {
    paragrafos[0].shift()
  }

  const link = modelo.botao?.link
  if (link) {
    const noFim = new RegExp(`:\\s*${escaparRegex(link)}\\s*$`)
    for (let p = 0; p < paragrafos.length; p++) {
      const linhasDoParagrafo = paragrafos[p]
      for (let i = 0; i < linhasDoParagrafo.length; i++) {
        const linha = linhasDoParagrafo[i]
        if (linha.trim() === link) {
          // Link sozinho na linha: sai, e a chamada antes dele ("Continue de onde parou:") também.
          linhasDoParagrafo.splice(i, 1)
          const anterior =
            i > 0
              ? { lista: linhasDoParagrafo, indice: i - 1 }
              : p > 0 && paragrafos[p - 1].length > 0
                ? { lista: paragrafos[p - 1], indice: paragrafos[p - 1].length - 1 }
                : null
          if (anterior && anterior.lista[anterior.indice].trim().endsWith(':')) {
            const frase = semOLink(
              anterior.lista[anterior.indice],
              alternativa(linhasDoParagrafo[i]),
            )
            if (frase === null) {
              anterior.lista.splice(anterior.indice, 1)
              if (anterior.lista === linhasDoParagrafo) i--
            } else {
              anterior.lista[anterior.indice] = frase
            }
          }
          i--
        } else if (noFim.test(linha)) {
          const frase = semOLink(linha.replace(noFim, ''), alternativa(linhasDoParagrafo[i + 1]))
          if (frase === null) {
            linhasDoParagrafo.splice(i, 1)
            i--
          } else {
            linhasDoParagrafo[i] = frase
          }
        }
      }
    }
  }
  return paragrafos.filter((b) => b.length > 0)
}

/**
 * O e-mail de texto no modelo único. O texto continua indo junto, sem mudar nenhuma palavra; aqui
 * ele vira o miolo do cartão: sai o "Olá," do começo, o fecho ("Dúvidas?…", "Qualquer dúvida…") e a
 * assinatura (o rodapé do modelo já pede para responder o e-mail), e o link do botão sai do texto.
 * A linha `--` separa o rodapé (o motivo do envio e o descadastro).
 */
export function htmlDoTexto(texto: string, modelo: ModeloDoTexto = {}): string {
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n')
  const separador = linhas.findIndex((l) => l.trim() === '--')
  let corpo = separador >= 0 ? linhas.slice(0, separador) : linhas
  const linhasDoRodape = separador >= 0 ? linhas.slice(separador + 1) : []

  const primeira = corpo.findIndex((l) => l.trim() !== '')
  if (primeira >= 0 && /^Olá,?$/.test(corpo[primeira].trim())) corpo = corpo.slice(primeira + 1)
  const fecho = corpo.findIndex((l) => INICIO_DO_FECHO.test(l.trim()))
  // O fecho sai do miolo, mas o WhatsApp do suporte que ele traz vai para o rodapé.
  const duvidas = fecho >= 0 && /WhatsApp/.test(corpo[fecho]) ? corpo[fecho].trim() : undefined
  if (fecho >= 0) corpo = corpo.slice(0, fecho)
  while (corpo.length > 0) {
    const ultima = (corpo.at(-1) ?? '').trim()
    if (ultima !== '' && !ASSINATURAS.has(ultima)) break
    corpo = corpo.slice(0, -1)
  }

  const paragrafos = paragrafosDoCorpo(corpo, modelo)
  const blocos: BlocoDoEmail[] = paragrafos.map((p) => ({ tipo: 'paragrafo', texto: p.join('\n') }))
  if (modelo.botao) blocos.push({ tipo: 'botao', ...modelo.botao })

  return htmlDoModelo({
    previa: paragrafos[0]?.join(' ').slice(0, 150),
    parou: modelo.parou,
    pose: modelo.pose,
    titulo: modelo.titulo,
    blocos,
    rodape: linhasDoRodape,
    duvidas,
  })
}
