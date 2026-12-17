// Envio de erros do motor ao Sentry (ligado em 18/11/2026). Sem o segredo SENTRY_DSN o motor roda
// exatamente como antes: o manipulador original é chamado direto, sem o embrulho do SDK.
//
// O SDK é carregado sob demanda (`import()`), só na primeira chamada com DSN. Importado de forma
// estática ele entrava no grafo do ponto de entrada do motor, que todo arquivo de teste do projeto
// `workers` carrega: com coverage, os processos de teste caíam ("Message is too large" no workerd).
import { AsyncLocalStorage } from 'node:async_hooks'
import type { CloudflareOptions } from '@sentry/cloudflare'
import type { ExecutionContext, MessageBatch, ScheduledController } from '@cloudflare/workers-types'
import type { EventoDoMotor } from '../../shared/contratos/eventos'
import { mascarar, opcoesDoSentry } from '../../shared/sentry/opcoes'
import type { Ambiente } from './ambiente'

export type ManipuladorDoMotor = {
  fetch(requisicao: Request, ambiente: Ambiente, execucao: ExecutionContext): Promise<Response>
  scheduled(
    gatilho: ScheduledController,
    ambiente: Ambiente,
    execucao: ExecutionContext,
  ): Promise<void>
  queue(
    lote: MessageBatch<EventoDoMotor>,
    ambiente: Ambiente,
    execucao: ExecutionContext,
  ): Promise<void>
}

export type SdkDoSentry = typeof import('./sentry-sdk')
/** O SDK, depois de carregado. Sem DSN nunca é carregado, e os avisos abaixo não fazem nada. */
let sdk: SdkDoSentry | undefined

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

// Falha do próprio Sentry nunca derruba o motor: só fica no registro, e poucas vezes por isolado.
const LIMITE_DE_REGISTROS = 10
let registros = 0
function registrarFalhaDoSentry(fase: string, erro: unknown): void {
  if (registros >= LIMITE_DE_REGISTROS) return
  registros += 1
  console.error('sentry falhou; o motor segue sem ele', { fase, erro: texto(erro) })
}

/** O que aconteceu com o manipulador original dentro de uma invocação. */
type Invocacao<R> = {
  chamado: boolean
  terminou: boolean
  falhou: boolean
  resultado?: R
  erro?: unknown
  emCurso?: Promise<R>
  /** Cópia da resposta, para o caso de o SDK consumir o corpo da original e falhar depois. */
  reserva?: Response
}
const invocacaoAtual = new AsyncLocalStorage<Invocacao<unknown>>()

/** O manipulador entregue ao SDK: roda o original no máximo uma vez por invocação e anota o fim. */
function observado<A extends unknown[], R>(
  original: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return (...args) => {
    const invocacao = invocacaoAtual.getStore() as Invocacao<R> | undefined
    if (!invocacao) return original(...args)
    if (invocacao.emCurso) return invocacao.emCurso
    invocacao.chamado = true
    let execucao: Promise<R>
    try {
      execucao = original(...args)
    } catch (erro) {
      execucao = Promise.reject(erro)
    }
    invocacao.emCurso = execucao.then(
      (resultado) => {
        invocacao.terminou = true
        invocacao.resultado = resultado
        if (resultado instanceof Response && resultado.body) invocacao.reserva = resultado.clone()
        return resultado
      },
      (erro) => {
        invocacao.falhou = true
        invocacao.erro = erro
        throw erro
      },
    )
    return invocacao.emCurso
  }
}

function descartarReserva(invocacao: Invocacao<unknown>): void {
  void invocacao.reserva?.body?.cancel().catch(() => {})
  invocacao.reserva = undefined
}

/** O resultado que o original produziu, quando o SDK falhou depois dele. */
function resultadoDoOriginal<R>(invocacao: Invocacao<R>): R {
  const resultado = invocacao.resultado as R
  if (resultado instanceof Response && resultado.bodyUsed && invocacao.reserva) {
    return invocacao.reserva as R
  }
  descartarReserva(invocacao)
  return resultado
}

/**
 * Uma invocação pelo SDK, à prova de falha do SDK:
 * - o SDK lança antes de chamar o original: o original roda (uma vez) e vale o resultado dele;
 * - o original termina e o SDK lança depois: vale o resultado que o original produziu;
 * - o original lança: o erro dele sobe, como sem o Sentry.
 * O original nunca roda duas vezes na mesma invocação.
 */
async function protegida<A extends unknown[], R>(
  peloSdk: (...args: A) => Promise<R>,
  original: (...args: A) => Promise<R>,
  args: A,
): Promise<R> {
  const invocacao: Invocacao<R> = { chamado: false, terminou: false, falhou: false }
  let saida: R
  try {
    saida = await invocacaoAtual.run(invocacao, () => peloSdk(...args))
  } catch (erro) {
    if (invocacao.falhou) throw invocacao.erro
    registrarFalhaDoSentry('execução', erro)
    if (!invocacao.chamado) return original(...args)
    // Se o original ainda está rodando, espera por ele (e o erro dele, se houver, sobe).
    if (!invocacao.terminou) await invocacao.emCurso
    return resultadoDoOriginal(invocacao)
  }
  if (invocacao.falhou) throw invocacao.erro
  if (!invocacao.chamado) return original(...args)
  descartarReserva(invocacao)
  return saida
}

/**
 * Embrulha o manipulador com `withSentry`: exceção não tratada em `fetch`, `scheduled` e `queue`
 * vai para o Sentry. Nenhuma falha do Sentry (carga, montagem, instrumentação, captura, envio)
 * impede o motor de atender nem muda a resposta dele: se o SDK não carregar, o isolado segue sem
 * Sentry até ser reciclado. `extras` e `carregarSdk` existem para os testes.
 */
export function comSentry(
  cru: ManipuladorDoMotor,
  extras: Partial<CloudflareOptions> = {},
  carregarSdk: () => Promise<SdkDoSentry> = () => import('./sentry-sdk'),
): ManipuladorDoMotor {
  /** `null` quando a carga ou a montagem falhou: registrado uma vez e não se tenta de novo. */
  let embrulhado: Promise<ManipuladorDoMotor | null> | undefined
  const carregar = () =>
    (embrulhado ??= Promise.resolve()
      .then(carregarSdk)
      .then((modulo) => {
        // O `withSentry` altera o objeto que recebe: vai um objeto novo, e `cru` continua intacto.
        const pronto = modulo.withSentry(
          (ambiente: Ambiente) => ({
            ...opcoesDoSentry(ambiente.SENTRY_DSN, ambiente.AMBIENTE),
            ...extras,
          }),
          {
            fetch: observado(cru.fetch),
            scheduled: observado(cru.scheduled),
            queue: observado(cru.queue),
          } as never,
        ) as ManipuladorDoMotor
        sdk = modulo
        return pronto
      })
      .catch((erro: unknown) => {
        console.error('sentry não carregou; o motor segue sem ele', { erro: texto(erro) })
        return null
      }))
  const ligado = (ambiente: Ambiente) => Boolean(ambiente.SENTRY_DSN?.trim())
  return {
    fetch: async (...args) => {
      if (!ligado(args[1])) return cru.fetch(...args)
      const motor = await carregar()
      return motor ? protegida(motor.fetch, cru.fetch, args) : cru.fetch(...args)
    },
    scheduled: async (...args) => {
      if (!ligado(args[1])) return cru.scheduled(...args)
      const motor = await carregar()
      return motor ? protegida(motor.scheduled, cru.scheduled, args) : cru.scheduled(...args)
    },
    queue: async (...args) => {
      if (!ligado(args[1])) return cru.queue(...args)
      const motor = await carregar()
      return motor ? protegida(motor.queue, cru.queue, args) : cru.queue(...args)
    },
  }
}

/**
 * Tentativa em que um evento da fila que continua falhando vira um aviso no Sentry: igual ao
 * `max_retries` do consumidor em `motor/wrangler.jsonc` (um teste confere). Com os atrasos de
 * 30 s, 1, 2 e 4 min, é a quinta falha seguida, uns 8 minutos depois da primeira, e a fila ainda
 * entrega mais uma vez antes de descartar. No máximo um aviso por mensagem, e não um por tentativa:
 * provedor fora do ar por um instante não gera nada. Várias mensagens seguidas com o mesmo erro
 * podem virar um aviso só, porque o SDK descarta o evento idêntico ao último enviado (`Dedupe`).
 */
export const TENTATIVA_QUE_AVISA = 5

/** Evento da fila que falhou. Só avisa na tentativa `TENTATIVA_QUE_AVISA`. Nunca lança. */
export function relatarEventoQueFalhou(
  falha: unknown,
  dados: { modulo: string; tipo: string; tentativa: number; contaId?: string },
): void {
  const Sentry = sdk
  if (!Sentry || dados.tentativa !== TENTATIVA_QUE_AVISA) return
  try {
    Sentry.withScope((escopo) => {
      escopo.setTags({
        origem: 'fila',
        modulo: dados.modulo,
        tipo_do_evento: dados.tipo,
        tentativa: dados.tentativa,
      })
      if (dados.contaId) escopo.setTag('conta', dados.contaId)
      Sentry.captureException(falha)
    })
  } catch (erro) {
    registrarFalhaDoSentry('aviso de evento da fila', erro)
  }
}

const INTERVALO_ENTRE_AVISOS_MS = 60 * 60_000
const LIMITE_DE_CHAVES = 200
const ultimoAvisoDaRotina = new Map<string, number>()

/** Tamanho da assinatura da falha (o começo da mensagem já normalizada). */
const CORTE_DA_ASSINATURA = 160
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/**
 * O "tipo" da falha de uma rotina: a mensagem mascarada, sem identificadores (uuid) nem números
 * (contagens, status, horários), cortada no começo. Erros iguais com ids diferentes (um e-mail
 * recusado e outro) dão a mesma assinatura; causas diferentes, assinaturas diferentes.
 */
export function assinaturaDaFalha(mensagem: string): string {
  // O uuid sai antes da máscara: o último trecho dele (12 dígitos) pareceria um telefone.
  return mascarar(mensagem.replace(UUID, '<id>'))
    .replace(/\d+/g, '<n>')
    .slice(0, CORTE_DA_ASSINATURA)
}

/**
 * Rotina que falhou. Vai com impressão digital própria (`rotina`, módulo e assinatura da falha):
 * toda rotina lança do mesmo jeito (`throw new Error(resumo)` dentro de `rotina()`, chamada por
 * `rodarRotinas`), e sem mapa de fontes a pilha de todas é igual para o Sentry, que juntava erros de
 * módulos e causas diferentes num grupo só.
 *
 * Uma rotina quebrada falha a cada minuto: a mesma falha (assinatura) do mesmo módulo só é
 * enviada de novo depois de uma hora. A memória é a do isolado do Worker (some quando a Cloudflare
 * o recicla), então é um freio aproximado, não uma garantia. Além disso o SDK descarta o evento
 * idêntico ao último que enviou no mesmo isolado (integração `Dedupe`, mantida de propósito).
 * Nunca lança.
 */
export function relatarRotinaQueFalhou(falha: unknown, modulo: string, agora: number): void {
  const Sentry = sdk
  if (!Sentry) return
  try {
    const assinatura = assinaturaDaFalha(falha instanceof Error ? falha.message : String(falha))
    const chave = `${modulo}:${assinatura}`
    const anterior = ultimoAvisoDaRotina.get(chave)
    if (anterior !== undefined && agora - anterior < INTERVALO_ENTRE_AVISOS_MS) return
    if (ultimoAvisoDaRotina.size >= LIMITE_DE_CHAVES) ultimoAvisoDaRotina.clear()
    ultimoAvisoDaRotina.set(chave, agora)
    Sentry.withScope((escopo) => {
      escopo.setTags({ origem: 'rotina', modulo })
      escopo.setFingerprint(['rotina', modulo, assinatura])
      Sentry.captureException(falha)
    })
  } catch (erro) {
    registrarFalhaDoSentry('aviso de rotina', erro)
  }
}

/** Só para os testes: esquece os avisos de rotina já enviados. */
export function esquecerAvisosDeRotina(): void {
  ultimoAvisoDaRotina.clear()
}

/** Só para os testes: volta ao estado de um isolado novo, sem SDK carregado. */
export function esquecerSdk(): void {
  sdk = undefined
  registros = 0
}
