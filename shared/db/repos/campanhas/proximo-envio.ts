// Próximo envio das campanhas (tema 6, item 3): lê o estado de cada vendedor de uma vez e entrega
// à regra pura (`shared/regras/proximo-envio.ts`). O custo é por vendedor, nunca por campanha: a
// lista lê os estados, as conexões, os pendentes, a conta e a assinatura numa consulta cada, e só o
// começo da conexão é lido por vendedor (e só dos vendedores com campanha que herda a estimativa).
import type { D1Database } from '@cloudflare/workers-types'
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm'
import { permissoesDaAssinatura } from '../../../assinatura'
import type { MotivoDePausa, ProximoEnvio } from '../../../contratos/campanha'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa, type IdVendedor } from '../../../contratos/vendedor'
import {
  proximoEnvioDaCampanha,
  proximoEnvioDoVendedor,
  type CampanhaParaOProximoEnvio,
} from '../../../regras/proximo-envio'
import { daConta } from '../../dono'
import { campanhas, conexoes, estadosDeEnvioDosVendedores, filaDeEnvio } from '../../esquema'
import { vendedoresDaConta } from '../adicionais/vigor'
import { repositorioDeContas } from '../contas/contas'
import { repositorioDeSaude } from '../saude/saude'
import { janelaDoVendedor } from '../vendedores/vendedores'
import { PAUSAS_QUE_O_AGENDADOR_REVE, repositorioDeEnvio } from './envio'

/** Campanha da lista, com o que decide se ela herda a estimativa do vendedor. */
export interface CampanhaParaEstimar extends CampanhaParaOProximoEnvio {
  id: string
  vendedorId: IdVendedor
}

/** Pausas que o agendador põe e tira sozinho: valem as causas de agora, não a gravada. */
const REVISTAS_AGORA: readonly MotivoDePausa[] = PAUSAS_QUE_O_AGENDADOR_REVE.filter(
  (motivo) => motivo !== 'restricao_do_whatsapp',
)

/**
 * Próxima mensagem de cada vendedor pedido, pelas regras do motor. Vendedor que não é da conta fica
 * de fora do mapa.
 */
export async function proximosEnviosDosVendedores(
  d1: D1Database,
  contaId: IdConta,
  vendedorIds: readonly IdVendedor[],
  agora: number,
): Promise<Map<IdVendedor, ProximoEnvio>> {
  const resultado = new Map<IdVendedor, ProximoEnvio>()
  const pedidos = new Set(vendedorIds)
  if (pedidos.size === 0) return resultado
  const escopo = daConta(d1, contaId)
  const principal = vendedorPrincipalDa(contaId)

  const [vendedores, estados, vivas, pendentes, conta, assinatura] = await Promise.all([
    vendedoresDaConta(d1, contaId),
    escopo.selecionar(estadosDeEnvioDosVendedores),
    escopo.selecionar(conexoes, isNull(conexoes.removidaEm)),
    escopo
      .selecionarCampos(
        {
          vendedorId: filaDeEnvio.vendedorId,
          quando: sql<number | null>`min(coalesce(${filaDeEnvio.naoAntesDe}, 0))`,
        },
        filaDeEnvio,
        and(eq(filaDeEnvio.estado, 'pendente'), eq(campanhas.estado, 'ativa')),
      )
      .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
      .groupBy(filaDeEnvio.vendedorId),
    repositorioDeContas(d1, contaId).obter(),
    repositorioDeEnvio(d1, contaId, principal).estadoDaAssinatura(),
  ])
  const estadoDe = new Map(estados.map((e) => [e.vendedorId, e]))
  const conexaoDe = new Map(vivas.map((c) => [c.vendedorId, c]))
  const pendenteDe = new Map(pendentes.map((p) => [p.vendedorId, p.quando]))
  const doPrincipal = estadoDe.get(principal)
  const suspensa = Boolean(doPrincipal?.pausado && doPrincipal.motivoDaPausa === 'administracao')
  const assinaturaPermite =
    conta !== null &&
    permissoesDaAssinatura(assinatura, agora, conta.papel, conta.trialAte).podeIniciarEnvios

  await Promise.all(
    vendedores
      .filter((vendedor) => pedidos.has(vendedor.id))
      .map(async (vendedor) => {
        const estado = estadoDe.get(vendedor.id)
        const conexao = conexaoDe.get(vendedor.id) ?? null
        const gravada = estado?.pausado ? estado.motivoDaPausa : null
        const pausa: MotivoDePausa | null =
          (!vendedor.emVigor ? 'vendedor_fora_de_vigor' : null) ??
          (vendedor.id !== principal && suspensa ? 'administracao' : null) ??
          (gravada && !REVISTAS_AGORA.includes(gravada) ? gravada : null) ??
          (!assinaturaPermite ? 'assinatura' : null)
        const inicio =
          conexao && conexao.conectadaEm !== null
            ? await repositorioDeSaude(d1, contaId, vendedor.id).inicioDaConexao(conexao)
            : null
        resultado.set(
          vendedor.id,
          proximoEnvioDoVendedor({
            agora,
            vendedorId: vendedor.id,
            conexao,
            inicio,
            pausa,
            janela: janelaDoVendedor(vendedor),
            saude: estado ?? null,
            contagem: {
              iniciadasNoDia: estado?.iniciadasNoDia ?? 0,
              diaDaContagem: estado?.diaDaContagem ?? null,
            },
            ultimoEnvioEm: estado?.ultimoEnvioEm ?? null,
            recentes: estado?.abordagensRecentes ?? [],
            pendenteEm: pendenteDe.get(vendedor.id) ?? null,
            agendadoEm: estado?.proximoEnvioEm ?? null,
          }),
        )
      }),
  )
  return resultado
}

/**
 * Próxima mensagem de cada campanha (pelo id). Só os vendedores com campanha que herda a estimativa
 * (ativa, em foco e com fila) são lidos.
 */
export async function proximosEnviosDasCampanhas(
  d1: D1Database,
  contaId: IdConta,
  lista: readonly CampanhaParaEstimar[],
  agora: number,
): Promise<Map<string, ProximoEnvio>> {
  const SEM_ESTIMATIVA: ProximoEnvio = { estimadoEm: null, motivo: null }
  const herdam = lista.filter((c) => proximoEnvioDaCampanha(c, SEM_ESTIMATIVA) === SEM_ESTIMATIVA)
  const doVendedor = await proximosEnviosDosVendedores(
    d1,
    contaId,
    herdam.map((c) => c.vendedorId),
    agora,
  )
  // Vendedor fora da conta não acontece (a campanha é da conta); sem estimativa, fica sem número.
  const semNumero: ProximoEnvio = { estimadoEm: null, motivo: 'sem_numero' }
  return new Map(
    lista.map((c) => [c.id, proximoEnvioDaCampanha(c, doVendedor.get(c.vendedorId) ?? semNumero)]),
  )
}

/** Próxima mensagem de uma campanha da conta, ou `null` se ela não existe nesta conta. */
export async function proximoEnvioDaCampanhaNaConta(
  d1: D1Database,
  contaId: IdConta,
  campanhaId: string,
  agora: number,
): Promise<ProximoEnvio | null> {
  const escopo = daConta(d1, contaId)
  const campanha = await escopo.primeiro(campanhas, eq(campanhas.id, campanhaId))
  if (!campanha) return null
  const [fila] = await escopo.selecionarCampos(
    { total: count() },
    filaDeEnvio,
    and(
      eq(filaDeEnvio.campanhaId, campanhaId),
      eq(filaDeEnvio.tipo, 'abordagem'),
      inArray(filaDeEnvio.estado, ['pendente', 'enviando']),
    ),
  )
  const estimativas = await proximosEnviosDasCampanhas(
    d1,
    contaId,
    [{ ...campanha, naFila: fila?.total ?? 0 }],
    agora,
  )
  return estimativas.get(campanhaId) ?? null
}
