// O que as rotas de `/api/admin/suporte` fazem (painel de suporte do /admin), sem saber de sessão
// nem de HTTP: cada função recebe as dependências (banco, fila do motor, relógio) e a entrada crua,
// valida com zod e devolve o status e o corpo. A guarda (`comFundador`) fica no `route.ts` de cada
// rota; aqui a conta de qualquer escrita é a dona da conversa, lida no servidor, nunca do pedido.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import {
  AVISO_DE_ENCERRAMENTO_PELO_FUNDADOR,
  TAMANHO_MAXIMO_NO_SUPORTE,
  type ConversaNoPainel,
  type DetalheDaConversaNoPainel,
} from '@shared/contratos/suporte'
import {
  contaDaConversa,
  conversasNoPainel,
  detalheNoPainel,
} from '@shared/db/repos/suporte/painel'
import { repositorioDeSuporte } from '@shared/db/repos/suporte/suporte'
import { fichaDaConta } from '@shared/suporte/ficha'

export interface Dependencias {
  d1: D1Database
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
  agora: number
}

export interface Resultado<T> {
  status: number
  corpo: T | { erro: string }
}

export interface ListaDoSuporte {
  itens: ConversaNoPainel[]
  naoLidas: number
}

export interface ConversaDoPainel {
  conversa: DetalheDaConversaNoPainel
}

const ok = <T>(corpo: T): Resultado<T> => ({ status: 200, corpo })
const erro = (status: number, mensagem: string): Resultado<never> => ({
  status,
  corpo: { erro: mensagem },
})

const NAO_ENCONTRADA = 'Conversa não encontrada.'
const JA_ENCERRADA = 'Esta conversa já foi encerrada. O cliente começa outra quando escrever.'

/** A conta dona da conversa e o detalhe atual. `null`: a conversa não existe. */
async function daConversa(
  deps: Dependencias,
  conversaId: string,
): Promise<{ contaId: IdConta; detalhe: DetalheDaConversaNoPainel } | null> {
  if (!conversaId || conversaId.length > 64) return null
  const contaId = await contaDaConversa(deps.d1, conversaId)
  if (!contaId) return null
  const detalhe = await detalheNoPainel(deps.d1, contaId, conversaId)
  return detalhe ? { contaId, detalhe } : null
}

async function detalhe(
  deps: Dependencias,
  contaId: IdConta,
  conversaId: string,
): Promise<Resultado<ConversaDoPainel>> {
  const atual = await detalheNoPainel(deps.d1, contaId, conversaId)
  return atual ? ok({ conversa: atual }) : erro(404, NAO_ENCONTRADA)
}

/** GET /api/admin/suporte: a lista do painel e quantas não lidas (para o título da aba). */
export async function listarSuporte(deps: Dependencias): Promise<Resultado<ListaDoSuporte>> {
  return ok(await conversasNoPainel(deps.d1, deps.agora))
}

const EntradaDaAbertura = z.object({ marcarLida: z.boolean().optional() }).catch({})

/**
 * POST /api/admin/suporte/<id>/abrir, com `{ marcarLida? }` (padrão: marca). Abrir a conversa marca
 * como lida; enquanto ela fica aberta, o painel relê a cada 10 s e não marca de novo se o fundador
 * pediu "não lida".
 */
export async function abrirConversa(
  deps: Dependencias,
  conversaId: string,
  corpo: unknown,
): Promise<Resultado<ConversaDoPainel>> {
  const achada = await daConversa(deps, conversaId)
  if (!achada) return erro(404, NAO_ENCONTRADA)
  if (EntradaDaAbertura.parse(corpo ?? {}).marcarLida === false) {
    return ok({ conversa: achada.detalhe })
  }
  await repositorioDeSuporte(deps.d1, achada.contaId).marcarLeitura(conversaId, deps.agora)
  return detalhe(deps, achada.contaId, conversaId)
}

const EntradaDaLeitura = z.object({ lida: z.boolean() })

/** POST /api/admin/suporte/<id>/leitura, com `{ lida }`: marca como lida ou volta a não lida. */
export async function marcarLeitura(
  deps: Dependencias,
  conversaId: string,
  corpo: unknown,
): Promise<Resultado<ConversaDoPainel>> {
  const entrada = EntradaDaLeitura.safeParse(corpo)
  if (!entrada.success) return erro(400, 'Pedido inválido.')
  const achada = await daConversa(deps, conversaId)
  if (!achada) return erro(404, NAO_ENCONTRADA)
  await repositorioDeSuporte(deps.d1, achada.contaId).marcarLeitura(
    conversaId,
    entrada.data.lida ? deps.agora : null,
  )
  return detalhe(deps, achada.contaId, conversaId)
}

const EntradaDaMensagem = z.object({
  texto: z
    .string()
    .trim()
    .min(1, 'Escreva a mensagem.')
    .max(TAMANHO_MAXIMO_NO_SUPORTE, `Use até ${TAMANHO_MAXIMO_NO_SUPORTE} caracteres.`),
})

/**
 * POST /api/admin/suporte/<id>/mensagens, com `{ texto }`: o fundador escreve ao cliente. Grava com
 * autor `fundador` (texto puro; o "Marcio:" é da tela), pausa o atendente de IA nesta conversa até
 * "Devolver ao assistente" e marca como lida. A resposta acaba a espera do fundador (os lembretes
 * no Telegram param); se havia caso esperando por ele, o caso sai da espera. A resposta fica só no
 * app: nada de e-mail nem WhatsApp ao cliente. Conversa encerrada não recebe mensagem: o cliente
 * não veria (o balão dele já mostra o fim).
 */
export async function mandarMensagem(
  deps: Dependencias,
  conversaId: string,
  corpo: unknown,
): Promise<Resultado<ConversaDoPainel>> {
  const entrada = EntradaDaMensagem.safeParse(corpo)
  if (!entrada.success) return erro(400, entrada.error.issues[0]?.message ?? 'Mensagem inválida.')
  const achada = await daConversa(deps, conversaId)
  if (!achada) return erro(404, NAO_ENCONTRADA)
  const repo = repositorioDeSuporte(deps.d1, achada.contaId)
  const assumida = await repo.assumirPeloFundador(conversaId, deps.agora)
  if (!assumida) return erro(409, JA_ENCERRADA)
  await repo.registrar(conversaId, 'fundador', entrada.data.texto, deps.agora)
  await repo.marcarLeitura(conversaId, deps.agora)
  return detalhe(deps, achada.contaId, conversaId)
}

/**
 * POST /api/admin/suporte/<id>/devolver: o atendente de IA volta a responder. Se a última mensagem
 * é do cliente (ninguém respondeu ainda), o atendente responde agora.
 */
export async function devolverAoAssistente(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<ConversaDoPainel>> {
  const achada = await daConversa(deps, conversaId)
  if (!achada) return erro(404, NAO_ENCONTRADA)
  if (achada.detalhe.estado === 'encerrada') return erro(409, JA_ENCERRADA)
  const repo = repositorioDeSuporte(deps.d1, achada.contaId)
  if (await repo.devolverAoAssistente(conversaId, deps.agora)) {
    const ultima = achada.detalhe.mensagens.at(-1)
    if (ultima?.autor === 'cliente') {
      await deps.fila.send({
        tipo: 'suporte.responder',
        contaId: achada.contaId,
        conversaId,
        mensagemId: ultima.id,
      })
    }
  }
  return detalhe(deps, achada.contaId, conversaId)
}

/**
 * POST /api/admin/suporte/<id>/encerrar: o fundador encerra (motivo `fundador_encerrou`). O cliente
 * lê "O Marcio encerrou este atendimento." O encerramento acaba a espera do fundador.
 */
export async function encerrarConversa(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<ConversaDoPainel>> {
  const achada = await daConversa(deps, conversaId)
  if (!achada) return erro(404, NAO_ENCONTRADA)
  const repo = repositorioDeSuporte(deps.d1, achada.contaId)
  if (await repo.encerrar(conversaId, 'fundador_encerrou', deps.agora)) {
    await repo.registrar(conversaId, 'sistema', AVISO_DE_ENCERRAMENTO_PELO_FUNDADOR, deps.agora)
  }
  await repo.marcarLeitura(conversaId, deps.agora)
  return detalhe(deps, achada.contaId, conversaId)
}

/**
 * GET /api/admin/contas/<id>/ficha-de-suporte: a mesma ficha que o atendente de IA recebe, para o
 * painel lateral "Ver a ficha da conta". A conta vem da URL (exceção do painel, como o detalhe da
 * conta).
 */
export async function fichaNoPainel(
  deps: Dependencias,
  contaId: string,
): Promise<Resultado<{ ficha: string }>> {
  if (!contaId || contaId.length > 64) return erro(404, 'Não encontrado.')
  const ficha = await fichaDaConta(deps.d1, contaId as IdConta, deps.agora, null)
  return ok({ ficha: ficha.texto })
}
