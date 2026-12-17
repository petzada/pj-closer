// Tratadores do "Testar meu vendedor" (melhorias do feedback, tema 3, item 4). Cada `route.ts` só
// confere a sessão; os testes chamam direto, com o D1 em memória e o modelo simulado.
//
// - `contaId` sai sempre da sessão (`deps.contaId`); o `vendedorId` do corpo é conferido contra a
//   conta (`daConta`) e a campanha, contra a conta e o vendedor.
// - Só vendedor em vigor (ativo e, no adicional, com a vaga em vigor), como a página: encerrado,
//   ainda sendo criado ou com a vaga vencida é recusado.
// - O teto diário é consumido DEPOIS das conferências e ANTES da IA: pedido recusado pelo teto não
//   gasta IA. As mensagens do usuário gastam `teste_do_vendedor` (30 por dia); a abertura tem teto
//   próprio (`abertura_do_teste`, 30 por dia) e não gasta as mensagens. Se a IA falhar, a unidade
//   volta (`devolver`). O custo da IA vai para a conta pelo modelo medido (`deps.modelo()`).
// - Nada é gravado em conversas, leads, mensagens ou passagens, e nenhum WhatsApp sai.
import { z } from 'zod'
import {
  empresaDoTeste,
  gerarAberturaDoTeste,
  LIMITE_DA_EMPRESA_DE_EXEMPLO,
  responderNoTeste,
  tomDoTeste,
  type EmpresaDeExemplo,
} from '@shared/agente/teste-do-vendedor'
import type { PerfilParaOAgente } from '@shared/contratos/agente'
import {
  AUTORES_DO_TESTE,
  LIMITE_DA_MENSAGEM_DO_TESTE,
  MAXIMO_DE_MENSAGENS_NO_TESTE,
  type RespostaDoTeste,
} from '@shared/contratos/teste-do-vendedor'
import {
  TETO_DE_ABERTURAS_DO_TESTE_POR_DIA,
  TETO_DO_TESTE_DO_VENDEDOR_POR_DIA,
  type ItemDeUsoPorDia,
} from '@shared/contratos/uso'
import { idVendedor, vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'
import { repositorioDeCampanhas, type Campanha } from '@shared/db/repos/campanhas/campanhas'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeUsoPorDia } from '@shared/db/repos/uso-por-dia/uso-por-dia'
import { vendedoresDaConta, type VendedorDaConta } from '@shared/db/repos/adicionais/vigor'
import type { Dependencias } from '../../onboarding/_lib/dependencias'
import { erro, lerCorpo } from '../../onboarding/_lib/http'

/** Tempo máximo de cada chamada à IA, como no envio do motor. */
const TEMPO_DA_IA_MS = 25_000

/** Formato aceito de um id vindo do pedido (o mesmo de `src/lib/vendedor-atual.ts`). */
const FORMATO_DO_ID = /^[A-Za-z0-9_-]{1,64}$/

/** Mensagens do histórico aceitas no corpo; o servidor usa só as últimas do contrato. */
const MAXIMO_DE_MENSAGENS_NO_CORPO = MAXIMO_DE_MENSAGENS_NO_TESTE * 3
/** As falas do vendedor vieram do servidor; o teto só barra o corpo absurdo. */
const LIMITE_DA_FALA_DO_VENDEDOR = 2_000

export const ERRO_DO_VENDEDOR = 'Não encontramos esse vendedor. Recarregue a página.'
export const ERRO_DA_CAMPANHA = 'Não encontramos essa campanha. Escolha outra.'
export const ERRO_DO_PERFIL =
  'Termine e revise o perfil do vendedor antes de testar: é dele que saem as respostas.'
export const ERRO_DO_TETO = `Você já mandou as ${TETO_DO_TESTE_DO_VENDEDOR_POR_DIA} mensagens de teste de hoje. Amanhã tem mais.`
export const ERRO_DO_TETO_DAS_ABERTURAS = `Você já começou ${TETO_DE_ABERTURAS_DO_TESTE_POR_DIA} testes hoje. Continue um teste aberto ou volte amanhã.`
export const ERRO_DA_IA = 'O vendedor não conseguiu responder agora. Tente de novo em instantes.'

/** GET: o que a tela precisa antes de começar. */
export interface SituacaoDoTeste {
  vendedor: { id: IdVendedor; nome: string }
  /** O perfil revisado existe: sem ele, o teste não começa. */
  perfilPronto: boolean
  restantesHoje: number
  tetoPorDia: number
}

/** POST da abertura: a abordagem que o vendedor mandaria à empresa de exemplo. */
export interface AberturaDoTeste {
  texto: string
  /** A empresa usada (a escolhida ou a de exemplo): vai de volta em cada pedido do teste. */
  empresa: EmpresaDeExemplo
  restantesHoje: number
}

const textoDaEmpresa = z
  .string({ error: 'Escreva em texto.' })
  .max(LIMITE_DA_EMPRESA_DE_EXEMPLO, 'Use um texto mais curto.')
const esquemaDaEmpresa = z
  .object({ nome: textoDaEmpresa, nicho: textoDaEmpresa, cidade: textoDaEmpresa })
  .partial()
  .strict()

const esquemaDoVendedorECampanha = {
  vendedorId: z.string({ error: ERRO_DO_VENDEDOR }).regex(FORMATO_DO_ID, ERRO_DO_VENDEDOR),
  campanhaId: z.string({ error: ERRO_DA_CAMPANHA }).max(64, ERRO_DA_CAMPANHA).nullable(),
  empresa: esquemaDaEmpresa.nullable().optional(),
}

const esquemaDaAbertura = z.object(esquemaDoVendedorECampanha).strict()

// Só os dois papéis do contrato: qualquer outro autor (sistema, pessoa responsável) é recusado.
const esquemaDaMensagem = z
  .object({
    autor: z.enum(AUTORES_DO_TESTE, { error: 'Recarregue a página e comece o teste de novo.' }),
    texto: z.string({ error: 'Escreva em texto.' }).max(LIMITE_DA_FALA_DO_VENDEDOR),
  })
  .strict()
  .refine((m) => m.autor !== 'lead' || m.texto.length <= LIMITE_DA_MENSAGEM_DO_TESTE, {
    message: `Cada mensagem pode ter até ${LIMITE_DA_MENSAGEM_DO_TESTE} caracteres.`,
  })

const esquemaDoPedido = z
  .object({
    ...esquemaDoVendedorECampanha,
    historico: z
      .array(esquemaDaMensagem, { error: 'Recarregue a página e comece o teste de novo.' })
      .max(MAXIMO_DE_MENSAGENS_NO_CORPO, 'A conversa de teste ficou longa demais. Recomece.'),
    texto: z
      .string({ error: 'Escreva a mensagem.' })
      .trim()
      .min(1, 'Escreva a mensagem.')
      .max(
        LIMITE_DA_MENSAGEM_DO_TESTE,
        `A mensagem pode ter até ${LIMITE_DA_MENSAGEM_DO_TESTE} caracteres.`,
      ),
  })
  .strict()

/**
 * O vendedor da conta da sessão com este id, em vigor (ativo, não apagado e, no adicional, com a
 * vaga em vigor), ou `null`.
 */
async function vendedorDaConta(deps: Dependencias, id: string): Promise<VendedorDaConta | null> {
  if (!FORMATO_DO_ID.test(id)) return null
  const procurado = idVendedor(id)
  const vendedor = (await vendedoresDaConta(deps.d1, deps.contaId)).find((v) => v.id === procurado)
  return vendedor?.emVigor ? vendedor : null
}

type Preparo =
  | { ok: false; resposta: Response }
  | {
      ok: true
      perfil: PerfilParaOAgente
      campanha: Campanha | null
      estilos: string[] | null
    }

/** Confere vendedor, campanha e perfil. Nada aqui gasta o teto nem a IA. */
async function preparar(
  deps: Dependencias,
  vendedorId: string,
  campanhaId: string | null,
): Promise<Preparo> {
  const vendedor = await vendedorDaConta(deps, vendedorId)
  if (!vendedor) return { ok: false, resposta: erro(404, ERRO_DO_VENDEDOR) }
  let campanha: Campanha | null = null
  if (campanhaId) {
    campanha = await repositorioDeCampanhas(deps.d1, deps.contaId).obter(campanhaId)
    if (!campanha || campanha.vendedorId !== vendedor.id)
      return { ok: false, resposta: erro(404, ERRO_DA_CAMPANHA) }
  }
  const repoDoPerfil = repositorioDePerfil(deps.d1, deps.contaId, vendedor.id)
  const perfil = await repoDoPerfil.paraOAgente()
  if (!perfil) return { ok: false, resposta: erro(409, ERRO_DO_PERFIL) }
  const gravado = await repoDoPerfil.obter()
  return { ok: true, perfil, campanha, estilos: gravado?.estilos ?? null }
}

/** Gasta uma unidade do teto do dia do item; `null` se o teto já foi atingido. */
async function consumirDoTeto(deps: Dependencias, item: ItemDeUsoPorDia): Promise<number | null> {
  const consumo = await repositorioDeUsoPorDia(deps.d1, deps.contaId).consumir(item, deps.agora)
  return consumo.permitido ? consumo.restantes : null
}

/** A IA falhou: a unidade gasta volta para o teto do dia. */
async function devolverAoTeto(deps: Dependencias, item: ItemDeUsoPorDia): Promise<void> {
  await repositorioDeUsoPorDia(deps.d1, deps.contaId).devolver(item, deps.agora)
}

function respostaDoTeto(mensagem: string, restantesHoje: number): Response {
  return Response.json({ erro: mensagem, restantesHoje }, { status: 429 })
}

function falhaDaIa(motivo: unknown, contexto: Record<string, unknown>): Response {
  console.error('teste do vendedor: a IA falhou', {
    evento: 'teste_do_vendedor_ia_falhou',
    ...contexto,
    erro: motivo instanceof Error ? motivo.message : String(motivo),
  })
  return erro(503, ERRO_DA_IA)
}

/** GET /api/teste-do-vendedor?vendedor=<id>: o vendedor em teste e quantas mensagens restam hoje. */
export async function lerSituacao(deps: Dependencias): Promise<Response> {
  const id = deps.vendedorId ?? vendedorPrincipalDa(deps.contaId)
  const vendedor = await vendedorDaConta(deps, id)
  if (!vendedor) return erro(404, ERRO_DO_VENDEDOR)
  const perfil = await repositorioDePerfil(deps.d1, deps.contaId, vendedor.id).paraOAgente()
  const restantesHoje = await repositorioDeUsoPorDia(deps.d1, deps.contaId).restantes(
    'teste_do_vendedor',
    deps.agora,
  )
  return Response.json({
    vendedor: { id: vendedor.id, nome: vendedor.nome },
    perfilPronto: perfil !== null,
    restantesHoje,
    tetoPorDia: TETO_DO_TESTE_DO_VENDEDOR_POR_DIA,
  } satisfies SituacaoDoTeste)
}

/**
 * POST /api/teste-do-vendedor/abertura: a primeira mensagem do teste. Gasta uma abertura do teto
 * próprio (`abertura_do_teste`), não as mensagens do usuário; `restantesHoje` é o das mensagens.
 */
export async function gerarAbertura(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaAbertura)
  if (!corpo.ok) return corpo.resposta
  const preparo = await preparar(deps, corpo.dados.vendedorId, corpo.dados.campanhaId)
  if (!preparo.ok) return preparo.resposta
  const uso = repositorioDeUsoPorDia(deps.d1, deps.contaId)
  const restantesHoje = await uso.restantes('teste_do_vendedor', deps.agora)
  if ((await consumirDoTeto(deps, 'abertura_do_teste')) === null)
    return respostaDoTeto(ERRO_DO_TETO_DAS_ABERTURAS, restantesHoje)

  const empresa = empresaDoTeste(corpo.dados.empresa, preparo.campanha)
  try {
    const texto = await gerarAberturaDoTeste(deps.modelo(), {
      perfil: preparo.perfil,
      empresa,
      tom: tomDoTeste(preparo.campanha, preparo.estilos),
      agora: deps.agora,
      sinal: AbortSignal.timeout(TEMPO_DA_IA_MS),
    })
    return Response.json({ texto, empresa, restantesHoje } satisfies AberturaDoTeste)
  } catch (motivo) {
    await devolverAoTeto(deps, 'abertura_do_teste')
    return falhaDaIa(motivo, { contaId: deps.contaId, etapa: 'abertura' })
  }
}

/** POST /api/teste-do-vendedor: o que o vendedor faria com a mensagem do usuário (no papel do lead). */
export async function responderTeste(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoPedido)
  if (!corpo.ok) return corpo.resposta
  const preparo = await preparar(deps, corpo.dados.vendedorId, corpo.dados.campanhaId)
  if (!preparo.ok) return preparo.resposta
  const restantesHoje = await consumirDoTeto(deps, 'teste_do_vendedor')
  if (restantesHoje === null) return respostaDoTeto(ERRO_DO_TETO, 0)

  try {
    const resposta = await responderNoTeste(deps.modelo(), {
      perfil: preparo.perfil,
      empresa: empresaDoTeste(corpo.dados.empresa, preparo.campanha),
      tom: tomDoTeste(preparo.campanha, preparo.estilos),
      historico: corpo.dados.historico,
      texto: corpo.dados.texto,
      agora: deps.agora,
      sinal: AbortSignal.timeout(TEMPO_DA_IA_MS),
    })
    return Response.json({ resposta, restantesHoje } satisfies RespostaDoTeste)
  } catch (motivo) {
    await devolverAoTeto(deps, 'teste_do_vendedor')
    return falhaDaIa(motivo, { contaId: deps.contaId, etapa: 'resposta' })
  }
}
