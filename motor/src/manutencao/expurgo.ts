// Expurgo e retenção. Duas tarefas, ambas em lotes pequenos,
// idempotentes (o que ficar para trás sai na execução seguinte). O único provedor chamado é o de
// WhatsApp, para remover a instância de conta apagada que ainda tinha conexão viva:
//
// 1. Empresa buscada e nunca abordada é apagada 30 dias depois da busca que a trouxe, desde que o
//    usuário não tenha informado um número para ela (`origem_do_telefone = 'usuario'`, do tempo da
//    lista "Para contato manual", fica). O lead importado de planilha (`origem = 'planilha'`, número
//    do usuário) sai pelas mesmas regras e no mesmo prazo, contado da importação. Não sai a empresa que está na fila de uma campanha
//    esperando envio nem a que tem conversa com a conta.
// 2. Conta cancelada tem tudo apagado na data gravada em `contas.apagar_em`: 30 dias depois do
//    fim do período já pago ou, sem período pago em curso (assinatura encerrada ou nunca paga), 30
//    dias depois do pedido de cancelamento. Quem grava a data é o cancelamento
//    (`registrarCancelamento`, em `shared/db/repos/assinaturas`). Conta antiga sem `apagar_em`
//    sai em `cancelada_em` + 30 dias. Só vale o cancelamento PEDIDO
//    PELO PRÓPRIO USUÁRIO, que é a marca em `contas`: assinatura vencida, encerrada por falta de
//    pagamento, estornada ou cancelada pelo provedor (`assinaturas.*`) não dispara o apagamento,
//    e os dados ficam guardados (decisão do fundador). Os avisos do WhatsApp recebidos pelas
//    conexões da conta (`avisos_recebidos`, com o texto das mensagens) saem junto. Ficam a lista de bloqueio global
//    (permanente, sem chave estrangeira para a conta, agora com a origem anulada) e o cache de
//    verificação de WhatsApp (global).
//    A conta do fundador nunca é apagada por aqui, nem a conta com trial em vigor ou isenta da
//    cobrança (o fundador deu acesso a ela depois do cancelamento). O trial que acaba sem
//    pagamento devolve a marca, com `apagar_em` = fim do trial + 30 dias (`fim-do-trial.ts`, que
//    roda antes desta tarefa); a isenção removida devolve a marca na própria ação, com `apagar_em`
//    = remoção + 30 dias.
//
// 3. Conta com pedido de exclusão (`contas.exclusao_pedida_em`): apagada na rodada seguinte ao fim
//    do prazo para desistir (`PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS`, 7 dias) e sem as exceções do
//    item 2 (trial em vigor, isenção). O fundador nunca. Só espera a rede de segurança encerrar na
//    Woovi a recorrência do Pix de um adicional cancelado (senão o Pix cobraria uma conta que não
//    existe mais).
//    A recorrência da assinatura (inclusive a do Pix Automático aberto e ainda não autorizado, com
//    a assinatura `pendente`) é encerrada na Woovi pelo próprio apagamento, logo no começo; se a
//    Woovi falhar ou não estiver configurada, a conta espera a próxima execução.
//
// O que o apagamento (itens 2 e 3) faz além de apagar as linhas da conta:
// - antes de apagar os pagamentos, copia os pagos e reembolsados (assinatura e adicionais) para
//   `registros_de_cobranca`, sem dono nem dado pessoal, por 5 anos;
// - anula a origem dos bloqueios e a conta-alvo das ações do painel, e apaga os avisos ao fundador
//   da conta (o texto traz nome e e-mail);
// - só na exclusão: grava a marca contra novo teste grátis (hash do e-mail e do WhatsApp, 12
//   meses) e, no fim, a auditoria `excluir_conta` sem dado pessoal.
// Os registros de cobrança e as marcas vencidos saem em toda execução (`apagarContasCanceladas`).
//
// Não há rotina de renovação dos dados do Google: o lead fica como foi encontrado até sair.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../shared/contratos/conta'
import { PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS } from '../../../shared/contratos/exclusao'
import { DIA_MS, type Instante } from '../../../shared/contratos/tempo'
import { daConta, entreContas, global } from '../../../shared/db/dono'
import {
  aceites,
  assinaturas,
  avisosRecebidos,
  buscas,
  campanhas,
  conexoes,
  contas,
  conversas,
  eventosDeSaude,
  filaDeEnvio,
  leads,
  mensagens,
  pagamentos,
  passagens,
  usuarios,
} from '../../../shared/db/esquema'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import {
  copiarRegistrosDeCobranca,
  expurgarRegistrosEMarcasVencidos,
  gravarMarcasDeTesteGratis,
  limparRastrosDaConta,
  registrarExclusaoConcluida,
} from '../../../shared/db/repos/exclusao/exclusao'
import type { Orcamento } from './orcamento'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

/** Lead nunca abordado fica 30 dias. */
export const RETENCAO_DO_LEAD_MS = 30 * DIA_MS
/**
 * Reserva para a conta cancelada sem `apagar_em` gravado: 30 dias depois da marca de cancelamento.
 * A regra em vigor (30 dias depois do fim do período pago) já vem calculada em `apagar_em`.
 */
export const RETENCAO_DA_CONTA_CANCELADA_MS = 30 * DIA_MS

/** O D1 aceita no máximo 100 parâmetros por consulta: o lote de leads fica abaixo disso. */
export const LOTE_DE_LEADS = 80
/** Linhas apagadas por consulta no apagamento de uma conta. */
export const LOTE_DA_CONTA = 200
/** Contas canceladas lidas por execução. */
export const CONTAS_POR_EXECUCAO = 5

// ---------------------------------------------------------------------------------------------
// Leads nunca abordados
// ---------------------------------------------------------------------------------------------

/** Lead que pode sair: nunca abordado, buscado há 30 dias ou mais e sem uso pela conta. */
function leadExpirado(agora: Instante): SQL {
  return and(
    isNull(leads.abordadoEm),
    lte(leads.criadoEm, agora - RETENCAO_DO_LEAD_MS),
    // O número do Google ou da planilha importada (melhorias do feedback, tema 7): o informado pelo
    // usuário na antiga lista de contato manual fica.
    or(eq(leads.origemDoTelefone, 'google'), eq(leads.origem, 'planilha')),
    // Na fila de uma campanha, esperando envio: o usuário escolheu a empresa e ela ainda vai sair.
    sql`not exists (select 1 from ${filaDeEnvio} where ${filaDeEnvio.contaId} = ${leads.contaId} and ${filaDeEnvio.leadId} = ${leads.id} and ${filaDeEnvio.estado} in ('pendente', 'enviando'))`,
    // Com conversa da conta (pelo lead ou pelo telefone: quem escreveu antes por conta própria).
    sql`not exists (select 1 from ${conversas} where ${conversas.contaId} = ${leads.contaId} and ${conversas.leadId} = ${leads.id})`,
    sql`not exists (select 1 from ${conversas} where ${conversas.contaId} = ${leads.contaId} and ${conversas.telefone} = ${leads.telefone})`,
  ) as SQL
}

/** Apaga, em lotes, os leads nunca abordados há 30 dias ou mais. Devolve quantos saíram. */
export async function expurgarLeadsNuncaAbordados(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento,
): Promise<number> {
  const escopo = entreContas(d1, 'expurgo: lead buscado e nunca abordado sai em 30 dias')
  let apagados = 0
  while (orcamento.resta()) {
    const lote = await escopo
      .selecionarCampos({ id: leads.id }, leads, leadExpirado(agora))
      .limit(LOTE_DE_LEADS)
    if (lote.length === 0) break
    const ids = lote.map((linha) => linha.id)
    // A condição vai de novo no apagamento: se o lead entrou numa campanha no meio, ele fica.
    const saiu = await escopo
      .apagar(leads, and(inArray(leads.id, ids), leadExpirado(agora)) as SQL)
      .returning({ id: leads.id })
    orcamento.gastar()
    apagados += saiu.length
    if (lote.length < LOTE_DE_LEADS) break
  }
  return apagados
}

// ---------------------------------------------------------------------------------------------
// Contas canceladas
// ---------------------------------------------------------------------------------------------

/**
 * Conta cancelada pelo usuário cuja data de apagamento (`apagar_em`) já chegou. Por garantia, fica
 * de fora a conta com trial em vigor ou isenta da cobrança: o fundador deu acesso a ela depois do
 * cancelamento. O painel já limpa as marcas ao conceder o trial ou isentar; esta conferência cobre
 * a conta que recebeu o acesso antes dessa regra e a marca que voltar por outro caminho.
 */
function canceladaComPrazoVencido(agora: Instante): SQL {
  return and(
    isNotNull(contas.canceladaEm),
    lte(
      sql`coalesce(${contas.apagarEm}, ${contas.canceladaEm} + ${RETENCAO_DA_CONTA_CANCELADA_MS})`,
      agora,
    ),
    sql`(${contas.trialAte} is null or ${contas.trialAte} <= ${agora})`,
    sql`not exists (select 1 from assinaturas isenta where isenta.conta_id = ${contas.contaId} and isenta.meio = 'isenta')`,
  ) as SQL
}

/**
 * Recorrência do Pix Automático de adicional que a rede de segurança ainda não encerrou na Woovi
 * (as mesmas condições de `recorrenciasDeAdicionaisParaEncerrar`, mais a da compra ainda
 * pendente). Com a conta apagada, ninguém mais a encerraria e a Woovi seguiria cobrando.
 */
function semRecorrenciaDoPixPorEncerrar(): SQL {
  return sql.raw(`not exists (select 1 from adicionais r where r.conta_id = contas.id
      and r.meio = 'pix_automatico' and r.provedor = 'woovi' and r.id_no_provedor is not null
      and (r.recorrencia_encerrada is null or r.recorrencia_encerrada <> r.id_no_provedor))`)
}

/**
 * Conta para apagar: cliente (o fundador nunca) com pedido de exclusão (vencido o prazo para
 * desistir, sem as exceções do cancelamento) ou cancelada com o prazo vencido.
 */
function contaParaApagar(agora: Instante): SQL {
  return and(
    ne(contas.papel, 'fundador'),
    or(
      and(
        isNotNull(contas.exclusaoPedidaEm),
        lte(contas.exclusaoPedidaEm, agora - PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS),
        semRecorrenciaDoPixPorEncerrar(),
      ),
      canceladaComPrazoVencido(agora),
    ),
  ) as SQL
}

/**
 * Tabelas da conta com mais linhas, apagadas em lotes antes do resto, das que dependem para as de
 * que dependem. O que sobra (a própria conta, perfil de oferta, estado de envio e as reservas da
 * conta) é pequeno e sai em cascata quando o usuário do login é apagado.
 */
const TABELAS_EM_LOTES = [
  ['mensagens', mensagens],
  ['passagens', passagens],
  ['eventos_de_saude', eventosDeSaude],
  ['fila_de_envio', filaDeEnvio],
  ['conversas', conversas],
  ['leads', leads],
  ['buscas', buscas],
  ['campanhas', campanhas],
  ['pagamentos', pagamentos],
  ['assinaturas', assinaturas],
  ['aceites', aceites],
  ['conexoes', conexoes],
] as const

type TabelaEmLotes = (typeof TABELAS_EM_LOTES)[number][1]

/** Remove a instância no provedor de WhatsApp (`ProvedorWhatsApp.removerConexao`). */
export type RemoverInstancia = (instancia: string) => Promise<void>

/**
 * Encerra na Woovi, se ainda viva, uma recorrência do Pix Automático da assinatura
 * (`encerrarRecorrenciaAntiga`). Quem liga a Woovi passa esta função ao expurgo; sem ela, a conta
 * com recorrência da assinatura fica para depois (com log), para a Woovi não cobrar uma conta que
 * não existe mais (a pessoa ainda pode autorizar no banco um Pix Automático pendente).
 */
export type EncerrarRecorrencia = (idRecorrencia: string) => Promise<void>

export interface ResultadoDoApagamento {
  /** Contas apagadas por completo nesta execução. */
  contas: number
  /** Linhas apagadas por tabela (sem contar o que saiu em cascata com o usuário). */
  linhas: Record<string, number>
  /** Contas que começaram a ser apagadas e continuam na próxima execução. */
  pendentes: number
}

async function apagarLote(
  d1: D1Database,
  tabela: TabelaEmLotes,
  contaId: IdConta,
): Promise<number> {
  const escopo = entreContas(d1, 'expurgo: conta cancelada com a data de apagamento vencida')
  const t = tabela as typeof mensagens
  const saiu = await escopo
    .apagar(
      tabela,
      and(
        eq(t.contaId, contaId),
        sql`${t.id} in (select ${t.id} from ${t} where ${t.contaId} = ${contaId} limit ${LOTE_DA_CONTA})`,
      ) as SQL,
    )
    .returning({ id: t.id })
  return saiu.length
}

/**
 * Avisos do provedor de WhatsApp recebidos pelas conexões da conta (`avisos_recebidos`, tabela
 * global sem `conta_id`). O corpo guarda o texto das mensagens e o nome do contato, então sai com
 * a conta, como as conversas. A ligação é pela instância das conexões da conta, e por isso este
 * passo roda antes de apagar `conexoes`. O provedor manda a instância com um sufixo
 * `_<hexadecimal>` (`instanciasDoAviso`, em `shared/db/repos/conexoes`): vale o nome exato ou o
 * nome seguido de `_`. O nome que o PJ Closer cria nunca tem `_`, então não alcança outra conta.
 */
async function apagarLoteDeAvisos(d1: D1Database, contaId: IdConta): Promise<number> {
  const saiu = await global(d1)
    .apagar(
      avisosRecebidos,
      sql`${avisosRecebidos.id} in (select ${avisosRecebidos.id} from ${avisosRecebidos}
        where exists (select 1 from ${conexoes} c where c.conta_id = ${contaId}
          and (${avisosRecebidos.instancia} = c.instancia
            or ${avisosRecebidos.instancia} like c.instancia || '\\_%' escape '\\'))
        limit ${LOTE_DA_CONTA})`,
    )
    .returning({ id: avisosRecebidos.id })
  return saiu.length
}

/** A conta continua cancelada e vencida? (Pode ter sido reativada enquanto a rotina trabalhava.) */
async function aindaParaApagar(d1: D1Database, contaId: IdConta, agora: Instante) {
  const [linha] = await entreContas(d1, 'expurgo: conferir a conta cancelada antes de apagar')
    .selecionarCampos(
      { id: contas.contaId },
      contas,
      and(eq(contas.contaId, contaId), contaParaApagar(agora)),
    )
    .limit(1)
  return linha !== undefined
}

function erroCurto(falha: unknown): string {
  return falha instanceof Error ? falha.message.slice(0, 300) : String(falha)
}

/**
 * Recorrências do Pix Automático das assinaturas da conta (pendente, ativa ou já encerrada: a
 * função confere na Woovi e só cancela a que ainda estiver viva) saem da Woovi antes de a conta
 * sumir. Devolve `false` se alguma não saiu: a conta fica para a próxima execução.
 */
async function encerrarRecorrenciasDaAssinatura(
  d1: D1Database,
  contaId: IdConta,
  linhas: Record<string, number>,
  encerrarRecorrencia?: EncerrarRecorrencia,
): Promise<boolean> {
  const recorrencias = await daConta(d1, contaId).selecionarCampos(
    { idNoProvedor: assinaturas.idNoProvedor },
    assinaturas,
    and(
      eq(assinaturas.meio, 'pix_automatico'),
      eq(assinaturas.provedor, 'woovi'),
      isNotNull(assinaturas.idNoProvedor),
    ) as SQL,
  )
  for (const { idNoProvedor } of recorrencias) {
    if (!encerrarRecorrencia) {
      console.error('expurgo: recorrência do Pix da assinatura sem quem a encerre', { contaId })
      return false
    }
    try {
      await encerrarRecorrencia(idNoProvedor!)
    } catch (falha) {
      console.error('expurgo: encerrar a recorrência do Pix da assinatura', {
        contaId,
        erro: erroCurto(falha),
      })
      return false
    }
    linhas.recorrencias_encerradas = (linhas.recorrencias_encerradas ?? 0) + 1
  }
  return true
}

/** O que o apagamento precisa saber da conta antes de ela sumir. */
async function dadosDaConta(d1: D1Database, contaId: IdConta) {
  const [conta, usuario] = await Promise.all([
    daConta(d1, contaId).primeiro(contas),
    global(d1).primeiro(usuarios, eq(usuarios.id, contaId)),
  ])
  return {
    exclusao: (conta?.exclusaoPedidaEm ?? null) !== null,
    email: usuario?.email ?? null,
    whatsapp: conta?.whatsappPessoal ?? null,
  }
}

/**
 * Apaga os dados de uma conta, em lotes. Devolve `true` se terminou (usuário do login apagado) e
 * `false` se o orçamento acabou antes ou a conta deixou de estar para apagar.
 */
async function apagarConta(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  orcamento: Orcamento,
  linhas: Record<string, number>,
  removerInstancia?: RemoverInstancia,
  encerrarRecorrencia?: EncerrarRecorrencia,
): Promise<boolean> {
  if (!(await aindaParaApagar(d1, contaId, agora))) return false
  const conta = await dadosDaConta(d1, contaId)
  // Primeiro a recorrência da assinatura na Woovi: sem ela encerrada, nada da conta sai.
  if (!(await encerrarRecorrenciasDaAssinatura(d1, contaId, linhas, encerrarRecorrencia))) {
    return false
  }
  // Conexão ainda viva (o normal, na conta cancelada, é ela já ter saído 7 dias depois do
  // vencimento; na exclusão, ela ainda está no ar): a instância sai do WhatsMiau antes de a linha
  // sumir, para não ficar órfã no provedor. Se o provedor falhar, a conta fica para a próxima
  // execução.
  if (removerInstancia) {
    const conexoesDaConta = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    // Todas as instâncias vivas da conta, de todos os vendedores.
    for (const viva of await conexoesDaConta.vivasDaConta()) {
      try {
        await removerInstancia(viva.instancia)
      } catch (falha) {
        console.error('expurgo: remover a instância no provedor', {
          contaId,
          erro: erroCurto(falha),
        })
        return false
      }
      await conexoesDaConta.marcarRemovida(viva.id, agora)
      linhas.instancias_removidas = (linhas.instancias_removidas ?? 0) + 1
    }
  }
  for (;;) {
    if (!orcamento.resta()) return false
    const saiu = await apagarLoteDeAvisos(d1, contaId)
    orcamento.gastar()
    linhas.avisos_recebidos = (linhas.avisos_recebidos ?? 0) + saiu
    if (saiu < LOTE_DA_CONTA) break
  }
  for (const [nome, tabela] of TABELAS_EM_LOTES) {
    if (!(await aindaParaApagar(d1, contaId, agora))) return false
    if (tabela === pagamentos) {
      // Antes do primeiro pagamento sair: os pagos e reembolsados viram registros de cobrança sem
      // dono (os dos adicionais saem na cascata do fim, depois desta cópia).
      // Repetir não duplica.
      if (!orcamento.resta()) return false
      linhas.registros_de_cobranca =
        (linhas.registros_de_cobranca ?? 0) + (await copiarRegistrosDeCobranca(d1, contaId, agora))
    }
    for (;;) {
      if (!orcamento.resta()) return false
      const saiu = await apagarLote(d1, tabela, contaId)
      orcamento.gastar()
      linhas[nome] = (linhas[nome] ?? 0) + saiu
      if (saiu < LOTE_DA_CONTA) break
    }
  }
  if (!orcamento.resta()) return false
  if (!(await aindaParaApagar(d1, contaId, agora))) return false
  // O que sobrevive à conta nas tabelas globais fica sem ela; na exclusão, a marca contra novo
  // teste grátis. As duas coisas repetem sem efeito se a execução parar antes do fim.
  const rastros = await limparRastrosDaConta(d1, contaId, conta.email)
  linhas.bloqueios_sem_origem = (linhas.bloqueios_sem_origem ?? 0) + rastros.bloqueios
  linhas.acoes_sem_conta = (linhas.acoes_sem_conta ?? 0) + rastros.acoesAdministrativas
  linhas.avisos_ao_fundador = (linhas.avisos_ao_fundador ?? 0) + rastros.avisosAoFundador
  if (conta.exclusao) {
    linhas.marcas_de_teste_gratis =
      (linhas.marcas_de_teste_gratis ?? 0) +
      (await gravarMarcasDeTesteGratis(d1, { email: conta.email, whatsapp: conta.whatsapp }, agora))
  }
  orcamento.gastar()
  // Por último, o usuário do login: a conta, o perfil de oferta, o estado de envio, as reservas,
  // os adicionais (com os pagamentos deles, já copiados) e as sessões
  // saem em cascata. A condição repete a conferência dentro da consulta.
  const apagados = await global(d1)
    .apagar(
      usuarios,
      and(
        eq(usuarios.id, contaId),
        sql`exists (select 1 from ${contas} where ${contas.contaId} = ${contaId} and ${contaParaApagar(agora)})`,
      ) as SQL,
    )
    .returning({ id: usuarios.id })
  orcamento.gastar()
  if (apagados.length === 0) return false
  // A auditoria da exclusão, sem dado pessoal: só as contagens desta conta.
  if (conta.exclusao) await registrarExclusaoConcluida(d1, { ...linhas }, agora)
  return true
}

/**
 * Apaga as contas com pedido de exclusão (primeiro) e as canceladas cuja data de apagamento já
 * chegou. Antes, tira os registros de cobrança e as marcas de teste grátis vencidos (uma consulta
 * indexada pela data, fora do orçamento).
 */
export async function apagarContasCanceladas(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento,
  removerInstancia?: RemoverInstancia,
  /** Encerra a recorrência do Pix da assinatura na Woovi. Sem ela, conta com recorrência espera. */
  encerrarRecorrencia?: EncerrarRecorrencia,
): Promise<ResultadoDoApagamento> {
  const resultado: ResultadoDoApagamento = { contas: 0, linhas: {}, pendentes: 0 }
  const vencidos = await expurgarRegistrosEMarcasVencidos(d1, agora)
  if (vencidos.registrosDeCobranca > 0)
    resultado.linhas.registros_de_cobranca_vencidos = vencidos.registrosDeCobranca
  if (vencidos.marcasDeTesteGratis > 0)
    resultado.linhas.marcas_de_teste_gratis_vencidas = vencidos.marcasDeTesteGratis
  if (!orcamento.resta()) return resultado
  const candidatas = await entreContas(
    d1,
    'expurgo: contas com pedido de exclusão ou canceladas com a data de apagamento vencida',
  )
    .selecionarCampos({ id: contas.contaId }, contas, contaParaApagar(agora))
    // O pedido de exclusão primeiro (a promessa é a rodada seguinte ao fim do prazo). Depois, contas sem conexão
    // viva: a que depende do WhatsMiau (e pode ficar presa se ele estiver fora) não toma a vez das
    // outras.
    .orderBy(
      sql`${contas.exclusaoPedidaEm} is null`,
      sql`exists (select 1 from ${conexoes} c where c.conta_id = ${contas.contaId} and c.removida_em is null)`,
      contas.contaId,
    )
    .limit(CONTAS_POR_EXECUCAO)
  for (const { id } of candidatas) {
    const linhasDaConta: Record<string, number> = {}
    const terminou = await apagarConta(
      d1,
      id,
      agora,
      orcamento,
      linhasDaConta,
      removerInstancia,
      encerrarRecorrencia,
    )
    for (const [nome, n] of Object.entries(linhasDaConta))
      resultado.linhas[nome] = (resultado.linhas[nome] ?? 0) + n
    if (terminou) resultado.contas += 1
    else resultado.pendentes += 1
  }
  return resultado
}
