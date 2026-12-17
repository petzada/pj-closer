// Worker "pj-closer-motor": avisos do provedor de WhatsApp, agendador de um minuto e consumidor da
// fila de avisos. Aqui só há despacho; a lógica fica nos módulos (ver `registro.ts`).
// Arquivo compartilhado: só task serial altera.
import type { ExecutionContext, MessageBatch, ScheduledController } from '@cloudflare/workers-types'
import {
  PROVEDORES_DE_AVISO,
  type EventoDoMotor,
  type NomeDoModulo,
  type ProvedorDeAviso,
} from '../../shared/contratos/eventos'
import { global } from '../../shared/db/dono'
import { rotinas as tabelaDeRotinas } from '../../shared/db/esquema'
import { respostaDeSaude } from '../../shared/db/repos/rotinas/agendador'
import { segredoDoCaminhoDaMillionSend } from '../../shared/email/supressao'
import type { Ambiente } from './ambiente'
import type { ContextoDoMotor } from './modulo'
import { AVISOS_POR_PROVEDOR, EVENTOS, MODULOS, rotinasDoMinuto } from './registro'
import { comSentry, relatarEventoQueFalhou, relatarRotinaQueFalhou } from './sentry'

const ROTA_AVISOS = /^\/avisos\/([^/]+)\/([^/]+)\/?$/

/** Comparação em tempo constante, para o segredo do caminho não vazar pelo tempo de resposta. */
async function segredoConfere(recebido: string, esperado: string): Promise<boolean> {
  if (!esperado) return false
  const codificador = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', codificador.encode(recebido)),
    crypto.subtle.digest('SHA-256', codificador.encode(esperado)),
  ])
  const bytesA = new Uint8Array(a)
  const bytesB = new Uint8Array(b)
  let diferenca = 0
  for (let i = 0; i < bytesA.length; i++) diferenca |= bytesA[i] ^ bytesB[i]
  return diferenca === 0
}

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 500)
}

function decodificar(valor: string): string | null {
  try {
    return decodeURIComponent(valor)
  } catch {
    return null
  }
}

const naoEncontrado = () => new Response('não encontrado', { status: 404 })

async function receberAviso(
  requisicao: Request,
  contexto: ContextoDoMotor,
  rota: RegExpMatchArray,
): Promise<Response> {
  if (requisicao.method !== 'POST') return new Response('método não permitido', { status: 405 })

  const provedor = rota[1] as ProvedorDeAviso
  const segredo = decodificar(rota[2])
  const dono = PROVEDORES_DE_AVISO.includes(provedor) ? AVISOS_POR_PROVEDOR[provedor] : undefined
  if (!dono || segredo === null) return naoEncontrado()
  const { ambiente } = contexto
  const esperado =
    provedor === 'millionsend'
      ? await segredoDoCaminhoDaMillionSend(ambiente.EMAIL_WEBHOOK_SECRET)
      : ambiente.WHATSMIAU_WEBHOOK_SECRET
  if (!(await segredoConfere(segredo, esperado))) return naoEncontrado()

  const tratar = MODULOS[dono].aviso
  // Módulo ainda vazio: aceita o aviso para o provedor não ficar reenviando.
  if (!tratar) return Response.json({ ok: true, tratado: false }, { status: 202 })
  return tratar(provedor, requisicao, contexto)
}

/** Roda as rotinas do minuto, uma de cada vez, e registra a última execução de cada módulo. */
async function rodarRotinas(
  agendadoPara: number,
  ambiente: Ambiente,
  execucao: ExecutionContext,
): Promise<void> {
  for (const { modulo: nome } of rotinasDoMinuto(agendadoPara)) {
    const rotina = MODULOS[nome].rotina
    if (!rotina) continue

    const inicio = Date.now()
    let erro: string | null = null
    try {
      await rotina({ ambiente, execucao, agora: inicio })
    } catch (falha) {
      erro = texto(falha)
      console.error('rotina falhou', { modulo: nome, erro })
      relatarRotinaQueFalhou(falha, nome, inicio)
    }

    const fim = Date.now()
    const execucaoDaRotina = { ultimaExecucaoEm: fim, duracaoMs: fim - inicio }
    try {
      await global(ambiente.DB)
        .inserir(tabelaDeRotinas, {
          modulo: nome,
          ...execucaoDaRotina,
          ultimoErro: erro,
          ultimoErroEm: erro ? fim : null,
        })
        .onConflictDoUpdate({
          target: tabelaDeRotinas.modulo,
          // O último erro fica guardado até o próximo erro, para o painel administrativo.
          set: erro
            ? { ...execucaoDaRotina, ultimoErro: erro, ultimoErroEm: fim }
            : execucaoDaRotina,
        })
    } catch (falha) {
      console.error('não foi possível registrar a rotina', { modulo: nome, erro: texto(falha) })
    }
  }
}

/** Atraso antes de entregar de novo um evento que falhou: 30 s, 1 min, 2 min... até 15 min. */
function atrasoDaNovaTentativa(tentativas: number): number {
  return Math.min(900, 30 * 2 ** Math.max(0, tentativas - 1))
}

const motor = {
  async fetch(
    requisicao: Request,
    ambiente: Ambiente,
    execucao: ExecutionContext,
  ): Promise<Response> {
    const { pathname } = new URL(requisicao.url)
    // Sinal de vida: 503 com o motivo quando o agendador parou (T47), para um monitor externo.
    if (pathname === '/saude') return respostaDeSaude(ambiente.DB, Date.now(), ambiente.COMMIT)

    const rota = pathname.match(ROTA_AVISOS)
    if (rota) return receberAviso(requisicao, { ambiente, execucao, agora: Date.now() }, rota)

    return naoEncontrado()
  },

  async scheduled(
    gatilho: ScheduledController,
    ambiente: Ambiente,
    execucao: ExecutionContext,
  ): Promise<void> {
    await rodarRotinas(gatilho.scheduledTime, ambiente, execucao)
  },

  async queue(
    lote: MessageBatch<EventoDoMotor>,
    ambiente: Ambiente,
    execucao: ExecutionContext,
  ): Promise<void> {
    for (const mensagem of lote.messages) {
      const evento = mensagem.body
      const nomes: readonly NomeDoModulo[] = EVENTOS[evento?.tipo] ?? []
      const tratadores = nomes.flatMap((nome) => {
        const tratar = MODULOS[nome].evento
        return tratar ? [{ nome, tratar }] : []
      })
      if (tratadores.length === 0) {
        // Tipo desconhecido ou módulos ainda vazios: repetir não resolveria.
        console.error('evento sem tratamento', { tipo: evento?.tipo, modulos: nomes })
        mensagem.ack()
        continue
      }
      // Todos os interessados tratam, mesmo depois da falha de um: a falha devolve a mensagem
      // inteira para a fila, e na nova entrega todos tratam de novo (cada um aguenta repetição).
      let falhou = false
      for (const { nome, tratar } of tratadores) {
        try {
          await tratar(evento, { ambiente, execucao, agora: Date.now() })
        } catch (falha) {
          falhou = true
          console.error('evento falhou', {
            tipo: evento.tipo,
            modulo: nome,
            tentativas: mensagem.attempts,
            erro: texto(falha),
          })
          relatarEventoQueFalhou(falha, {
            modulo: nome,
            tipo: evento.tipo,
            tentativa: mensagem.attempts,
            contaId: 'contaId' in evento ? evento.contaId : undefined,
          })
        }
      }
      if (falhou) mensagem.retry({ delaySeconds: atrasoDaNovaTentativa(mensagem.attempts) })
      else mensagem.ack()
    }
  },
}

// Erros vão para o Sentry quando o segredo SENTRY_DSN existe (ver `sentry.ts`).
export default comSentry(motor)
