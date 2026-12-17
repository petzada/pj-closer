// Normalização dos avisos (webhooks) do WhatsMiau. Função pura: lê o corpo que chegou na rota
// `POST /avisos/whatsmiau/<segredo>` e devolve os fatos que interessam ao PJ Closer.
//
// Formato do envelope (https://whatsmiau.dev/docs, seção Eventos):
//   { event, instance, data, date_time, sender, server_url }
//
// Tipos tratados:
// - `messages.upsert` sem `fromMe`: `mensagem_recebida` (texto, áudio, imagem ou outro).
// - `messages.upsert` com `fromMe`: `mensagem_enviada` (eco do que a API enviou ou mensagem
//   digitada pelo usuário no aparelho; quem consome separa pelo `idMensagem`).
// - `connection.update`: `conexao` (aberta, fechada, conectando, aguardando QR).
// Todo o resto (grupos, status, canais, `messages.update`, reações a mensagens de grupo, eventos
// desconhecidos, mensagens de protocolo ou sem conteúdo reconhecível, mensagem `fromMe` para o
// próprio número do `sender`) devolve lista vazia.
import type {
  AvisoNormalizado,
  ConteudoDaMensagem,
  ContatoDoAviso,
  EstadoNoProvedor,
  ReferenciaDeMidia,
} from '../contratos/whatsapp'
import { normalizarCelular } from '../regras/telefone'
import { ehConversaIgnorada, mesmoNumero, telefoneDoJid } from './numero'

type Registro = Record<string, unknown>

function registro(valor: unknown): Registro {
  return valor && typeof valor === 'object' && !Array.isArray(valor) ? (valor as Registro) : {}
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim().length > 0 ? valor : null
}

function numero(valor: unknown): number | null {
  const n = typeof valor === 'string' ? Number(valor) : valor
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/** `MESSAGES_UPSERT`, `messages.upsert` e `messages-upsert` viram `messages.upsert`. */
export function nomeDoEvento(valor: unknown): string | null {
  const nome = texto(valor)
  return nome ? nome.trim().toLowerCase().replace(/[_-]/g, '.') : null
}

/** Horário do WhatsApp em milissegundos. O provedor manda segundos (às vezes como texto). */
function horario(valor: unknown): number | null {
  const n = numero(valor) ?? numero(registro(valor).low)
  if (n === null || n <= 0) return null
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n)
}

/** Algumas mensagens chegam embrulhadas (temporárias, visualização única, editadas). */
function desembrulhar(mensagem: Registro): Registro {
  let atual = mensagem
  for (let i = 0; i < 4; i += 1) {
    const envelope =
      registro(atual.ephemeralMessage).message ??
      registro(atual.viewOnceMessage).message ??
      registro(atual.viewOnceMessageV2).message ??
      registro(atual.viewOnceMessageV2Extension).message ??
      registro(atual.documentWithCaptionMessage).message
    if (!envelope) return atual
    atual = { ...registro(envelope), mediaUrl: atual.mediaUrl, base64: atual.base64 }
  }
  return atual
}

/**
 * Conteúdo de usuário que o PJ Closer não trata, com o nome que aparece na tela (`[vídeo]`). É a
 * lista fechada do que vira `outro`: qualquer outra chave (protocolo, sincronização de histórico,
 * chaves de criptografia, voto de enquete cifrado, `messageType: 'unknown'` sem corpo, tipos novos
 * do WhatsApp) é ignorada e não vira mensagem de conversa.
 */
const OUTROS_TIPOS = new Map<string, string>([
  ['videoMessage', 'vídeo'],
  ['ptvMessage', 'vídeo'],
  ['documentMessage', 'documento'],
  ['stickerMessage', 'figurinha'],
  ['locationMessage', 'localização'],
  ['liveLocationMessage', 'localização'],
  ['contactMessage', 'contato'],
  ['contactsArrayMessage', 'contato'],
  ['pollCreationMessage', 'enquete'],
  ['pollCreationMessageV2', 'enquete'],
  ['pollCreationMessageV3', 'enquete'],
])

/** Resposta a botão ou lista: vale como texto quando traz o que a pessoa escolheu. */
function textoDeResposta(mensagem: Registro): string | null {
  return (
    texto(registro(mensagem.buttonsResponseMessage).selectedDisplayText) ??
    texto(registro(mensagem.templateButtonReplyMessage).selectedDisplayText) ??
    texto(registro(mensagem.listResponseMessage).title)
  )
}

function referenciaDeMidia(
  idMensagem: string,
  midia: Registro,
  dados: Registro,
  mensagem: Registro,
  chave: Registro,
): ReferenciaDeMidia {
  const url = texto(dados.mediaUrl) ?? texto(mensagem.mediaUrl)
  const base64 = texto(mensagem.base64) ?? texto(dados.base64)
  return {
    idMensagem,
    tipoMime: texto(midia.mimetype),
    dados: {
      chave: {
        id: idMensagem,
        remoteJid: texto(chave.remoteJid),
        fromMe: chave.fromMe === true,
      },
      ...(url ? { url } : {}),
      ...(base64 ? { base64 } : {}),
    },
  }
}

/** `null` quando a mensagem não é conteúdo (protocolo, reação vazia, mensagem sem corpo). */
function conteudo(idMensagem: string, dados: Registro, chave: Registro): ConteudoDaMensagem | null {
  const mensagem = desembrulhar(registro(dados.message))

  const simples =
    texto(mensagem.conversation) ??
    texto(registro(mensagem.extendedTextMessage).text) ??
    textoDeResposta(mensagem)
  if (simples) return { tipo: 'texto', texto: simples }

  if (mensagem.audioMessage) {
    const audio = registro(mensagem.audioMessage)
    return {
      tipo: 'audio',
      midia: referenciaDeMidia(idMensagem, audio, dados, mensagem, chave),
      segundos: numero(audio.seconds),
    }
  }

  if (mensagem.imageMessage) {
    const imagem = registro(mensagem.imageMessage)
    return {
      tipo: 'imagem',
      midia: referenciaDeMidia(idMensagem, imagem, dados, mensagem, chave),
      legenda: texto(imagem.caption),
    }
  }

  // Mensagens de sistema: apagar, editar, chaves de criptografia. Não são conversa.
  if (mensagem.protocolMessage || mensagem.editedMessage) return null

  if (mensagem.reactionMessage) {
    const reacao = texto(registro(mensagem.reactionMessage).text)
    return reacao ? { tipo: 'outro', descricao: `reação ${reacao}` } : null
  }

  // Só a lista fechada vira `outro`, e pelo corpo: o `messageType` sozinho não basta (o provedor
  // manda `unknown` para o que não reconhece, sem corpo nenhum).
  const tipo = Object.keys(mensagem).find((chave) => OUTROS_TIPOS.has(chave) && mensagem[chave])
  const nome = tipo ? OUTROS_TIPOS.get(tipo) : undefined
  if (!nome) return null
  const legenda =
    texto(registro(mensagem.videoMessage).caption) ??
    texto(registro(mensagem.documentMessage).caption)
  return { tipo: 'outro', descricao: legenda ? `${nome}: ${legenda}` : nome }
}

/**
 * Contato da conversa. O WhatsApp pode identificar a pessoa só por um código opaco (`@lid`): aí
 * procuramos o telefone nos campos alternativos e, sem nenhum, `telefone` fica `null` (nunca se
 * inventa número a partir do código).
 */
function contato(chave: Registro, dados: Registro, fromMe: boolean): ContatoDoAviso | null {
  const jid = texto(chave.remoteJid)
  if (!jid || ehConversaIgnorada(jid)) return null
  const candidatos = [
    jid,
    texto(chave.remoteJidAlt),
    texto(chave.senderPn),
    texto(dados.senderPn),
    texto(chave.remoteJidPn),
  ]
  const telefone = candidatos.map(telefoneDoJid).find((valor) => valor !== null) ?? null
  // Em mensagem nossa, `pushName` é o nome do próprio usuário, não o do contato.
  const nome = fromMe ? null : texto(dados.pushName)
  return { telefone, jid, nome }
}

/** JID sem o aparelho (`5511...:12@s.whatsapp.net` vira `5511...@s.whatsapp.net`). */
function jidSemAparelho(jid: string): string {
  return jid.replace(/:\d+@/, '@')
}

/**
 * Mensagem nossa para o próprio número (o aparelho sincronizando consigo mesmo ao conectar).
 * O envelope traz o dono da instância em `sender`; só se confia nele em mensagem `fromMe`, em que o
 * remetente é o próprio número qualquer que seja a leitura do campo.
 */
function ehConsigoMesmo(quem: ContatoDoAviso, dono: string | null): boolean {
  if (!dono) return false
  if (jidSemAparelho(quem.jid) === jidSemAparelho(dono)) return true
  const telefoneDoDono = telefoneDoJid(dono)
  return Boolean(quem.telefone && telefoneDoDono && mesmoNumero(quem.telefone, telefoneDoDono))
}

function avisoDeMensagem(
  instancia: string,
  dados: Registro,
  dataHora: number | null,
  dono: string | null,
): AvisoNormalizado | null {
  const chave = registro(dados.key)
  const idMensagem = texto(chave.id)
  if (!idMensagem) return null
  const fromMe = chave.fromMe === true
  const quem = contato(chave, dados, fromMe)
  if (!quem) return null
  if (fromMe && ehConsigoMesmo(quem, dono)) return null
  const corpo = conteudo(idMensagem, dados, chave)
  if (!corpo) return null

  return {
    provedor: 'whatsmiau',
    instancia,
    // A mesma mensagem pode chegar mais de uma vez; o identificador dela basta para deduplicar.
    idUnico: `mensagem:${instancia}:${idMensagem}`,
    horarioProvedor: horario(dados.messageTimestamp) ?? dataHora,
    tipo: fromMe ? 'mensagem_enviada' : 'mensagem_recebida',
    idMensagem,
    contato: quem,
    conteudo: corpo,
  }
}

/** Estado informado pelo provedor, em avisos e em `connectionState`. */
export function estadoDoProvedor(valor: unknown): EstadoNoProvedor | null {
  switch (texto(valor)?.toLowerCase()) {
    case 'open':
    case 'connected':
      return 'conectada'
    case 'close':
    case 'closed':
    case 'disconnected':
    case 'logout':
      return 'desconectada'
    case 'connecting':
      return 'conectando'
    case 'qr-code':
    case 'qrcode':
    case 'qr':
      return 'aguardando_qr'
    default:
      return null
  }
}

/**
 * Motivo legível da mudança de conexão. Os códigos são os do WhatsApp Web (`statusReason`):
 * 401 e 403 costumam ser sessão encerrada no aparelho ou número banido; quem decide é o monitor de
 * saúde.
 */
const MOTIVOS: Record<number, string> = {
  401: 'sessão encerrada (desconectada no aparelho ou número bloqueado)',
  403: 'acesso negado pelo WhatsApp (possível banimento)',
  408: 'tempo esgotado sem resposta do WhatsApp',
  411: 'aparelho incompatível com várias conexões',
  428: 'conexão fechada',
  440: 'sessão substituída por outra conexão',
  500: 'sessão inválida',
  503: 'WhatsApp indisponível',
  515: 'reinício necessário',
}

function motivoDaConexao(dados: Registro, estado: EstadoNoProvedor): string | null {
  const codigo = numero(dados.statusReason)
  const descricao = texto(dados.reason) ?? texto(dados.suspension_reason)
  if (estado === 'conectada') return null
  if (codigo !== null) return `${codigo}: ${MOTIVOS[codigo] ?? descricao ?? 'motivo não informado'}`
  return descricao
}

function avisoDeConexao(
  instancia: string,
  dados: Registro,
  bruto: Registro,
  dataHora: number | null,
): AvisoNormalizado | null {
  const estado = estadoDoProvedor(dados.state ?? dados.status ?? dados.connection)
  if (!estado) return null
  const motivo = motivoDaConexao(dados, estado)
  // O aviso de conexão não traz identificador próprio: o horário do envio diferencia uma queda da
  // outra, e a repetição do mesmo envio (mesmo horário) é deduplicada.
  const marca = texto(bruto.date_time) ?? (dataHora !== null ? String(dataHora) : null)
  const sufixo = marca ?? `${numero(dados.statusReason) ?? ''}:${texto(dados.wuid) ?? ''}`
  return {
    provedor: 'whatsmiau',
    instancia,
    idUnico: `conexao:${instancia}:${estado}:${sufixo}`,
    horarioProvedor: dataHora,
    tipo: 'conexao',
    estado,
    motivo,
    numero: estado === 'conectada' ? numeroConectado(dados.wuid) : null,
  }
}

/**
 * Número conectado a partir do `wuid` (`5511912345678@s.whatsapp.net`, às vezes com o aparelho:
 * `5511912345678:12@s.whatsapp.net`). Celular brasileiro sai no formato normalizado; o que não
 * normaliza (conta antiga sem o nono dígito, número de fora) sai só com os dígitos. Código opaco
 * (`@lid`) ou vazio: `null`.
 */
export function numeroConectado(wuid: unknown): string | null {
  const digitos = telefoneDoJid(texto(wuid))
  if (!digitos) return null
  return normalizarCelular(digitos) ?? digitos
}

function dataHoraDoEnvelope(envelope: Registro): number | null {
  const valor = envelope.date_time
  if (typeof valor === 'string') {
    const ms = Date.parse(valor)
    return Number.isFinite(ms) ? ms : null
  }
  return horario(valor)
}

/** Lê o corpo de um aviso do WhatsMiau. Lista vazia para tudo o que deve ser ignorado. */
export function normalizarAviso(corpo: unknown): AvisoNormalizado[] {
  if (Array.isArray(corpo)) return corpo.flatMap(normalizarAviso)
  const envelope = registro(corpo)
  const evento = nomeDoEvento(envelope.event)
  const instancia = texto(envelope.instance) ?? texto(registro(envelope.data).instanceId)
  if (!evento || !instancia) return []
  const dataHora = dataHoraDoEnvelope(envelope)

  // `data` costuma ser um objeto; alguns envios agrupam várias mensagens numa lista.
  const bruto = envelope.data
  const itens = Array.isArray(bruto)
    ? bruto
    : Array.isArray(registro(bruto).messages)
      ? (registro(bruto).messages as unknown[])
      : [bruto]

  const avisos: (AvisoNormalizado | null)[] = []
  if (evento === 'messages.upsert') {
    const dono = texto(envelope.sender)
    for (const item of itens)
      avisos.push(avisoDeMensagem(instancia, registro(item), dataHora, dono))
  } else if (evento === 'connection.update') {
    avisos.push(avisoDeConexao(instancia, registro(bruto), envelope, dataHora))
  }
  return avisos.filter((aviso): aviso is AvisoNormalizado => aviso !== null)
}
