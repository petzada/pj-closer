// Ciclo do agendador de envios (a cada minuto): lê no D1 os vendedores com envio vencido e roda o
// ciclo de cada um (cada vendedor da conta tem a vez, o ritmo e a janela próprios). Antes do ciclo,
// cancela um lote das retomadas vencidas. De hora em hora, encerra as conversas que ficaram sem
// resposta depois da retomada.
import { and, eq } from 'drizzle-orm'
import type { IdConta } from '../../../shared/contratos/conta'
import { DIA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { global } from '../../../shared/db/dono'
import { reservas as tabelaDeReservas } from '../../../shared/db/esquema'
import {
  acompanhamentosSemResposta,
  cancelarRetomadasVencidas,
  vendedoresComEnvioVencido,
  repositorioDeEnvio,
  retomadasSemResposta,
} from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { repositorioDeLeads } from '../../../shared/db/repos/leads/leads'
import {
  repositorioDeReservas,
  telefoneDeComparacao,
} from '../../../shared/db/repos/protecao/protecao'
import {
  DIAS_ATE_A_RETOMADA_VENCER,
  DIAS_ATE_ENCERRAR_APOS_O_ACOMPANHAMENTO,
  retomadaVencida,
  revisarReserva,
} from '../../../shared/regras'
import {
  DIAS_ATE_ENCERRAR_A_CADENCIA,
  proximoPassoDaCadencia,
  retomadasDoTipo,
} from '../../../shared/agentes/cadencia'
import { processarConta, type DependenciasDaCampanha, type ResultadoDaConta } from './conta'
import { conversasDaCampanha } from './conversas'
import {
  janelaDoVendedor,
  repositorioDeVendedores,
} from '../../../shared/db/repos/vendedores/vendedores'
import type { IdVendedor } from '../../../shared/contratos/vendedor'

/**
 * Vendedores atendidos por ciclo, os mais atrasados primeiro. Os demais ficam para o minuto seguinte.
 * (O nome ficou do tempo de um vendedor por conta.)
 */
export const CONTAS_POR_CICLO = 20
/** Vendedores tratados ao mesmo tempo (um Worker abre poucas conexões de saída simultâneas). */
export const CONTAS_EM_PARALELO = 4
/** Depois disto o ciclo não começa conta nova: o próximo gatilho já vem. */
export const TEMPO_DO_CICLO_MS = 40_000
/** Minuto da hora em que roda a varredura de encerramento. */
export const MINUTO_DO_ENCERRAMENTO = 30
/** Conversas encerradas por varredura. */
export const ENCERRAMENTOS_POR_VARREDURA = 50
/**
 * Retomadas vencidas canceladas por minuto (`cancelarVencidas`). Um minuto cancela bem mais do que
 * vence: em 07/12/2026 havia 2.237 retomadas pendentes no total.
 */
export const RETOMADAS_VENCIDAS_POR_CICLO = 100
/** A varredura olha as retomadas vencidas nos últimos dias; o que é mais antigo já passou por ela. */
const DIAS_DA_VARREDURA = 14

export type ResultadoDoCiclo = { contaId: IdConta; vendedorId: IdVendedor } & (
  ResultadoDaConta | { resultado: 'erro'; erro: string }
)

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 500)
}

/**
 * Processa as contas com envio vencido. Aguenta ciclos sobrepostos (cada conta e cada item são
 * tomados de forma atômica no banco) e erro em uma conta não impede as outras.
 */
export async function rodarCiclo(deps: DependenciasDaCampanha): Promise<ResultadoDoCiclo[]> {
  const inicio = deps.relogio()
  const naVez = await vendedoresComEnvioVencido(deps.d1, inicio, CONTAS_POR_CICLO)
  const resultados: ResultadoDoCiclo[] = []

  let proxima = 0
  const trabalhar = async () => {
    while (proxima < naVez.length && deps.relogio() - inicio < TEMPO_DO_CICLO_MS) {
      const { contaId, vendedorId } = naVez[proxima++]
      try {
        resultados.push({
          contaId,
          vendedorId,
          ...(await processarConta(deps, contaId, vendedorId)),
        })
      } catch (erro) {
        // O vendedor fica com a vez tomada e volta sozinho em alguns minutos.
        console.error('campanha: ciclo da conta falhou', { contaId, vendedorId, erro: texto(erro) })
        resultados.push({ contaId, vendedorId, resultado: 'erro', erro: texto(erro) })
      }
    }
  }
  await Promise.all(Array.from({ length: CONTAS_EM_PARALELO }, trabalhar))
  return resultados
}

/**
 * Encerra as conversas que seguem sem resposta depois da última retomada (`proximoPassoDaCadencia`
 * decide quando; RF19) e aplica a regra de reserva: vencida e sem conversa ativa, o lead volta à busca.
 * Devolve quantas encerrou.
 */
export async function encerrarSemResposta(deps: DependenciasDaCampanha): Promise<number> {
  const { d1 } = deps
  const agora = deps.relogio()
  const vencidas = agora - DIAS_ATE_ENCERRAR_A_CADENCIA * DIA_MS
  const candidatas = await retomadasSemResposta(
    d1,
    { de: vencidas - DIAS_DA_VARREDURA * DIA_MS, ate: vencidas },
    ENCERRAMENTOS_POR_VARREDURA,
  )

  let encerradas = 0
  for (const candidata of candidatas) {
    const { contaId, vendedorId } = candidata
    try {
      const conta = await repositorioDeContas(d1, contaId).obter()
      if (!conta) continue
      // A janela é a do vendedor da retomada. Sem ele no banco, a conta está inconsistente: avisa
      // no log em vez de seguir calado com a janela padrão.
      const vendedor = await repositorioDeVendedores(d1, contaId).obter(vendedorId)
      if (!vendedor)
        console.error('campanha: vendedor da retomada não existe', {
          evento: 'campanha_vendedor_ausente',
          contaId,
          vendedorId,
          conversaId: candidata.conversaId,
        })
      // Vale a última retomada que saiu: depois da 1ª, a 2ª ainda pode vir.
      const enviados = await repositorioDeEnvio(d1, contaId, vendedorId).enviadosAoLead(
        candidata.leadId,
      )
      if (enviados.at(-1)?.enviadoEm !== candidata.enviadaEm) continue
      const passo = proximoPassoDaCadencia({
        retomadasFeitas: enviados.filter((enviado) => retomadasDoTipo(enviado.tipo) > 0).length,
        ultimoInicioEm: candidata.enviadaEm,
        leadRespondeu: false,
        janela: janelaDoVendedor(vendedor),
      })
      // A próxima retomada ainda pode sair: não encerra. Se ela já venceu sem sair (cancelada ou
      // presa na fila), a cadência acabou e a conversa encerra como depois da última.
      if (passo.acao === 'retomar' && !retomadaVencida(passo.naoAntesDe, agora)) continue
      if (passo.acao === 'encerrar' && passo.naoAntesDe > agora) continue
      if (passo.acao === 'nenhuma') continue
      if (
        !(await conversasDaCampanha(d1, contaId).encerrarSemResposta(candidata.conversaId, agora))
      )
        continue
      encerradas += 1

      // Regra de reserva: a conversa não está mais ativa.
      const lead = await repositorioDeLeads(d1, contaId).obter(candidata.leadId)
      if (!lead) continue
      const reserva = await global(d1).primeiro(
        tabelaDeReservas,
        and(
          eq(tabelaDeReservas.telefone, telefoneDeComparacao(lead.telefone)),
          eq(tabelaDeReservas.reservadaPor, contaId),
        ),
      )
      if (!reserva) continue
      const revisao = revisarReserva(reserva, { agora, conversaAtiva: false, fechado: false })
      if (revisao.acao === 'liberar') {
        await repositorioDeReservas(d1).liberar(lead.telefone, contaId)
      }
    } catch (erro) {
      console.error('campanha: não foi possível encerrar a conversa sem resposta', {
        contaId,
        conversaId: candidata.conversaId,
        erro: texto(erro),
      })
    }
  }
  return encerradas
}

/**
 * Encerra as conversas que seguem sem resposta `DIAS_ATE_ENCERRAR_APOS_O_ACOMPANHAMENTO` dias depois
 * do acompanhamento (o follow-up único de quem parou no meio da conversa). Se o lead voltar, a
 * conversa reabre como no silêncio depois da retomada. Devolve quantas encerrou.
 */
export async function encerrarAposAcompanhamento(deps: DependenciasDaCampanha): Promise<number> {
  const { d1 } = deps
  const agora = deps.relogio()
  const vencidas = agora - DIAS_ATE_ENCERRAR_APOS_O_ACOMPANHAMENTO * DIA_MS
  const candidatas = await acompanhamentosSemResposta(
    d1,
    { de: vencidas - DIAS_DA_VARREDURA * DIA_MS, ate: vencidas },
    ENCERRAMENTOS_POR_VARREDURA,
  )
  let encerradas = 0
  for (const candidata of candidatas) {
    try {
      if (
        await conversasDaCampanha(d1, candidata.contaId).encerrarAposAcompanhamento(
          candidata.conversaId,
          candidata.enviadoEm,
          agora,
        )
      )
        encerradas += 1
    } catch (erro) {
      console.error('campanha: não foi possível encerrar a conversa depois do acompanhamento', {
        contaId: candidata.contaId,
        conversaId: candidata.conversaId,
        erro: texto(erro),
      })
    }
  }
  return encerradas
}

/**
 * Cancela um lote das retomadas que passaram `DIAS_ATE_A_RETOMADA_VENCER` dias do horário agendado
 * sem sair (decisão do fundador, 07/12/2026), de todas as contas. Cada item fica na fila como
 * `cancelado`, com o motivo `vencida`; o log da rotina leva a contagem por conta. A conversa fica
 * como está: sem resposta, ela não segura a reserva, e se o lead escrever o bot responde. Devolve
 * a contagem por conta.
 */
export async function cancelarVencidas(
  deps: Pick<DependenciasDaCampanha, 'd1' | 'relogio'>,
): Promise<Record<string, number>> {
  const agora = deps.relogio()
  const contas = await cancelarRetomadasVencidas(
    deps.d1,
    agora - DIAS_ATE_A_RETOMADA_VENCER * DIA_MS,
    RETOMADAS_VENCIDAS_POR_CICLO,
  )
  const porConta: Record<string, number> = {}
  for (const contaId of contas) porConta[contaId] = (porConta[contaId] ?? 0) + 1
  if (contas.length > 0) {
    console.log(
      JSON.stringify({
        rotina: 'campanha',
        evento: 'retomadas_vencidas_canceladas',
        total: contas.length,
        porConta,
      }),
    )
  }
  return porConta
}

/**
 * A rotina de um minuto: o lote de retomadas vencidas, o ciclo de envios e, uma vez por hora, a
 * varredura de encerramento.
 */
export async function rodarRotina(deps: DependenciasDaCampanha): Promise<void> {
  const agora = deps.relogio()
  // Antes do ciclo: a retomada vencida não chega a tomar a vez de uma abordagem. Uma falha aqui não
  // segura os envios (o ciclo também descarta a vencida que pegar).
  try {
    await cancelarVencidas(deps)
  } catch (erro) {
    console.error('campanha: não foi possível cancelar as retomadas vencidas', {
      erro: texto(erro),
    })
  }
  const resultados = await rodarCiclo(deps)
  if (Math.floor(agora / MINUTO_MS) % 60 === MINUTO_DO_ENCERRAMENTO) {
    await encerrarSemResposta(deps)
    await encerrarAposAcompanhamento(deps)
  }

  // Erro de conta aparece na última execução da rotina (tabela `rotinas`), para o painel.
  const erros = resultados.flatMap((r) => (r.resultado === 'erro' ? [r] : []))
  if (erros.length > 0) {
    throw new Error(
      `${erros.length} vendedor(es) com erro no ciclo de envios. Primeira: ${erros[0].erro}`,
    )
  }
}
