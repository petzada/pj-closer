// Leitura do uso da cota de busca no mês, para a checagem antes de chamar o Google e para a tela.
// Soma `buscas.chamadas_ao_maps` das buscas da conta no mês de Brasília (as regras estão em
// `busca.ts`). Só lê, e só a conta pedida (`daConta`). O limite de cada conta sai daqui também
// (`limiteDeChamadas`): quem pagou antes de a cota baixar mantém a antiga até o fim do mês de
// calendário em que o período pago acaba.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gt, gte, lt, sql } from 'drizzle-orm'
import type { IdConta } from '../contratos/conta'
import { DIA_MS, type Instante } from '../contratos/tempo'
import { daConta } from '../db/dono'
import { buscas, contas, pagamentos } from '../db/esquema'
import { repositorioDeCampanhas } from '../db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '../db/repos/campanhas/envio'
import { repositorioDeLeads } from '../db/repos/leads/leads'
import { limiteAtualPorSaude } from '../regras/rampa'
import { repositorioDeAdicionais } from '../db/repos/adicionais/adicionais'
import { planoDaConta } from '../db/repos/assinaturas/planos'
import {
  CHAMADAS_POR_ADICIONAL,
  CHAMADAS_POR_MES,
  CHAMADAS_POR_MES_ANTIGAS,
  CORTE_DA_COTA_ANTIGA,
  cotaDoPlano,
  mesDaCota,
  PERIODO_PRESUMIDO_MS,
  situacaoDaCota,
  type SituacaoDaCota,
} from './busca'
import {
  DIAS_DAS_BUSCAS_NO_ESTOQUE,
  situacaoDoEstoqueDaConta,
  type SituacaoDoEstoque,
} from './estoque'
import { vendedoresDaConta } from '../db/repos/adicionais/vigor'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { vendedorPrincipalDa } from '../contratos/vendedor'

/** Chamadas ao Google Maps que a conta fez no mês de Brasília que contém `agora`. */
export async function chamadasNoMes(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<number> {
  const { inicio, fim } = mesDaCota(agora)
  const [linha] = await daConta(d1, contaId).selecionarCampos(
    { total: sql<number>`coalesce(sum(${buscas.chamadasAoMaps}), 0)` },
    buscas,
    and(gte(buscas.criadoEm, inicio), lt(buscas.criadoEm, fim)),
  )
  return Number(linha?.total ?? 0)
}

/**
 * Limite de chamadas da conta em `agora`. Quem começou o mês de calendário com a cota antiga
 * fica com ela até o dia 1º seguinte (decisão do fundador, 18/11/2026): vale
 * `CHAMADAS_POR_MES_ANTIGAS` no mês de Brasília que contém `agora` quando há pagamento confirmado
 * antes de `CORTE_DA_COTA_ANTIGA` cujo período alcança esse mês, ou seja, termina depois do
 * início dele (`mesDaCota(agora).inicio`). Cobre o período ainda em curso e o que acabou neste
 * mês.
 *
 * O limite vale o mês inteiro porque o uso é contado por mês de calendário e o período pago não
 * acompanha o calendário: se o limite caísse no dia da renovação, quem usou 400 chamadas até o
 * dia 5 e renovou nesse dia ficaria sem busca até o dia 1º, logo depois de pagar. A renovação é
 * um pagamento novo, feito depois do corte: do dia 1º seguinte ao fim do período antigo em
 * diante, vale `CHAMADAS_POR_MES`. Pagamento reembolsado (ou pendente, ou que falhou) não dá o
 * limite antigo. Vale igual para cartão e Pix: os dois gravam `pago_em` e o período pelo mesmo
 * caminho (`registrarPagamentoConfirmado`).
 *
 * Cada vendedor adicional em vigor em algum momento do mês soma `CHAMADAS_POR_ADICIONAL` até o fim
 * dele (seção 16; `repositorioDeAdicionais.emVigorNoMes`). No Completo (seção 20, com a chave
 * `configuracoes.planos` ligada), a parte da assinatura dobra (`cotaDoPlano`).
 */
export async function limiteDeChamadas(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante = Date.now(),
): Promise<number> {
  const [base, plano, adicionais] = await Promise.all([
    limiteDaAssinatura(d1, contaId, agora),
    planoDaConta(d1, contaId, agora),
    repositorioDeAdicionais(d1, contaId).emVigorNoMes(agora),
  ])
  return cotaDoPlano(base, plano) + adicionais * CHAMADAS_POR_ADICIONAL
}

/** Limite de chamadas que vem com a assinatura (a cota antiga ou a atual). */
async function limiteDaAssinatura(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<number> {
  const antigos = await daConta(d1, contaId).contar(
    pagamentos,
    and(
      eq(pagamentos.estado, 'pago'),
      lt(pagamentos.pagoEm, CORTE_DA_COTA_ANTIGA),
      gt(
        sql`coalesce(${pagamentos.periodoAte}, ${pagamentos.pagoEm} + ${PERIODO_PRESUMIDO_MS})`,
        mesDaCota(agora).inicio,
      ),
    ),
  )
  return antigos > 0 ? CHAMADAS_POR_MES_ANTIGAS : CHAMADAS_POR_MES
}

/**
 * Uso da cota no mês: quanto a conta usou, quanto falta, se ainda pode buscar e quando renova.
 * Conta sem linha em `contas` é tratada como cliente (tem cota). Sem `agora`, vale o relógio. Sem
 * `limite`, vale o da conta (`limiteDeChamadas`); o `limite` devolvido é o que a reserva da busca
 * (`repositorioDeLeads.reservarBusca`) deve receber, para a tela e a reserva usarem o mesmo teto.
 */
export async function usoDoMes(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante = Date.now(),
  limite?: number,
): Promise<SituacaoDaCota> {
  const [conta, usadas, limiteDaConta] = await Promise.all([
    daConta(d1, contaId).primeiro(contas),
    chamadasNoMes(d1, contaId, agora),
    limite ?? limiteDeChamadas(d1, contaId, agora),
  ])
  return situacaoDaCota({
    usadas,
    papel: conta?.papel ?? 'cliente',
    agora,
    limite: limiteDaConta,
  })
}

/**
 * Estoque de leads da conta: empresas esperando a abordagem nas campanhas, as livres das buscas
 * recentes e o ritmo da rampa hoje, somado entre os vendedores em vigor (seção 16). Diz se a busca
 * nova trava (regras em `estoque.ts`, `situacaoDoEstoqueDaConta`). Vendedor sem estado de envio
 * está na fase 1. A fila de vendedor fora de vigor (adicional vencido) fica de fora: as campanhas
 * dele esperam e não andam, e não devem travar a busca dos outros. Sem vendedor em vigor (assinatura sem o principal ativo), vale o principal, como
 * antes dos vendedores.
 */
export async function estoqueDaConta(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante = Date.now(),
): Promise<SituacaoDoEstoque> {
  const desde = agora - DIAS_DAS_BUSCAS_NO_ESTOQUE * DIA_MS
  const [conta, filas, emBuscas, todos] = await Promise.all([
    daConta(d1, contaId).primeiro(contas),
    repositorioDeCampanhas(d1, contaId).contarNaFilaPorVendedor(),
    repositorioDeLeads(d1, contaId).contarLivresDeBuscasDesde(desde),
    vendedoresDaConta(d1, contaId),
  ])
  const emVigor = todos.filter((v) => v.emVigor).map((v) => v.id)
  const ids = emVigor.length > 0 ? emVigor : [vendedorPrincipalDa(contaId)]
  const vendedores = await Promise.all(
    ids.map(async (vendedorId) => {
      const [estado, conexao] = await Promise.all([
        repositorioDeEnvio(d1, contaId, vendedorId).obterEstado(),
        repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva(),
      ])
      return {
        naFila: filas.get(vendedorId) ?? 0,
        ritmo: limiteAtualPorSaude(estado),
        conectado: conexao?.estado === 'conectada',
      }
    }),
  )
  return situacaoDoEstoqueDaConta({ vendedores, emBuscas, papel: conta?.papel ?? 'cliente' })
}

/** A trava de estoque vista pelo aviso de fila acabando (#675). */
export interface EstoqueParaOAviso {
  /** A busca está travada e há empresas achadas fora de campanha. */
  travada: boolean
  /** Empresas de buscas recentes que ainda não foram para campanha: o mesmo número da tela. */
  foraDeCampanha: number
  /** Onde elas estão: a busca do Google ou, se todas vieram da Receita, as empresas novas. */
  caminho: '/buscar' | '/empresas-novas'
}

/**
 * A trava de estoque para o aviso de fila acabando: com ela, a busca automática não busca e o
 * que há para fazer é pôr em campanha as empresas já achadas. `foraDeCampanha` é o `emBuscas` de
 * `estoqueDaConta`, o número que o recado da trava mostra nas telas de busca.
 */
export async function estoqueParaOAviso(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante = Date.now(),
): Promise<EstoqueParaOAviso> {
  const estoque = await estoqueDaConta(d1, contaId, agora)
  const travada = estoque.travada && estoque.emBuscas > 0
  if (!travada) return { travada: false, foraDeCampanha: estoque.emBuscas, caminho: '/buscar' }
  const doGoogle = await repositorioDeLeads(d1, contaId).contarLivresDeBuscasDesde(
    agora - DIAS_DAS_BUSCAS_NO_ESTOQUE * DIA_MS,
    'google',
  )
  return {
    travada,
    foraDeCampanha: estoque.emBuscas,
    caminho: doGoogle > 0 ? '/buscar' : '/empresas-novas',
  }
}
