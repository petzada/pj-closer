// Fila de envio e estado de envio da conta: o que o motor de campanhas (`motor/src/campanha`) lê e
// grava a cada ciclo, e a pausa manual dos envios que as telas chamam.
//
// - `estados_de_envio_dos_vendedores`: uma linha por vendedor. `proximoEnvioEm` é o "não antes de"
//   do próximo ciclo; `null` = nada agendado. O agendador de um minuto lê as contas vencidas com
//   `vendedoresComEnvioVencido` e toma a vez de cada um com `tomarAVez` (atômico). `null` com item
//   pendente de campanha ativa conta como vencida: a agenda nunca morre com fila.
// - `fila_de_envio`: toda mensagem que o bot inicia. A ordem de saída está em `proximoDaFila`.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { DadosDaAssinatura } from '../../../assinatura'
import {
  RETOMADAS,
  type MotivoDeCancelamentoDoEnvio,
  type MotivoDePausa,
  type RitmoDeEnvio,
  type TipoDeEnvio,
} from '../../../contratos/campanha'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import { MINUTO_MS } from '../../../contratos/tempo'
import { campanhaDaVez } from '../../../regras/foco'
import type { PeriodoDaConexao } from '../../../regras/inicio'
import { contaNoLimiteDiario, type ContagemDoDia } from '../../../regras/rampa'
import { daConta, entreContas, type Linha } from '../../dono'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { tirarDaFilaOsLeads } from './exclusao'
import {
  assinaturas,
  campanhas,
  conversas,
  estadosDeEnvioDosVendedores,
  eventosDeSaude,
  filaDeEnvio,
  leads,
} from '../../esquema'

export type EstadoDeEnvio = Linha<typeof estadosDeEnvioDosVendedores>
export type ItemDaFila = Linha<typeof filaDeEnvio>

/** Item da fila com a campanha e o lead dele. */
export interface ItemParaEnviar {
  item: ItemDaFila
  campanha: Linha<typeof campanhas>
  lead: Linha<typeof leads>
}

/**
 * Pausas que o próprio agendador desfaz quando a causa passa (a conexão voltou, a assinatura foi
 * regularizada, o prazo da restrição do WhatsApp venceu). As demais (`recusas`, `silencio`,
 * `usuario`, `administracao`) só saem por quem as criou. A da administração entra por cima de
 * todas e o agendador nunca a desfaz.
 */
export const PAUSAS_QUE_O_AGENDADOR_REVE = [
  'conexao_caiu',
  'assinatura',
  'restricao_do_whatsapp',
  'vendedor_fora_de_vigor',
] as const satisfies readonly MotivoDePausa[]

/** Pausas que o usuário pode desfazer pelo botão "Retomar envios" da tela Número. */
export const PAUSAS_QUE_O_USUARIO_DESFAZ = [
  'usuario',
  // Ele pode tentar antes do prazo, sabendo do risco (a tela avisa).
  'restricao_do_whatsapp',
] as const satisfies readonly MotivoDePausa[]

/** Detalhe do evento de saúde `restricao` gravado pelo motor de campanhas. */
export interface DetalheDaRestricao {
  /** `campanha`: o envio era uma mensagem iniciada pelo bot (abordagem ou retomada). */
  origem: 'campanha'
  envioId: string
  leadId: string
  tipo: TipoDeEnvio
  /** Já houve outra restrição sem nenhum envio aceito desde ela (o envio de teste falhou). */
  reincidente: boolean
  duracaoMs: number
  /** Quando o agendador tenta de novo, com um envio de teste. */
  fimPrevisto: number
  erro: string
  /** Retrato da conexão no bloqueio (#116, `RetratoDoBloqueio`); ausente nos eventos antigos. */
  idadeDaConexaoMs?: number
  idadeDaSessaoMs?: number
  abordagensDaSessao?: number
  primeiraAbordagemEm?: number | null
  periodoDaConexao?: PeriodoDaConexao
}

/**
 * `acordarEnvio` não adianta um envio que está só esperando o intervalo entre mensagens (de 4 a 15
 * minutos): só puxa para agora o que está agendado para depois disso (outra janela, outro dia,
 * retomada futura) ou o que não tem agendamento.
 */
const ESPERA_QUE_NAO_SE_ADIANTA_MS = 15 * MINUTO_MS

/**
 * Tempo em que um ciclo do agendador segura o vendedor (`tomarAVez` grava `proximoEnvioEm` até lá).
 * Se o ciclo morrer, o vendedor volta sozinho depois disso.
 */
export const TRAVA_DO_CICLO_MS = 5 * MINUTO_MS

/** `onde` restrito ao estado de envio do vendedor. */
function filtroDoVendedor(vendedorId: IdVendedor) {
  const doVendedor = eq(estadosDeEnvioDosVendedores.vendedorId, vendedorId)
  return (onde?: SQL): SQL => (onde ? (and(doVendedor, onde) as SQL) : doVendedor)
}

const vencida = (agora: number): SQL => lte(estadosDeEnvioDosVendedores.proximoEnvioEm, agora)

/** Item que o agendador ainda vai enviar: pendente e de campanha ativa (junte `campanhas`). */
const pendenteDeCampanhaAtiva = (): SQL =>
  and(eq(filaDeEnvio.estado, 'pendente'), eq(campanhas.estado, 'ativa')) as SQL

/**
 * Conta sem nada agendado (`proximoEnvioEm` nulo) que tem item pendente de campanha ativa: a
 * agenda morreu (um ciclo gravou `null` ao mesmo tempo em que a fila foi preenchida, ou uma versão
 * antiga deixou assim). Mesmo critério de `proximoHorarioPendente`, para o ciclo que pegar a conta
 * reagendar e ela não voltar a ser pega à toa.
 */
const semAgendaComPendentes = (): SQL =>
  and(
    isNull(estadosDeEnvioDosVendedores.proximoEnvioEm),
    sql`exists (select 1 from ${filaDeEnvio} inner join ${campanhas} on ${campanhas.id} = ${filaDeEnvio.campanhaId} where ${filaDeEnvio.contaId} = ${estadosDeEnvioDosVendedores.contaId} and ${filaDeEnvio.vendedorId} = ${estadosDeEnvioDosVendedores.vendedorId} and ${pendenteDeCampanhaAtiva()})`,
  ) as SQL

/** A vez da conta chegou: envio vencido, ou agenda morta com pendentes (volta sozinha). */
const naVez = (agora: number): SQL => or(vencida(agora), semAgendaComPendentes()) as SQL
const naVezDoAgendador = (): SQL =>
  or(
    eq(estadosDeEnvioDosVendedores.pausado, false),
    inArray(estadosDeEnvioDosVendedores.motivoDaPausa, [...PAUSAS_QUE_O_AGENDADOR_REVE]),
  ) as SQL

/**
 * Marca a conta para o agendador olhar no próximo ciclo (campanha criada ou retomada, leads novos).
 * Cria a linha de estado de envio se ainda não existe. Não fura o intervalo entre mensagens nem a
 * janela: o motor confere as regras de novo antes de enviar.
 */
export async function acordarEnvio(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: number,
): Promise<void> {
  const escopo = daConta(d1, contaId)
  const noVendedor = filtroDoVendedor(vendedorId)
  await escopo
    .inserir(estadosDeEnvioDosVendedores, {
      vendedorId,
      proximoEnvioEm: agora,
      atualizadoEm: agora,
    })
    .onConflictDoNothing()
  await escopo.atualizar(
    estadosDeEnvioDosVendedores,
    { proximoEnvioEm: agora, atualizadoEm: agora },
    noVendedor(
      or(
        isNull(estadosDeEnvioDosVendedores.proximoEnvioEm),
        gt(estadosDeEnvioDosVendedores.proximoEnvioEm, agora + ESPERA_QUE_NAO_SE_ADIANTA_MS),
      ),
    ),
  )
}

const MOTIVO_DO_AGENDADOR = 'agendador de envios: lê os vendedores com envio vencido'

/** Um vendedor de uma conta, na vez do agendador. */
export interface VendedorNaVez {
  contaId: IdConta
  vendedorId: IdVendedor
}

/**
 * Vendedores com envio vencido (`proximoEnvioEm <= agora`) ou com a agenda morta (nula, mas com item
 * pendente de campanha ativa), os mais atrasados primeiro. Cada vendedor tem a vez própria: dois
 * vendedores da mesma conta andam em paralelo, cada um no seu ritmo.
 */
export async function vendedoresComEnvioVencido(
  d1: D1Database,
  agora: number,
  limite: number,
): Promise<VendedorNaVez[]> {
  return (
    entreContas(d1, MOTIVO_DO_AGENDADOR)
      .selecionarCampos(
        {
          contaId: estadosDeEnvioDosVendedores.contaId,
          vendedorId: estadosDeEnvioDosVendedores.vendedorId,
        },
        estadosDeEnvioDosVendedores,
        and(naVez(agora), naVezDoAgendador()),
      )
      // `null` vem primeiro: a agenda morta é a mais atrasada.
      .orderBy(asc(estadosDeEnvioDosVendedores.proximoEnvioEm))
      .limit(limite)
  )
}

export interface RetomadaSemResposta {
  contaId: IdConta
  /** O vendedor da retomada (o da campanha); a linha antiga sem vendedor é do principal. */
  vendedorId: IdVendedor
  conversaId: string
  leadId: string
  /** Quando a última retomada saiu. */
  enviadaEm: number
}

/**
 * Conversas que receberam a última retomada entre `de` e `ate` (a 1ª; a 2ª das conversas antigas
 * também conta), seguem sem resposta, com o bot falando
 * e ainda abertas: candidatas a encerrar por falta de resposta.
 */
export async function retomadasSemResposta(
  d1: D1Database,
  periodo: { de: number; ate: number },
  limite: number,
): Promise<RetomadaSemResposta[]> {
  const linhas = await entreContas(
    d1,
    'agendador de envios: encerra conversas sem resposta depois da retomada',
  )
    .selecionarCampos(
      {
        contaId: filaDeEnvio.contaId,
        // Toda linha da fila tem vendedor (gravado na inserção; a 0044 preencheu as antigas).
        vendedorId: sql<IdVendedor>`${filaDeEnvio.vendedorId}`,
        conversaId: filaDeEnvio.conversaId,
        leadId: filaDeEnvio.leadId,
        enviadaEm: filaDeEnvio.enviadoEm,
      },
      filaDeEnvio,
      and(
        inArray(filaDeEnvio.tipo, ['retomada_1', 'retomada_2']),
        eq(filaDeEnvio.estado, 'enviado'),
        gte(filaDeEnvio.enviadoEm, periodo.de),
        lte(filaDeEnvio.enviadoEm, periodo.ate),
        isNull(conversas.encerradaEm),
        isNull(conversas.respondeuEm),
        eq(conversas.falando, 'bot'),
      ),
    )
    .innerJoin(
      conversas,
      and(eq(filaDeEnvio.conversaId, conversas.id), eq(filaDeEnvio.contaId, conversas.contaId)),
    )
    .orderBy(asc(filaDeEnvio.enviadoEm))
    .limit(limite)
  return linhas.flatMap((linha) =>
    linha.conversaId && linha.enviadaEm !== null
      ? [{ ...linha, conversaId: linha.conversaId, enviadaEm: linha.enviadaEm }]
      : [],
  )
}

/**
 * Acompanhamentos enviados no período cuja conversa segue aberta com o bot: candidatos a encerrar
 * por falta de resposta (`encerrarAposAcompanhamento` confere que o lead não escreveu depois).
 */
export async function acompanhamentosSemResposta(
  d1: D1Database,
  periodo: { de: number; ate: number },
  limite: number,
): Promise<{ contaId: IdConta; conversaId: string; enviadoEm: number }[]> {
  const linhas = await entreContas(
    d1,
    'agendador de envios: encerra conversas sem resposta depois do acompanhamento',
  )
    .selecionarCampos(
      {
        contaId: filaDeEnvio.contaId,
        conversaId: filaDeEnvio.conversaId,
        enviadoEm: filaDeEnvio.enviadoEm,
      },
      filaDeEnvio,
      and(
        eq(filaDeEnvio.tipo, 'acompanhamento'),
        eq(filaDeEnvio.estado, 'enviado'),
        gte(filaDeEnvio.enviadoEm, periodo.de),
        lte(filaDeEnvio.enviadoEm, periodo.ate),
        isNull(conversas.encerradaEm),
        eq(conversas.falando, 'bot'),
      ),
    )
    .innerJoin(
      conversas,
      and(eq(filaDeEnvio.conversaId, conversas.id), eq(filaDeEnvio.contaId, conversas.contaId)),
    )
    .orderBy(asc(filaDeEnvio.enviadoEm))
    .limit(limite)
  return linhas.flatMap((linha) =>
    linha.conversaId && linha.enviadoEm !== null
      ? [{ contaId: linha.contaId, conversaId: linha.conversaId, enviadoEm: linha.enviadoEm }]
      : [],
  )
}

/** Detalhe gravado em `erro` na retomada cancelada como `vencida`, para quem audita a fila. */
export const ERRO_DA_RETOMADA_VENCIDA =
  'Retomada vencida: passou do prazo depois do horário agendado sem sair.'

/**
 * Cancela, com o motivo `vencida`, as retomadas pendentes agendadas para `agendadasAte` ou antes
 * (quem chama passa `agora - DIAS_ATE_A_RETOMADA_VENCER dias`), no máximo `limite` por chamada, as
 * mais atrasadas primeiro. Uma alteração só (a seleção vai numa subconsulta), pelo índice
 * `fila_de_envio_tipo_estado_vez_idx`: lê só as vencidas, nunca a fila inteira. Só o item ainda
 * pendente muda; repetir não cancela de novo. Nunca toca na abordagem nem no acompanhamento.
 * Devolve a conta de cada item cancelado (uma entrada por item).
 */
export async function cancelarRetomadasVencidas(
  d1: D1Database,
  agendadasAte: number,
  limite: number,
): Promise<IdConta[]> {
  const escopo = entreContas(
    d1,
    'agendador de envios: cancela as retomadas que passaram do prazo sem sair',
  )
  const vencidas = escopo
    .selecionarCampos(
      { id: filaDeEnvio.id },
      filaDeEnvio,
      and(
        inArray(filaDeEnvio.tipo, [...RETOMADAS]),
        eq(filaDeEnvio.estado, 'pendente'),
        lte(filaDeEnvio.naoAntesDe, agendadasAte),
      ),
    )
    .orderBy(asc(filaDeEnvio.naoAntesDe))
    .limit(limite)
  const canceladas = await escopo
    .atualizar(
      filaDeEnvio,
      {
        estado: 'cancelado',
        motivoDoCancelamento: 'vencida',
        erro: ERRO_DA_RETOMADA_VENCIDA,
        pegoEm: null,
      },
      // Só `id` e `estado`: o tipo do item nunca muda, e repetir o filtro de tipo aqui faz o SQLite
      // ler toda retomada pendente pelo índice de tipo em vez de ir direto aos ids do lote.
      and(inArray(filaDeEnvio.id, vencidas), eq(filaDeEnvio.estado, 'pendente')) as SQL,
    )
    .returning({ contaId: filaDeEnvio.contaId })
  return canceladas.map((linha) => linha.contaId)
}

/**
 * Erro gravado no item cujo envio ficou sem confirmação até o prazo. É também a marca que deixa o
 * eco atrasado concluir o item depois (`itemAguardando`).
 */
export const ERRO_SEM_CONFIRMACAO =
  'Envio sem confirmação: o provedor não respondeu e o WhatsApp não confirmou a mensagem no prazo.'

/**
 * Envio de resultado incerto: o provedor estourou o tempo ou devolveu erro de servidor, e não dá
 * para saber se a mensagem saiu. O item fica em `enviando`, com o texto gravado (é o texto que
 * separa "aguardando confirmação" de "ciclo em andamento"), e o envio já conta no ritmo da conta.
 */
export interface EnvioIncerto {
  itemId: string
  tipo: TipoDeEnvio
  conversaId: string
  texto: string
  erro: string
  /** O instante em que o provedor foi chamado (antes da chamada, não quando a falha foi vista). */
  tentadoEm: number
  /** Contagem do dia já com esta mensagem (`registrarMensagem`). */
  contagem: ContagemDoDia
  proximoEnvioEm: number
}

/** Conclusão de um envio incerto que o WhatsApp confirmou (o eco chegou). */
export interface ConfirmacaoDoEnvio {
  item: ItemDaFila
  conexaoId: string | null
  idProvedor: string | null
  enviadoEm: number
  proximaRetomada: { tipo: Exclude<TipoDeEnvio, 'abordagem'>; naoAntesDe: number } | null
}

export interface EnvioConcluido {
  itemId: string
  tipo: TipoDeEnvio
  leadId: string
  campanhaId: string
  conversaId: string | null
  conexaoId: string
  texto: string
  idProvedor: string | null
  enviadoEm: number
  /** Contagem do dia já com esta mensagem (`registrarMensagem`). */
  contagem: ContagemDoDia
  /** Próximo ciclo da conta (`proximoEnvio`). */
  proximoEnvioEm: number
  /** Retomada seguinte, se houver (`proximoPassoSemResposta`). */
  proximaRetomada: { tipo: Exclude<TipoDeEnvio, 'abordagem'>; naoAntesDe: number } | null
}

/**
 * Itens de empresa oculta descartados seguidos numa vez (`proximoDaFila`). Passou disso, a vez acaba
 * e o resto fica para o próximo ciclo.
 */
const DESCARTES_POR_VEZ = 10

export function repositorioDeEnvio(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  const noVendedor = filtroDoVendedor(vendedorId)
  const doVendedor = noVendedor()
  // Horários das mensagens iniciadas (abordagem, acompanhamento e retomada: todas contam no limite
  // e no teto por hora desde 08/12/2026). Os oito mais recentes bastam para o teto móvel de 6.
  function registrarHorarioDaAbordagem(tipo: TipoDeEnvio, horario: number) {
    if (!contaNoLimiteDiario(tipo)) return {}
    const recentes = estadosDeEnvioDosVendedores.abordagensRecentes
    return {
      abordagensRecentes:
        sql`json_insert(case when json_array_length(${recentes}) >= 8 then json_remove(${recentes}, '$[0]') else coalesce(${recentes}, '[]') end, '$[#]', ${horario})` as unknown as number[],
    }
  }
  const escopo = daConta(d1, contaId)
  const doItem = (id: string) => eq(filaDeEnvio.id, id)
  /** Os itens da fila DESTE vendedor: cada vendedor tem fila, ritmo e envios incertos próprios. */
  const daFila = eq(filaDeEnvio.vendedorId, vendedorId)

  /** `proximoDaFila` sem descartar os itens de empresa oculta. */
  async function proximoSemConferir(
    agora: number,
    opcoes: { soRetomadas?: boolean; semRetomadas?: boolean } = {},
  ): Promise<ItemParaEnviar | null> {
    const vencido = and(
      daFila,
      pendenteDeCampanhaAtiva(),
      or(isNull(filaDeEnvio.naoAntesDe), lte(filaDeEnvio.naoAntesDe, agora)),
    )
    const primeiro = (filtro: SQL | undefined) =>
      escopo
        .selecionarCampos(
          { item: filaDeEnvio, campanha: campanhas, lead: leads },
          filaDeEnvio,
          and(vencido, filtro),
        )
        .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
        .innerJoin(leads, eq(filaDeEnvio.leadId, leads.id))
        .orderBy(
          asc(campanhas.prioridade),
          asc(campanhas.criadoEm),
          desc(leads.prioridade),
          asc(filaDeEnvio.criadoEm),
          asc(filaDeEnvio.id),
        )
        .limit(1)

    /** A próxima abordagem nova das campanhas em foco, na vez de cada uma. */
    const proximaAbordagem = async (): Promise<ItemParaEnviar | null> => {
      const emFoco = and(eq(filaDeEnvio.tipo, 'abordagem'), eq(campanhas.emFoco, true))
      const prontas = await escopo
        .selecionarCampos({ campanhaId: campanhas.id }, filaDeEnvio, and(vencido, emFoco))
        .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
        .groupBy(campanhas.id)
        .orderBy(asc(campanhas.prioridade), asc(campanhas.criadoEm), asc(campanhas.id))
      if (prontas.length === 0) return null
      const [ultima] = await escopo
        .selecionarCampos(
          { campanhaId: filaDeEnvio.campanhaId },
          filaDeEnvio,
          and(
            daFila,
            eq(filaDeEnvio.tipo, 'abordagem'),
            inArray(filaDeEnvio.estado, ['enviado', 'enviando']),
            isNotNull(filaDeEnvio.pegoEm),
          ),
        )
        .orderBy(desc(filaDeEnvio.pegoEm), desc(filaDeEnvio.id))
        .limit(1)
      const daVez = campanhaDaVez(
        prontas.map((linha) => linha.campanhaId),
        ultima?.campanhaId ?? null,
      )
      if (!daVez) return null
      const [abordagem] = await primeiro(and(emFoco, eq(filaDeEnvio.campanhaId, daVez)))
      return abordagem ?? null
    }
    const proximaRetomada = async (): Promise<ItemParaEnviar | null> => {
      if (opcoes.semRetomadas) return null
      const [retomada] = await primeiro(inArray(filaDeEnvio.tipo, [...RETOMADAS]))
      return retomada ?? null
    }
    // Fora do limite do dia só saem as retomadas; o acompanhamento conta no limite.
    if (opcoes.soRetomadas) return proximaRetomada()

    const [acompanhamento] = await primeiro(eq(filaDeEnvio.tipo, 'acompanhamento'))
    if (acompanhamento) return acompanhamento

    const [ultimoInicio] = await escopo
      .selecionarCampos(
        { tipo: filaDeEnvio.tipo },
        filaDeEnvio,
        and(
          daFila,
          inArray(filaDeEnvio.tipo, ['abordagem', ...RETOMADAS]),
          inArray(filaDeEnvio.estado, ['enviado', 'enviando']),
          isNotNull(filaDeEnvio.pegoEm),
        ),
      )
      .orderBy(desc(filaDeEnvio.pegoEm), desc(filaDeEnvio.id))
      .limit(1)
    const vezDaAbordagem = ultimoInicio !== undefined && ultimoInicio.tipo !== 'abordagem'
    if (vezDaAbordagem) return (await proximaAbordagem()) ?? proximaRetomada()
    return (await proximaRetomada()) ?? proximaAbordagem()
  }

  return {
    obterEstado(): Promise<EstadoDeEnvio | null> {
      return escopo.primeiro(estadosDeEnvioDosVendedores, doVendedor)
    },

    /**
     * Pausa os envios da conta. Use `usuario` na pausa manual das telas. Se a conta já está pausada,
     * nada muda (vale o primeiro motivo) e devolve `false`. Duas exceções:
     * - a pausa do usuário substitui a da restrição do WhatsApp, que sairia sozinha no prazo (a do
     *   usuário só sai quando ele quiser);
     * - a pausa da administração entra por cima de qualquer outra (do usuário, de proteção, do
     *   agendador). Quem chama guarda a pausa que estava antes, para `devolverPausaAnterior`.
     */
    async pausar(motivo: MotivoDePausa, agora: number): Promise<boolean> {
      await escopo
        .inserir(estadosDeEnvioDosVendedores, { vendedorId, atualizadoEm: agora })
        .onConflictDoNothing()
      const livre = eq(estadosDeEnvioDosVendedores.pausado, false)
      const condicao =
        motivo === 'usuario'
          ? or(livre, eq(estadosDeEnvioDosVendedores.motivoDaPausa, 'restricao_do_whatsapp'))
          : motivo === 'administracao'
            ? or(
                livre,
                isNull(estadosDeEnvioDosVendedores.motivoDaPausa),
                ne(estadosDeEnvioDosVendedores.motivoDaPausa, 'administracao'),
              )
            : livre
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          { pausado: true, motivoDaPausa: motivo, pausadoEm: agora, atualizadoEm: agora },
          noVendedor(condicao),
        )
        .returning()
      return alteradas.length > 0
    },

    /**
     * Fim da pausa da administração: a conta volta ao estado em que estava antes dela. Só age se a
     * pausa em vigor é a da administração; devolve `false` se não for.
     * - Sem pausa anterior: os envios voltam e o agendador é chamado.
     * - Pausa do usuário ou de proteção (`recusas`, `silencio`): volta a mesma pausa, com a data
     *   original (a de proteção continua contando as 24 horas de quando começou).
     * - Restrição do WhatsApp: volta a pausa com a data original, e o agendador confere o prazo.
     * - Conexão caída ou assinatura: os envios voltam e o agendador pausa de novo no próximo ciclo
     *   se a causa continuar.
     */
    async devolverPausaAnterior(
      anterior: { motivo: MotivoDePausa; pausadoEm: number | null } | null,
      agora: number,
    ): Promise<boolean> {
      const daAdministracao = and(
        eq(estadosDeEnvioDosVendedores.pausado, true),
        eq(estadosDeEnvioDosVendedores.motivoDaPausa, 'administracao'),
      )
      const restricao = anterior?.motivo === 'restricao_do_whatsapp'
      const volta =
        anterior !== null &&
        anterior.motivo !== 'administracao' &&
        (restricao ||
          !(PAUSAS_QUE_O_AGENDADOR_REVE as readonly MotivoDePausa[]).includes(anterior.motivo))
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          volta
            ? {
                pausado: true,
                motivoDaPausa: anterior.motivo,
                pausadoEm: anterior.pausadoEm ?? agora,
                ...(restricao ? { proximoEnvioEm: agora } : {}),
                atualizadoEm: agora,
              }
            : {
                pausado: false,
                motivoDaPausa: null,
                pausadoEm: null,
                proximoEnvioEm: agora,
                atualizadoEm: agora,
              },
          noVendedor(daAdministracao),
        )
        .returning()
      return alteradas.length > 0
    },

    /**
     * Ritmo de envio escolhido pelo usuário (decisão do fundador, 08/12/2026). Baixar o ritmo não
     * precisa acordar nada: o motor confere o limite antes de cada envio. Subir pode liberar um
     * envio que ficou para outro dia, então adianta só o que está agendado para depois de
     * `ESPERA_QUE_NAO_SE_ADIANTA_MS`, como o `acordarEnvio`: não solta a trava de um ciclo em
     * andamento nem fura o intervalo entre mensagens.
     */
    async definirRitmo(ritmo: RitmoDeEnvio, agora: number): Promise<void> {
      await escopo
        .inserir(estadosDeEnvioDosVendedores, { vendedorId, atualizadoEm: agora })
        .onConflictDoNothing()
      await escopo.lote([
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          { ritmoDeEnvio: ritmo, atualizadoEm: agora },
          doVendedor,
        ),
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          { proximoEnvioEm: agora },
          noVendedor(
            gt(estadosDeEnvioDosVendedores.proximoEnvioEm, agora + ESPERA_QUE_NAO_SE_ADIANTA_MS),
          ),
        ),
      ])
    },

    /**
     * Retoma os envios e chama o agendador. Com `seMotivo`, só desfaz a pausa se ela for de um
     * desses motivos (as telas passam `['usuario']`, para não desfazer uma pausa automática).
     */

    async retomar(agora: number, seMotivo?: readonly MotivoDePausa[]): Promise<boolean> {
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          {
            pausado: false,
            motivoDaPausa: null,
            pausadoEm: null,
            proximoEnvioEm: agora,
            atualizadoEm: agora,
          },
          noVendedor(
            and(
              eq(estadosDeEnvioDosVendedores.pausado, true),
              seMotivo
                ? inArray(estadosDeEnvioDosVendedores.motivoDaPausa, [...seMotivo])
                : undefined,
            ),
          ),
        )
        .returning()
      return alteradas.length > 0
    },

    // -----------------------------------------------------------------------------------------
    // Daqui para baixo: uso do motor de campanhas.
    // -----------------------------------------------------------------------------------------

    /**
     * Toma a vez da conta neste ciclo, de forma atômica: só um ciclo consegue, mesmo que dois se
     * sobreponham. Quem consegue recebe o estado da conta e a segura até `ate` (se o ciclo morrer
     * no meio, a conta volta sozinha nesse horário).
     */
    async tomarAVez(agora: number, ate: number): Promise<EstadoDeEnvio | null> {
      const [tomada] = (await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          { proximoEnvioEm: ate, atualizadoEm: agora },
          noVendedor(and(naVez(agora), naVezDoAgendador())),
        )
        .returning()) as EstadoDeEnvio[]
      return tomada ?? null
    },

    /** Agenda o próximo ciclo da conta. `null` = nada a enviar. */
    async agendar(proximoEnvioEm: number | null, agora: number): Promise<void> {
      await escopo.atualizar(
        estadosDeEnvioDosVendedores,
        { proximoEnvioEm, atualizadoEm: agora },
        doVendedor,
      )
    },

    /**
     * Pausa decidida pelo agendador (conexão caída ou assinatura). A conta volta a ser olhada em
     * `reverEm`, para a pausa sair sozinha quando a causa passar. Não troca o motivo de uma pausa
     * manual nem do monitor de saúde.
     */
    async pausarPeloAgendador(
      motivo: (typeof PAUSAS_QUE_O_AGENDADOR_REVE)[number],
      agora: number,
      reverEm: number,
    ): Promise<void> {
      await escopo.atualizar(
        estadosDeEnvioDosVendedores,
        {
          pausado: true,
          motivoDaPausa: motivo,
          pausadoEm:
            sql`case when ${estadosDeEnvioDosVendedores.motivoDaPausa} = ${motivo} then ${estadosDeEnvioDosVendedores.pausadoEm} else ${agora} end` as unknown as number,
          proximoEnvioEm: reverEm,
          atualizadoEm: agora,
        },
        noVendedor(naVezDoAgendador()),
      )
    },

    /**
     * A conexão voltou (confirmada pela tela ou pelo aviso do provedor): tira a pausa "o número
     * caiu" na hora, sem esperar a revisão do agendador, e puxa o próximo ciclo para agora. Não
     * solta a trava de um ciclo em andamento (`proximoEnvioEm` até `TRAVA_DO_CICLO_MS` à frente):
     * esse ciclo segue e reagenda sozinho. As outras pausas ficam. O agendador confere de novo
     * assinatura, número a conferir, janela e intervalo antes de enviar.
     */
    async tirarPausaDaQueda(agora: number): Promise<void> {
      const daQueda = noVendedor(
        and(
          eq(estadosDeEnvioDosVendedores.pausado, true),
          eq(estadosDeEnvioDosVendedores.motivoDaPausa, 'conexao_caiu'),
        ),
      )
      await escopo.lote([
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          { proximoEnvioEm: agora },
          and(
            daQueda,
            or(
              isNull(estadosDeEnvioDosVendedores.proximoEnvioEm),
              gt(estadosDeEnvioDosVendedores.proximoEnvioEm, agora + TRAVA_DO_CICLO_MS),
            ),
          ) as SQL,
        ),
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          { pausado: false, motivoDaPausa: null, pausadoEm: null, atualizadoEm: agora },
          daQueda,
        ),
      ])
    },

    /**
     * Tira a pausa que o agendador pôs, porque a causa passou. Não mexe no horário do próximo
     * ciclo: quem chama já está com a vez da conta.
     */
    async tirarPausaDoAgendador(agora: number): Promise<void> {
      await escopo.atualizar(
        estadosDeEnvioDosVendedores,
        { pausado: false, motivoDaPausa: null, pausadoEm: null, atualizadoEm: agora },
        noVendedor(
          and(
            eq(estadosDeEnvioDosVendedores.pausado, true),
            inArray(estadosDeEnvioDosVendedores.motivoDaPausa, [...PAUSAS_QUE_O_AGENDADOR_REVE]),
          ),
        ),
      )
    },

    /**
     * Pausa por restrição do WhatsApp (erro 463) até `ate`, e registra o evento de saúde no mesmo
     * lote. Só entra se a conta não está pausada ou está numa pausa do agendador: a pausa do
     * usuário, a de proteção e a da administração ficam como estão. Devolve `false` se nada mudou.
     */
    async pausarPorRestricao(
      evento: { id: string; conexaoId: string | null; detalhe: DetalheDaRestricao },
      agora: number,
    ): Promise<boolean> {
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          {
            pausado: true,
            motivoDaPausa: 'restricao_do_whatsapp',
            pausadoEm: agora,
            proximoEnvioEm: evento.detalhe.fimPrevisto,
            atualizadoEm: agora,
          },
          noVendedor(naVezDoAgendador()),
        )
        .returning()
      await escopo
        .inserir(eventosDeSaude, {
          vendedorId,
          id: evento.id,
          conexaoId: evento.conexaoId,
          tipo: 'restricao',
          detalhe: { ...evento.detalhe, pausou: alteradas.length > 0 },
          criadoEm: agora,
        })
        .onConflictDoNothing()
      return alteradas.length > 0
    },

    /** A última restrição do WhatsApp registrada pelo motor de campanhas, ou `null`. */
    async ultimaRestricao(): Promise<{ criadoEm: number; detalhe: DetalheDaRestricao } | null> {
      const [linha] = await escopo
        .selecionar(
          eventosDeSaude,
          and(
            eq(eventosDeSaude.vendedorId, vendedorId),
            eq(eventosDeSaude.tipo, 'restricao'),
            sql`json_extract(${eventosDeSaude.detalhe}, '$.origem') = 'campanha'`,
          ),
        )
        .orderBy(desc(eventosDeSaude.criadoEm), desc(eventosDeSaude.id))
        .limit(1)
      if (!linha) return null
      return { criadoEm: linha.criadoEm, detalhe: linha.detalhe as unknown as DetalheDaRestricao }
    },

    /**
     * Fim da pausa por restrição: tira a pausa (se ela ainda é por restrição) e registra a
     * retomada. O próximo item que sair é o envio de teste. Devolve `false` se a pausa já tinha
     * saído ou mudado de motivo.
     */
    async encerrarRestricao(pausadoEm: number | null, agora: number): Promise<boolean> {
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          { pausado: false, motivoDaPausa: null, pausadoEm: null, atualizadoEm: agora },
          noVendedor(
            and(
              eq(estadosDeEnvioDosVendedores.pausado, true),
              eq(estadosDeEnvioDosVendedores.motivoDaPausa, 'restricao_do_whatsapp'),
            ),
          ),
        )
        .returning()
      if (alteradas.length === 0) return false
      await escopo
        .inserir(eventosDeSaude, {
          vendedorId,
          id: `retomada:restricao:${vendedorId}:${pausadoEm ?? agora}`,
          tipo: 'retomada',
          detalhe: { motivo: 'restricao_do_whatsapp', envioDeTeste: true },
          criadoEm: agora,
        })
        .onConflictDoNothing()
      return true
    },

    /**
     * A assinatura da conta (a mais recente), ou `null` se ela não tem. O que ela permite é decidido
     * por `permissoesDaAssinatura` (`shared/assinatura`), com o relógio: o estado gravado sozinho
     * pode estar um ciclo atrasado em relação aos prazos.
     */
    async estadoDaAssinatura(): Promise<DadosDaAssinatura | null> {
      const [linha] = await escopo
        .selecionar(assinaturas)
        .orderBy(desc(assinaturas.atualizadoEm))
        .limit(1)
      return linha ?? null
    },

    /**
     * Retomadas que a conta já tomou para envio desde `desde` (meia-noite de Brasília, para o teto
     * do dia). Conta as enviadas e as que estão saindo.
     */
    async retomadasDesde(desde: number): Promise<number> {
      return escopo.contar(
        filaDeEnvio,
        and(
          daFila,
          inArray(filaDeEnvio.tipo, [...RETOMADAS]),
          inArray(filaDeEnvio.estado, ['enviado', 'enviando']),
          gte(filaDeEnvio.pegoEm, desde),
        ),
      )
    },

    /**
     * O próximo item que pode sair agora, ou `null`. Só entram itens pendentes, vencidos
     * (`naoAntesDe` vazio ou já passado) e de campanha ativa. O acompanhamento sai primeiro. Depois,
     * retomada e abordagem nova se intercalam (decisão do fundador, 30/11/2026): se a última
     * mensagem iniciada foi uma retomada, a vez é da abordagem; senão, da retomada. Sem item do tipo
     * da vez, sai o outro. Abordagens novas só saem das campanhas em foco, alternadas
     * (`campanhaDaVez`): a vez é da que não recebeu a última abordagem. Dentro da campanha, a
     * prioridade do lead (maior primeiro) e a ordem de entrada na fila. `soRetomadas`: o limite do
     * dia acabou (ou não é hora de abordagem), e só retomadas podem sair. `semRetomadas`: o teto de
     * retomadas do dia acabou.
     *
     * Item de empresa excluída (oculta na conta, tema 1) não sai: é descartado na hora, sem enviar
     * (`tirarDaFilaOsLeads`), e a vez passa ao seguinte. Repetir não muda nada: o descarte é
     * idempotente e o item descartado não volta a ser pendente.
     */
    async proximoDaFila(
      agora: number,
      opcoes: { soRetomadas?: boolean; semRetomadas?: boolean } = {},
    ): Promise<ItemParaEnviar | null> {
      const ocultos = repositorioDeOcultos(d1, contaId)
      for (let descartados = 0; descartados < DESCARTES_POR_VEZ; descartados++) {
        const proximo = await proximoSemConferir(agora, opcoes)
        if (!proximo || !(await ocultos.estaOculta(proximo.lead))) return proximo
        await tirarDaFilaOsLeads(d1, contaId, [proximo.item.leadId])
        console.log(
          JSON.stringify({
            rotina: 'campanha',
            evento: 'item_de_empresa_oculta_descartado',
            contaId,
            vendedorId,
            itemId: proximo.item.id,
            tipo: proximo.item.tipo,
          }),
        )
      }
      // Muitos ocultos seguidos (não deveria acontecer: a exclusão já tira da fila): o resto fica
      // para o próximo ciclo.
      return null
    },

    /**
     * Horário do item pendente mais próximo em campanha ativa: `0` se algum já pode sair, o
     * `naoAntesDe` mais cedo se todos estão no futuro, `null` se não há nada pendente.
     * `soRetomadas`: considera só as retomadas; `semRetomadas`: deixa as retomadas de fora.
     */
    async proximoHorarioPendente(
      opcoes: { soRetomadas?: boolean; semRetomadas?: boolean } = {},
    ): Promise<number | null> {
      const filtro = opcoes.soRetomadas
        ? inArray(filaDeEnvio.tipo, [...RETOMADAS])
        : opcoes.semRetomadas
          ? notInArray(filaDeEnvio.tipo, [...RETOMADAS])
          : undefined
      const [linha] = await escopo
        .selecionarCampos(
          { quando: sql<number | null>`min(coalesce(${filaDeEnvio.naoAntesDe}, 0))` },
          filaDeEnvio,
          and(daFila, pendenteDeCampanhaAtiva(), filtro)!,
        )
        .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
      return linha?.quando ?? null
    },

    /**
     * Toma o item para envio, de forma atômica (`pendente` -> `enviando`). Devolve a linha como
     * ficou, ou `null` se outro ciclo já o pegou. Conta uma tentativa. O texto salvo pelo usuário
     * (`textoDoUsuario`) vale como está NESTE instante: depois de tomado, o item não aceita edição
     * (`repositorioDaMensagemNaFila.salvarTexto` só grava em item `pendente`).
     */
    async tomarItem(id: string, agora: number): Promise<ItemDaFila | null> {
      const tomados = await escopo
        .atualizar(
          filaDeEnvio,
          {
            estado: 'enviando',
            pegoEm: agora,
            tentativas: sql`${filaDeEnvio.tentativas} + 1` as unknown as number,
          },
          and(doItem(id), eq(filaDeEnvio.estado, 'pendente')),
        )
        .returning()
      return (tomados[0] as ItemDaFila | undefined) ?? null
    },

    /**
     * Devolve à fila um item tomado que não chegou a ser enviado. `desfazerTentativa` quando a
     * culpa não foi do item (a janela fechou, a conexão caiu).
     */
    async devolverItem(
      id: string,
      opcoes: { erro?: string | null; desfazerTentativa?: boolean; naoAntesDe?: number } = {},
    ): Promise<void> {
      await escopo.atualizar(
        filaDeEnvio,
        {
          estado: 'pendente',
          pegoEm: null,
          ...(opcoes.erro !== undefined ? { erro: opcoes.erro } : {}),
          ...(opcoes.naoAntesDe !== undefined ? { naoAntesDe: opcoes.naoAntesDe } : {}),
          ...(opcoes.desfazerTentativa
            ? { tentativas: sql`max(${filaDeEnvio.tentativas} - 1, 0)` as unknown as number }
            : {}),
        },
        and(doItem(id), eq(filaDeEnvio.estado, 'enviando')),
      )
    },

    /** Descarta o item em definitivo, com o motivo. Não conta no limite diário. */
    async cancelarItem(
      id: string,
      motivo: MotivoDeCancelamentoDoEnvio,
      erro: string | null = null,
    ): Promise<void> {
      await escopo.atualizar(
        filaDeEnvio,
        { estado: 'cancelado', motivoDoCancelamento: motivo, erro, pegoEm: null },
        and(doItem(id), inArray(filaDeEnvio.estado, ['pendente', 'enviando'])),
      )
    },

    /**
     * O vendedor foi encerrado (seção 16, regra 6): toda a fila pendente dele sai, com o motivo, e
     * o agendador deixa de olhá-lo. Devolve quantos itens saíram. Repetir não muda nada.
     */
    async encerrarFila(agora: number): Promise<number> {
      const cancelados = await escopo
        .atualizar(
          filaDeEnvio,
          { estado: 'cancelado', motivoDoCancelamento: 'vendedor_encerrado', pegoEm: null },
          and(daFila, eq(filaDeEnvio.estado, 'pendente')) as SQL,
        )
        .returning({ id: filaDeEnvio.id })
      await escopo.atualizar(
        estadosDeEnvioDosVendedores,
        { proximoEnvioEm: null, atualizadoEm: agora },
        doVendedor,
      )
      return cancelados.length
    },

    /**
     * Agenda o acompanhamento (follow-up único) de uma conversa em que o lead parou depois de uma
     * pergunta do bot. Uma vez por lead: o que já saiu (ou está saindo) não volta para a fila; o
     * pendente ou cancelado é reagendado com o novo horário. Idempotente.
     */
    async agendarAcompanhamento(pedido: {
      campanhaId: string
      leadId: string
      conversaId: string
      naoAntesDe: number
      agora: number
    }): Promise<void> {
      await escopo
        .inserir(filaDeEnvio, {
          vendedorId,
          id: crypto.randomUUID(),
          campanhaId: pedido.campanhaId,
          leadId: pedido.leadId,
          conversaId: pedido.conversaId,
          tipo: 'acompanhamento',
          estado: 'pendente',
          naoAntesDe: pedido.naoAntesDe,
          criadoEm: pedido.agora,
        })
        .onConflictDoUpdate({
          target: [filaDeEnvio.contaId, filaDeEnvio.leadId, filaDeEnvio.tipo],
          set: {
            estado: 'pendente',
            naoAntesDe: pedido.naoAntesDe,
            conversaId: pedido.conversaId,
            motivoDoCancelamento: null,
            erro: null,
            tentativas: 0,
            pegoEm: null,
          },
          setWhere: inArray(filaDeEnvio.estado, ['pendente', 'cancelado']),
        })
    },

    /** Cancela o acompanhamento pendente da conversa (o lead respondeu ou o bot não perguntou). */
    async cancelarAcompanhamento(
      conversaId: string,
      motivo: MotivoDeCancelamentoDoEnvio,
    ): Promise<void> {
      await escopo.atualizar(
        filaDeEnvio,
        { estado: 'cancelado', motivoDoCancelamento: motivo, pegoEm: null },
        and(
          eq(filaDeEnvio.conversaId, conversaId),
          eq(filaDeEnvio.tipo, 'acompanhamento'),
          eq(filaDeEnvio.estado, 'pendente'),
        ),
      )
    },

    /** Registra a falha definitiva de um envio. Não conta no limite diário. */
    async falharItem(id: string, erro: string): Promise<void> {
      await escopo.atualizar(
        filaDeEnvio,
        { estado: 'falhou', erro },
        and(doItem(id), eq(filaDeEnvio.estado, 'enviando')),
      )
    },

    /**
     * Itens que ficaram em `enviando` desde antes de `antesDe` (o ciclo morreu no meio do envio).
     * Viram `falhou` e não são reenviados: não dá para saber se a mensagem saiu, e mandar a mesma
     * abordagem duas vezes é pior do que perder um lead.
     */
    async falharInterrompidos(antesDe: number): Promise<number> {
      const falhos = await escopo
        .atualizar(
          filaDeEnvio,
          {
            estado: 'falhou',
            erro: 'Envio interrompido: não foi possível confirmar se a mensagem saiu.',
          },
          and(
            daFila,
            eq(filaDeEnvio.estado, 'enviando'),
            lt(filaDeEnvio.pegoEm, antesDe),
            // o que aguarda confirmação tem prazo e erro próprios (`vencerAguardando`)
            isNull(filaDeEnvio.texto),
          ),
        )
        .returning()
      return falhos.length
    },

    /**
     * Registra, de uma vez só (atômico), um envio de resultado incerto: o item segue em `enviando`
     * aguardando a confirmação do WhatsApp, e a mensagem JÁ conta no limite do dia e no intervalo
     * entre envios, como se tivesse saído (na dúvida, o lado seguro é enviar menos).
     */
    async registrarEnvioIncerto(envio: EnvioIncerto): Promise<void> {
      await escopo.lote([
        escopo.atualizar(
          filaDeEnvio,
          {
            texto: envio.texto,
            conversaId: envio.conversaId,
            pegoEm: envio.tentadoEm,
            erro: envio.erro,
          },
          and(doItem(envio.itemId), eq(filaDeEnvio.estado, 'enviando')),
        ),
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          {
            iniciadasNoDia: envio.contagem.iniciadasNoDia,
            diaDaContagem: envio.contagem.diaDaContagem,
            ultimoEnvioEm: envio.tentadoEm,
            ...registrarHorarioDaAbordagem(envio.tipo, envio.tentadoEm),
            faseDesde:
              sql`coalesce(${estadosDeEnvioDosVendedores.faseDesde}, ${envio.tentadoEm})` as unknown as number,
            proximoEnvioEm: envio.proximoEnvioEm,
            atualizadoEm: envio.tentadoEm,
          },
          doVendedor,
        ),
      ])
    },

    /** O envio incerto mais antigo que ainda aguarda confirmação, ou `null`. */
    async aguardandoConfirmacao(): Promise<ItemDaFila | null> {
      const [linha] = await escopo
        .selecionar(
          filaDeEnvio,
          and(daFila, eq(filaDeEnvio.estado, 'enviando'), isNotNull(filaDeEnvio.texto)),
        )
        .orderBy(asc(filaDeEnvio.pegoEm))
        .limit(1)
      return linha ?? null
    },

    /**
     * Envios incertos tentados antes de `antesDe` e nunca confirmados: viram `falhou` e NÃO são
     * reenviados (a mensagem pode ter saído; repetir a abordagem é pior do que perder o lead).
     * Devolve os itens, para quem chama marcar a mensagem da conversa como falha.
     */
    async vencerAguardando(antesDe: number): Promise<ItemDaFila[]> {
      return (await escopo
        .atualizar(
          filaDeEnvio,
          { estado: 'falhou', erro: ERRO_SEM_CONFIRMACAO },
          and(
            daFila,
            eq(filaDeEnvio.estado, 'enviando'),
            isNotNull(filaDeEnvio.texto),
            lt(filaDeEnvio.pegoEm, antesDe),
          ),
        )
        .returning()) as ItemDaFila[]
    },

    /**
     * Quando foram tentados os envios incertos que venceram sem confirmação DEPOIS do último envio
     * confirmado da conta (aceito pelo provedor ou confirmado pelo eco), do mais novo ao mais
     * antigo. É a série de envios seguidos sem nenhum sinal de que a mensagem saiu.
     */
    async incertosSemConfirmacaoEmSerie(limite = 20): Promise<number[]> {
      const [ultimo] = await escopo.selecionarCampos(
        { em: sql<number | null>`max(${filaDeEnvio.enviadoEm})` },
        filaDeEnvio,
        and(daFila, eq(filaDeEnvio.estado, 'enviado')),
      )
      const linhas = await escopo
        .selecionarCampos(
          { pegoEm: filaDeEnvio.pegoEm },
          filaDeEnvio,
          and(
            daFila,
            eq(filaDeEnvio.estado, 'falhou'),
            eq(filaDeEnvio.erro, ERRO_SEM_CONFIRMACAO),
            gt(filaDeEnvio.pegoEm, ultimo?.em ?? 0),
          ),
        )
        .orderBy(desc(filaDeEnvio.pegoEm))
        .limit(limite)
      return linhas.flatMap((linha) => (linha.pegoEm === null ? [] : [linha.pegoEm]))
    },

    /** O envio incerto desta conversa que AINDA aguarda confirmação (não venceu), ou `null`. */
    async emEsperaDaConversa(conversaId: string): Promise<ItemDaFila | null> {
      const [linha] = await escopo
        .selecionar(
          filaDeEnvio,
          and(
            eq(filaDeEnvio.conversaId, conversaId),
            eq(filaDeEnvio.estado, 'enviando'),
            isNotNull(filaDeEnvio.texto),
          ),
        )
        .orderBy(desc(filaDeEnvio.pegoEm))
        .limit(1)
      return linha ?? null
    },

    /**
     * O envio incerto desta conversa que o eco pode confirmar: o que ainda aguarda ou o que já
     * venceu sem confirmação (o eco atrasado ainda vale: a mensagem saiu de fato).
     */
    async itemAguardando(conversaId: string): Promise<ItemDaFila | null> {
      const [linha] = await escopo
        .selecionar(
          filaDeEnvio,
          and(
            eq(filaDeEnvio.conversaId, conversaId),
            isNotNull(filaDeEnvio.texto),
            or(
              eq(filaDeEnvio.estado, 'enviando'),
              and(eq(filaDeEnvio.estado, 'falhou'), eq(filaDeEnvio.erro, ERRO_SEM_CONFIRMACAO)),
            ),
          ),
        )
        .orderBy(desc(filaDeEnvio.pegoEm))
        .limit(1)
      return linha ?? null
    },

    /**
     * O WhatsApp confirmou um envio incerto. Marca o item como enviado e, só se esta chamada foi a
     * que marcou (o aviso pode chegar repetido), registra a abordagem para o monitor de saúde e a
     * retomada seguinte. A contagem do dia NÃO muda: já foi feita em `registrarEnvioIncerto`.
     * Devolve `false` se o item já tinha sido concluído.
     */
    async concluirAguardando(confirmacao: ConfirmacaoDoEnvio): Promise<boolean> {
      const { item, enviadoEm } = confirmacao
      // Um lote só (atômico): o item não fica "enviado" sem a abordagem na saúde e sem a retomada.
      // As inserções aguentam repetição (identificador fixo; uma retomada de cada tipo por lead).
      const [marcados] = await escopo.lote([
        escopo
          .atualizar(
            filaDeEnvio,
            { estado: 'enviado', idProvedor: confirmacao.idProvedor, enviadoEm, erro: null },
            and(
              doItem(item.id),
              isNotNull(filaDeEnvio.texto),
              or(
                eq(filaDeEnvio.estado, 'enviando'),
                and(eq(filaDeEnvio.estado, 'falhou'), eq(filaDeEnvio.erro, ERRO_SEM_CONFIRMACAO)),
              ),
            ),
          )
          .returning(),
        ...(item.tipo === 'abordagem'
          ? [
              escopo
                .inserir(eventosDeSaude, {
                  vendedorId,
                  id: `abordagem:${item.id}`,
                  conexaoId: confirmacao.conexaoId,
                  conversaId: item.conversaId,
                  tipo: 'abordagem',
                  detalhe: { leadId: item.leadId, campanhaId: item.campanhaId, envioId: item.id },
                  criadoEm: enviadoEm,
                })
                .onConflictDoNothing(),
            ]
          : []),
        ...(confirmacao.proximaRetomada
          ? [
              escopo
                .inserir(filaDeEnvio, {
                  vendedorId,
                  id: crypto.randomUUID(),
                  campanhaId: item.campanhaId,
                  leadId: item.leadId,
                  conversaId: item.conversaId,
                  tipo: confirmacao.proximaRetomada.tipo,
                  estado: 'pendente',
                  naoAntesDe: confirmacao.proximaRetomada.naoAntesDe,
                  criadoEm: enviadoEm,
                })
                .onConflictDoNothing(),
            ]
          : []),
      ])
      return (marcados as unknown[]).length > 0
    },

    /** O que já foi enviado ao lead pela fila (abordagem e retomadas), do mais antigo ao mais novo. */
    async enviadosAoLead(leadId: string): Promise<ItemDaFila[]> {
      return await escopo
        .selecionar(
          filaDeEnvio,
          and(eq(filaDeEnvio.leadId, leadId), eq(filaDeEnvio.estado, 'enviado')),
        )
        .orderBy(asc(filaDeEnvio.enviadoEm), asc(filaDeEnvio.criadoEm))
    },

    /**
     * Registra, de uma vez só (atômico), um envio aceito pelo provedor: o item como enviado, a
     * contagem do dia e o próximo horário da conta, a abordagem para o monitor de saúde e a
     * retomada seguinte na fila.
     */
    async concluirEnvio(envio: EnvioConcluido): Promise<void> {
      const consultas = [
        escopo.atualizar(
          filaDeEnvio,
          {
            estado: 'enviado',
            texto: envio.texto,
            idProvedor: envio.idProvedor,
            conversaId: envio.conversaId,
            enviadoEm: envio.enviadoEm,
            erro: null,
          },
          doItem(envio.itemId),
        ),
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          {
            iniciadasNoDia: envio.contagem.iniciadasNoDia,
            diaDaContagem: envio.contagem.diaDaContagem,
            ultimoEnvioEm: envio.enviadoEm,
            ...registrarHorarioDaAbordagem(envio.tipo, envio.enviadoEm),
            // a fase da rampa começa a contar no primeiro envio
            faseDesde:
              sql`coalesce(${estadosDeEnvioDosVendedores.faseDesde}, ${envio.enviadoEm})` as unknown as number,
            proximoEnvioEm: envio.proximoEnvioEm,
            atualizadoEm: envio.enviadoEm,
          },
          doVendedor,
        ),
        // Só a primeira mensagem ao lead é uma "abordagem" para a saúde do número: recusa e silêncio
        // são medidos por lead abordado, e as retomadas são do mesmo lead.
        ...(envio.tipo === 'abordagem'
          ? [
              escopo.inserir(eventosDeSaude, {
                vendedorId,
                id: crypto.randomUUID(),
                conexaoId: envio.conexaoId,
                conversaId: envio.conversaId,
                tipo: 'abordagem',
                detalhe: {
                  leadId: envio.leadId,
                  campanhaId: envio.campanhaId,
                  envioId: envio.itemId,
                },
                criadoEm: envio.enviadoEm,
              }),
            ]
          : []),
        ...(envio.proximaRetomada
          ? [
              escopo
                .inserir(filaDeEnvio, {
                  vendedorId,
                  id: crypto.randomUUID(),
                  campanhaId: envio.campanhaId,
                  leadId: envio.leadId,
                  conversaId: envio.conversaId,
                  tipo: envio.proximaRetomada.tipo,
                  estado: 'pendente',
                  naoAntesDe: envio.proximaRetomada.naoAntesDe,
                  criadoEm: envio.enviadoEm,
                })
                .onConflictDoNothing(),
            ]
          : []),
      ] as const
      const [primeira, ...demais] = consultas
      await escopo.lote([primeira, ...demais])
    },
  }
}
