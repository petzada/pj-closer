// Reabastecimento automático da fila e aviso de fila acabando (#675). Regras puras em
// `shared/cotas/reabastecimento.ts`; quem roda é o motor (`motor/src/campanha/reabastecimento.ts`).
//
// - `vendedoresComFilaCurta` (entre contas, só no motor): os vendedores com campanha ativa de busca
//   e menos de 1 dia de fila. Lê as campanhas ativas (tabela pequena) e conta a fila só das contas
//   delas, pelo índice `fila_de_envio_vez_idx`; nunca varre a fila inteira.
// - `repositorioDeReabastecimento` (uma conta): a reserva da passada, o plano, as travas e a
//   reserva do aviso de fila acabando.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { DadosDoAvisoDeFila } from '../../../aviso-de-fila'
import { dataDaRenovacao, mesDaCota } from '../../../cotas/busca'
import type { IdConta } from '../../../contratos/conta'
import type {
  MotivoDaFilaAcabando,
  PlanoDoReabastecimento,
  SituacaoDoReabastecimento,
} from '../../../contratos/reabastecimento'
import type { MotivoDePausa, RitmoDeEnvio } from '../../../contratos/campanha'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { FiltrosDaBusca } from '../../../contratos/receita'
import {
  esperaDepoisDeFalha,
  filaCurta,
  INTERVALO_ENTRE_AVISOS_MS,
  motivoDaFilaAcabando,
  planoInicial,
  situacaoVigente,
  VALIDADE_DA_RESERVA_MS,
} from '../../../cotas/reabastecimento'
import { estoqueParaOAviso } from '../../../cotas/uso'
import type { TipoDeEmail } from '../../../contratos/email'
import { ACEITA_BUSCA_AUTOMATICA } from '../campanhas/campanhas'
import { limiteAtualPorSaude } from '../../../regras/rampa'
import { ufDoTelefone } from '../../../regras/telefone'
import { daConta, entreContas, type Linha } from '../../dono'
import {
  assinaturas,
  buscas,
  campanhas,
  emails,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  leads,
  reabastecimentosDasCampanhas,
} from '../../esquema'

export type Reabastecimento = Linha<typeof reabastecimentosDasCampanhas>

/** Campanha ativa de busca de um vendedor com a fila curta. */
export interface CampanhaDaFilaCurta {
  id: string
  nicho: string | null
  cidade: string | null
  prioridade: number
  reabastecer: boolean
  /** Situação que ainda vale (`situacaoVigente`: o `sem_cota` de um mês que passou não vale). */
  situacao: SituacaoDoReabastecimento | null
  /** Campanha de empresas novas (Receita): sem busca automática, nem com a coluna ligada. */
  empresasNovas: boolean
}

/** Vendedor com menos de 1 dia de fila nas campanhas ativas. */
export interface VendedorComFilaCurta {
  contaId: IdConta
  vendedorId: IdVendedor
  naFila: number
  ritmo: number
  pausado: boolean
  motivoDaPausa: MotivoDePausa | null
  avisoDeFilaEm: Instante | null
  /** Campanhas ativas de busca do vendedor, da maior prioridade (menor número) para a menor. */
  campanhas: CampanhaDaFilaCurta[]
}

const MOTIVO = 'reabastecimento da fila: vendedores com a fila curta (motor)'
/**
 * Só abordagens, sem deixar o SQLite escolher o índice pelo tipo (o `+` impede): por ele, a consulta
 * lia as abordagens de todas as contas (#674) em vez de só as da conta ou da campanha.
 */
const SO_ABORDAGEM = sql`+${filaDeEnvio.tipo} = 'abordagem'`
/** Contas por consulta com `in (...)`: o D1 aceita até 100 parâmetros. */
const PARTE = 90

/**
 * Vendedores com campanha ativa de busca (com nicho e cidade) e fila abaixo de 1 dia de envio.
 * `soLigadas`: só os que têm alguma campanha com o reabastecimento ligado (a passada que busca); sem
 * ela, todos (a passada do aviso, que também avisa quem está com ele desligado). `soPagantes`: só
 * contas com assinatura ativa ou em nova tentativa (a passada do aviso). Vendedor sem estado
 * de envio (nunca conectou) fica de fora.
 */
export async function vendedoresComFilaCurta(
  d1: D1Database,
  opcoes: { soLigadas: boolean; soPagantes?: boolean; agora?: Instante },
): Promise<VendedorComFilaCurta[]> {
  const agora = opcoes.agora ?? Date.now()
  const banco = entreContas(d1, MOTIVO)
  const campos = {
    id: campanhas.id,
    contaId: campanhas.contaId,
    vendedorId: campanhas.vendedorId,
    nicho: campanhas.nicho,
    cidade: campanhas.cidade,
    prioridade: campanhas.prioridade,
    reabastecer: campanhas.reabastecer,
    fonte: campanhas.fonte,
    situacao: reabastecimentosDasCampanhas.situacao,
    situacaoEm: reabastecimentosDasCampanhas.atualizadoEm,
  }
  const filtro = and(
    eq(campanhas.estado, 'ativa'),
    eq(campanhas.origem, 'busca'),
    opcoes.soLigadas ? and(eq(campanhas.reabastecer, true), ACEITA_BUSCA_AUTOMATICA) : undefined,
  ) as SQL
  const consulta = banco
    .selecionarCampos(campos, campanhas, filtro)
    .leftJoin(
      reabastecimentosDasCampanhas,
      eq(reabastecimentosDasCampanhas.campanhaId, campanhas.id),
    )
  // A passada do aviso só olha quem paga: as contas sem assinatura (a maioria das campanhas ativas
  // é da prévia do cadastro) nem entram na contagem da fila.
  const ativas = opcoes.soPagantes
    ? await consulta.innerJoin(
        assinaturas,
        and(
          eq(assinaturas.contaId, campanhas.contaId),
          inArray(assinaturas.estado, ['ativa', 'em_tentativa']),
        ),
      )
    : await consulta
  const vistas = new Set<string>()
  const porVendedor = new Map<IdVendedor, { contaId: IdConta; campanhas: CampanhaDaFilaCurta[] }>()
  for (const c of ativas) {
    if (!c.nicho?.trim() || !c.cidade?.trim()) continue
    if (vistas.has(c.id)) continue
    vistas.add(c.id)
    let item = porVendedor.get(c.vendedorId)
    if (!item) porVendedor.set(c.vendedorId, (item = { contaId: c.contaId, campanhas: [] }))
    const empresasNovas = c.fonte === 'receita'
    item.campanhas.push({
      id: c.id,
      nicho: c.nicho,
      cidade: c.cidade,
      prioridade: c.prioridade,
      reabastecer: c.reabastecer && !empresasNovas,
      situacao: situacaoVigente(c.situacao ?? null, c.situacaoEm ?? null, agora),
      empresasNovas,
    })
  }
  if (porVendedor.size === 0) return []

  const contas = [...new Set([...porVendedor.values()].map((v) => v.contaId))]
  const vendedores = [...porVendedor.keys()]
  const naFila = new Map<IdVendedor, number>()
  for (let i = 0; i < contas.length; i += PARTE) {
    // Pelo índice `fila_de_envio_vez_idx` (conta, estado): só as abordagens pendentes destas contas.
    const linhas = await banco
      .selecionarCampos(
        { vendedorId: filaDeEnvio.vendedorId, total: count() },
        filaDeEnvio,
        and(
          inArray(filaDeEnvio.contaId, contas.slice(i, i + PARTE)),
          inArray(filaDeEnvio.estado, ['pendente', 'enviando']),
          SO_ABORDAGEM,
          eq(campanhas.estado, 'ativa'),
        ),
      )
      .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
      .groupBy(filaDeEnvio.vendedorId)
    for (const linha of linhas) naFila.set(linha.vendedorId, linha.total)
  }
  const estados = new Map<IdVendedor, EstadoParaAFila>()
  for (let i = 0; i < vendedores.length; i += PARTE) {
    const linhas = await banco.selecionarCampos(
      {
        vendedorId: estadosDeEnvioDosVendedores.vendedorId,
        limitePorSaude: estadosDeEnvioDosVendedores.limitePorSaude,
        limiteReduzido: estadosDeEnvioDosVendedores.limiteReduzido,
        ritmoDeEnvio: estadosDeEnvioDosVendedores.ritmoDeEnvio,
        pausado: estadosDeEnvioDosVendedores.pausado,
        motivoDaPausa: estadosDeEnvioDosVendedores.motivoDaPausa,
        avisoDeFilaEm: estadosDeEnvioDosVendedores.avisoDeFilaEm,
      },
      estadosDeEnvioDosVendedores,
      inArray(estadosDeEnvioDosVendedores.vendedorId, vendedores.slice(i, i + PARTE)),
    )
    for (const linha of linhas) estados.set(linha.vendedorId, linha)
  }

  const resultado: VendedorComFilaCurta[] = []
  for (const [vendedorId, item] of porVendedor) {
    const estado = estados.get(vendedorId)
    if (!estado) continue
    const ritmo = limiteAtualPorSaude(estado)
    const fila = naFila.get(vendedorId) ?? 0
    if (!filaCurta(fila, ritmo)) continue
    resultado.push({
      contaId: item.contaId,
      vendedorId,
      naFila: fila,
      ritmo,
      pausado: estado.pausado,
      motivoDaPausa: estado.motivoDaPausa ?? null,
      avisoDeFilaEm: estado.avisoDeFilaEm ?? null,
      campanhas: item.campanhas.sort((a, b) => a.prioridade - b.prioridade),
    })
  }
  return resultado.sort((a, b) => a.naFila - b.naFila)
}

interface EstadoParaAFila {
  vendedorId: IdVendedor
  limitePorSaude: number
  limiteReduzido: number | null
  ritmoDeEnvio: RitmoDeEnvio | null
  pausado: boolean
  motivoDaPausa: MotivoDePausa | null
  avisoDeFilaEm: Instante | null
}

/** O que a passada grava ao terminar uma campanha. */
export interface ConclusaoDaPassada {
  plano: PlanoDoReabastecimento
  situacao: SituacaoDoReabastecimento
  /** A passada fez uma busca de empresas (conta no total da campanha). */
  buscou: boolean
  /** Empresas que entraram na fila. */
  adicionadas: number
}

export function repositorioDeReabastecimento(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const daCampanha = (campanhaId: string) => eq(reabastecimentosDasCampanhas.campanhaId, campanhaId)

  return {
    obter(campanhaId: string): Promise<Reabastecimento | null> {
      return escopo.primeiro(reabastecimentosDasCampanhas, daCampanha(campanhaId))
    },

    /** A situação do automático em cada campanha (as que nunca rodaram ficam de fora). */
    async situacoes(
      campanhaIds: readonly string[],
      agora: Instante = Date.now(),
    ): Promise<Map<string, SituacaoDoReabastecimento | null>> {
      if (campanhaIds.length === 0) return new Map()
      const linhas = await escopo.selecionarCampos(
        {
          campanhaId: reabastecimentosDasCampanhas.campanhaId,
          situacao: reabastecimentosDasCampanhas.situacao,
          situacaoEm: reabastecimentosDasCampanhas.atualizadoEm,
        },
        reabastecimentosDasCampanhas,
        inArray(reabastecimentosDasCampanhas.campanhaId, [...campanhaIds]),
      )
      return new Map(
        linhas.map((l) => [l.campanhaId, situacaoVigente(l.situacao ?? null, l.situacaoEm, agora)]),
      )
    },

    /**
     * Reserva a campanha para esta passada: cria a linha na primeira vez e marca `reservado_em` se
     * nenhuma outra passada a tem (ou a reserva venceu) e a espera depois de falha já passou. A
     * campanha precisa ser da conta, estar ativa e com o reabastecimento ligado. Devolve a linha
     * reservada, ou `null` (outra passada está nela, está esperando ou não pode).
     */
    async reservar(
      campanhaId: string,
      vendedorId: IdVendedor,
      agora: Instante,
    ): Promise<Reabastecimento | null> {
      const campanha = await escopo.primeiro(
        campanhas,
        and(
          eq(campanhas.id, campanhaId),
          eq(campanhas.estado, 'ativa'),
          eq(campanhas.reabastecer, true),
          ACEITA_BUSCA_AUTOMATICA,
        ),
      )
      if (!campanha) return null
      await escopo
        .inserir(reabastecimentosDasCampanhas, {
          campanhaId,
          vendedorId,
          plano: planoInicial(),
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      const [linha] = await escopo
        .atualizar(
          reabastecimentosDasCampanhas,
          { reservadoEm: agora, atualizadoEm: agora },
          and(
            daCampanha(campanhaId),
            or(
              isNull(reabastecimentosDasCampanhas.reservadoEm),
              lte(reabastecimentosDasCampanhas.reservadoEm, agora - VALIDADE_DA_RESERVA_MS),
            ),
            or(
              isNull(reabastecimentosDasCampanhas.proximaTentativaEm),
              lte(reabastecimentosDasCampanhas.proximaTentativaEm, agora),
            ),
          ) as SQL,
        )
        .returning()
      return (linha as Reabastecimento | undefined) ?? null
    },

    /** Grava o plano e a situação, solta a reserva e zera as falhas. */
    async concluir(campanhaId: string, conclusao: ConclusaoDaPassada, agora: Instante) {
      await escopo.atualizar(
        reabastecimentosDasCampanhas,
        {
          plano: conclusao.plano,
          situacao: conclusao.situacao,
          buscas:
            sql`${reabastecimentosDasCampanhas.buscas} + ${conclusao.buscou ? 1 : 0}` as unknown as number,
          adicionadas:
            sql`${reabastecimentosDasCampanhas.adicionadas} + ${Math.max(0, conclusao.adicionadas)}` as unknown as number,
          ...(conclusao.buscou ? { ultimaBuscaEm: agora } : {}),
          falhasSeguidas: 0,
          proximaTentativaEm: null,
          reservadoEm: null,
          atualizadoEm: agora,
        },
        daCampanha(campanhaId),
      )
    },

    /**
     * Solta a reserva sem buscar, com a situação de agora (sem cota) ou mantendo a anterior. O plano
     * fica como estava.
     */
    async soltar(campanhaId: string, agora: Instante, situacao?: SituacaoDoReabastecimento) {
      await escopo.atualizar(
        reabastecimentosDasCampanhas,
        { reservadoEm: null, atualizadoEm: agora, ...(situacao ? { situacao } : {}) },
        daCampanha(campanhaId),
      )
    },

    /**
     * O Google falhou: guarda o plano que já andou (a cidade achada, por exemplo), soma a falha e
     * marca a espera antes da próxima tentativa (1 h, 4 h, depois 24 h). Nada tenta de novo na mesma
     * passada.
     */
    async falhar(
      campanhaId: string,
      falhasAntes: number,
      plano: PlanoDoReabastecimento,
      agora: Instante,
    ) {
      const falhas = falhasAntes + 1
      await escopo.atualizar(
        reabastecimentosDasCampanhas,
        {
          plano,
          situacao: 'falhou',
          falhasSeguidas: falhas,
          proximaTentativaEm: agora + esperaDepoisDeFalha(falhas),
          reservadoEm: null,
          atualizadoEm: agora,
        },
        daCampanha(campanhaId),
      )
    },

    /** Buscas automáticas da conta desde `desde` (meia-noite de Brasília, para o teto do dia). */
    async buscasAutomaticasDesde(desde: Instante): Promise<number> {
      return escopo.contar(
        buscas,
        and(
          gte(buscas.criadoEm, desde),
          sql`json_extract(${buscas.filtros}, '$.automatica') = 1`,
        ) as SQL,
      )
    },

    /**
     * A opção "Só empresas sem site" da última busca da pessoa com o mesmo nicho e cidade: o
     * automático repete a busca como ela fez. Sem busca igual: todas as empresas.
     */
    async semSiteDaUltimaBusca(nicho: string, cidade: string): Promise<boolean> {
      const [ultima] = await escopo
        .selecionarCampos(
          { filtros: buscas.filtros },
          buscas,
          and(eq(buscas.nicho, nicho), eq(buscas.cidade, cidade)),
        )
        .orderBy(desc(buscas.criadoEm))
        .limit(1)
      const filtros = ultima?.filtros as FiltrosDaBusca | null | undefined
      return filtros?.fonte === 'google' ? (filtros.semSite ?? false) : false
    },

    /**
     * O estado da cidade da campanha, que guarda só o nome dela: o da maioria dos telefones das
     * empresas que já estão na campanha. `null` sem nenhuma.
     */
    async ufDaCampanha(campanhaId: string, cidade: string): Promise<string | null> {
      const linhas = await escopo
        .selecionarCampos(
          { telefone: leads.telefone },
          filaDeEnvio,
          and(eq(filaDeEnvio.campanhaId, campanhaId), SO_ABORDAGEM),
        )
        .innerJoin(leads, eq(leads.id, filaDeEnvio.leadId))
        .limit(200)
      const votos = new Map<string, number>()
      for (const { telefone } of linhas) {
        const uf = ufDoTelefone(telefone, cidade)
        if (uf) votos.set(uf, (votos.get(uf) ?? 0) + 1)
      }
      return [...votos].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    },

    /**
     * Reserva o aviso de fila acabando do vendedor: grava o horário e o motivo só se o último aviso
     * foi há 2 dias ou mais. Devolve se reservou (quem reserva manda; a repetição não manda de novo).
     */
    async reservarAvisoDeFila(
      vendedorId: IdVendedor,
      motivo: MotivoDaFilaAcabando,
      agora: Instante,
    ): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          { avisoDeFilaEm: agora, motivoDoAvisoDeFila: motivo },
          and(
            eq(estadosDeEnvioDosVendedores.vendedorId, vendedorId),
            or(
              isNull(estadosDeEnvioDosVendedores.avisoDeFilaEm),
              lte(estadosDeEnvioDosVendedores.avisoDeFilaEm, agora - INTERVALO_ENTRE_AVISOS_MS),
            ),
          ) as SQL,
        )
        .returning({ vendedorId: estadosDeEnvioDosVendedores.vendedorId })
      return linhas.length > 0
    },
  }
}

/** O aviso fica valendo para o e-mail por até 1 dia depois de decidido. */
const VALIDADE_DO_AVISO_NO_EMAIL_MS = 24 * 60 * 60 * 1000

/**
 * Os dados de agora do último aviso de fila acabando da conta, para o e-mail: o motivo gravado, a
 * fila do vendedor e a campanha ativa principal dele. `null` se não há aviso recente ou a fila do
 * vendedor já tem 1 dia ou mais de envio. Com `vendedorId`, o aviso desse vendedor (cada um tem o
 * seu e-mail).
 */
export async function dadosDoUltimoAvisoDeFila(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  vendedorId?: IdVendedor,
): Promise<DadosDoAvisoDeFila | null> {
  const escopo = daConta(d1, contaId)
  const [estado] = await escopo
    .selecionar(
      estadosDeEnvioDosVendedores,
      and(
        isNotNull(estadosDeEnvioDosVendedores.avisoDeFilaEm),
        vendedorId ? eq(estadosDeEnvioDosVendedores.vendedorId, vendedorId) : undefined,
      ) as SQL,
    )
    .orderBy(desc(estadosDeEnvioDosVendedores.avisoDeFilaEm))
    .limit(1)
  if (!estado?.avisoDeFilaEm || !estado.motivoDoAvisoDeFila) return null
  if (agora - estado.avisoDeFilaEm > VALIDADE_DO_AVISO_NO_EMAIL_MS) return null
  const [fila] = await escopo
    .selecionarCampos(
      { total: count() },
      filaDeEnvio,
      and(
        eq(filaDeEnvio.vendedorId, estado.vendedorId),
        inArray(filaDeEnvio.estado, ['pendente', 'enviando']),
        SO_ABORDAGEM,
        eq(campanhas.estado, 'ativa'),
      ),
    )
    .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
  const naFila = fila?.total ?? 0
  if (!filaCurta(naFila, limiteAtualPorSaude(estado))) return null
  const ativas = await escopo
    .selecionarCampos(
      {
        nicho: campanhas.nicho,
        cidade: campanhas.cidade,
        reabastecer: campanhas.reabastecer,
        fonte: campanhas.fonte,
        situacao: reabastecimentosDasCampanhas.situacao,
        situacaoEm: reabastecimentosDasCampanhas.atualizadoEm,
      },
      campanhas,
      and(
        eq(campanhas.vendedorId, estado.vendedorId),
        eq(campanhas.estado, 'ativa'),
        eq(campanhas.origem, 'busca'),
      ),
    )
    .leftJoin(
      reabastecimentosDasCampanhas,
      eq(reabastecimentosDasCampanhas.campanhaId, campanhas.id),
    )
    .orderBy(campanhas.prioridade)
  // O aviso não contradiz a tela: se a pessoa ligou a busca automática (ou o motivo mudou) depois
  // do aviso, o e-mail não sai.
  const validas = ativas.filter((c) => c.nicho?.trim() && c.cidade?.trim())
  const estoque = await estoqueParaOAviso(d1, contaId, agora)
  const motivo = motivoDaFilaAcabando(
    validas.map((c) => ({
      reabastecer: c.reabastecer,
      situacao: situacaoVigente(c.situacao ?? null, c.situacaoEm ?? null, agora),
      empresasNovas: c.fonte === 'receita',
    })),
    { estoqueTravado: estoque.travada },
  )
  if (motivo !== estado.motivoDoAvisoDeFila) return null
  const principal = validas[0]
  return {
    motivo,
    naFila,
    nicho: principal?.nicho ?? null,
    cidade: principal?.cidade ?? null,
    renovaEm: dataDaRenovacao(mesDaCota(agora).fim),
    ...(motivo === 'estoque'
      ? { achadas: { total: estoque.foraDeCampanha, caminho: estoque.caminho } }
      : {}),
  }
}

/** E-mails do vendedor (`shared/email/vendedor`) que dispensam o e-mail de fila acabando. */
const EMAILS_QUE_DISPENSAM_O_DE_FILA: TipoDeEmail[] = ['vendedor_parado', 'resumo_semanal']
const JANELA_DOS_OUTROS_EMAILS_MS = 24 * 60 * 60 * 1000

/**
 * A conta tem e-mail de vendedor parado ou resumo semanal pendente, saindo ou enviado nas últimas
 * 24 h? Nesse caso o aviso de fila acabando não sai por e-mail (WhatsApp e Início seguem).
 */
export async function temOutroEmailDoVendedorRecente(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<boolean> {
  const [achado] = await daConta(d1, contaId)
    .selecionarCampos(
      { id: emails.id },
      emails,
      and(
        inArray(emails.tipo, EMAILS_QUE_DISPENSAM_O_DE_FILA),
        or(
          inArray(emails.estado, ['pendente', 'enviando']),
          and(
            eq(emails.estado, 'enviado'),
            gte(emails.enviadoEm, agora - JANELA_DOS_OUTROS_EMAILS_MS),
          ),
        ),
      ),
    )
    .limit(1)
  return achado !== undefined
}
