// Aviso (webhook) da MillionSend com o resultado da entrega de cada e-mail (#165), e o cadastro do
// próprio webhook na MillionSend. A regra da supressão está em `shared/email/supressao.ts`.
//
// O endereço do webhook é `POST <MOTOR_URL>/avisos/millionsend/<segredo>`, com um segredo de
// caminho próprio (`segredoDoCaminhoDaMillionSend`, conferido em `motor/src/index.ts`), e cada
// aviso vem assinado (Standard Webhooks) com outro segredo (`segredoDoWebhook`). Os dois são
// derivados do `EMAIL_WEBHOOK_SECRET`, sem revelá-lo. O motor cadastra o webhook sozinho
// (`garantirWebhook`, na rotina do módulo), então não há segredo novo nem passo manual.
//
// Nunca registra o endereço do destinatário nem o do webhook (que leva o segredo): só ids internos.
import { eq } from 'drizzle-orm'
import { DIA_MS, HORA_MS, type Instante } from '../../../shared/contratos/tempo'
import { global } from '../../../shared/db/dono'
import { configuracoes } from '../../../shared/db/esquema'
import {
  registrarEntregaDoEmail,
  registrarInteracaoComOEmail,
} from '../../../shared/db/repos/emails/emails'
import { garantirWebhookDaMillionSend } from '../../../shared/email/millionsend'
import {
  assinaturaDoAvisoConfere,
  cabecalhosDoAviso,
  entregaDoAviso,
  EVENTOS_DO_WEBHOOK,
  interacaoDoAviso,
  segredoDoCaminhoDaMillionSend,
  segredoDoWebhook,
} from '../../../shared/email/supressao'
import type { Ambiente } from '../ambiente'
import type { ContextoDoMotor } from '../modulo'

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/**
 * Trata o aviso da MillionSend: confere a assinatura, grava no e-mail o resultado da entrega (ou o
 * horário da primeira abertura e do primeiro clique) e responde 200. Aguenta repetição (a entrega
 * é "pelo menos uma vez"): gravar de novo o mesmo aviso não muda nada. Erro do banco responde 500,
 * e a MillionSend tenta de novo.
 */
export async function receberAvisoDaMillionSend(
  requisicao: Request,
  { ambiente, agora }: Pick<ContextoDoMotor, 'ambiente' | 'agora'>,
): Promise<Response> {
  const corpo = await requisicao.text()
  const segredo = await segredoDoWebhook(ambiente.EMAIL_WEBHOOK_SECRET)
  const confere = await assinaturaDoAvisoConfere(
    segredo,
    cabecalhosDoAviso(requisicao.headers),
    corpo,
    agora,
  )
  if (!confere) return new Response('assinatura inválida', { status: 401 })

  let lido: unknown
  try {
    lido = JSON.parse(corpo)
  } catch {
    return new Response('corpo inválido', { status: 400 })
  }
  // Abertura e clique: só medição, nunca mexem na entrega nem na supressão.
  const interacao = interacaoDoAviso(lido)
  if (interacao) {
    const tratado = await registrarInteracaoComOEmail(ambiente.DB, {
      idNoProvedor: interacao.emailId,
      interacao: interacao.interacao,
      em: interacao.em ?? agora,
    })
    return Response.json({ ok: true, tratado })
  }

  const aviso = entregaDoAviso(lido)
  if (!aviso) return Response.json({ ok: true, tratado: false })

  const email = await registrarEntregaDoEmail(ambiente.DB, {
    idNoProvedor: aviso.emailId,
    entrega: aviso.entrega,
    em: aviso.em ?? agora,
  })
  if (email && aviso.entrega !== 'entregue') {
    console.warn('e-mail não entregue', {
      evento: 'email_nao_entregue',
      contaId: email.contaId,
      id: email.id,
      tipo: email.tipo,
      entrega: aviso.entrega,
    })
  }
  return Response.json({ ok: true, tratado: email !== null })
}

/** Chave em `configuracoes` com a última conferência do webhook na MillionSend. */
export const CHAVE_DO_WEBHOOK = 'millionsend_webhook'
/** Webhook conferido: confere de novo depois disto (pode ter sido apagado ou desativado). */
export const REVISAO_DO_WEBHOOK_MS = DIA_MS
/** Conferência que falhou: tenta de novo depois disto. */
export const NOVA_TENTATIVA_DO_WEBHOOK_MS = HORA_MS

interface ConferenciaDoWebhook {
  /** Resumo (SHA-256) do endereço e dos eventos: muda com `MOTOR_URL`, `EMAIL_WEBHOOK_SECRET` ou eventos. */
  marca: string
  em: Instante
  ok: boolean
}

async function resumo(valor: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Endereço do webhook, com o segredo de caminho próprio da MillionSend (nunca o `EMAIL_WEBHOOK_SECRET`). */
export async function enderecoDoWebhook(
  ambiente: Pick<Ambiente, 'MOTOR_URL' | 'EMAIL_WEBHOOK_SECRET'>,
): Promise<string> {
  const segredo = await segredoDoCaminhoDaMillionSend(ambiente.EMAIL_WEBHOOK_SECRET)
  return `${ambiente.MOTOR_URL.replace(/\/+$/, '')}/avisos/millionsend/${segredo}`
}

/**
 * Cadastra o webhook na MillionSend, se ainda não existir (ou acrescenta os eventos que faltam). Confere no máximo uma vez por dia (uma
 * vez por hora depois de uma falha), guardando a conferência em `configuracoes`. Nunca lança: o
 * envio dos e-mails segue de qualquer jeito.
 */
export async function garantirWebhook(
  ambiente: Pick<Ambiente, 'DB' | 'MILLIONSEND_API_KEY' | 'MOTOR_URL' | 'EMAIL_WEBHOOK_SECRET'>,
  agora: Instante,
  pedir: typeof fetch = fetch,
): Promise<
  | 'sem_configuracao'
  | 'em_dia'
  | 'existente'
  | 'segredo_trocado'
  | 'eventos_atualizados'
  | 'desativado'
  | 'criado'
  | 'falhou'
> {
  const apiKey = ambiente.MILLIONSEND_API_KEY
  if (!apiKey || !ambiente.MOTOR_URL || !ambiente.EMAIL_WEBHOOK_SECRET) return 'sem_configuracao'
  try {
    const endpoint = await enderecoDoWebhook(ambiente)
    // Os eventos entram na marca: um evento novo na lista faz conferir de novo já no próximo
    // minuto, sem esperar a revisão diária.
    const marca = await resumo(`${endpoint} ${EVENTOS_DO_WEBHOOK.join(',')}`)
    const banco = global(ambiente.DB)
    const linha = await banco.primeiro(configuracoes, eq(configuracoes.chave, CHAVE_DO_WEBHOOK))
    let salva: ConferenciaDoWebhook | null = null
    try {
      salva = linha ? (JSON.parse(linha.valor) as ConferenciaDoWebhook) : null
    } catch {
      salva = null
    }
    const prazo = salva?.ok ? REVISAO_DO_WEBHOOK_MS : NOVA_TENTATIVA_DO_WEBHOOK_MS
    if (salva && salva.marca === marca && agora - salva.em < prazo) return 'em_dia'

    const gravar = (ok: boolean) => {
      const valor = JSON.stringify({ marca, em: agora, ok } satisfies ConferenciaDoWebhook)
      return banco
        .inserir(configuracoes, { chave: CHAVE_DO_WEBHOOK, valor, atualizadoEm: agora })
        .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } })
    }
    try {
      const resultado = await garantirWebhookDaMillionSend(
        { apiKey, fetch: pedir },
        {
          endpoint,
          eventos: EVENTOS_DO_WEBHOOK,
          segredo: await segredoDoWebhook(ambiente.EMAIL_WEBHOOK_SECRET),
        },
      )
      await gravar(true)
      if (
        resultado === 'criado' ||
        resultado === 'segredo_trocado' ||
        resultado === 'eventos_atualizados'
      ) {
        console.log('webhook da MillionSend cadastrado', {
          evento: `millionsend_webhook_${resultado}`,
        })
      } else if (resultado === 'desativado') {
        // A MillionSend desativa o webhook depois de 20 entregas perdidas seguidas; religar é
        // manual, no painel dela. Até lá a supressão não recebe avisos novos.
        console.error('webhook da MillionSend desativado: religar no painel', {
          evento: 'millionsend_webhook_desativado',
        })
      }
      return resultado
    } catch (erro) {
      await gravar(false)
      console.error('não foi possível cadastrar o webhook da MillionSend', {
        evento: 'millionsend_webhook_falhou',
        erro: texto(erro),
      })
      return 'falhou'
    }
  } catch (erro) {
    console.error('não foi possível conferir o webhook da MillionSend', {
      evento: 'millionsend_webhook_falhou',
      erro: texto(erro),
    })
    return 'falhou'
  }
}
