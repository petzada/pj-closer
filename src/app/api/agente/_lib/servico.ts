// Tratadores das rotas da tela "Agente" (E5): perguntas de qualificação (RF27), temas proibidos
// (RF28) e a aprovação das 20 primeiras conversas (RF29). A base aprovada usa a rota do ensino da
// Conta (`/api/conta/ensino`). Cada `route.ts` só confere a sessão (`comGestor`) e monta as
// dependências (`dependenciasDoAgente`); os testes chamam direto.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import {
  codigoDaAprovacao,
  origemDaAprovacao,
  problemaDaEdicao,
  type TipoDaAprovacao,
} from '@shared/agente/aprovacao'
import {
  limparPerguntasDeQualificacao,
  problemasDasPerguntasDeQualificacao,
} from '@shared/agente/qualificacao'
import { limparTemasProibidos, problemasDosTemasProibidos } from '@shared/agente/temas-proibidos'
import type { PerguntaDeQualificacao } from '@shared/contratos/agentes'
import type { IdConta } from '@shared/contratos/conta'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import type { IdUsuarioDaConta } from '@shared/contratos/usuarios-da-conta'
import type { IdVendedor } from '@shared/contratos/vendedor'
import {
  CONVERSAS_DA_APROVACAO_INICIAL,
  repositorioDeAprovacao,
  type DecisaoDaAprovacao,
  type SituacaoDaAprovacao,
} from '@shared/db/repos/aprovacao/aprovacao'
import { nomeDaEmpresa, repositorioDePassagens } from '@shared/db/repos/passagens/passagens'
import { repositorioDaConfiguracaoDoAgente } from '@shared/db/repos/perfil/configuracao-do-agente'
import { erro, lerCorpo } from '../../onboarding/_lib/http'

export interface DependenciasDoAgente {
  d1: D1Database
  contaId: IdConta
  /** O vendedor (agente) da tela, já conferido contra a conta da sessão. */
  vendedorId: IdVendedor
  /** Quem decide (`usuarios_da_conta.id`), sempre da sessão. */
  usuarioId: IdUsuarioDaConta
  agora: number
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
}

const texto = z.string({ error: 'Escreva em texto.' }).max(2_000, 'Texto longo demais.')

// ---------------------------------------------------------------------------------------------
// Perguntas de qualificação e temas proibidos
// ---------------------------------------------------------------------------------------------

const esquemaDasPerguntas = z.object(
  {
    perguntas: z
      .array(z.object({ pergunta: texto, corte: texto.nullable().optional() }), {
        error: 'Recarregue a página e tente de novo.',
      })
      .max(20, 'Perguntas demais.'),
  },
  { error: 'Recarregue a página e tente de novo.' },
)

/** PUT /api/agente/perguntas: troca a lista inteira (de 3 a 4, ao menos um critério de corte). */
export async function salvarPerguntas(
  requisicao: Request,
  deps: DependenciasDoAgente,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDasPerguntas)
  if (!corpo.ok) return corpo.resposta
  const perguntas: PerguntaDeQualificacao[] = corpo.dados.perguntas.map((p) => ({
    pergunta: p.pergunta.replace(/\s+/g, ' ').trim(),
    corte: p.corte?.replace(/\s+/g, ' ').trim() || null,
  }))
  const [problema] = problemasDasPerguntasDeQualificacao(perguntas)
  if (problema) return erro(422, problema)
  const limpas = limparPerguntasDeQualificacao(perguntas)
  const repo = repositorioDaConfiguracaoDoAgente(deps.d1, deps.contaId, deps.vendedorId)
  if (!(await repo.salvarPerguntas(limpas, deps.agora)))
    return erro(404, 'Este agente não existe mais. Atualize a página.')
  return Response.json({ perguntas: limpas })
}

const esquemaDosTemas = z.object(
  { temas: z.array(texto).max(50, 'Temas demais.') },
  { error: 'Recarregue a página e tente de novo.' },
)

/** PUT /api/agente/temas: troca a lista inteira de temas proibidos (até 10). */
export async function salvarTemas(
  requisicao: Request,
  deps: DependenciasDoAgente,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDosTemas)
  if (!corpo.ok) return corpo.resposta
  const temas = corpo.dados.temas.map((t) => t.replace(/\s+/g, ' ').trim())
  const [problema] = problemasDosTemasProibidos(temas)
  if (problema) return erro(422, problema)
  const limpos = limparTemasProibidos(temas)
  const repo = repositorioDaConfiguracaoDoAgente(deps.d1, deps.contaId, deps.vendedorId)
  if (!(await repo.salvarTemas(limpos, deps.agora)))
    return erro(404, 'Este agente não existe mais. Atualize a página.')
  return Response.json({ temas: limpos })
}

// ---------------------------------------------------------------------------------------------
// Aprovação das 20 primeiras
// ---------------------------------------------------------------------------------------------

/** Uma resposta esperando o gestor, como a tela mostra. */
export interface PendenteNaTela {
  id: string
  codigo: string
  empresa: string
  mensagemDoLead: string | null
  proposta: string
  tipo: TipoDaAprovacao
  criadoEm: number
}

export interface AprovacaoNaTela extends SituacaoDaAprovacao {
  limite: number
  pendentes: PendenteNaTela[]
}

/** O que a aba "Aprovação" mostra do agente. Também usado pela página no servidor. */
export async function aprovacaoNaTela(deps: {
  d1: D1Database
  contaId: IdConta
  vendedorId: IdVendedor
}): Promise<AprovacaoNaTela> {
  const repo = repositorioDeAprovacao(deps.d1, deps.contaId)
  const passagens = repositorioDePassagens(deps.d1, deps.contaId)
  const [situacao, pendentes] = await Promise.all([
    repo.situacao(deps.vendedorId),
    repo.pendentes(deps.vendedorId),
  ])
  const naTela = await Promise.all(
    pendentes.map(async (p): Promise<PendenteNaTela> => {
      const dados = await passagens.conversaELead(p.conversaId)
      return {
        id: p.id,
        codigo: codigoDaAprovacao(p.id),
        empresa: nomeDaEmpresa(dados?.conversa ?? null, dados?.lead ?? null),
        mensagemDoLead: await passagens.ultimaMensagemDoLead(p.conversaId),
        proposta: p.textoProposto,
        tipo: origemDaAprovacao(p.id)?.tipo ?? 'resposta',
        criadoEm: p.criadoEm,
      }
    }),
  )
  return { ...situacao, limite: CONVERSAS_DA_APROVACAO_INICIAL, pendentes: naTela }
}

/** GET /api/agente/aprovacao */
export async function lerAprovacao(deps: DependenciasDoAgente): Promise<Response> {
  return Response.json(await aprovacaoNaTela(deps))
}

const esquemaDaDecisao = z.discriminatedUnion(
  'decisao',
  [
    z.object({ decisao: z.literal('aprovada') }),
    z.object({ decisao: z.literal('recusada') }),
    z.object({ decisao: z.literal('editada'), texto: texto }),
  ],
  { error: 'Recarregue a página e tente de novo.' },
)

/**
 * O id da proposta como veio na rota. Ele tem ":" (`aprovar:<mensagem>`), que a tela codifica na
 * URL; se o parâmetro chegar ainda codificado, decodifica. Sequência inválida: fica como veio (e a
 * busca não acha nada).
 */
export function idDaRota(parametro: string): string {
  if (!parametro.includes('%')) return parametro
  try {
    return decodeURIComponent(parametro)
  } catch {
    return parametro
  }
}

export const JA_DECIDIDA = 'Esta resposta já foi decidida ou não vale mais. Atualize a página.'

/**
 * POST /api/agente/aprovacao/<id>: aprovar, editar ou descartar. A decisão é gravada aqui e o
 * motor envia ao lead pelo evento `aprovacao.respondida` (o mesmo caminho do WhatsApp).
 */
export async function decidirAprovacao(
  requisicao: Request,
  deps: DependenciasDoAgente,
  aprovacaoId: string,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaDecisao)
  if (!corpo.ok) return corpo.resposta
  let decisao: DecisaoDaAprovacao
  if (corpo.dados.decisao === 'editada') {
    const problema = problemaDaEdicao(corpo.dados.texto)
    if (problema) return erro(422, problema, { texto: problema })
    decisao = { estado: 'editada', textoFinal: corpo.dados.texto.trim() }
  } else decisao = { estado: corpo.dados.decisao }

  const repo = repositorioDeAprovacao(deps.d1, deps.contaId)
  const proposta = await repo.obter(aprovacaoId)
  if (!proposta || proposta.vendedorId !== deps.vendedorId) return erro(404, JA_DECIDIDA)
  if (!(await repo.decidir(aprovacaoId, decisao, deps.usuarioId, deps.agora)))
    return erro(409, JA_DECIDIDA)
  await deps.fila.send({
    tipo: 'aprovacao.respondida',
    contaId: deps.contaId,
    aprovacaoId,
    decisao: decisao.estado,
  })
  return Response.json(await aprovacaoNaTela(deps))
}

/** POST /api/agente/aprovacao/liberar: o agente passa a responder sem pedir aprovação. */
export async function liberarAgente(deps: DependenciasDoAgente): Promise<Response> {
  const repo = repositorioDeAprovacao(deps.d1, deps.contaId)
  if (!(await repo.liberar(deps.vendedorId, deps.agora)))
    return erro(404, 'Este agente não existe mais. Atualize a página.')
  return Response.json(await aprovacaoNaTela(deps))
}
