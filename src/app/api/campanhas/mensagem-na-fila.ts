// "Ver mensagem" de uma empresa que espera na fila (melhorias do feedback, tema 9, item 4). As
// rotas ficam em `[id]/leads/[leadId]/mensagem/route.ts` e só ligam a sessão; os testes chamam
// estas funções direto, com o D1 em memória e o modelo simulado.
//
// - `contaId` sai sempre da sessão; a campanha e a empresa da URL são conferidas contra a conta
//   (`repositorioDaMensagemNaFila`, pela camada de dados com dono).
// - Prévia: com texto salvo, devolve o salvo sem IA e sem gastar o teto. Mensagem própria da
//   campanha que sai sem IA para esta empresa também não gasta. Senão, gasta uma prévia do teto do
//   dia (`uso_por_dia`, `previa_de_mensagem`) DEPOIS das conferências e ANTES da IA, e gera pela
//   mesma função do envio (`gerarAbordagem`); se a IA falhar, a prévia é devolvida. A prévia gerada
//   não é gravada: o envio gera de novo na hora, a não ser que o usuário salve um texto.
// - Salvar: o texto passa pela mesma preparação do envio com os dados desta empresa
//   (`problemaDoTextoParaAEmpresa`); o que não sairia (variável sem valor, longo demais depois de
//   preenchido) é recusado com 422 em `campos.texto`.
// - Salvar e apagar: só em item que ainda espera a primeira mensagem, em campanha não arquivada.
//   Item que o motor já tomou, já enviado ou cancelado: 409 com `codigo: 'item_indisponivel'`; falta
//   de perfil revisado: 409 com `codigo: 'perfil_por_revisar'`.
import { z } from 'zod'
import {
  abordagemSemIA,
  gerarAbordagem,
  leadParaOAgente,
  problemaDoTextoParaAEmpresa,
  problemasDoTextoNaFila,
} from '@shared/agente/abordagem-da-fila'
import {
  LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA,
  type CodigoDoConflitoDaMensagemNaFila,
  type PreviaDaMensagemNaFila,
} from '@shared/contratos/campanha'
import type { IdConta } from '@shared/contratos/conta'
import type { ModeloDeIA } from '@shared/contratos/ia'
import { TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA } from '@shared/contratos/uso'
import {
  aceitaTextoDoUsuario,
  repositorioDaMensagemNaFila,
  type AbordagemNaFila,
} from '@shared/db/repos/campanhas/mensagem-na-fila'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeUsoPorDia } from '@shared/db/repos/uso-por-dia/uso-por-dia'
import type { D1Database } from '@cloudflare/workers-types'
import { erro, erroComCodigo, lerCorpo } from '../onboarding/_lib/http'

/** Tempo máximo da chamada à IA, como no envio do motor. */
const TEMPO_DA_IA_MS = 25_000

/** Formato aceito de um id vindo da URL. */
const FORMATO_DO_ID = /^[A-Za-z0-9_-]{1,64}$/

export const ERRO_DA_EMPRESA = 'Não encontramos essa empresa na fila desta campanha.'
export const ERRO_JA_SAIU =
  'Esta empresa não espera mais a primeira mensagem: ela já saiu ou foi tirada da fila.'
export const ERRO_DO_PERFIL =
  'Termine e revise o perfil do vendedor antes: é dele que sai a mensagem.'
export const ERRO_DO_TETO = `Você já viu as ${TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA} prévias de hoje. Amanhã tem mais; a mensagem sai normalmente na vez dela.`
export const ERRO_DA_IA = 'Não conseguimos escrever a mensagem agora. Tente de novo em instantes.'

/** No lugar do modelo quando a abordagem sai sem IA (`abordagemSemIA`): nunca é chamado. */
const SEM_MODELO: ModeloDeIA = {
  id: 'haiku',
  gerar: () => Promise.reject(new Error('A prévia sem IA tentou chamar o modelo.')),
}

function conflito(codigo: CodigoDoConflitoDaMensagemNaFila, mensagem: string): Response {
  return erroComCodigo(409, codigo, mensagem)
}

export interface DependenciasDaMensagemNaFila {
  d1: D1Database
  /** Sempre da sessão, nunca do pedido. */
  contaId: IdConta
  agora: number
  /** Modelo de IA com o uso gravado na conta. Lança erro se a chave não estiver configurada. */
  modelo(): ModeloDeIA
}

/** Resposta do DELETE: o item voltou ao automático. */
export interface MensagemNaFilaAutomatica {
  itemId: string
  editado: false
  salvoEm: null
}

const esquemaDoTexto = z
  .object({
    texto: z
      .string({ error: 'Escreva a mensagem.' })
      .trim()
      .min(1, 'Escreva a mensagem.')
      .max(
        LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA,
        `Use no máximo ${LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA} caracteres.`,
      )
      .superRefine((texto, contexto) => {
        const [problema] = problemasDoTextoNaFila(texto)
        if (problema) contexto.addIssue({ code: 'custom', message: problema })
      }),
  })
  .strict()

type Busca = { ok: false; resposta: Response } | { ok: true; abordagem: AbordagemNaFila }

/** O item da empresa na campanha, da conta da sessão, ainda à espera da primeira mensagem. */
async function abordagemPendente(
  deps: DependenciasDaMensagemNaFila,
  campanhaId: string,
  leadId: string,
): Promise<Busca> {
  if (!FORMATO_DO_ID.test(campanhaId) || !FORMATO_DO_ID.test(leadId))
    return { ok: false, resposta: erro(404, ERRO_DA_EMPRESA) }
  const abordagem = await repositorioDaMensagemNaFila(deps.d1, deps.contaId).abordagem(
    campanhaId,
    leadId,
  )
  if (!abordagem) return { ok: false, resposta: erro(404, ERRO_DA_EMPRESA) }
  if (!aceitaTextoDoUsuario(abordagem))
    return { ok: false, resposta: conflito('item_indisponivel', ERRO_JA_SAIU) }
  return { ok: true, abordagem }
}

/** POST /api/campanhas/[id]/leads/[leadId]/mensagem: a mensagem que sai na vez desta empresa. */
export async function verMensagem(
  deps: DependenciasDaMensagemNaFila,
  campanhaId: string,
  leadId: string,
): Promise<Response> {
  const busca = await abordagemPendente(deps, campanhaId, leadId)
  if (!busca.ok) return busca.resposta
  const { item, campanha, lead } = busca.abordagem
  const uso = repositorioDeUsoPorDia(deps.d1, deps.contaId)

  // Texto salvo: é o que sai. Nada de IA nem de teto.
  if (item.textoDoUsuario) {
    return Response.json({
      itemId: item.id,
      texto: item.textoDoUsuario,
      editado: true,
      salvoEm: item.textoDoUsuarioSalvoEm,
      previasRestantesHoje: await uso.restantes('previa_de_mensagem', deps.agora),
    } satisfies PreviaDaMensagemNaFila)
  }

  // O perfil do vendedor da campanha, como o motor lê na hora do envio.
  const perfil = await repositorioDePerfil(deps.d1, deps.contaId, campanha.vendedorId).paraOAgente()
  if (!perfil) return conflito('perfil_por_revisar', ERRO_DO_PERFIL)

  const leadDoAgente = leadParaOAgente(lead)
  // Mensagem própria que sai sem IA para esta empresa: nada a gastar.
  const semIA = abordagemSemIA(campanha.abordagemPropria, leadDoAgente, deps.agora)
  let restantes: number
  if (semIA) restantes = await uso.restantes('previa_de_mensagem', deps.agora)
  else {
    const consumo = await uso.consumir('previa_de_mensagem', deps.agora)
    if (!consumo.permitido) {
      return Response.json({ erro: ERRO_DO_TETO, restantesHoje: 0 }, { status: 429 })
    }
    restantes = consumo.restantes
  }

  try {
    // Sem IA, o modelo nem é montado (a chave pode faltar): só as variáveis e a abertura mudam.
    const modelo: ModeloDeIA = semIA ? SEM_MODELO : deps.modelo()
    const texto = await gerarAbordagem(modelo, {
      perfil,
      lead: leadDoAgente,
      estilo: campanha.estilo,
      abordagemPropria: campanha.abordagemPropria,
      agora: deps.agora,
      sinal: AbortSignal.timeout(TEMPO_DA_IA_MS),
    })
    return Response.json({
      itemId: item.id,
      texto,
      editado: false,
      salvoEm: null,
      previasRestantesHoje: restantes,
    } satisfies PreviaDaMensagemNaFila)
  } catch (motivo) {
    // A prévia não saiu: a unidade volta para o teto do dia.
    if (!semIA) await uso.devolver('previa_de_mensagem', deps.agora)
    console.error('mensagem na fila: a IA falhou', {
      evento: 'previa_da_mensagem_ia_falhou',
      contaId: deps.contaId,
      itemId: item.id,
      erro: motivo instanceof Error ? motivo.message : String(motivo),
    })
    return erro(503, ERRO_DA_IA)
  }
}

/** PUT /api/campanhas/[id]/leads/[leadId]/mensagem: salva o texto do usuário no item. */
export async function salvarMensagem(
  requisicao: Request,
  deps: DependenciasDaMensagemNaFila,
  campanhaId: string,
  leadId: string,
): Promise<Response> {
  const busca = await abordagemPendente(deps, campanhaId, leadId)
  if (!busca.ok) return busca.resposta
  const corpo = await lerCorpo(requisicao, esquemaDoTexto)
  if (!corpo.ok) return corpo.resposta
  // A mesma preparação do envio, com os dados desta empresa: o que não sairia não é salvo.
  const problema = problemaDoTextoParaAEmpresa(
    corpo.dados.texto,
    leadParaOAgente(busca.abordagem.lead),
    deps.agora,
  )
  if (problema) return erro(422, problema, { texto: problema })

  const salvo = await repositorioDaMensagemNaFila(deps.d1, deps.contaId).salvarTexto(
    busca.abordagem.item.id,
    corpo.dados.texto,
    deps.agora,
  )
  // O motor tomou o item (ou ele saiu da fila) entre a conferência e a gravação.
  if (!salvo) return conflito('item_indisponivel', ERRO_JA_SAIU)
  return Response.json({
    itemId: salvo.id,
    texto: corpo.dados.texto,
    editado: true,
    salvoEm: salvo.textoDoUsuarioSalvoEm,
    previasRestantesHoje: await repositorioDeUsoPorDia(deps.d1, deps.contaId).restantes(
      'previa_de_mensagem',
      deps.agora,
    ),
  } satisfies PreviaDaMensagemNaFila)
}

/** DELETE /api/campanhas/[id]/leads/[leadId]/mensagem: apaga o texto salvo (volta ao automático). */
export async function apagarMensagem(
  deps: DependenciasDaMensagemNaFila,
  campanhaId: string,
  leadId: string,
): Promise<Response> {
  const busca = await abordagemPendente(deps, campanhaId, leadId)
  if (!busca.ok) return busca.resposta
  const salvo = await repositorioDaMensagemNaFila(deps.d1, deps.contaId).salvarTexto(
    busca.abordagem.item.id,
    null,
    deps.agora,
  )
  if (!salvo) return conflito('item_indisponivel', ERRO_JA_SAIU)
  return Response.json({
    itemId: salvo.id,
    editado: false,
    salvoEm: null,
  } satisfies MensagemNaFilaAutomatica)
}
