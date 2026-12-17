// O que cada rota de `/api/admin` faz. Todas só respondem ao fundador: a guarda (`comFundador`)
// fica no `route.ts` de cada uma, e para qualquer outra conta a rota não existe. As leituras vêm de
// `repositorioAdmin`; as ações que escrevem (envios, bloqueio, isenção e conta de teste) passam por `repositorioDeAcoesAdministrativas`, que grava a auditoria.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import {
  TAMANHO_MAXIMO_DA_JUSTIFICATIVA,
  TIPOS_DE_ACAO_ADMINISTRATIVA,
  type AcaoAdministrativa,
} from '@shared/contratos/admin'
import { MODOS_DOS_VENDEDORES_ADICIONAIS } from '@shared/assinatura/adicional'
import { MOTIVOS_DE_SAIDA } from '@shared/contratos/assinatura'
import type { IdConta } from '@shared/contratos/conta'
import {
  repositorioDeAcoesAdministrativas,
  type MotivoDaRecusaDaAcao,
} from '@shared/db/repos/admin/acoes'
import { FILTROS_DE_CONTA, repositorioAdmin } from '@shared/db/repos/admin/admin'
import {
  alvoDoApagamento,
  repositorioDoApagamento,
  type MotivoDaRecusaDoApagamento,
} from '@shared/db/repos/admin/apagamento'
import { repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import {
  liberarVendedor,
  modoDosVendedoresAdicionais,
  mudarModoDosVendedoresAdicionais,
  removerVendedor,
} from '@shared/db/repos/adicionais/lancamento'
import { chaveDoPlanoAnual, mudarChaveDoPlanoAnual } from '@shared/db/repos/assinaturas/plano-anual'
import { mudarChaveDaReceita } from '@shared/db/repos/receita/chave'
import { contarMotivosDeSaida, repositorioDeMotivos } from '@shared/db/repos/motivos/motivos'
import { mascarar } from '@shared/sentry/opcoes'
import type { ApiDaAbacatePay } from '@shared/pagamento/abacatepay/cliente'
import { reembolsarAdicionalPeloPainel } from '@shared/pagamento/adicionais'
import { reembolsarPeloPainel } from '@shared/pagamento/reembolso'
import { encerrarVendedorAdicional } from '@shared/vendedores/encerramento'
import type { IdVendedor } from '@shared/contratos/vendedor'
import type { ClienteWoovi } from '@shared/pagamento/woovi/cliente'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'

export interface Dependencias {
  d1: D1Database
  agora: number
}

/** Rotas que escrevem: o autor da ação é sempre a conta da sessão (o fundador). */
export interface DependenciasDaAcao extends Dependencias {
  autor: IdConta
}

const justificativa = z
  .string()
  .trim()
  .max(TAMANHO_MAXIMO_DA_JUSTIFICATIVA, {
    message: `A justificativa tem no máximo ${TAMANHO_MAXIMO_DA_JUSTIFICATIVA} caracteres.`,
  })
  .optional()

const PedidoDeEnvios = z.object({ acao: z.enum(['pausar', 'retomar']), justificativa })
const PedidoDeRemocao = z.object({ telefone: z.string().trim().min(1).max(40), justificativa })
const PedidoDeIsencao = z.object({ acao: z.enum(['isentar', 'remover']), justificativa })
const PedidoDeTrial = z.discriminatedUnion('acao', [
  z.object({
    acao: z.literal('conceder'),
    dias: z
      .number({ message: 'Informe quantos dias de trial.' })
      .int()
      .min(1, { message: 'O trial tem no mínimo 1 dia.' })
      .max(30, { message: 'O trial tem no máximo 30 dias.' }),
    repetir: z.boolean().optional(),
    justificativa,
  }),
  z.object({ acao: z.literal('encerrar'), justificativa }),
])
const PedidoDeReembolso = z.object({
  /** `false`: o dinheiro já foi devolvido pelo painel do provedor; só acerta o PJ Closer. */
  devolverNoProvedor: z.boolean(),
  justificativa,
  /** Por que o cliente pediu (opções fixas, opcional). Valor estranho vira "não disse". */
  motivoDoCliente: z.enum(MOTIVOS_DE_SAIDA).optional().catch(undefined),
  /**
   * O alvo (seção 16): com o id de um adicional, devolve só o último pagamento dele e encerra só
   * aquele vendedor; sem ele, o alvo é a assinatura.
   */
  adicionalId: z.string().trim().min(1).max(80).optional(),
})
const PedidoDeVaga = z.object({
  justificativa: z
    .string({ message: 'Diga o motivo da vaga sem cobrança.' })
    .trim()
    .min(1, { message: 'Diga o motivo da vaga sem cobrança.' })
    .max(TAMANHO_MAXIMO_DA_JUSTIFICATIVA, {
      message: `O motivo tem no máximo ${TAMANHO_MAXIMO_DA_JUSTIFICATIVA} caracteres.`,
    }),
})
const PedidoDeRemocaoDaVaga = z.object({ justificativa })
const PedidoDaChaveDosVendedores = z.object({
  modo: z.enum(MODOS_DOS_VENDEDORES_ADICIONAIS, {
    message: 'Escolha desligado, cartão ou cartão e Pix.',
  }),
  justificativa,
})
const PedidoDeRevisao = z.object({ justificativa })
const PedidoDeTeste = z.object({ teste: z.boolean(), justificativa })
const PedidoDaChaveDaReceita = z.object({
  ligada: z.boolean({ message: 'Informe se as empresas novas ficam ligadas.' }),
  justificativa,
})
const PedidoDaChaveDoPlanoAnual = z.object({
  ligado: z.boolean({ message: 'Informe se o plano anual fica ligado.' }),
  justificativa,
})

const RECUSA: Record<MotivoDaRecusaDaAcao, { status: number; erro: string }> = {
  conta_inexistente: { status: 404, erro: 'Não encontrado.' },
  ja_pausada: {
    status: 409,
    erro: 'Os envios desta conta já estão pausados pela administração.',
  },
  sem_pausa_administrativa: {
    status: 409,
    erro: 'Não há pausa da administração para desfazer nesta conta.',
  },
  telefone_invalido: { status: 400, erro: 'Informe um número de telefone válido.' },
  nao_bloqueado: { status: 409, erro: 'Este número não está na lista de bloqueio.' },
  ja_isenta: { status: 409, erro: 'Esta conta já está isenta.' },
  sem_isencao: { status: 409, erro: 'Esta conta não tem isenção dada pelo painel.' },
  assinatura_paga: {
    status: 409,
    erro: 'Esta conta tem uma assinatura paga em andamento. Cancele a cobrança antes de isentar.',
  },
  sem_mudanca: { status: 409, erro: 'Nada mudou: a conta já estava assim.' },
  dias_invalidos: { status: 400, erro: 'O trial tem de 1 a 30 dias.' },
  ja_teve_trial: {
    status: 409,
    erro: 'Esta conta já teve um trial. Confirme para dar outro.',
  },
  sem_trial: { status: 409, erro: 'Esta conta não tem trial em curso.' },
}

/** O que a rota de reembolso usa de fora: os provedores, criados só se forem precisos. */
export interface DependenciasDoReembolso extends DependenciasDaAcao {
  abacatepay: () => ApiDaAbacatePay
  woovi: () => ClienteWoovi
  whatsapp: () => ProvedorWhatsApp
}

async function corpoDoPedido<T>(requisicao: Request, formato: z.ZodType<T>) {
  let corpo: unknown
  try {
    corpo = await requisicao.json()
  } catch {
    corpo = null
  }
  const lido = formato.safeParse(corpo)
  return lido.success
    ? { dados: lido.data, erro: null }
    : {
        dados: null,
        erro: Response.json(
          { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' },
          { status: 400 },
        ),
      }
}

async function executar(acao: AcaoAdministrativa, { d1, agora, autor }: DependenciasDaAcao) {
  const resultado = await repositorioDeAcoesAdministrativas(d1, autor).executar(acao, agora)
  if (resultado.ok) return Response.json({ ok: true, registro: resultado.registro })
  const { status, erro } = RECUSA[resultado.motivo]
  return Response.json(
    { erro, motivo: resultado.motivo, pausaAtual: resultado.pausaAtual },
    { status },
  )
}

/** Página e limite da URL. O repositório põe os dois dentro dos tetos. */
function paginaDoPedido(requisicao: Request): { pagina?: number; limite?: number } {
  const { searchParams } = new URL(requisicao.url)
  const numero = (nome: string) =>
    searchParams.has(nome) ? Number(searchParams.get(nome)) : undefined
  return { pagina: numero('pagina'), limite: numero('limite') }
}

/** GET /api/admin/visao-geral */
export async function visaoGeral(_requisicao: Request, { d1, agora }: Dependencias) {
  const repo = repositorioAdmin(d1)
  const [geral, alertas] = await Promise.all([repo.visaoGeral(agora), repo.alertas(agora)])
  return Response.json({ ...geral, alertasAbertos: alertas.total })
}

/** GET /api/admin/alertas */
export async function alertas(_requisicao: Request, { d1, agora }: Dependencias) {
  return Response.json(await repositorioAdmin(d1).alertas(agora))
}

/** GET /api/admin/contas?pagina=&limite=&situacao= */
export async function contas(requisicao: Request, { d1, agora }: Dependencias) {
  const pedida = new URL(requisicao.url).searchParams.get('situacao')
  const filtro = FILTROS_DE_CONTA.find((f) => f === pedida) ?? 'todas'
  return Response.json(
    await repositorioAdmin(d1).listarContas(paginaDoPedido(requisicao), agora, filtro),
  )
}

/** GET /api/admin/contas/<id> */
export async function conta(_requisicao: Request, { d1, agora }: Dependencias, id: string) {
  const detalhe = await repositorioAdmin(d1).detalheDaConta(id, agora)
  return detalhe
    ? Response.json(detalhe)
    : Response.json({ erro: 'Não encontrado.' }, { status: 404 })
}

/**
 * POST /api/admin/contas/<id>/envios, com `{ acao: 'pausar' | 'retomar', justificativa? }`. A
 * conta-alvo vem da URL (exceção do painel). A pausa entra por cima de qualquer outra; a retomada só
 * desfaz a pausa da administração e devolve a conta ao estado de antes.
 */
export async function envios(requisicao: Request, deps: DependenciasDaAcao, id: string) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeEnvios)
  if (!dados) return erro
  return executar(
    {
      tipo: dados.acao === 'pausar' ? 'pausar_envios' : 'retomar_envios',
      contaAlvo: id as IdConta,
      justificativa: dados.justificativa,
    },
    deps,
  )
}

/** POST /api/admin/contas/<id>/isencao, com `{ acao: 'isentar' | 'remover', justificativa? }`. */
export async function isencao(requisicao: Request, deps: DependenciasDaAcao, id: string) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeIsencao)
  if (!dados) return erro
  return executar(
    {
      tipo: dados.acao === 'isentar' ? 'isentar_conta' : 'remover_isencao',
      contaAlvo: id as IdConta,
      justificativa: dados.justificativa,
    },
    deps,
  )
}

/** POST /api/admin/contas/<id>/teste, com `{ teste: boolean, justificativa? }`. */
export async function teste(requisicao: Request, deps: DependenciasDaAcao, id: string) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeTeste)
  if (!dados) return erro
  return executar(
    {
      tipo: dados.teste ? 'marcar_teste' : 'desmarcar_teste',
      contaAlvo: id as IdConta,
      justificativa: dados.justificativa,
    },
    deps,
  )
}

/**
 * POST /api/admin/receita, com `{ ligada, justificativa? }`: liga ou desliga as empresas novas da
 * Receita (R7.9), com a auditoria gravada junto.
 */
export async function chaveDaReceita(
  requisicao: Request,
  { d1, agora, autor }: DependenciasDaAcao,
) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDaChaveDaReceita)
  if (!dados) return erro
  await mudarChaveDaReceita(d1, dados.ligada, autor, agora, dados.justificativa || undefined)
  return Response.json({ ok: true, ligada: dados.ligada })
}

/**
 * POST /api/admin/plano-anual, com `{ ligado: boolean, justificativa? }`: liga ou desliga a venda
 * do plano anual (`configuracoes.plano_anual`, seção 17), com a auditoria gravada junto
 * (`ligar_plano_anual` / `desligar_plano_anual`). Pedido que não muda nada responde 409 e não grava
 * auditoria. Desligar não mexe em quem já assinou o anual.
 */
export async function chaveDoPlanoAnualPeloPainel(
  requisicao: Request,
  { d1, agora, autor }: DependenciasDaAcao,
) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDaChaveDoPlanoAnual)
  if (!dados) return erro
  const valor = dados.ligado ? 'ligado' : 'desligado'
  if ((await chaveDoPlanoAnual(d1)) === valor) {
    return Response.json(
      {
        erro: dados.ligado ? 'O plano anual já está ligado.' : 'O plano anual já está desligado.',
        motivo: 'sem_mudanca',
      },
      { status: 409 },
    )
  }
  await mudarChaveDoPlanoAnual(d1, valor, autor, agora, dados.justificativa || undefined)
  return Response.json({ ok: true, ligado: dados.ligado })
}

/**
 * POST /api/admin/vendedores-adicionais, com `{ modo, justificativa? }`: muda a chave de lançamento
 * do vendedor adicional (`desligado`, `cartao` ou `cartao_e_pix`, seção 16), com a auditoria
 * gravada junto. Desligar não mexe em quem já comprou.
 */
export async function chaveDosVendedores(
  requisicao: Request,
  { d1, agora, autor }: DependenciasDaAcao,
) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDaChaveDosVendedores)
  if (!dados) return erro
  if ((await modoDosVendedoresAdicionais(d1)) === dados.modo) {
    return Response.json({ erro: RECUSA.sem_mudanca.erro, motivo: 'sem_mudanca' }, { status: 409 })
  }
  await mudarModoDosVendedoresAdicionais(
    d1,
    dados.modo,
    autor,
    agora,
    dados.justificativa || undefined,
  )
  return Response.json({ ok: true, modo: dados.modo })
}

/** O que as rotas das vagas usam de fora: o WhatsApp, para tirar a instância na hora. */
export interface DependenciasDaVaga extends DependenciasDaAcao {
  whatsapp: () => ProvedorWhatsApp
}

/**
 * Encerra o vendedor adicional agora (fila, instância, campanhas e perfil), em vez de esperar a
 * rotina de manutenção. Nunca falha o pedido: o que ficar para trás (provedor fora do ar, WhatsApp
 * sem configuração) a rotina termina, porque a vaga já está encerrada.
 */
async function encerrarNaHora(
  deps: { d1: D1Database; agora: number; whatsapp: () => ProvedorWhatsApp },
  contaId: IdConta,
  vendedorId: IdVendedor,
): Promise<boolean> {
  try {
    const fim = await encerrarVendedorAdicional(
      deps.d1,
      contaId,
      vendedorId,
      (instancia) => deps.whatsapp().removerConexao(instancia),
      deps.agora,
    )
    return fim === 'apagado'
  } catch (falha) {
    console.error('painel: o vendedor adicional não terminou de sair; a manutenção termina', {
      erro: mascarar(falha instanceof Error ? falha.message : String(falha)),
    })
    return false
  }
}

/**
 * POST /api/admin/contas/<id>/vendedores, com `{ justificativa }`: dá uma vaga de vendedor adicional
 * sem cobrança (fora do MRR), até o teto de 2 adicionais. O motivo é obrigatório e fica no
 * histórico.
 */
export async function liberarVaga(requisicao: Request, deps: DependenciasDaAcao, id: string) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeVaga)
  if (!dados) return erro
  if (!(await repositorioAdmin(deps.d1).detalheDaConta(id, deps.agora))) {
    return Response.json({ erro: RECUSA.conta_inexistente.erro }, { status: 404 })
  }
  const resultado = await liberarVendedor(
    deps.d1,
    id as IdConta,
    deps.autor,
    deps.agora,
    dados.justificativa,
  )
  if (resultado.resultado === 'teto') {
    return Response.json(
      {
        erro: 'Esta conta já tem 2 vendedores adicionais. Para liberar outra vaga, remova uma antes.',
        motivo: 'teto',
      },
      { status: 409 },
    )
  }
  return Response.json({ ok: true, adicionalId: resultado.adicional.id })
}

/**
 * DELETE /api/admin/contas/<id>/vendedores/<adicionalId>, com `{ justificativa? }`: tira a vaga
 * liberada pelo fundador. Não há período pago: o vendedor é encerrado e o número dele sai na hora
 * (seção 16, regra 5). Vaga paga não sai por aqui (404): essa a pessoa remove, ou o reembolso
 * encerra.
 */
export async function removerVaga(
  requisicao: Request,
  deps: DependenciasDaVaga,
  id: string,
  adicionalId: string,
) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeRemocaoDaVaga)
  if (!dados) return erro
  const contaId = id as IdConta
  const vaga = await repositorioDeAdicionais(deps.d1, contaId).obter(adicionalId)
  const resultado = vaga
    ? await removerVendedor(
        deps.d1,
        contaId,
        adicionalId,
        deps.autor,
        deps.agora,
        dados.justificativa || undefined,
      )
    : 'nao_encontrado'
  if (!vaga || resultado === 'nao_encontrado') {
    return Response.json({ erro: RECUSA.conta_inexistente.erro }, { status: 404 })
  }
  const numeroRemovido = await encerrarNaHora(deps, contaId, vaga.vendedorId)
  return Response.json({ ok: true, numeroRemovido })
}

/**
 * POST /api/admin/contas/<id>/trial, com `{ acao: 'conceder', dias, repetir? }` (acesso completo
 * sem pagar por `dias`) ou `{ acao: 'encerrar' }` (acaba o trial agora).
 */
export async function trial(requisicao: Request, deps: DependenciasDaAcao, id: string) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeTrial)
  if (!dados) return erro
  return executar(
    dados.acao === 'conceder'
      ? {
          tipo: 'conceder_trial',
          contaAlvo: id as IdConta,
          dias: dados.dias,
          repetir: dados.repetir,
          justificativa: dados.justificativa,
        }
      : { tipo: 'encerrar_trial', contaAlvo: id as IdConta, justificativa: dados.justificativa },
    deps,
  )
}

/** POST /api/admin/avisos/revisados: os avisos do provedor recebidos até agora saem dos alertas. */
export async function revisarAvisos(requisicao: Request, deps: DependenciasDaAcao) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeRevisao)
  if (!dados) return erro
  return executar({ tipo: 'revisar_avisos', justificativa: dados.justificativa }, deps)
}

/**
 * POST /api/admin/contas/<id>/reembolso, com `{ devolverNoProvedor, justificativa?, adicionalId? }`:
 * devolve o último pagamento do alvo no provedor (ou só registra, se já foi devolvido lá). Alvo
 * assinatura (sem `adicionalId`): para a cobrança recorrente, encerra a assinatura e os vendedores
 * adicionais e libera o WhatsApp. Alvo um adicional: encerra só aquele vendedor e tira o número
 * dele na hora; a assinatura e os outros seguem. Grava a auditoria.
 */
export async function reembolso(requisicao: Request, deps: DependenciasDoReembolso, id: string) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeReembolso)
  if (!dados) return erro
  const repo = repositorioAdmin(deps.d1)
  if (!(await repo.detalheDaConta(id, deps.agora))) {
    return Response.json({ erro: RECUSA.conta_inexistente.erro }, { status: 404 })
  }
  const contaId = id as IdConta
  if (dados.adicionalId) {
    const vaga = await repositorioDeAdicionais(deps.d1, contaId).obter(dados.adicionalId)
    if (!vaga) return Response.json({ erro: RECUSA.conta_inexistente.erro }, { status: 404 })
    const doAdicional = await reembolsarAdicionalPeloPainel(
      {
        d1: deps.d1,
        contaId,
        agora: deps.agora,
        abacatepay: deps.abacatepay,
        woovi: deps.woovi,
      },
      vaga.id,
      {
        devolverNoProvedor: dados.devolverNoProvedor,
        motivo: dados.justificativa || undefined,
        autor: deps.autor,
      },
    )
    if (!doAdicional.ok) {
      return Response.json(
        { erro: doAdicional.erro, motivo: doAdicional.motivo },
        { status: doAdicional.motivo === 'falhou_no_provedor' ? 502 : 409 },
      )
    }
    // O dinheiro já voltou e a vaga está encerrada: o resto não pode virar erro.
    const numeroRemovido = await encerrarNaHora(deps, contaId, vaga.vendedorId)
    return Response.json({ ok: true, resultado: { ...doAdicional, numeroRemovido } })
  }
  const resultado = await reembolsarPeloPainel(
    {
      d1: deps.d1,
      contaId,
      agora: deps.agora,
      abacatepay: deps.abacatepay,
      woovi: deps.woovi,
      whatsapp: deps.whatsapp,
    },
    { devolverNoProvedor: dados.devolverNoProvedor, motivo: dados.justificativa },
  )
  if (!resultado.ok) {
    return Response.json(
      { erro: resultado.erro, motivo: resultado.motivo },
      // Sem pagamento, já reembolsado ou recusado pelo provedor por regra dele (venda de cartão já
      // liquidada): o pedido não cabe (409) e não vai ao Sentry. Só a falha do provedor é 502.
      { status: resultado.motivo === 'falhou_no_provedor' ? 502 : 409 },
    )
  }
  const registro = await repositorioDeAcoesAdministrativas(deps.d1, deps.autor).registrar(
    'reembolsar_conta',
    { contaAlvo: contaId },
    {
      justificativa: dados.justificativa || undefined,
      provedor: resultado.provedor,
      valorCentavos: resultado.valorCentavos,
      devolvidoNoProvedor: resultado.devolvidoNoProvedor,
      recorrenciaCancelada: resultado.recorrenciaCancelada,
      conexaoRemovida: resultado.conexaoRemovida,
    },
    deps.agora,
  )
  // O dinheiro já voltou: falhar ao gravar o motivo não pode virar erro (convidaria a repetir).
  if (dados.motivoDoCliente) {
    try {
      await repositorioDeMotivos(deps.d1, contaId).registrar({
        origem: 'reembolso',
        // A justificativa é nota do fundador (vai para o provedor e o histórico), não fala do
        // cliente: aqui fica só o código do motivo.
        motivo: dados.motivoDoCliente,
        agora: deps.agora,
      })
    } catch (falha) {
      console.error('reembolso: motivo do cliente não gravado', {
        erro: mascarar(falha instanceof Error ? falha.message : String(falha)),
      })
    }
  }
  return Response.json({ ok: true, registro, resultado })
}

/**
 * Período padrão da consulta dos motivos de saída. Até 30 dias, nenhum cancelamento saiu ainda com
 * o expurgo da conta (ver `contarMotivosDeSaida`).
 */
const DIAS_DOS_MOTIVOS = 30

/**
 * GET /api/admin/motivos-de-saida?dias=30: quantas vezes cada motivo de cancelamento e de reembolso
 * apareceu no período (sem a conta do fundador e as de teste) e os últimos comentários livres.
 */
export async function motivosDeSaida(requisicao: Request, deps: Dependencias) {
  const pedido = Number(new URL(requisicao.url).searchParams.get('dias') ?? DIAS_DOS_MOTIVOS)
  const dias = Number.isInteger(pedido) && pedido >= 1 && pedido <= 3650 ? pedido : DIAS_DOS_MOTIVOS
  return Response.json(await contarMotivosDeSaida(deps.d1, deps.agora - dias * 86_400_000))
}

/** DELETE /api/admin/bloqueios, com `{ telefone, justificativa? }`: tira o número da lista. */
export async function removerBloqueio(requisicao: Request, deps: DependenciasDaAcao) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeRemocao)
  if (!dados) return erro
  return executar({ tipo: 'remover_bloqueio', ...dados }, deps)
}

/** GET /api/admin/acoes?limite=&conta=&tipo= (histórico de auditoria, do mais recente). */
export async function acoes(requisicao: Request, { d1, autor }: DependenciasDaAcao) {
  const { searchParams } = new URL(requisicao.url)
  const tipo = TIPOS_DE_ACAO_ADMINISTRATIVA.find((t) => t === searchParams.get('tipo'))
  const itens = await repositorioDeAcoesAdministrativas(d1, autor).recentes({
    limite: searchParams.has('limite') ? Number(searchParams.get('limite')) : undefined,
    contaAlvo: searchParams.get('conta')?.trim() || undefined,
    tipos: tipo ? [tipo] : undefined,
  })
  return Response.json({ itens })
}

/** GET /api/admin/bloqueios?telefone=&pagina=&limite= (com `telefone`, consulta um número). */
export async function bloqueios(requisicao: Request, { d1 }: Dependencias) {
  const repo = repositorioAdmin(d1)
  const telefone = new URL(requisicao.url).searchParams.get('telefone')?.trim()
  if (telefone) {
    const bloqueio = await repo.consultarBloqueio(telefone)
    return Response.json({ bloqueado: bloqueio !== null, bloqueio })
  }
  return Response.json(await repo.bloqueiosRecentes(paginaDoPedido(requisicao)))
}

/** GET /api/admin/motor */
export async function motor(_requisicao: Request, { d1, agora }: Dependencias) {
  return Response.json({ rotinas: await repositorioAdmin(d1).motor(agora) })
}

/** Rotas do pedido de apagamento: leem também o banco da Receita (telefones do CNPJ). */
export interface DependenciasDoApagamento extends DependenciasDaAcao {
  receita: D1Database
}

const PedidoDeApagamento = z.object({
  alvo: z.string().trim().min(1).max(40),
  confirmacao: z.string().trim().max(60),
  justificativa,
})

const ALVO_INVALIDO =
  'Informe um telefone do Brasil com DDD, ou um CNPJ com 14 caracteres e os dígitos verificadores certos.'

const RECUSA_DO_APAGAMENTO: Record<MotivoDaRecusaDoApagamento, string> = {
  confirmacao_diferente: 'O telefone ou CNPJ digitado na confirmação não é o do pedido.',
  sem_motivo: 'Escreva o motivo do apagamento. Ele fica no histórico.',
}

/**
 * POST /api/admin/apagamento, com `{ alvo, confirmacao, justificativa }`: apaga a empresa em todas
 * as contas, bloqueia os telefones, suprime o CNPJ e grava a auditoria.
 */
export async function apagarEmpresa(requisicao: Request, deps: DependenciasDoApagamento) {
  const { dados, erro } = await corpoDoPedido(requisicao, PedidoDeApagamento)
  if (!dados) return erro
  const alvo = alvoDoApagamento(dados.alvo)
  if (!alvo) return Response.json({ erro: ALVO_INVALIDO }, { status: 400 })
  const resultado = await repositorioDoApagamento(deps.d1, deps.receita).apagar({
    alvo,
    confirmacao: dados.confirmacao,
    justificativa: dados.justificativa,
    autor: deps.autor,
    agora: deps.agora,
  })
  if (!resultado.ok) {
    return Response.json(
      { erro: RECUSA_DO_APAGAMENTO[resultado.motivo], motivo: resultado.motivo },
      { status: 400 },
    )
  }
  return Response.json({
    ok: true,
    jaAtendido: resultado.registro === null,
    registro: resultado.registro,
  })
}
