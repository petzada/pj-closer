// Fila "Para fazer" do painel do fundador:
// tudo o que pede ação, de todas as telas, numa lista só, do mais antigo para o mais novo. Cada
// linha traz o tipo, a conta (quando há), desde quando e os dados que o botão da linha precisa para
// agir. Só leitura: as ações continuam onde já estão (`acoes.ts`, devoluções), e as marcas "Já
// conferi" e "Já devolvi" ficam em `marcas-da-fila.ts`.
//
// Tipos, na ordem do desenho: devoluções de Pix, pagamentos para devolver à mão, recorrência do
// Pix não confirmada, pagantes sem envio, avisos do provedor parados ou com falha, folga do
// WhatsMiau abaixo de 5 e uma linha só para as conversas de suporte esperando o fundador.
import type { D1Database } from '@cloudflare/workers-types'
import { and, count, eq, gt, inArray, isNotNull, isNull, min, or, sql } from 'drizzle-orm'
import {
  CONEXOES_CONTRATADAS,
  INSTANCIAS_DE_OUTROS_PROJETOS,
  JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS,
  VALIDADE_DA_RESERVA_MS,
} from '../../../assinatura'
import { idConta, type IdConta } from '../../../contratos/conta'
import { HORA_MS, type Instante } from '../../../contratos/tempo'
import { entreContas, global } from '../../dono'
import { assinaturas, conexoes, conversasDeSuporte, usuarios } from '../../esquema'
import { pagantesSemEnvio, type PaganteSemEnvio } from '../ativacao/ativacao'
import { devolucoesPendentes, type DevolucaoNoPainel } from '../devolucoes/devolucoes'
import {
  LIMITE_POR_ALERTA,
  repositorioAdmin,
  type AvisosAgrupados,
  type ReembolsoManual,
} from './admin'
import { semMarca } from './marcas-da-fila'

const MOTIVO = 'painel administrativo: fila do que pede ação em todas as contas'

/** Com menos conexões livres que isto no WhatsMiau, quem assinar pode ficar sem conectar. */
export const FOLGA_MINIMA_DO_WHATSMIAU = 5
/**
 * Reserva do Pix Automático aberta há mais que isto sem a primeira parcela entrar vira linha da
 * fila. Antes disso a pessoa ainda está na tela e o motor confere a recorrência a cada rodada.
 */
export const PIX_SEM_CONFIRMACAO_MS = 2 * HORA_MS

export const TIPOS_DA_FILA = [
  'devolucao_de_pix',
  'devolver_a_mao',
  'pix_nao_confirmado',
  'pagante_sem_envio',
  'aviso_do_provedor',
  'folga_do_whatsmiau',
  'suporte',
] as const
export type TipoDaFila = (typeof TIPOS_DA_FILA)[number]

/** Reserva do Pix Automático cuja primeira parcela não chegou: conferir na Woovi. */
export interface PixNaoConfirmado {
  assinaturaId: string
  /** A recorrência na Woovi (`assinaturas.id_no_provedor`): é por ela que se acha lá. */
  idDaRecorrencia: string
  /** Preço da assinatura reservada. */
  precoCentavos: number
  /** Quando a reserva foi aberta (fim da validade menos as 24 h dela). */
  reservadaEm: Instante
  /** A reserva já venceu (a Woovi ainda pode cobrar por até 3 dias depois). */
  vencida: boolean
}

export interface FolgaDoWhatsmiau {
  livres: number
  emUso: number
  contratadas: number
}

export interface SuporteEsperando {
  /** Conversas esperando o fundador (estado `com_fundador`). */
  esperando: number
  /** Desde quando espera a mais antiga. */
  maisAntigaDesde: Instante
}

interface Comum {
  /** Chave estável da linha (tipo e identificador), para a tela acompanhar a linha entre leituras. */
  chave: string
  /** Desde quando a linha pede ação: é por ela que a fila se ordena. */
  desde: Instante
  /** Conta da linha, quando há (a folga do WhatsMiau, o suporte e o provedor não têm). */
  contaId: IdConta | null
  /** Nome da conta, quando há. */
  conta: string | null
}

export type ItemDaFila = Comum &
  (
    | { tipo: 'devolucao_de_pix'; devolucao: DevolucaoNoPainel }
    | { tipo: 'devolver_a_mao'; reembolso: ReembolsoManual }
    | { tipo: 'pix_nao_confirmado'; pix: PixNaoConfirmado }
    | { tipo: 'pagante_sem_envio'; pagante: PaganteSemEnvio }
    | { tipo: 'aviso_do_provedor'; avisos: AvisosAgrupados }
    | { tipo: 'folga_do_whatsmiau'; folga: FolgaDoWhatsmiau }
    | { tipo: 'suporte'; suporte: SuporteEsperando }
  )

export interface FilaParaFazer {
  /** Do mais antigo para o mais novo. */
  itens: ItemDaFila[]
  /** Quantas linhas por tipo (o suporte conta como uma linha). */
  porTipo: Record<TipoDaFila, number>
  /** Hora da leitura ("Conferido às 14:05"). */
  conferidoEm: Instante
}

/** Nome das contas pedidas, de 90 em 90 (abaixo dos 100 parâmetros por consulta do D1). */
async function nomesDasContas(
  d1: D1Database,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unicos = [...new Set(ids)]
  const nomes = new Map<string, string>()
  for (let i = 0; i < unicos.length; i += 90) {
    const linhas = await global(d1).selecionarCampos(
      { id: usuarios.id, nome: usuarios.nome },
      usuarios,
      inArray(usuarios.id, unicos.slice(i, i + 90)),
    )
    for (const l of linhas) nomes.set(l.id, l.nome)
  }
  return nomes
}

/**
 * Reservas do Pix Automático abertas há pelo menos `PIX_SEM_CONFIRMACAO_MS` sem a primeira parcela:
 * ainda no prazo, ou vencidas há até `JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS` (a Woovi cobra mesmo
 * depois da nossa validade). Saem sozinhas quando a parcela entra ou a janela acaba, ou na hora
 * com o "Já conferi" do fundador.
 */
async function pixNaoConfirmados(
  d1: D1Database,
  agora: Instante,
): Promise<(PixNaoConfirmado & { contaId: IdConta })[]> {
  const janela = agora - JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS
  // Fim da reserva (validade gravada, ou o encerramento): é dele que sai quando ela foi aberta.
  const fimDaReserva = sql<number>`coalesce(${assinaturas.novaTentativaEm}, ${assinaturas.encerradaEm})`
  const linhas = await entreContas(d1, MOTIVO)
    .selecionar(
      assinaturas,
      and(
        eq(assinaturas.meio, 'pix_automatico'),
        eq(assinaturas.provedor, 'woovi'),
        isNotNull(assinaturas.idNoProvedor),
        isNull(assinaturas.iniciadaEm),
        or(
          and(
            inArray(assinaturas.estado, ['pendente', 'em_tentativa']),
            gt(assinaturas.novaTentativaEm, janela),
          ),
          and(eq(assinaturas.estado, 'encerrada'), gt(assinaturas.encerradaEm, janela)),
        ),
        sql`not exists (select 1 from pagamentos p where p.assinatura_id = ${assinaturas.id}
          and p.estado in ('pago', 'reembolsado'))`,
        // Aberta há pelo menos `PIX_SEM_CONFIRMACAO_MS` já na consulta: as recentes (a pessoa ainda
        // na tela) não ocupam o teto no lugar das antigas.
        sql`${fimDaReserva} <= ${agora + VALIDADE_DA_RESERVA_MS - PIX_SEM_CONFIRMACAO_MS}`,
        // "Já conferi" do fundador: sai da fila na hora (`marcas-da-fila.ts`).
        semMarca('pix_nao_confirmado', assinaturas.id),
      ),
    )
    // Da reserva mais antiga para a mais nova, como a fila: com mais que o teto, saem as antigas.
    .orderBy(fimDaReserva)
    .limit(LIMITE_POR_ALERTA)
  return linhas.flatMap((a) => {
    const fim = a.novaTentativaEm ?? a.encerradaEm
    if (fim === null || a.idNoProvedor === null) return []
    const reservadaEm = fim - VALIDADE_DA_RESERVA_MS
    return [
      {
        contaId: a.contaId,
        assinaturaId: a.id,
        idDaRecorrencia: a.idNoProvedor,
        precoCentavos: a.precoCentavos,
        reservadaEm,
        vencida: a.estado === 'encerrada' || fim <= agora,
      },
    ]
  })
}

/** Conexões livres no WhatsMiau; `null` quando a folga está no mínimo ou acima. */
async function folgaBaixa(
  d1: D1Database,
): Promise<{ folga: FolgaDoWhatsmiau; desde: Instante } | null> {
  const [linha] = await entreContas(d1, MOTIVO).selecionarCampos(
    { emUso: count(), ultimaEm: sql<number | null>`max(${conexoes.criadoEm})` },
    conexoes,
    isNull(conexoes.removidaEm),
  )
  const emUso = Number(linha?.emUso ?? 0)
  const contratadas = CONEXOES_CONTRATADAS - INSTANCIAS_DE_OUTROS_PROJETOS
  const livres = contratadas - emUso
  if (livres >= FOLGA_MINIMA_DO_WHATSMIAU) return null
  // A folga caiu abaixo do mínimo com a conexão mais nova: é dela o "desde".
  return { folga: { livres, emUso, contratadas }, desde: Number(linha?.ultimaEm ?? 0) }
}

/** Conversas de suporte esperando o fundador; `null` quando nenhuma espera. */
async function suporteEsperando(d1: D1Database): Promise<SuporteEsperando | null> {
  const [linha] = await entreContas(d1, MOTIVO).selecionarCampos(
    {
      esperando: count(),
      maisAntigaDesde: min(
        sql<number>`coalesce(${conversasDeSuporte.esperandoFundadorDesde}, ${conversasDeSuporte.casoAbertoEm}, ${conversasDeSuporte.ultimaMensagemEm})`,
      ),
    },
    conversasDeSuporte,
    eq(conversasDeSuporte.estado, 'com_fundador'),
  )
  const esperando = Number(linha?.esperando ?? 0)
  if (esperando === 0) return null
  return { esperando, maisAntigaDesde: Number(linha?.maisAntigaDesde ?? 0) }
}

/**
 * A fila "Para fazer": todos os tipos juntos, do mais antigo para o mais novo (empate: a ordem dos
 * tipos, depois a chave). Cada fonte tem o próprio teto (`LIMITE_POR_ALERTA` ou o da consulta que
 * já existia); a fila não pagina.
 */
export async function filaParaFazer(d1: D1Database, agora: Instante): Promise<FilaParaFazer> {
  const repo = repositorioAdmin(d1)
  const [devolucoes, reembolsos, pix, semEnvio, avisos, folga, suporte] = await Promise.all([
    devolucoesPendentes(d1, { estados: ['a_devolver'] }),
    repo.reembolsosManuais(agora),
    pixNaoConfirmados(d1, agora),
    pagantesSemEnvio(d1, agora),
    repo.avisosAgrupados(agora),
    folgaBaixa(d1),
    suporteEsperando(d1),
  ])

  const nomes = await nomesDasContas(
    d1,
    pix.map((p) => p.contaId),
  )
  const comNome = (id: string | null) => ({
    contaId: id === null ? null : idConta(id),
    conta: id === null ? null : (nomes.get(id) ?? '(conta)'),
  })

  const itens: ItemDaFila[] = [
    ...devolucoes.map((devolucao): ItemDaFila => ({
      tipo: 'devolucao_de_pix',
      chave: `devolucao_de_pix:${devolucao.id}`,
      desde: devolucao.desde,
      contaId: devolucao.contaId,
      conta: devolucao.nome ?? '(conta)',
      devolucao,
    })),
    ...reembolsos.map((reembolso): ItemDaFila => ({
      tipo: 'devolver_a_mao',
      chave: `devolver_a_mao:${reembolso.id}`,
      desde: reembolso.recebidoEm,
      contaId: reembolso.contaId,
      conta: reembolso.conta,
      reembolso,
    })),
    ...pix.map(({ contaId, ...dados }): ItemDaFila => ({
      tipo: 'pix_nao_confirmado',
      chave: `pix_nao_confirmado:${dados.assinaturaId}`,
      desde: dados.reservadaEm,
      ...comNome(contaId),
      pix: dados,
    })),
    ...semEnvio.map((pagante): ItemDaFila => ({
      tipo: 'pagante_sem_envio',
      chave: `pagante_sem_envio:${pagante.contaId}`,
      desde: pagante.primeiroPagoEm,
      contaId: pagante.contaId,
      conta: pagante.nome,
      pagante,
    })),
    ...avisos.map((grupo): ItemDaFila => ({
      tipo: 'aviso_do_provedor',
      chave: `aviso_do_provedor:${grupo.problema}:${grupo.provedor}:${grupo.tipo ?? ''}`,
      desde: grupo.desde,
      contaId: null,
      conta: null,
      avisos: grupo,
    })),
    ...(folga
      ? [
          {
            tipo: 'folga_do_whatsmiau',
            chave: 'folga_do_whatsmiau',
            desde: folga.desde,
            contaId: null,
            conta: null,
            folga: folga.folga,
          } satisfies ItemDaFila,
        ]
      : []),
    ...(suporte
      ? [
          {
            tipo: 'suporte',
            chave: 'suporte',
            desde: suporte.maisAntigaDesde,
            contaId: null,
            conta: null,
            suporte,
          } satisfies ItemDaFila,
        ]
      : []),
  ]
  itens.sort(
    (a, b) =>
      a.desde - b.desde ||
      TIPOS_DA_FILA.indexOf(a.tipo) - TIPOS_DA_FILA.indexOf(b.tipo) ||
      (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0),
  )
  const porTipo = Object.fromEntries(TIPOS_DA_FILA.map((t) => [t, 0])) as Record<TipoDaFila, number>
  for (const item of itens) porTipo[item.tipo] += 1
  return { itens, porTipo, conferidoEm: agora }
}
