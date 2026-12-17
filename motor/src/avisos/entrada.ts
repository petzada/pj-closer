// Entrada dos avisos do WhatsApp (rota `POST /avisos/whatsmiau/<segredo>`): grava cada fato do
// aviso com o identificador único do provedor e publica na fila. Responde rápido; o trabalho de
// verdade fica para o consumidor da fila (`processar.ts`).
//
// Nada se perde: se gravar ou publicar falhar, a rota responde 500 e o provedor reenvia. No
// reenvio, o aviso já gravado e ainda parado é publicado de novo (ver `repositorioDeAvisos`). O
// trabalho segue mesmo se o provedor cancelar o pedido no meio (`waitUntil`), e o que ainda assim
// ficar parado a conferência periódica publica (`conferencia.ts`).
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { normalizarAviso } from '../../../shared/whatsapp'
import type { ContextoDoMotor } from '../modulo'

/**
 * Mensagem que saiu do número (`fromMe`) espera um pouco antes de ser processada: dá tempo de o
 * envio da plataforma gravar o identificador devolvido pelo provedor, e o eco ser reconhecido
 * como eco (e não como mensagem digitada pelo usuário no aparelho).
 */
export const ATRASO_DO_ECO_S = 15

/**
 * Teto do corpo do aviso (achado 6 da revisão de segurança). Os avisos são configurados sem mídia
 * embutida (`base64: false` em `configurarAvisos`) e só com `messages.upsert` e
 * `connection.update`, mas a mensagem que chega por anúncio da Meta traz a imagem do anúncio em
 * base64 (até três cópias: `externalAdReply`, `quotedAd` e `referral`). O próprio WhatsMiau só
 * tira essas imagens quando o aviso inteiro passa de 4 MB (`webhookPayloadLimit`, medido antes de
 * tirar), e não reenvia aviso recusado com 4xx: um teto menor perderia a mensagem de vez. Por isso
 * o teto é o mesmo do WhatsMiau. Ele não confere o tamanho depois de tirar as imagens nem limita
 * outros avisos, mas com `base64: false` o que sobra (texto, miniaturas da mídia) fica muito
 * abaixo disso: acima do teto, na prática, só chega o que não é aviso de verdade. O que passar é
 * registrado com o tamanho.
 */
export const TAMANHO_MAXIMO_DO_AVISO = 4 * 1024 * 1024

/** Lê o corpo até o teto, sem guardar o resto. `null`: passou do teto. */
async function lerComTeto(requisicao: Request, teto: number): Promise<string | null> {
  if (!requisicao.body) return ''
  const leitor = requisicao.body.getReader()
  const partes: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await leitor.read()
    if (done) break
    total += value.byteLength
    if (total > teto) {
      await leitor.cancel().catch(() => undefined)
      return null
    }
    partes.push(value)
  }
  const bytes = new Uint8Array(total)
  let posicao = 0
  for (const parte of partes) {
    bytes.set(parte, posicao)
    posicao += parte.byteLength
  }
  return new TextDecoder().decode(bytes)
}

function grandeDemais(tamanho: number | string): Response {
  console.error('aviso do WhatsApp recusado: corpo acima do teto', {
    tamanho,
    teto: TAMANHO_MAXIMO_DO_AVISO,
  })
  return Response.json({ ok: false, erro: 'corpo grande demais' }, { status: 413 })
}

export async function receberAvisoDoWhatsApp(
  requisicao: Request,
  contexto: ContextoDoMotor,
): Promise<Response> {
  const declarado = Number(requisicao.headers.get('content-length') ?? '0')
  if (declarado > TAMANHO_MAXIMO_DO_AVISO) return grandeDemais(declarado)
  const corpoBruto = await lerComTeto(requisicao, TAMANHO_MAXIMO_DO_AVISO)
  if (corpoBruto === null) return grandeDemais(`acima de ${TAMANHO_MAXIMO_DO_AVISO}`)

  let corpo: unknown
  try {
    corpo = JSON.parse(corpoBruto)
  } catch {
    return Response.json({ ok: false, erro: 'corpo inválido' }, { status: 400 })
  }

  const avisos = normalizarAviso(corpo)
  // Pedido cancelado pelo provedor não interrompe a gravação nem a publicação.
  const trabalho = gravarEPublicar(avisos, contexto)
  contexto.execucao.waitUntil(trabalho.catch(() => undefined))
  try {
    const novos = await trabalho
    return Response.json({ ok: true, avisos: avisos.length, novos })
  } catch (erro) {
    console.error('aviso do WhatsApp não gravado', {
      erro: erro instanceof Error ? erro.message : String(erro),
    })
    return Response.json({ ok: false }, { status: 500 })
  }
}

async function gravarEPublicar(
  avisos: ReturnType<typeof normalizarAviso>,
  contexto: ContextoDoMotor,
): Promise<number> {
  const repo = repositorioDeAvisos(contexto.ambiente.DB)
  let novos = 0
  for (const aviso of avisos) {
    const registrado = await repo.registrar(
      {
        provedor: 'whatsmiau',
        idNoProvedor: aviso.idUnico,
        instancia: aviso.instancia,
        tipo: aviso.tipo,
        corpo: aviso,
      },
      contexto.agora,
    )
    if (registrado.novo) novos += 1
    if (!registrado.publicar) continue
    const evento: EventoDoMotor = { tipo: 'aviso.recebido', avisoId: registrado.id }
    await contexto.ambiente.FILA_AVISOS.send(
      evento,
      aviso.tipo === 'mensagem_enviada' ? { delaySeconds: ATRASO_DO_ECO_S } : undefined,
    )
  }
  return novos
}
