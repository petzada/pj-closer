// O que cada rota de campanhas faz, sem a sessão: recebe a conta pronta. As rotas (`route.ts`) só
// ligam a sessão; os testes chamam estas funções direto.
import { z } from 'zod'
import { IDS_DOS_ESTILOS } from '@shared/agente/estilos'
import {
  limparAbordagemPropria,
  problemasDaAbordagemPropria,
} from '@shared/agente/modelo-de-mensagem'
import { MAXIMO_DE_VERSOES, MODOS_DA_ABORDAGEM_PROPRIA } from '@shared/contratos/abordagem'
import { INICIOS_DA_CAMPANHA } from '@shared/contratos/campanha'
import { idVendedor, type IdVendedor } from '@shared/contratos/vendedor'
import type { IdConta } from '@shared/contratos/conta'
import type { D1Database } from '@cloudflare/workers-types'
import { vendedoresDaConta } from '@shared/db/repos/adicionais/vigor'
import { ErroDeCampanha, repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { proximoEnvioDaCampanhaNaConta } from '@shared/db/repos/campanhas/proximo-envio'
import { erro, lerCorpo, respostaDoErro } from '../busca/comum'
import { empresasDaCampanha, LIMITE_DE_EMPRESAS_DA_CAMPANHA } from '../busca/servico'
import type { ResultadoDeAdicionar } from '../busca/tipos'
import type { Contexto } from '../busca/tratadores'
import { campanhasComProximoEnvio } from './proximo-envio'

const idsDeLeads = z
  .array(z.string().min(1).max(64), 'Escolha pelo menos uma empresa.')
  .min(1, 'Escolha pelo menos uma empresa.')
  .max(LIMITE_DE_EMPRESAS_DA_CAMPANHA, 'São empresas demais de uma vez. Escolha menos.')

/**
 * Mensagem escrita pelo usuário: limpa (sem versões vazias nem repetidas) e conferida pelas mesmas
 * regras da tela. `null`: a IA escreve no estilo.
 */
const MENSAGEM_ESTRANHA = 'Não entendemos a mensagem escrita. Escreva de novo.'

export const esquemaDaAbordagemPropria = z
  .object(
    {
      modo: z.enum(
        MODOS_DA_ABORDAGEM_PROPRIA,
        'Escolha como a mensagem sai: variando a cada empresa ou exatamente como escrita.',
      ),
      versoes: z
        .array(
          z.string(MENSAGEM_ESTRANHA).max(2000, 'A mensagem está longa demais.'),
          MENSAGEM_ESTRANHA,
        )
        .max(MAXIMO_DE_VERSOES, `Use no máximo ${MAXIMO_DE_VERSOES} versões da mensagem.`),
    },
    MENSAGEM_ESTRANHA,
  )
  .transform(limparAbordagemPropria)
  .superRefine((abordagem, contexto) => {
    const [problema] = problemasDaAbordagemPropria(abordagem)
    if (problema) contexto.addIssue({ code: 'custom', message: problema })
  })
  .nullish()

/**
 * Vendedor escolhido na tela. Até o helper do "vendedor atual" (V2) chegar, vem no corpo; é sempre
 * conferido contra a conta da sessão (`vendedorDoPedido`), nunca usado direto.
 */
const vendedorDoCorpo = z.string().min(1).max(64).nullish()

export const esquemaDaCampanhaNova = z.object({
  vendedorId: vendedorDoCorpo,
  /** Traz empresas que ainda esperam a vez em outra campanha (antes da primeira abordagem). */
  mover: z.boolean().optional(),
  nome: z
    .string('Dê um nome à campanha.')
    .trim()
    .min(1, 'Dê um nome à campanha.')
    .max(80, 'Use um nome mais curto.'),
  estilo: z.enum(IDS_DOS_ESTILOS, 'Escolha um estilo de abordagem.'),
  abordagemPropria: esquemaDaAbordagemPropria,
  nicho: z.string().trim().max(80).nullish(),
  cidade: z.string().trim().max(80).nullish(),
  leadIds: idsDeLeads,
  /** `agora` (padrão) ou `pausada`: nasce pausada e começa pelo "Retomar". */
  inicio: z.enum(INICIOS_DA_CAMPANHA, 'Escolha começar agora ou deixar pausada.').optional(),
  /** "Buscar mais empresas sozinho" (#675). Sem o campo, ligado na campanha de busca. */
  reabastecer: z.boolean().optional(),
})

const esquemaDaAbordagem = z.object({
  estilo: z.enum(IDS_DOS_ESTILOS, 'Escolha um estilo de abordagem.'),
  abordagemPropria: esquemaDaAbordagemPropria,
})

const esquemaDoReabastecimento = z.object({
  ligado: z.boolean('Diga se a busca automática fica ligada ou desligada.'),
})

const esquemaDeAdicionar = z.object({ leadIds: idsDeLeads, mover: z.boolean().optional() })

const esquemaDaOrdem = z.object({
  ids: z
    .array(z.string().min(1).max(64), 'Diga a nova ordem das campanhas.')
    .min(1, 'Diga a nova ordem das campanhas.')
    .max(500),
})

const ACOES = ['pausar', 'retomar', 'arquivar', 'focar'] as const
type Acao = (typeof ACOES)[number]

const esquemaDaMudanca = z.object({
  acao: z.enum(ACOES, 'Não entendemos o que fazer com a campanha.'),
  /** Em `focar` com as duas vagas ocupadas: a campanha em foco que volta para a fila. */
  tirar: z.string().min(1).max(64).nullish(),
})

const ESCOLHA_O_VENDEDOR = 'Escolha o vendedor que vai abordar estas empresas.'
const VENDEDOR_INDISPONIVEL = 'Este vendedor não pode receber empresas agora.'

/**
 * O vendedor do pedido, conferido contra a conta da sessão: tem de ser da conta e estar em vigor
 * (ativo e, no adicional, com a vaga em vigor; desconectado pode). Sem vendedor no pedido: com um
 * só em vigor, ele (o principal, sem perguntar); com mais de um, a tela tem de escolher.
 */
async function vendedorDoPedido(
  d1: D1Database,
  contaId: IdConta,
  pedido: string | null | undefined,
): Promise<{ vendedorId: IdVendedor | undefined; falha?: undefined } | { falha: Response }> {
  const vendedores = await vendedoresDaConta(d1, contaId)
  const emVigor = vendedores.filter((v) => v.emVigor)
  if (!pedido) {
    if (emVigor.length > 1) return { falha: erro(ESCOLHA_O_VENDEDOR, 400, 'escolha_o_vendedor') }
    return { vendedorId: emVigor[0]?.id }
  }
  const vendedor = emVigor.find((v) => v.id === pedido)
  if (!vendedor) return { falha: erro(VENDEDOR_INDISPONIVEL, 409, 'vendedor_indisponivel') }
  return { vendedorId: idVendedor(vendedor.id) }
}

const TODAS_USADAS =
  'Todas as empresas escolhidas já foram abordadas ou já estão em outra campanha.'
const NAO_ENCONTRADA = 'Não encontramos esta campanha.'

/**
 * `GET /api/campanhas[?vendedor=<id>]`: campanhas na ordem de prioridade, com o andamento, o
 * vendedor de cada uma, a espera e a próxima mensagem (`proximoEnvio`). Com `vendedor` (conferido
 * contra a conta), só as dele.
 */
export async function listar({ d1, contaId }: Contexto, requisicao?: Request): Promise<Response> {
  try {
    const pedido = requisicao ? new URL(requisicao.url).searchParams.get('vendedor') : null
    let vendedorId: IdVendedor | undefined
    if (pedido) {
      const vendedor = (await vendedoresDaConta(d1, contaId)).find((v) => v.id === pedido)
      if (!vendedor) return erro('Não encontramos este vendedor.', 404)
      vendedorId = vendedor.id
    }
    return Response.json({ campanhas: await campanhasComProximoEnvio(d1, contaId, vendedorId) })
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

/** `POST /api/campanhas`: cria a campanha e põe as empresas escolhidas na fila. */
export async function criar(requisicao: Request, { d1, contaId }: Contexto): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDaCampanhaNova)
  if (falha) return falha
  try {
    const vendedor = await vendedorDoPedido(d1, contaId, dados.vendedorId)
    if (vendedor.falha) return vendedor.falha
    const criada = await repositorioDeCampanhas(d1, contaId).criar(
      { ...dados, vendedorId: vendedor.vendedorId },
      Date.now(),
    )
    const resultado: ResultadoDeAdicionar = {
      campanhaId: criada.campanha.id,
      nomeDaCampanha: criada.campanha.nome,
      adicionados: criada.adicionados,
      ignorados: criada.ignorados,
    }
    return Response.json(resultado, { status: 201 })
  } catch (falhaAoCriar) {
    // Nome, estilo e mensagem já foram validados: o que sobra é nenhuma empresa poder entrar.
    if (falhaAoCriar instanceof ErroDeCampanha) return erro(TODAS_USADAS, 409, 'todas_usadas')
    return respostaDoErro(falhaAoCriar)
  }
}

/**
 * `GET /api/campanhas/[id]`: a próxima mensagem da campanha (hora estimada e motivo da espera), para
 * a tela da campanha atualizar sem recarregar a lista.
 */
export async function detalhar({ d1, contaId }: Contexto, campanhaId: string): Promise<Response> {
  try {
    const proximoEnvio = await proximoEnvioDaCampanhaNaConta(d1, contaId, campanhaId, Date.now())
    if (!proximoEnvio) return erro(NAO_ENCONTRADA, 404)
    return Response.json({ campanhaId, proximoEnvio })
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

/** `PUT /api/campanhas/ordem`: a primeira da lista passa a sair primeiro. */
export async function reordenar(requisicao: Request, { d1, contaId }: Contexto): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDaOrdem)
  if (falha) return falha
  try {
    const repo = repositorioDeCampanhas(d1, contaId)
    const reconhecidas = await repo.definirPrioridade(dados.ids, Date.now())
    if (reconhecidas === 0) return erro('Não encontramos estas campanhas.', 404)
    return Response.json({ campanhas: await campanhasComProximoEnvio(d1, contaId) })
  } catch (falhaAoOrdenar) {
    return respostaDoErro(falhaAoOrdenar)
  }
}

const SEM_EFEITO: Record<Acao, string> = {
  pausar: 'Esta campanha não está rodando, então não há o que pausar.',
  retomar: 'Esta campanha não está pausada.',
  arquivar: 'Esta campanha já foi arquivada.',
  focar: 'Esta campanha não tem empresas na fila para pôr em foco.',
}

/** `PATCH /api/campanhas/[id]`: pausar, retomar, arquivar ou pôr em foco. */
export async function mudarEstado(
  requisicao: Request,
  { d1, contaId }: Contexto,
  campanhaId: string,
): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDaMudanca)
  if (falha) return falha
  try {
    const repo = repositorioDeCampanhas(d1, contaId)
    if (!(await repo.obter(campanhaId))) return erro(NAO_ENCONTRADA, 404)
    if (dados.acao === 'focar') {
      const resultado = await repo.focar(campanhaId, dados.tirar ?? null, Date.now())
      if (resultado === 'escolha_quem_sai') {
        return erro(
          'As duas vagas de foco deste vendedor estão ocupadas. Escolha qual sai.',
          409,
          'sem_vaga',
        )
      }
      if (resultado === 'sem_fila') return erro(SEM_EFEITO.focar, 409, 'sem_efeito')
      return Response.json({ campanhas: await campanhasComProximoEnvio(d1, contaId) })
    }
    const mudou = await repo[dados.acao](campanhaId, Date.now())
    if (!mudou) return erro(SEM_EFEITO[dados.acao], 409, 'sem_efeito')
    return Response.json({ campanhas: await campanhasComProximoEnvio(d1, contaId) })
  } catch (falhaAoMudar) {
    return respostaDoErro(falhaAoMudar)
  }
}

/**
 * `PUT /api/campanhas/[id]/abordagem`: troca o estilo e a mensagem escrita pelo usuário (`null`
 * volta para a IA). Vale para as próximas abordagens.
 */
export async function mudarAbordagem(
  requisicao: Request,
  { d1, contaId }: Contexto,
  campanhaId: string,
): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDaAbordagem)
  if (falha) return falha
  try {
    const mudou = await repositorioDeCampanhas(d1, contaId).definirAbordagem(
      campanhaId,
      { estilo: dados.estilo, abordagemPropria: dados.abordagemPropria ?? null },
      Date.now(),
    )
    if (!mudou) return erro(NAO_ENCONTRADA, 404)
    return Response.json({ campanhas: await campanhasComProximoEnvio(d1, contaId) })
  } catch (falhaAoMudar) {
    if (falhaAoMudar instanceof ErroDeCampanha) {
      return erro(falhaAoMudar.message, 400, 'pedido_invalido')
    }
    return respostaDoErro(falhaAoMudar)
  }
}

/** `GET /api/campanhas/[id]/leads`: empresas da campanha, sem telefone. */
export async function listarEmpresas(
  { d1, contaId }: Contexto,
  campanhaId: string,
): Promise<Response> {
  try {
    if (!(await repositorioDeCampanhas(d1, contaId).obter(campanhaId))) {
      return erro(NAO_ENCONTRADA, 404)
    }
    return Response.json({ empresas: await empresasDaCampanha(d1, contaId, campanhaId) })
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

/** `POST /api/campanhas/[id]/leads`: põe mais empresas na fila de uma campanha existente. */
export async function adicionarEmpresas(
  requisicao: Request,
  { d1, contaId }: Contexto,
  campanhaId: string,
): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDeAdicionar)
  if (falha) return falha
  try {
    const repo = repositorioDeCampanhas(d1, contaId)
    const campanha = await repo.obter(campanhaId)
    if (!campanha || campanha.estado === 'arquivada') return erro(NAO_ENCONTRADA, 404)
    const { adicionados, ignorados } = await repo.adicionarLeads(
      campanhaId,
      dados.leadIds,
      Date.now(),
      { mover: dados.mover ?? false },
    )
    if (adicionados === 0) return erro(TODAS_USADAS, 409, 'todas_usadas')
    const resultado: ResultadoDeAdicionar = {
      campanhaId,
      nomeDaCampanha: campanha.nome,
      adicionados,
      ignorados,
    }
    return Response.json(resultado)
  } catch (falhaAoAdicionar) {
    return respostaDoErro(falhaAoAdicionar)
  }
}

/** `DELETE /api/campanhas/[id]/leads/[leadId]`: tira da fila uma empresa ainda não abordada. */
export async function removerEmpresa(
  { d1, contaId }: Contexto,
  campanhaId: string,
  leadId: string,
): Promise<Response> {
  try {
    const removida = await repositorioDeCampanhas(d1, contaId).removerLeadDaFila(campanhaId, leadId)
    if (!removida) {
      return erro(
        'Esta empresa não está mais na fila: ela já foi abordada ou já tinha saído.',
        409,
        'fora_da_fila',
      )
    }
    return Response.json({ ok: true })
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

/**
 * `PUT /api/campanhas/[id]/reabastecimento`: liga ou desliga o "Buscar mais empresas sozinho"
 * (#675). Só a campanha de busca (com nicho e cidade) da conta da sessão, não arquivada.
 */
export async function mudarReabastecimento(
  requisicao: Request,
  { d1, contaId }: Contexto,
  campanhaId: string,
): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDoReabastecimento)
  if (falha) return falha
  try {
    const repo = repositorioDeCampanhas(d1, contaId)
    if (!(await repo.obter(campanhaId))) return erro(NAO_ENCONTRADA, 404)
    const mudou = await repo.definirReabastecimento(campanhaId, dados.ligado, Date.now())
    if (!mudou) {
      return erro('A busca automática só vale para campanhas feitas pela busca.', 409, 'sem_efeito')
    }
    return Response.json({ campanhaId, reabastecer: dados.ligado })
  } catch (falhaAoMudar) {
    return respostaDoErro(falhaAoMudar)
  }
}
