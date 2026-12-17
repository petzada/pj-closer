// Tratamento dos avisos da Woovi já gravados em `avisos_recebidos` (evento `cobranca.aviso` da fila,
// consumido pelo módulo `cobranca` do motor). Mesmo padrão dos avisos do WhatsApp: a rota só confere
// a assinatura, grava e publica; o trabalho fica aqui.
//
// Regras:
// - A assinatura do aviso prova que veio da Woovi, não que a cobrança é nossa (a chave pública é a
//   mesma para todas as contas da Woovi). Antes de qualquer efeito, a parcela ou a recorrência é
//   consultada na Woovi com o nosso App ID: só vale o que existe na nossa conta, no estado certo.
// - Idempotente: cada fato é amarrado à parcela (`idNoProvedor` do pagamento) e o repositório de
//   assinaturas não aplica o mesmo fato duas vezes. A fila entrega "pelo menos uma vez".
// - Erro transitório (Woovi fora, parcela ainda não consta paga ou ainda não aparece) lança: o
//   aviso fica `falhou` e a fila entrega de novo; quando a fila desiste, a conferência do motor
//   publica outra vez (`motor/src/avisos/conferencia.ts`). O que não tem conserto automático (valor divergente, sem vaga, recorrência
//   sem conta) fica `ignorado` com o motivo começando por "reembolso manual" ou "conferir à mão",
//   e vai para o log de erro.
// - Devolução e contestação (MED) nunca mudam a assinatura: viram aviso ao fundador no Telegram,
//   com a conta, e quem decide é ele. A devolução do reembolso feito pelo painel administrativo (o
//   pagamento já consta reembolsado) não avisa ninguém.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, gte, inArray } from 'drizzle-orm'
import type { IdConta } from '../../contratos/conta'
import { idConta } from '../../contratos/conta'
import { DIA_MS } from '../../contratos/tempo'
import { entreContas } from '../../db/dono'
import { pagamentos } from '../../db/esquema'
import {
  contaDaAssinaturaNoProvedor,
  repositorioDeAssinaturas,
  type ResultadoDoFato,
} from '../../db/repos/assinaturas/assinaturas'
import { repositorioDeAvisos } from '../../db/repos/avisos/avisos'
import { repositorioDeDevolucoes } from '../../db/repos/devolucoes/devolucoes'
import { avisarContestacao, avisarDevolucaoDoPix } from '../../db/repos/fundador/avisos'
import {
  pagamentosDoPixDeAdicionais,
  repositorioDeCobrancaDosAdicionais,
} from '../../db/repos/adicionais/cobranca'
import {
  adicionalDaRecorrencia,
  aplicarCancelamentoDoAdicional,
  aplicarFalhaDoAdicional,
  aplicarParcelaPagaDoAdicional,
  cancelarRecorrenciaDoAdicional,
} from './adicional'
import { faseDaContestacao, resumoGravado, type ResumoDoAviso } from './aviso'
import type { ClienteWoovi, Parcela, Recorrencia } from './cliente'
import { contaDoIdentificador, exigirWoovi, type DependenciasDoPix } from './dependencias'

export type ResultadoDoTratamento =
  /** O aviso é de outro provedor: quem chamou trata. */
  | 'nao_e_woovi'
  /** O aviso não existe mais ou já foi tratado antes (entrega repetida da fila). */
  | 'ja_tratado'
  | 'processado'
  | 'ignorado'

export type Desfecho = { ok: true } | { ok: false; motivo: string; alerta?: boolean }

const PRONTO: Desfecho = { ok: true }

function ignorar(motivo: string, alerta = false): Desfecho {
  return { ok: false, motivo, alerta }
}

/** Erro transitório: a fila entrega o aviso de novo. */
class TenteDeNovo extends Error {}

/**
 * A Woovi manda o aviso da parcela antes de a consulta dela responder (parcela recém-criada: a
 * consulta devolve vazio por alguns instantes). Enquanto o aviso é mais novo que isto, parcela não
 * encontrada é nova tentativa; depois, é parcela que não é da nossa conta e o aviso é ignorado.
 * Meia hora cobre o ciclo inteiro da fila (15,5 min) e fica abaixo do prazo em que o fundador é
 * avisado de aviso sem resolver (2 h): a conferência publica mais uma vez e o aviso se encerra.
 */
export const PRAZO_DA_PARCELA_NOVA_MS = 30 * 60_000

/** Parcela que a Woovi ainda não devolve: nova tentativa no aviso recente, ignorado no antigo. */
function parcelaNaoEncontrada(agora: number, recebidoEm: number): Desfecho {
  if (agora - recebidoEm < PRAZO_DA_PARCELA_NOVA_MS) {
    throw new TenteDeNovo('a parcela ainda não aparece na conta da Woovi')
  }
  return ignorar('parcela não existe na conta da Woovi', true)
}

const PAGA = new Set(['COMPLETED', 'CONCLUDED', 'PAID'])

export function parcelaPaga(parcela: Parcela): boolean {
  return PAGA.has(parcela.status ?? '') || PAGA.has(parcela.statusDaCobranca ?? '')
}

const AUTORIZACAO_ENCERRADA = new Set(['REJECTED', 'CANCELED'])

/**
 * Conta dona de uma recorrência: pela assinatura vinculada; senão, pelo nosso identificador da
 * recorrência, lido na própria Woovi (recorrência criada e não vinculada por um tempo-limite).
 */
async function contaDaRecorrencia(
  deps: DependenciasDoPix,
  woovi: ClienteWoovi,
  idRecorrencia: string,
  /** A recorrência já consultada na Woovi, para não consultar de novo. */
  jaConsultada?: Recorrencia | null,
): Promise<IdConta | null> {
  const vinculada = await contaDaAssinaturaNoProvedor(deps.d1, 'woovi', {
    idNoProvedor: idRecorrencia,
  })
  if (vinculada) return vinculada
  const recorrencia =
    jaConsultada !== undefined ? jaConsultada : await woovi.obterRecorrencia(idRecorrencia)
  const conta = contaDoIdentificador(recorrencia?.identificador ?? null)
  return conta ? idConta(conta) : null
}

function desfechoDoFato(fato: ResultadoDoFato, contexto: string): Desfecho {
  switch (fato.resultado) {
    case 'aplicado':
    case 'repetido':
      return PRONTO
    case 'valor_divergente':
      return ignorar(`reembolso manual: ${contexto} com valor abaixo do preço da assinatura`, true)
    case 'sem_vaga':
      return ignorar(`reembolso manual: ${contexto} pago sem vaga disponível`, true)
    case 'sem_assinatura':
      return ignorar(`reembolso manual: ${contexto} de conta sem assinatura`, true)
    case 'pagamento_desconhecido':
      return ignorar(`conferir à mão: ${contexto} sem pagamento registrado`, true)
    case 'periodo_mudou':
      return ignorar(`reembolso manual: ${contexto} de um período que já foi renovado`, true)
  }
}

async function aplicarPagamento(
  deps: DependenciasDoPix,
  resumo: ResumoDoAviso,
  agora: number,
  recebidoEm: number,
): Promise<Desfecho> {
  const woovi = exigirWoovi(deps)
  if (!resumo.idParcela || !resumo.idRecorrencia) return ignorar('aviso sem parcela')
  const parcela = await woovi.obterParcela(resumo.idParcela)
  if (!parcela) return parcelaNaoEncontrada(agora, recebidoEm)
  if (parcela.idDaRecorrencia && parcela.idDaRecorrencia !== resumo.idRecorrencia) {
    return ignorar('parcela de outra recorrência', true)
  }
  if (!parcelaPaga(parcela)) throw new TenteDeNovo('a parcela ainda não consta como paga na Woovi')
  return aplicarParcelaPaga(deps, woovi, parcela, resumo.idRecorrencia, agora, resumo.valorCentavos)
}

/**
 * Parcela já conferida na Woovi como paga, desta recorrência: ativa ou renova a assinatura da conta
 * dona. Caminho único do pagamento do Pix, usado pelo aviso e pela conferência do motor quando o
 * aviso não chega (`conferencia.ts`). Idempotente pela parcela (`registrarPagamentoConfirmado`).
 */
export async function aplicarParcelaPaga(
  deps: DependenciasDoPix,
  woovi: ClienteWoovi,
  parcela: Parcela,
  idRecorrencia: string,
  agora: number,
  valorDoAviso: number | null = null,
): Promise<Desfecho> {
  const valorCentavos = parcela.valorCentavos ?? valorDoAviso
  if (valorCentavos === null) return ignorar('conferir à mão: parcela paga sem valor', true)

  // O valor da recorrência é o combinado quando ela foi criada: é ele que vale para a parcela da
  // recorrência vinculada, mesmo que o preço da assinatura tenha sido recalculado depois.
  const recorrencia = await woovi.obterRecorrencia(idRecorrencia)
  // O vendedor adicional (seção 16) tem recorrência e pagamentos próprios.
  const doAdicional = await adicionalDaRecorrencia(deps, woovi, idRecorrencia, recorrencia)
  if (doAdicional) {
    return aplicarParcelaPagaDoAdicional(
      deps,
      doAdicional,
      parcela,
      idRecorrencia,
      agora,
      valorDoAviso,
    )
  }
  return aplicarParcelaDaAssinatura(
    deps,
    woovi,
    parcela,
    idRecorrencia,
    recorrencia,
    valorCentavos,
    agora,
  )
}

/** O caminho de sempre da parcela da assinatura (fora do adicional). */
async function aplicarParcelaDaAssinatura(
  deps: DependenciasDoPix,
  woovi: ClienteWoovi,
  parcela: Parcela,
  idRecorrencia: string,
  recorrencia: Recorrencia | null,
  valorCentavos: number,
  agora: number,
): Promise<Desfecho> {
  const contaId = await contaDaRecorrencia(deps, woovi, idRecorrencia, recorrencia)
  if (!contaId) return ignorar('reembolso manual: parcela paga de recorrência sem conta', true)
  const repo = repositorioDeAssinaturas(deps.d1, contaId)
  const fato = await repo.registrarPagamentoConfirmado({
    provedor: 'woovi',
    idNoProvedor: parcela.id,
    valorCentavos,
    pagoEm: agora,
    agora,
    recorrencia: { id: idRecorrencia, valorCentavos: recorrencia?.valorCentavos ?? null },
  })
  const desfecho = desfechoDoFato(fato, 'Pix Automático')
  if (desfecho.ok) {
    // A recorrência que pagou é a que vale daqui em diante (as próximas parcelas, a recusa e o
    // cancelamento vêm dela). Acontece quando a criação não chegou a ser vinculada.
    const assinatura = await repo.obter()
    if (assinatura && assinatura.meio !== 'pix_automatico') {
      // A conta já trocou de meio (cartão) e este aviso é de uma parcela da recorrência antiga,
      // possivelmente reprocessado horas depois. O cartão guardado não pode ser trocado pela
      // recorrência do Pix: a assinatura segue no meio atual.
      console.error('aviso da Woovi pede ação do fundador', {
        motivo:
          'conferir à mão: parcela do Pix paga numa conta que hoje assina por outro meio (conferir cobrança em dobro)',
      })
    } else if (
      assinatura &&
      (assinatura.provedor !== 'woovi' || assinatura.idNoProvedor !== idRecorrencia)
    ) {
      if (assinatura.provedor === 'woovi' && assinatura.idNoProvedor) {
        console.error('aviso da Woovi pede ação do fundador', {
          motivo:
            'conferir à mão: parcela paga por outra recorrência da conta (cancelar a que sobrar)',
        })
      }
      await repo.vincularProvedor({ provedor: 'woovi', idNoProvedor: idRecorrencia, agora })
    }
  }
  return desfecho
}

async function aplicarFalha(
  deps: DependenciasDoPix,
  resumo: ResumoDoAviso,
  agora: number,
  recebidoEm: number,
): Promise<Desfecho> {
  const woovi = exigirWoovi(deps)
  if (!resumo.idParcela || !resumo.idRecorrencia) return ignorar('aviso sem parcela')
  const parcela = await woovi.obterParcela(resumo.idParcela)
  if (!parcela) return parcelaNaoEncontrada(agora, recebidoEm)
  if (parcela.idDaRecorrencia && parcela.idDaRecorrencia !== resumo.idRecorrencia) {
    return ignorar('parcela de outra recorrência', true)
  }
  // Paga depois do aviso de recusa (não deveria acontecer): vale o pagamento, que tem aviso próprio.
  if (parcelaPaga(parcela)) return ignorar('parcela recusada consta paga na Woovi')

  const doAdicional = await adicionalDaRecorrencia(deps, woovi, resumo.idRecorrencia)
  if (doAdicional) {
    return aplicarFalhaDoAdicional(deps, doAdicional, parcela, resumo.idRecorrencia, agora, {
      valorCentavos: resumo.valorCentavos,
      motivo: resumo.motivo,
    })
  }

  const contaId = await contaDaRecorrencia(deps, woovi, resumo.idRecorrencia)
  if (!contaId) return ignorar('recusa de recorrência sem conta')
  const repo = repositorioDeAssinaturas(deps.d1, contaId)
  const assinatura = await repo.obter()
  // Recusa de uma recorrência antiga não mexe na assinatura atual. Vale para a recorrência trocada
  // por outra e para a conta que trocou de meio: o aviso pode ser reprocessado até 3 dias depois
  // (conferência do motor), quando a pessoa já voltou pagando com cartão. Sem esta guarda, a
  // recusa antiga poria a assinatura paga em nova tentativa e adiantaria a cobrança do cartão.
  if (assinatura && assinatura.meio !== 'pix_automatico') {
    return ignorar('recusa do Pix de uma conta que não assina mais por Pix Automático')
  }
  if (assinatura?.provedor === 'woovi' && assinatura.idNoProvedor !== resumo.idRecorrencia) {
    return ignorar('recusa de uma recorrência que não é mais a da assinatura')
  }
  const fato = await repo.registrarFalhaDeCobranca({
    provedor: 'woovi',
    idNoProvedor: resumo.idParcela,
    valorCentavos: parcela.valorCentavos ?? resumo.valorCentavos ?? undefined,
    erro: `Pix Automático recusado pelo banco${resumo.motivo ? ` (${resumo.motivo})` : ''}`,
    // A Woovi só manda a recusa depois da última das novas tentativas dela (até 7 dias): não há
    // outra tentativa a esperar, e a assinatura vence na hora (decisão do fundador, 26/11/2026).
    definitiva: true,
    agora,
  })
  return desfechoDoFato(fato, 'recusa do Pix Automático')
}

async function aplicarCancelamento(
  deps: DependenciasDoPix,
  resumo: ResumoDoAviso,
  agora: number,
): Promise<Desfecho> {
  const woovi = exigirWoovi(deps)
  if (!resumo.idRecorrencia) return ignorar('aviso sem recorrência')
  const recorrencia = await woovi.obterRecorrencia(resumo.idRecorrencia)
  if (!recorrencia) return ignorar('recorrência não existe na conta da Woovi', true)
  const encerrada =
    AUTORIZACAO_ENCERRADA.has(recorrencia.autorizacao ?? '') || recorrencia.status === 'INACTIVE'
  if (!encerrada) return ignorar('a recorrência continua autorizada na Woovi')

  const doAdicional = await adicionalDaRecorrencia(deps, woovi, resumo.idRecorrencia, recorrencia)
  if (doAdicional) {
    return aplicarCancelamentoDoAdicional(deps, doAdicional, resumo.idRecorrencia, agora)
  }

  const contaId = await contaDaRecorrencia(deps, woovi, resumo.idRecorrencia)
  if (!contaId) return ignorar('cancelamento de recorrência sem conta')
  const repo = repositorioDeAssinaturas(deps.d1, contaId)
  const assinatura = await repo.obter()
  // Só a recorrência vinculada manda na assinatura: a recusa de um QR code antigo não cancela a nova.
  if (
    !assinatura ||
    assinatura.meio !== 'pix_automatico' ||
    assinatura.provedor !== 'woovi' ||
    assinatura.idNoProvedor !== resumo.idRecorrencia
  ) {
    return ignorar('cancelamento de uma recorrência que não é a da assinatura')
  }
  const fato = await repo.registrarCancelamento({ agora, pedidoPeloUsuario: false })
  // A assinatura cancelada no banco leva os vendedores adicionais junto, na hora (seção 16). O
  // complemento de sites (seção 19) não: este aviso também chega quando a própria pessoa cancela
  // pelo app, e pode chegar antes de a rota do Pix gravar "Manter só os sites" (a recorrência do
  // complemento cancelada na Woovi não volta). A cascata do complemento fica com o pedido de
  // cancelamento da pessoa e, sem ele, com a rotina dos sites (`contasComComplementoSemAssinatura`).
  if (fato.resultado === 'aplicado' || fato.resultado === 'repetido') {
    const recorrencias = await repositorioDeCobrancaDosAdicionais(
      deps.d1,
      contaId,
    ).cancelarTodosEmCascata(agora)
    for (const id of recorrencias) await cancelarRecorrenciaDoAdicional(deps.woovi, id)
  }
  return desfechoDoFato(fato, 'cancelamento')
}

/** Até quando um pagamento por Pix ainda pode ser devolvido ou contestado (o MED vai a 80 dias). */
export const JANELA_DOS_PAGAMENTOS_DEVOLVIDOS_MS = 100 * DIA_MS
/** Quantos pagamentos recentes são conferidos na Woovi para achar o Pix devolvido ou contestado. */
export const LIMITE_DE_PAGAMENTOS_CONFERIDOS = 60
/**
 * O reembolso pelo painel devolve o Pix na Woovi e só depois grava o estorno no PJ Closer: o aviso da
 * devolução pode chegar no meio. Enquanto o aviso é mais novo que isto e o pagamento ainda consta
 * pago, é nova tentativa; depois disso, a devolução foi feita por fora e o fundador é avisado.
 */
export const ESPERA_DO_REEMBOLSO_PELO_PAINEL_MS = 10 * 60_000

interface PagamentoDoPix {
  id: string
  contaId: IdConta
  estado: string
  valorCentavos: number
  /** Tipo do pagamento da assinatura. */
  tipo?: string
  /** Pagamento de vendedor adicional (`pagamentos_de_adicionais`), não da assinatura. */
  adicionalId?: string
}

const CAMPOS_DO_PAGAMENTO = {
  id: pagamentos.id,
  contaId: pagamentos.contaId,
  idNoProvedor: pagamentos.idNoProvedor,
  estado: pagamentos.estado,
  valorCentavos: pagamentos.valorCentavos,
  tipo: pagamentos.tipo,
}

/**
 * O pagamento de assinatura a que o aviso de devolução ou de contestação se refere. O aviso traz o
 * `endToEndId` do Pix, e o PJ Closer guarda a parcela: a ligação entre os dois só existe na Woovi.
 * Por isso os pagamentos recentes por Pix são consultados lá, um a um, até achar a parcela com esse
 * Pix. `null` se nenhum bate (devolução de outra coisa da conta da Woovi).
 */
async function pagamentoDoPix(
  d1: D1Database,
  woovi: ClienteWoovi,
  ids: string[],
  agora: number,
): Promise<PagamentoDoPix | null> {
  if (ids.length === 0) return null
  const plataforma = entreContas(d1, 'aviso de pagamento: achar o Pix devolvido ou contestado')
  // Formato antigo do aviso: já vem com o identificador da parcela.
  const [direto] = await plataforma
    .selecionarCampos(
      CAMPOS_DO_PAGAMENTO,
      pagamentos,
      and(eq(pagamentos.provedor, 'woovi'), inArray(pagamentos.idNoProvedor, ids)),
    )
    .limit(1)
  if (direto) return direto

  const recentes = await plataforma
    .selecionarCampos(
      CAMPOS_DO_PAGAMENTO,
      pagamentos,
      and(
        eq(pagamentos.provedor, 'woovi'),
        inArray(pagamentos.estado, ['pago', 'reembolsado']),
        gte(pagamentos.pagoEm, agora - JANELA_DOS_PAGAMENTOS_DEVOLVIDOS_MS),
      ),
    )
    .orderBy(desc(pagamentos.pagoEm))
    .limit(LIMITE_DE_PAGAMENTOS_CONFERIDOS)
  for (const pagamento of recentes) {
    if (!pagamento.idNoProvedor) continue
    const parcela = await woovi.obterParcela(pagamento.idNoProvedor)
    if (parcela?.endToEndId && ids.includes(parcela.endToEndId)) return pagamento
  }
  // Pagamentos dos vendedores adicionais (tabela própria), pelo mesmo caminho.
  const doAdicional = await pagamentosDoPixDeAdicionais(
    d1,
    agora - JANELA_DOS_PAGAMENTOS_DEVOLVIDOS_MS,
    LIMITE_DE_PAGAMENTOS_CONFERIDOS,
  )
  for (const pagamento of doAdicional) {
    if (!pagamento.idNoProvedor) continue
    const casa =
      ids.includes(pagamento.idNoProvedor) ||
      (await woovi
        .obterParcela(pagamento.idNoProvedor)
        .then((parcela) => Boolean(parcela?.endToEndId && ids.includes(parcela.endToEndId))))
    if (casa) {
      return {
        id: pagamento.id,
        contaId: pagamento.contaId,
        estado: pagamento.estado,
        valorCentavos: pagamento.valorCentavos,
        adicionalId: pagamento.adicionalId,
      }
    }
  }
  return null
}

/**
 * A devolução nunca muda a assinatura sozinha: a assinatura do aviso é a mesma para todas as contas
 * da Woovi, e a API não tem consulta que confirme a devolução de uma parcela do Pix Automático.
 * - Pagamento que já consta reembolsado: é a devolução do reembolso feito pelo painel. Nada a fazer.
 * - Devolução de um desconto feito à mão (fila única `devolucoes_de_pix`: desconto de
 *   permanência), com o valor da pendência deste pagamento: fecha a
 *   pendência e pronto. Não é reembolso: não marca o pagamento, não encerra a assinatura e não avisa
 *   o fundador (ele mesmo devolveu).
 * - Pagamento que consta pago: devolução feita por fora (painel da Woovi, MED). O fundador é
 *   avisado no Telegram e decide.
 * - Nenhum pagamento de assinatura com esse Pix: devolução de outra coisa da conta da Woovi. Fica
 *   só no registro, sem Telegram.
 */
async function aplicarDevolucao(
  deps: DependenciasDoPix,
  resumo: ResumoDoAviso,
  agora: number,
  recebidoEm: number,
): Promise<Desfecho> {
  const woovi = exigirWoovi(deps)
  const pagamento = await pagamentoDoPix(deps.d1, woovi, resumo.idsDaDevolucao, agora)
  if (!pagamento) {
    return ignorar('conferir à mão: devolução sem pagamento de assinatura conhecido', true)
  }
  const rejeitada = resumo.tipo === 'devolucao_rejeitada'
  if (!rejeitada) {
    if (pagamento.estado === 'reembolsado') return PRONTO
    // Devolução de desconto feita à mão pelo painel da Woovi (permanência). Não é
    // reembolso: a pendência da fila única fica devolvida e nada vai ao fundador.
    // O do vendedor adicional também é esperado: casa pelas parcelas do desconto dele, pelo valor.
    const devolucoes = repositorioDeDevolucoes(deps.d1, pagamento.contaId)
    const desconto = pagamento.adicionalId
      ? await devolucoes.fecharDescontoDoAdicionalPeloAviso(
          { adicionalId: pagamento.adicionalId, valorCentavos: pagamento.valorCentavos },
          resumo.valorCentavos ?? null,
          agora,
        )
      : await devolucoes.fecharPeloAvisoDaWoovi(pagamento, resumo.valorCentavos ?? null, agora)
    if (desconto) return PRONTO
    if (agora - recebidoEm < ESPERA_DO_REEMBOLSO_PELO_PAINEL_MS) {
      throw new TenteDeNovo('devolução recente: esperando o registro do reembolso pelo painel')
    }
  }
  await avisarDevolucaoDoPix(
    deps.d1,
    pagamento.contaId,
    {
      referencia: resumo.referencia ?? resumo.idsDaDevolucao[0],
      valorCentavos: resumo.valorCentavos ?? pagamento.valorCentavos,
      rejeitada,
      motivo: resumo.motivo,
      jaReembolsado: pagamento.estado === 'reembolsado',
    },
    agora,
  )
  return ignorar(
    rejeitada
      ? 'conferir à mão: a devolução de um pagamento de assinatura não foi concluída na Woovi'
      : 'conferir à mão: devolução de um pagamento de assinatura (confirmar na Woovi e registrar o estorno)',
    true,
  )
}

/**
 * Contestação (MED) de um Pix: aberta, aceita, rejeitada ou cancelada. Só avisa o fundador, com a
 * conta quando o Pix é de uma assinatura; a assinatura e o acesso não mudam. Sem pagamento
 * conhecido o aviso sai do mesmo jeito (sem a conta): contestação é rara e não pode passar calada.
 */
async function aplicarContestacao(
  deps: DependenciasDoPix,
  resumo: ResumoDoAviso,
  agora: number,
): Promise<Desfecho> {
  const fase = faseDaContestacao(resumo.evento)
  const pix = resumo.referencia ?? resumo.idsDaDevolucao[0]
  if (!fase || !pix) return ignorar('aviso de contestação sem o Pix contestado')
  const pagamento = await pagamentoDoPix(deps.d1, exigirWoovi(deps), resumo.idsDaDevolucao, agora)
  await avisarContestacao(
    deps.d1,
    pagamento?.contaId ?? null,
    {
      provedor: 'woovi',
      fase,
      referencia: pix,
      valorCentavos: pagamento?.valorCentavos ?? null,
      motivo: resumo.motivo,
    },
    agora,
  )
  return ignorar(
    pagamento
      ? `conferir à mão: contestação ${fase} de um pagamento de assinatura`
      : `conferir à mão: contestação ${fase} sem pagamento de assinatura conhecido`,
    true,
  )
}

async function aplicar(
  deps: DependenciasDoPix,
  resumo: ResumoDoAviso,
  agora: number,
  /** Quando o aviso chegou (`avisos_recebidos.recebidoEm`). */
  recebidoEm: number,
): Promise<Desfecho> {
  switch (resumo.tipo) {
    case 'pagamento':
      return aplicarPagamento(deps, resumo, agora, recebidoEm)
    case 'falha':
      return aplicarFalha(deps, resumo, agora, recebidoEm)
    case 'cancelamento':
      return aplicarCancelamento(deps, resumo, agora)
    case 'devolucao':
    case 'devolucao_rejeitada':
      return aplicarDevolucao(deps, resumo, agora, recebidoEm)
    case 'contestacao':
      return aplicarContestacao(deps, resumo, agora)
  }
}

/**
 * Trata um aviso da Woovi gravado em `avisos_recebidos`. Para o módulo `cobranca` do motor, no
 * evento `cobranca.aviso`:
 *
 *   const r = await tratarAvisoDaWoovi(evento.avisoId, dependenciasDoPix(contexto.ambiente), contexto.agora)
 *   if (r !== 'nao_e_woovi') return
 *
 * Lança erro quando o tratamento deve ser repetido pela fila.
 */
export async function tratarAvisoDaWoovi(
  avisoId: string,
  deps: DependenciasDoPix,
  agora: number,
): Promise<ResultadoDoTratamento> {
  const avisos = repositorioDeAvisos(deps.d1)
  const aviso = await avisos.obter(avisoId)
  if (!aviso) return 'ja_tratado'
  if (aviso.provedor !== 'woovi') return 'nao_e_woovi'
  if (!avisos.pendente(aviso)) return 'ja_tratado'

  const resumo = resumoGravado(aviso.corpo)
  if (!resumo) {
    await avisos.marcarIgnorado(avisoId, 'aviso da Woovi ilegível', agora)
    return 'ignorado'
  }

  let desfecho: Desfecho
  try {
    desfecho = await aplicar(deps, resumo, agora, aviso.recebidoEm)
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro)
    await avisos.registrarFalha(avisoId, mensagem, agora)
    if (!(erro instanceof TenteDeNovo)) {
      console.error('aviso da Woovi não tratado', {
        avisoId,
        evento: resumo.evento,
        erro: mensagem,
      })
    }
    throw erro
  }

  if (desfecho.ok) {
    await avisos.marcarProcessado(avisoId, agora)
    return 'processado'
  }
  if (desfecho.alerta) {
    console.error('aviso da Woovi pede ação do fundador', {
      avisoId,
      evento: resumo.evento,
      motivo: desfecho.motivo,
    })
  }
  await avisos.marcarIgnorado(avisoId, desfecho.motivo, agora)
  return 'ignorado'
}
