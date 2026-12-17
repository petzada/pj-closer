// O que as rotas de `/api/suporte` fazem, sem saber de sessão nem de HTTP: cada função recebe as
// dependências (banco da conta, fila do motor, relógio) e a entrada crua, valida com zod e devolve
// o status e o corpo. As rotas só ligam isto à sessão (`rota.ts`); a conta sai sempre da sessão.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import { TAMANHO_MAXIMO_NO_SUPORTE } from '@shared/contratos/suporte'
import {
  LimiteDoSuporte,
  repositorioDeSuporte,
  type ConversaDeSuporteNoChat,
} from '@shared/db/repos/suporte/suporte'
import { noHorarioComercial } from '@shared/suporte/lembretes'
import { WHATSAPP_DE_SUPORTE } from '@/content/legal/empresa'

export interface Dependencias {
  d1: D1Database
  contaId: IdConta
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
  agora: number
}

export interface Resultado<T> {
  status: number
  corpo: T | { erro: string }
}

/**
 * A conversa como o chat recebe. Além de `ConversaDeSuporteNaTela`:
 * - `caso`: código do caso aberto para o fundador, só enquanto ele está aberto (`com_fundador`);
 *   senão, `null`;
 * - `pessoaCuidando`: o fundador cuida da conversa (caso aberto, `com_fundador`, ou ele no comando
 *   pelo painel). A tela troca a promessa ("uma pessoa responde em até 4 horas úteis") e mostra o
 *   botão do WhatsApp;
 * - `linkDoWhatsapp`: o WhatsApp de suporte com o resumo do caso já escrito na mensagem, quando há
 *   uma pessoa cuidando ou quando a conversa acabou com a saída para o humano; senão, `null`;
 * - `noHorarioComercial`: agora é horário comercial do suporte (segunda a sexta, 9h às 18h de
 *   Brasília). Fora dele, a tela diz que a resposta vem no próximo dia útil.
 */
export interface ConversaNoChat extends Omit<ConversaDeSuporteNoChat, 'casoAbertoEm'> {
  linkDoWhatsapp: string | null
  noHorarioComercial: boolean
}

export interface RespostaDoSuporte {
  conversa: ConversaNoChat | null
}

/** Mensagem do cliente com pelo menos isto de texto diz do que se trata (não é um "ok, obrigado"). */
const MENSAGEM_QUE_DIZ_O_ASSUNTO = 16

/**
 * A mensagem do cliente que diz do que se trata, nas palavras dele (nunca o resumo interno da IA,
 * que pode ter notas como "cliente insatisfeito"): com caso aberto, a última dele antes de o caso
 * abrir (a que o abriu); sem caso, a mais recente com mais de 15 caracteres; na falta, a última.
 */
function assuntoDoCliente(
  conversa: Pick<ConversaDeSuporteNoChat, 'casoAbertoEm' | 'mensagens'>,
): string | undefined {
  const doCliente = conversa.mensagens
    .filter((m) => m.autor === 'cliente')
    .map((m) => ({ criadoEm: m.criadoEm, texto: m.texto.replace(/\s+/g, ' ').trim() }))
  const { casoAbertoEm } = conversa
  const doCaso =
    casoAbertoEm === null ? undefined : doCliente.filter((m) => m.criadoEm <= casoAbertoEm).at(-1)
  return (
    doCaso ??
    doCliente.filter((m) => m.texto.length >= MENSAGEM_QUE_DIZ_O_ASSUNTO).at(-1) ??
    doCliente.at(-1)
  )?.texto
}

/**
 * Link do WhatsApp de suporte com a mensagem pronta: de onde o cliente vem, o código do caso e a
 * mensagem do cliente que diz do que se trata (`assuntoDoCliente`), cortada em 300 caracteres.
 */
export function linkDoWhatsappDoCaso(
  conversa: Pick<ConversaDeSuporteNoChat, 'caso' | 'casoAbertoEm' | 'mensagens'>,
) {
  const assunto = assuntoDoCliente(conversa)
  const resumo = assunto && assunto.length > 300 ? `${assunto.slice(0, 297)}...` : assunto
  const texto = [
    `Oi, Marcio! Vim do chat de suporte do PJ Closer${conversa.caso ? ` (caso ${conversa.caso})` : ''}.`,
    ...(resumo ? [`Sobre: ${resumo}`] : []),
  ].join('\n')
  return `https://wa.me/${WHATSAPP_DE_SUPORTE.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}`
}

function noChat(conversa: ConversaDeSuporteNoChat | null, agora: number): ConversaNoChat | null {
  if (!conversa) return null
  const comSaida = conversa.estado === 'encerrada' && conversa.pedeAvaliacao
  const naTela: ConversaNoChat & { casoAbertoEm?: number | null } = {
    ...conversa,
    linkDoWhatsapp: conversa.pessoaCuidando || comSaida ? linkDoWhatsappDoCaso(conversa) : null,
    noHorarioComercial: noHorarioComercial(agora),
  }
  // Só serve para escolher a mensagem do WhatsApp; não vai à tela.
  delete naTela.casoAbertoEm
  return naTela
}

const ok = <T>(corpo: T): Resultado<T> => ({ status: 200, corpo })
const erro = (status: number, mensagem: string): Resultado<never> => ({
  status,
  corpo: { erro: mensagem },
})

/** Caminho da tela, sem parâmetros nem âncora, só se for um caminho do próprio site. */
function caminhoDaTela(pagina: unknown): string | null {
  if (typeof pagina !== 'string' || !pagina.startsWith('/') || pagina.startsWith('//')) return null
  return pagina.split(/[?#]/)[0].slice(0, 200)
}

export async function lerSuporte(deps: Dependencias): Promise<Resultado<RespostaDoSuporte>> {
  return ok({
    conversa: noChat(await repositorioDeSuporte(deps.d1, deps.contaId).naTela(), deps.agora),
  })
}

const EntradaDaMensagem = z.object({
  texto: z
    .string()
    .trim()
    .min(1, 'Escreva sua mensagem.')
    .max(TAMANHO_MAXIMO_NO_SUPORTE, `Use até ${TAMANHO_MAXIMO_NO_SUPORTE} caracteres.`),
  pagina: z.unknown().optional(),
})

export async function enviarAoSuporte(
  deps: Dependencias,
  corpo: unknown,
): Promise<Resultado<RespostaDoSuporte>> {
  const entrada = EntradaDaMensagem.safeParse(corpo)
  if (!entrada.success) return erro(400, entrada.error.issues[0]?.message ?? 'Mensagem inválida.')
  const repo = repositorioDeSuporte(deps.d1, deps.contaId)
  let gravada
  try {
    gravada = await repo.registrarDoCliente(
      { texto: entrada.data.texto, pagina: caminhoDaTela(entrada.data.pagina) },
      deps.agora,
    )
  } catch (falha) {
    if (falha instanceof LimiteDoSuporte) return erro(429, falha.message)
    throw falha
  }
  await deps.fila.send({
    tipo: 'suporte.responder',
    contaId: deps.contaId,
    conversaId: gravada.conversa.id,
    mensagemId: gravada.mensagem.id,
  })
  return ok({ conversa: noChat(await repo.naTela(), deps.agora) })
}

const EntradaDoEncerramento = z.object({
  motivo: z.enum(['cliente', 'pediu_humano']),
})

/** O cliente encerra o chat (botão "Encerrar") ou pede uma pessoa (botão "Falar com uma pessoa"). */
export async function encerrarSuporte(
  deps: Dependencias,
  corpo: unknown,
): Promise<Resultado<RespostaDoSuporte>> {
  const entrada = EntradaDoEncerramento.safeParse(corpo)
  if (!entrada.success) return erro(400, 'Pedido inválido.')
  const repo = repositorioDeSuporte(deps.d1, deps.contaId)
  const aberta = await repo.aberta()
  if (aberta) await repo.encerrar(aberta.id, entrada.data.motivo, deps.agora)
  return ok({ conversa: noChat(await repo.naTela(), deps.agora) })
}

const EntradaDaAvaliacao = z.object({
  conversaId: z.string().min(1).max(64),
  nota: z.number().int().min(1).max(5),
  resolvido: z.boolean().nullable().optional(),
  comentario: z.string().max(1000).nullable().optional(),
})

export async function avaliarSuporte(
  deps: Dependencias,
  corpo: unknown,
): Promise<Resultado<RespostaDoSuporte>> {
  const entrada = EntradaDaAvaliacao.safeParse(corpo)
  if (!entrada.success) return erro(400, 'Escolha uma nota de 1 a 5.')
  const repo = repositorioDeSuporte(deps.d1, deps.contaId)
  const avaliou = await repo.avaliar(
    entrada.data.conversaId,
    {
      nota: entrada.data.nota,
      resolvido: entrada.data.resolvido ?? null,
      comentario: entrada.data.comentario ?? null,
    },
    deps.agora,
  )
  if (!avaliou) return erro(409, 'Esse atendimento já foi avaliado ou ainda está aberto.')
  return ok({ conversa: noChat(await repo.naTela(), deps.agora) })
}
