// Repositório do monitor de saúde do número (T30).
//
// Fatos que outros módulos gravam em `eventos_de_saude` (só leitura aqui):
// - `abordagem`: uma por lead, gravada pelo motor de campanhas ao concluir a primeira mensagem;
// - `resposta`: uma por conversa (`resposta:<conversa>`), gravada na primeira resposta do lead;
// - `recusa`: uma por conversa (`recusa:<conversa>`). Quando a primeira resposta já é a recusa, a
//   conversa tem `resposta` E `recusa`: para "respondeu sem recusar", a recusa desconta a resposta.
//
// Fatos que o monitor grava (identificadores fixos, para a repetição da fila não duplicar):
// - `pausa` (`pausa:<conta>:<pausadoEm>`), `retomada` (`retomada:<conta>:<pausadoEm>`);
// - `mudanca_de_fase` (`fase:<conta>:<fase>:<instante>`);
// - `queda` (`queda:<conexao>:<desconectadaEm>`), `banimento` (`banimento:<conexao>`);
// - `reconexao` (`reconexao:<conexao>:<conectadaEm>`), com o número e se ele é novo para a conta.
//
// O estado da pausa e da rampa mora em `estados_de_envio_dos_vendedores` (do motor de campanhas): a pausa de
// proteção dura `DURACAO_DA_PAUSA_MS` a partir de `pausadoEm`, então o fim previsto não precisa de
// coluna própria.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  desc,
  eq,
  gte,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { FaseDaRampa, MotivoDePausa, TipoDeEventoDeSaude } from '../../../contratos/campanha'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { meiaNoiteDeBrasilia } from '../../../regras/brasilia'
import {
  contarDiaDeSaude,
  LIMITE_INICIAL_POR_SAUDE,
  PASSO_DO_LIMITE,
  reduzirPorQueda,
  TETO_POR_SAUDE,
} from '../../../regras/rampa'
import { type InicioDaConexao, ritmoDaConexao, type PeriodoDaConexao } from '../../../regras/inicio'
import { limiteAtualPorSaude } from '../../../regras/rampa'
import {
  JANELA_DE_SILENCIO,
  numeroSaudavel,
  type DesfechoDaAbordagem,
  type ResumoDaSemana,
} from '../../../regras/saude'
import { daConta, entreContas, type Linha } from '../../dono'
import { conexoes, estadosDeEnvioDosVendedores, eventosDeSaude } from '../../esquema'
import { PAUSAS_QUE_O_AGENDADOR_REVE } from '../campanhas/envio'

export type EventoDeSaude = Linha<typeof eventosDeSaude>

/** `InicioDaConexao` mais o instante a partir do qual as abordagens da sessão contam. */
export type InicioDaConexaoNoBanco = InicioDaConexao & { abordagensDesde: Instante }

/**
 * Campos que a restrição (463) e o banimento gravam no detalhe do evento de saúde para medir os
 * bloqueios por conexão (issue #116).
 */
export interface RetratoDoBloqueio {
  /** Tempo desde que a conexão foi criada (`conexoes.criado_em`). */
  idadeDaConexaoMs: number
  /** Tempo desde o começo da sessão (criação ou último número lido na conexão). */
  idadeDaSessaoMs: number
  /** Abordagens que esta conexão enviou na sessão atual até o bloqueio. */
  abordagensDaSessao: number
  primeiraAbordagemEm: Instante | null
  /** Período do começo da conexão em que o bloqueio aconteceu (`ritmoDaConexao`). */
  periodoDaConexao: PeriodoDaConexao
}
export type EstadoDeEnvioDaSaude = Linha<typeof estadosDeEnvioDosVendedores>

/** Pausas do monitor de saúde. Só o monitor as desfaz, ao fim de `DURACAO_DA_PAUSA_MS`. */
export const PAUSAS_DE_PROTECAO = [
  'recusas',
  'silencio',
] as const satisfies readonly MotivoDePausa[]
export type PausaDeProtecao = (typeof PAUSAS_DE_PROTECAO)[number]

/** A pausa de proteção dura 24 horas; depois os envios voltam sozinhos, na metade do limite. */
export const DURACAO_DA_PAUSA_MS = DIA_MS

/** "Recentes" para as taxas da tela e para o critério de número saudável: os últimos 7 dias. */
export const JANELA_DA_SEMANA_MS = 7 * DIA_MS

export function ehPausaDeProtecao(motivo: MotivoDePausa | null): motivo is PausaDeProtecao {
  return motivo === 'recusas' || motivo === 'silencio'
}

/** Detalhe gravado no evento `pausa`. */
export interface DetalheDaPausa {
  motivo: PausaDeProtecao
  /** Limite reduzido com que os envios voltam (`limiteReduzidoAposPausa`). */
  limiteReduzido: number | null
  fimPrevisto: Instante
}

/** Detalhe gravado no evento `reconexao`. */
export interface DetalheDaReconexao {
  numero: string
  /** O número é diferente do anterior da conta: a rampa e a contagem de saúde recomeçaram. */
  numeroNovo: boolean
}

/** Fase gravada no banco, sempre entre 1 e 4. */
export function faseValida(valor: number): FaseDaRampa {
  return Math.min(4, Math.max(1, Math.trunc(valor) || 1)) as FaseDaRampa
}

/**
 * Saúde do número de um vendedor. O estado de envio (rampa, limite, pausas) é o do vendedor
 * (`estados_de_envio_dos_vendedores`), e os eventos são gravados e lidos só dele: as recusas, o
 * silêncio e a troca de número de um vendedor não mexem no ritmo dos outros.
 */
export function repositorioDeSaude(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  const escopo = daConta(d1, contaId)
  const doVendedor = eq(estadosDeEnvioDosVendedores.vendedorId, vendedorId)
  const noVendedor = (onde?: SQL): SQL => (onde ? (and(doVendedor, onde) as SQL) : doVendedor)
  const doTipo = (tipo: TipoDeEventoDeSaude) =>
    and(eq(eventosDeSaude.vendedorId, vendedorId), eq(eventosDeSaude.tipo, tipo)) as SQL

  async function ultimoEvento(onde: SQL): Promise<EventoDeSaude | null> {
    const [linha] = await escopo
      .selecionar(eventosDeSaude, onde)
      .orderBy(desc(eventosDeSaude.criadoEm), desc(eventosDeSaude.id))
      .limit(1)
    return linha ?? null
  }

  /** Última troca de número da conta (evento `reconexao` com número novo). */
  async function inicioDoNumeroAtual(): Promise<Instante | null> {
    const ultimo = await ultimoEvento(
      and(
        doTipo('reconexao'),
        sql`json_extract(${eventosDeSaude.detalhe}, '$.numeroNovo') = 1`,
      ) as SQL,
    )
    return ultimo?.criadoEm ?? null
  }

  /** Conversas (entre `ids`) que têm um evento do tipo dado, em qualquer momento. */
  async function conversasCom(
    tipo: 'resposta' | 'recusa',
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set()
    const linhas = await escopo.selecionarCampos(
      { conversaId: eventosDeSaude.conversaId },
      eventosDeSaude,
      and(doTipo(tipo), inArray(eventosDeSaude.conversaId, [...ids])),
    )
    return new Set(linhas.flatMap((l) => (l.conversaId ? [l.conversaId] : [])))
  }

  /**
   * Conversas (entre `ids`) com recusa EXPLÍCITA do lead: a que conta para a pausa de proteção.
   * Recusa sem o detalhe (gravada antes de 18/11/2026) conta como explícita, por cautela. Recusa
   * marcada `explicita: false` ("já temos site", ou a IA encerrando sem o lead recusar por escrito)
   * não conta.
   */
  async function conversasComRecusaExplicita(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set()
    const linhas = await escopo.selecionarCampos(
      { conversaId: eventosDeSaude.conversaId, detalhe: eventosDeSaude.detalhe },
      eventosDeSaude,
      and(doTipo('recusa'), inArray(eventosDeSaude.conversaId, [...ids])),
    )
    return new Set(
      linhas.flatMap((l) =>
        l.conversaId && (l.detalhe as { explicita?: unknown } | null)?.explicita !== false
          ? [l.conversaId]
          : [],
      ),
    )
  }

  async function conversasDoTipoDesde(
    tipo: 'resposta' | 'recusa',
    desde: Instante,
    ate?: Instante,
  ): Promise<Set<string>> {
    const linhas = await escopo.selecionarCampos(
      { conversaId: eventosDeSaude.conversaId },
      eventosDeSaude,
      and(
        doTipo(tipo),
        gte(eventosDeSaude.criadoEm, desde),
        ate === undefined ? undefined : lt(eventosDeSaude.criadoEm, ate),
        isNotNull(eventosDeSaude.conversaId),
      ),
    )
    return new Set(linhas.flatMap((l) => (l.conversaId ? [l.conversaId] : [])))
  }

  const repo = {
    obterEstado(): Promise<EstadoDeEnvioDaSaude | null> {
      return escopo.primeiro(estadosDeEnvioDosVendedores, doVendedor)
    },

    inicioDoNumeroAtual,

    /** Última pausa de proteção registrada (evento `pausa`), ou `null`. */
    ultimaPausa(): Promise<EventoDeSaude | null> {
      return ultimoEvento(doTipo('pausa'))
    },

    /**
     * De onde a contagem do gatilho de pausa começa: depois da última pausa de proteção (senão a
     * mesma janela pausaria de novo assim que os envios voltassem) e depois da última troca de
     * número. `null` = desde sempre.
     */
    async inicioDaContagem(): Promise<Instante | null> {
      const [pausa, numero] = await Promise.all([repo.ultimaPausa(), inicioDoNumeroAtual()])
      const marcos = [pausa?.criadoEm, numero].filter((m): m is number => typeof m === 'number')
      return marcos.length ? Math.max(...marcos) : null
    },

    /**
     * Desfecho das últimas abordagens (no máximo `JANELA_DE_SILENCIO`) feitas depois de `desde`, em
     * ordem cronológica: o formato que `motivoParaPausar` recebe. Só a recusa explícita do lead
     * conta como recusa (`conversasComRecusaExplicita`); a encerrada sem recusa por escrito vale
     * como resposta (a mensagem chegou e foi lida). Resposta que virou recusa explícita não conta
     * como resposta.
     */
    async desfechosRecentes(
      desde: Instante | null,
      limite = JANELA_DE_SILENCIO,
    ): Promise<DesfechoDaAbordagem[]> {
      const abordagens = await escopo
        .selecionarCampos(
          { id: eventosDeSaude.id, conversaId: eventosDeSaude.conversaId },
          eventosDeSaude,
          and(doTipo('abordagem'), desde === null ? undefined : gt(eventosDeSaude.criadoEm, desde)),
        )
        .orderBy(desc(eventosDeSaude.criadoEm), desc(eventosDeSaude.id))
        .limit(limite)
      const ids = abordagens.flatMap((a) => (a.conversaId ? [a.conversaId] : []))
      const [respostas, recusas] = await Promise.all([
        conversasCom('resposta', ids),
        conversasComRecusaExplicita(ids),
      ])
      return abordagens.reverse().map(({ conversaId }) => {
        const recusou = conversaId !== null && recusas.has(conversaId)
        const respondeu = conversaId !== null && respostas.has(conversaId) && !recusou
        return { respondeu, recusou, conversaId }
      })
    },

    /**
     * Números de `desde` em diante (as taxas da tela e o critério de número saudável):
     * abordagens feitas, leads que responderam sem recusar e leads que recusaram.
     */
    async resumoDesde(desde: Instante, ate?: Instante): Promise<ResumoDaSemana> {
      const [abordagens, respostas, recusas] = await Promise.all([
        escopo.contar(
          eventosDeSaude,
          and(
            doTipo('abordagem'),
            gte(eventosDeSaude.criadoEm, desde),
            ate === undefined ? undefined : lt(eventosDeSaude.criadoEm, ate),
          ),
        ),
        conversasDoTipoDesde('resposta', desde, ate),
        conversasDoTipoDesde('recusa', desde, ate),
      ])
      // A recusa pode chegar depois da resposta, ou antes da janela: confere em qualquer momento.
      const recusaram = await conversasCom('recusa', [...respostas])
      const respostasSemRecusa = [...respostas].filter((c) => !recusaram.has(c)).length
      return { abordagens, respostas: respostasSemRecusa, recusas: recusas.size }
    },

    async avaliarDiaEncerrado(estado: EstadoDeEnvioDaSaude, agora: Instante): Promise<void> {
      const hoje = meiaNoiteDeBrasilia(agora)
      const ontem = hoje - DIA_MS
      if (estado.ultimaAvaliacaoEm !== null && estado.ultimaAvaliacaoEm >= ontem) return
      // Na implantação, o primeiro dia a contar é o de hoje. A troca de número também
      // inicializa este marco, no mesmo lote que reinicia o limite.
      if (estado.ultimaAvaliacaoEm === null) {
        await escopo.atualizar(
          estadosDeEnvioDosVendedores,
          { ultimaAvaliacaoEm: ontem },
          noVendedor(isNull(estadosDeEnvioDosVendedores.ultimaAvaliacaoEm)),
        )
        return
      }
      const desde = Math.max(hoje - 3 * DIA_MS, (await inicioDoNumeroAtual()) ?? 0)
      const resumo = await repo.resumoDesde(desde, hoje)
      const contagem = contarDiaDeSaude(estado, ontem, numeroSaudavel(resumo))
      await escopo.atualizar(
        estadosDeEnvioDosVendedores,
        contagem,
        noVendedor(eq(estadosDeEnvioDosVendedores.ultimaAvaliacaoEm, estado.ultimaAvaliacaoEm)),
      )
    },

    /** Resumo dos últimos 7 dias, sem contar o que veio antes da troca de número. */
    async resumoDaSemana(agora: Instante): Promise<ResumoDaSemana> {
      const numero = await inicioDoNumeroAtual()
      return repo.resumoDesde(Math.max(agora - JANELA_DA_SEMANA_MS, numero ?? 0))
    },

    /**
     * Pausa de proteção, de forma atômica: pausa os envios com o motivo e grava o limite reduzido
     * com que eles vão voltar. Não mexe na pausa do usuário nem em outra pausa de proteção; passa
     * por cima só das pausas que o agendador põe e tira sozinho (conexão caída, assinatura), para
     * que a proteção não se perca quando a causa delas passar. Devolve o estado pausado, ou `null`
     * se nada mudou.
     */
    async aplicarPausa(
      motivo: PausaDeProtecao,
      limiteReduzido: number,
      agora: Instante,
      /** Início da pausa; outro só na pausa herdada de outro vendedor com o mesmo número. */
      pausadoEm: Instante = agora,
    ): Promise<EstadoDeEnvioDaSaude | null> {
      const [pausado] = (await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          {
            pausado: true,
            motivoDaPausa: motivo,
            pausadoEm,
            limiteReduzido,
            atualizadoEm: agora,
          },
          noVendedor(
            or(
              eq(estadosDeEnvioDosVendedores.pausado, false),
              inArray(estadosDeEnvioDosVendedores.motivoDaPausa, [...PAUSAS_QUE_O_AGENDADOR_REVE]),
            ) as SQL,
          ),
        )
        .returning()) as EstadoDeEnvioDaSaude[]
      if (!pausado) return null
      await repo.garantirEventoDaPausa(pausado)
      return pausado
    },

    /** Cria o estado de envio do vendedor, se ainda não existe (antes de herdar uma pausa). */
    async garantirEstado(agora: Instante): Promise<void> {
      await escopo
        .inserir(estadosDeEnvioDosVendedores, { vendedorId, atualizadoEm: agora })
        .onConflictDoNothing()
    },

    /**
     * Grava o evento `pausa` da pausa de proteção em curso, se ainda não existe. Repara o caso de
     * o motor cair entre pausar e registrar.
     */
    async garantirEventoDaPausa(estado: EstadoDeEnvioDaSaude): Promise<void> {
      if (!estado.pausado || !ehPausaDeProtecao(estado.motivoDaPausa) || estado.pausadoEm === null)
        return
      const detalhe: DetalheDaPausa = {
        motivo: estado.motivoDaPausa,
        limiteReduzido: estado.limiteReduzido,
        fimPrevisto: estado.pausadoEm + DURACAO_DA_PAUSA_MS,
      }
      await escopo
        .inserir(eventosDeSaude, {
          vendedorId,
          id: `pausa:${vendedorId}:${estado.pausadoEm}`,
          tipo: 'pausa',
          detalhe: { ...detalhe },
          criadoEm: estado.pausadoEm,
        })
        .onConflictDoNothing()
    },

    /**
     * Ajusta o limite reduzido na recuperação gradual. Só altera se ninguém mexeu nele desde a
     * leitura (`de`): uma pausa nova no meio do caminho vale mais.
     */
    async ajustarLimiteReduzido(
      de: number,
      para: number | null,
      agora: Instante,
    ): Promise<boolean> {
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          { limiteReduzido: para, atualizadoEm: agora },
          noVendedor(eq(estadosDeEnvioDosVendedores.limiteReduzido, de)),
        )
        .returning()
      return alteradas.length > 0
    },

    /** Sobe a fase da rampa (só de `de` para `para`, nunca desce) e registra a mudança. */
    async subirFase(de: FaseDaRampa, para: FaseDaRampa, agora: Instante): Promise<boolean> {
      if (para <= de) return false
      const alteradas = await escopo
        .atualizar(
          estadosDeEnvioDosVendedores,
          { faseDaRampa: para, faseDesde: agora, atualizadoEm: agora },
          noVendedor(
            and(
              eq(estadosDeEnvioDosVendedores.faseDaRampa, de),
              isNull(estadosDeEnvioDosVendedores.limiteReduzido),
            ) as SQL,
          ),
        )
        .returning()
      if (alteradas.length === 0) return false
      await repo.registrarEvento({
        id: `fase:${vendedorId}:${para}:${agora}`,
        tipo: 'mudanca_de_fase',
        detalhe: { de, para },
        criadoEm: agora,
      })
      return true
    },

    /**
     * Número novo na conta: a rampa volta à primeira fase, sem limite reduzido, e uma pausa de
     * proteção do número anterior deixa de valer. Registra a reconexão no mesmo lote (atômico).
     */
    async recomecarRampa(
      evento: { id: string; conexaoId: string; detalhe: DetalheDaReconexao },
      agora: Instante,
    ): Promise<void> {
      await escopo
        .inserir(estadosDeEnvioDosVendedores, { vendedorId, atualizadoEm: agora })
        .onConflictDoNothing()
      await escopo.lote([
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          {
            faseDaRampa: 1,
            limitePorSaude: 30,
            diasSeguidos: 0,
            ultimaAvaliacaoEm: meiaNoiteDeBrasilia(agora) - DIA_MS,
            faseDesde: null,
            limiteReduzido: null,
            atualizadoEm: agora,
          },
          doVendedor,
        ),
        escopo.atualizar(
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
              inArray(estadosDeEnvioDosVendedores.motivoDaPausa, [...PAUSAS_DE_PROTECAO]),
            ) as SQL,
          ),
        ),
        escopo
          .inserir(eventosDeSaude, {
            vendedorId,
            id: evento.id,
            conexaoId: evento.conexaoId,
            tipo: 'reconexao',
            detalhe: { ...evento.detalhe },
            criadoEm: agora,
          })
          .onConflictDoNothing(),
      ])
    },

    /**
     * Queda sem volta do número (decisão do fundador, 08/12/2026): tira 10 do limite por saúde, até
     * o mínimo, e zera a sequência de dias. Registra o evento `reducao_por_queda` no mesmo lote
     * (atômico) e só reduz se ele ainda não existia: cada queda reduz uma vez só, por mais rotinas
     * que a encontrem. Devolve o limite novo, ou `null` se nada mudou.
     */
    async reduzirLimitePorQueda(
      queda: { id: string; conexaoId: string },
      agora: Instante,
    ): Promise<number | null> {
      const estado = await repo.obterEstado()
      if (!estado) return null
      const id = `reducao:${queda.id}`
      if (await repo.eventoExiste(id)) return null
      const novo = reduzirPorQueda(estado)
      await escopo.lote([
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          {
            // A conta sai do valor gravado, não do lido acima: uma avaliação do dia que grave o
            // limite entre a leitura e o lote não se perde.
            limitePorSaude:
              sql`max(${LIMITE_INICIAL_POR_SAUDE}, min(${TETO_POR_SAUDE}, ${estadosDeEnvioDosVendedores.limitePorSaude}) - ${PASSO_DO_LIMITE})` as unknown as number,
            diasSeguidos: novo.diasSeguidos,
            atualizadoEm: agora,
          },
          noVendedor(
            sql`not exists (select 1 from eventos_de_saude where eventos_de_saude.id = ${id})`,
          ),
        ),
        escopo
          .inserir(eventosDeSaude, {
            vendedorId,
            id,
            conexaoId: queda.conexaoId,
            tipo: 'reducao_por_queda',
            detalhe: { queda: queda.id, de: estado.limitePorSaude, para: novo.limitePorSaude },
            criadoEm: agora,
          })
          .onConflictDoNothing(),
      ])
      return novo.limitePorSaude
    },

    /** Grava um fato do monitor. Devolve `false` se ele já existia (repetição da fila). */
    async registrarEvento(evento: {
      id: string
      tipo: TipoDeEventoDeSaude
      conexaoId?: string | null
      conversaId?: string | null
      detalhe?: Record<string, unknown> | null
      criadoEm: Instante
    }): Promise<boolean> {
      const inseridos = await escopo
        .inserir(eventosDeSaude, {
          vendedorId,
          id: evento.id,
          tipo: evento.tipo,
          conexaoId: evento.conexaoId ?? null,
          conversaId: evento.conversaId ?? null,
          detalhe: evento.detalhe ?? null,
          criadoEm: evento.criadoEm,
        })
        .onConflictDoNothing()
        .returning()
      return inseridos.length > 0
    },

    async eventoExiste(id: string): Promise<boolean> {
      return (await escopo.contar(eventosDeSaude, eq(eventosDeSaude.id, id))) > 0
    },

    /** Último número registrado pelo monitor (evento `reconexao`), ou `null`. */
    async ultimaReconexao(): Promise<{ id: string; numero: string } | null> {
      const ultimo = await ultimoEvento(doTipo('reconexao'))
      const numero = (ultimo?.detalhe as Partial<DetalheDaReconexao> | null)?.numero
      return ultimo && typeof numero === 'string' ? { id: ultimo.id, numero } : null
    },

    /** Quedas registradas de uma conexão a partir de `desde`. */
    async quedasDaConexao(conexaoId: string, desde: Instante): Promise<EventoDeSaude[]> {
      return escopo.selecionar(
        eventosDeSaude,
        and(
          doTipo('queda'),
          eq(eventosDeSaude.conexaoId, conexaoId),
          gte(eventosDeSaude.criadoEm, desde),
        ) as SQL,
      )
    },

    /**
     * Começo da sessão da conexão (`ritmoDaConexao`):
     * - a carência conta da primeira vez que a conexão abriu (`conectada_em`, gravado uma vez só),
     *   ou do último número NOVO lido nela (evento `reconexao` com `numeroNovo`);
     * - as abordagens contam desde a criação da conexão ou desse número novo. O `reconexao` do
     *   primeiro número (ou do mesmo número) não corta nada: pode chegar atrasado, depois das
     *   primeiras abordagens.
     * Consultas pelo índice `(conta, tipo, criado_em)`, sempre a partir da criação da conexão (as
     * abordagens de conexões anteriores ficam antes e não são lidas).
     */
    async inicioDaConexao(conexao: {
      id: string
      criadoEm: Instante
      conectadaEm: Instante | null
    }): Promise<InicioDaConexaoNoBanco> {
      const [numeroNovo] = await escopo
        .selecionarCampos(
          { criadoEm: eventosDeSaude.criadoEm },
          eventosDeSaude,
          and(
            doTipo('reconexao'),
            eq(eventosDeSaude.conexaoId, conexao.id),
            gte(eventosDeSaude.criadoEm, conexao.criadoEm),
            sql`json_extract(${eventosDeSaude.detalhe}, '$.numeroNovo') = 1`,
          ) as SQL,
        )
        .orderBy(desc(eventosDeSaude.criadoEm))
        .limit(1)
      const abordagensDesde = Math.max(conexao.criadoEm, numeroNovo?.criadoEm ?? 0)
      const inicioDaSessao = Math.max(conexao.conectadaEm ?? conexao.criadoEm, abordagensDesde)
      const daConexao = and(doTipo('abordagem'), eq(eventosDeSaude.conexaoId, conexao.id)) as SQL
      const [primeira] = await escopo
        .selecionarCampos(
          { criadoEm: eventosDeSaude.criadoEm },
          eventosDeSaude,
          and(daConexao, gte(eventosDeSaude.criadoEm, abordagensDesde)) as SQL,
        )
        .orderBy(asc(eventosDeSaude.criadoEm))
        .limit(1)
      const primeiraAbordagemEm = primeira?.criadoEm ?? null
      return { inicioDaSessao, primeiraAbordagemEm, abordagensDesde }
    },

    /**
     * Retrato da conexão quando o WhatsApp a bloqueia (restrição 463 ou banimento), para o detalhe
     * do evento de saúde: dá para contar quantos bloqueios saíram nos primeiros envios de um número.
     * Só ids e números, nunca o telefone.
     */
    async retratoDoBloqueio(
      conexao: { id: string; criadoEm: Instante; conectadaEm: Instante | null },
      agora: Instante,
    ): Promise<RetratoDoBloqueio> {
      const inicio = await repo.inicioDaConexao(conexao)
      const abordagensDaSessao = await escopo.contar(
        eventosDeSaude,
        and(
          doTipo('abordagem'),
          eq(eventosDeSaude.conexaoId, conexao.id),
          gte(eventosDeSaude.criadoEm, inicio.abordagensDesde),
        ) as SQL,
      )
      return {
        idadeDaConexaoMs: agora - conexao.criadoEm,
        idadeDaSessaoMs: agora - inicio.inicioDaSessao,
        abordagensDaSessao,
        primeiraAbordagemEm: inicio.primeiraAbordagemEm,
        periodoDaConexao: ritmoDaConexao(inicio, agora).periodo,
      }
    },

    /** Eventos do tipo, do mais recente ao mais antigo (para telas e conferência). */
    async eventos(tipo: TipoDeEventoDeSaude, limite = 50): Promise<EventoDeSaude[]> {
      return escopo
        .selecionar(eventosDeSaude, doTipo(tipo))
        .orderBy(desc(eventosDeSaude.criadoEm), desc(eventosDeSaude.id))
        .limit(limite)
    },
  }
  return repo
}

// ---------------------------------------------------------------------------------------------
// Leitura para as telas
// ---------------------------------------------------------------------------------------------

export interface PausaNaTela {
  motivo: MotivoDePausa
  desde: Instante | null
  /** Quando os envios voltam sozinhos. Só nas pausas de proteção (recusas e silêncio). */
  fimPrevisto: Instante | null
}

export interface ResumoDeSaude {
  /** Números dos últimos 7 dias (desde a troca de número, se foi mais recente). */
  semana: ResumoDaSemana
  /** Recusas sobre abordagens na semana. `null` sem abordagens. */
  taxaDeRecusa: number | null
  /** Respostas (sem recusa) sobre abordagens na semana. `null` sem abordagens. */
  taxaDeResposta: number | null
  /** Critério de número saudável (para subir o limite). */
  saudavel: boolean
  pausa: PausaNaTela | null
  /** Limite de mensagens iniciadas hoje (o reduzido, se a conta se recupera de uma pausa). */
  limiteAtual: number
  /** Em recuperação depois de uma pausa de proteção: o limite sobe um pouco por dia. */
  emRecuperacao: boolean
}

/** Resumo de saúde do número de um vendedor, para as telas. Só lê. */
export async function resumoDeSaude(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: Instante,
): Promise<ResumoDeSaude> {
  const repo = repositorioDeSaude(d1, contaId, vendedorId)
  const [estado, semana] = await Promise.all([repo.obterEstado(), repo.resumoDaSemana(agora)])
  const limiteReduzido = estado?.limiteReduzido ?? null
  const taxa = (parte: number) => (semana.abordagens > 0 ? parte / semana.abordagens : null)

  let pausa: PausaNaTela | null = null
  if (estado?.pausado && estado.motivoDaPausa) {
    pausa = {
      motivo: estado.motivoDaPausa,
      desde: estado.pausadoEm,
      fimPrevisto:
        ehPausaDeProtecao(estado.motivoDaPausa) && estado.pausadoEm !== null
          ? estado.pausadoEm + DURACAO_DA_PAUSA_MS
          : null,
    }
  }

  return {
    semana,
    taxaDeRecusa: taxa(semana.recusas),
    taxaDeResposta: taxa(semana.respostas),
    saudavel: numeroSaudavel(semana),
    pausa,
    limiteAtual: limiteAtualPorSaude(estado),
    emRecuperacao: limiteReduzido !== null,
  }
}

// ---------------------------------------------------------------------------------------------
// Rotina da plataforma
// ---------------------------------------------------------------------------------------------

const MOTIVO_DA_ROTINA =
  'monitor de saúde: reavalia pausa, recuperação, rampa e número de todas as contas'

/** Um vendedor de uma conta, para o monitor reavaliar. */
export interface VendedorParaAvaliar {
  contaId: IdConta
  vendedorId: IdVendedor
}

/**
 * Vendedores que o monitor reavalia: os que têm estado de envio (já enviaram ou têm campanha) e os
 * que têm uma conexão viva conectada (para registrar número novo) ou desconectada (para a rotina
 * descobrir a volta que o provedor não avisou).
 */
export async function vendedoresParaAvaliar(
  d1: D1Database,
  limite = 1000,
): Promise<VendedorParaAvaliar[]> {
  const escopo = entreContas(d1, MOTIVO_DA_ROTINA)
  const [comEstado, conectadas] = await Promise.all([
    escopo
      .selecionarCampos(
        {
          contaId: estadosDeEnvioDosVendedores.contaId,
          vendedorId: estadosDeEnvioDosVendedores.vendedorId,
        },
        estadosDeEnvioDosVendedores,
      )
      .limit(limite),
    escopo
      .selecionarCampos(
        { contaId: conexoes.contaId, vendedorId: conexoes.vendedorId },
        conexoes,
        and(
          isNull(conexoes.removidaEm),
          inArray(conexoes.estado, ['conectada', 'desconectada']),
        ) as SQL,
      )
      .limit(limite),
  ])
  const vistos = new Map<string, VendedorParaAvaliar>()
  for (const linha of [...comEstado, ...conectadas]) {
    const { contaId, vendedorId } = linha
    vistos.set(`${contaId}|${vendedorId}`, { contaId, vendedorId })
  }
  return [...vistos.values()]
}

const MOTIVO_DAS_QUEDAS =
  'monitor de saúde: quedas de número que não voltaram sozinhas, para avisar o fundador'

/** Conexão viva que caiu e não voltou, com o que o aviso ao fundador precisa. */
export interface QuedaSemVolta {
  contaId: IdConta
  vendedorId: IdVendedor
  conexaoId: string
  numero: string | null
  motivo: string | null
  desconectadaEm: number
}

/**
 * Conexões vivas fora do ar (`desconectada` ou `aguardando_qr` depois de uma queda) que caíram
 * entre `desde` e `ate`. A conexão que voltou sai sozinha da lista (o estado vira `conectada`).
 *
 * Só conta conexão que já conectou alguma vez (`conectada_em`): a recém-criada aparece "fechada" no
 * provedor até o QR ser lido, e a tela do número grava isso como `desconectada` sem ser queda
 * (caso real em 18/11/2026: dois avisos falsos enquanto o cliente tentava ler o QR).
 */
export async function quedasSemVolta(
  d1: D1Database,
  desde: Instante,
  ate: Instante,
  limite = 200,
): Promise<QuedaSemVolta[]> {
  const linhas = await entreContas(d1, MOTIVO_DAS_QUEDAS)
    .selecionarCampos(
      {
        contaId: conexoes.contaId,
        vendedorId: conexoes.vendedorId,
        conexaoId: conexoes.id,
        numero: conexoes.numero,
        motivo: conexoes.motivoDaQueda,
        desconectadaEm: conexoes.desconectadaEm,
      },
      conexoes,
      and(
        isNull(conexoes.removidaEm),
        inArray(conexoes.estado, ['desconectada', 'aguardando_qr']),
        isNotNull(conexoes.conectadaEm),
        gte(conexoes.desconectadaEm, desde),
        lte(conexoes.desconectadaEm, ate),
      ) as SQL,
    )
    .limit(limite)
  return linhas.flatMap((l) =>
    l.desconectadaEm === null ? [] : [{ ...l, desconectadaEm: l.desconectadaEm }],
  )
}
