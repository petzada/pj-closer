// Repositório dos avisos (webhooks) recebidos dos provedores (`avisos_recebidos`, tabela global:
// o aviso chega antes de se saber de qual conta é).
//
// Garantias:
// - Nenhum aviso processado duas vezes: a restrição única (`provedor`, `id_no_provedor`) faz o
//   mesmo aviso, reenviado pelo provedor, cair na linha que já existe.
// - Nenhum aviso perdido: o aviso é gravado antes de ir para a fila. Se a publicação na fila falhar,
//   a rota responde erro, o provedor reenvia, e `registrar` diz que a linha ainda está pendente
//   (`publicar: true`) para ser publicada de novo. Processar o mesmo aviso duas vezes é inofensivo
//   (cada passo do processamento é idempotente), então republicar na dúvida é o lado seguro.
// - Aviso de pagamento não fica parado: a conferência periódica (`motor/src/avisos/conferencia.ts`)
//   publica de novo os de `abacatepay` e `woovi` que ficaram em `recebido` ou `falhou`, com espera
//   crescente, e avisa o fundador dos que continuam sem resolver. Para isso, enquanto o aviso de
//   pagamento está pendente, `processadoEm` guarda a última movimentação (última falha de
//   processamento ou última republicação); quando ele é resolvido, volta a ser o instante em que
//   foi processado ou ignorado. Não há coluna própria para isso (mudar o esquema é outra task).
// - Conversa pessoal não fica guardada: o aviso de mensagem de quem nenhuma campanha abordou é
//   marcado `ignorado` e, no mesmo passo, perde o corpo (texto, telefone, nome, mídia). A linha
//   continua, porque é ela que barra o aviso repetido.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gte, inArray, like, lte, or, sql, type SQL } from 'drizzle-orm'
import type { ProvedorDeAviso } from '../../../contratos/eventos'
import { global, type Linha } from '../../dono'
import { avisosAoFundador, avisosRecebidos } from '../../esquema'

export type AvisoRecebido = Linha<typeof avisosRecebidos>

/**
 * Aviso ainda em `recebido` há mais que isto é considerado parado (a publicação pode ter falhado):
 * um reenvio do provedor o publica de novo. Abaixo disso, o reenvio é só duplicado e é ignorado.
 */
export const AVISO_PARADO_APOS_MS = 60_000

/**
 * O mesmo prazo para os avisos de pagamento. O provedor só reenvia em segundos quando a nossa
 * resposta foi erro (gravou, mas a publicação na fila falhou): AbacatePay e Woovi reenviam em 5 a
 * 10 s e, depois de um 200, param. Com 60 s esse reenvio era tratado como duplicado e o aviso ficava
 * sem publicar. Abaixo de 3 s ainda é duplicado (duas entregas simultâneas do mesmo aviso); o aviso
 * que já foi tratado saiu de `recebido` e não é publicado de novo.
 */
export const AVISO_DE_PAGAMENTO_PARADO_APOS_MS = 3_000

export interface NovoAviso {
  provedor: ProvedorDeAviso
  idNoProvedor: string
  instancia: string | null
  tipo: string | null
  corpo: unknown
}

export interface AvisoRegistrado {
  id: string
  /** A linha foi criada agora (primeira vez que o aviso chega). */
  novo: boolean
  /** Publicar na fila: aviso novo, ou já gravado mas ainda não processado e parado. */
  publicar: boolean
}

const PENDENTES = ['recebido', 'falhou'] as const

/** Provedores de pagamento: os avisos deles mexem em assinatura e não podem ficar parados. */
export const PROVEDORES_DE_PAGAMENTO_COM_AVISO = [
  'abacatepay',
  'woovi',
] as const satisfies readonly ProvedorDeAviso[]

/** Chave do aviso ao fundador sobre um aviso de pagamento sem resolver (um por aviso). */
export function chaveDoAvisoSemResolver(avisoId: string): string {
  return `aviso-de-pagamento:${avisoId}`
}

/** Última movimentação de um aviso pendente (ver o cabeçalho): falha, republicação ou chegada. */
const ULTIMA_MOVIMENTACAO = sql<number>`coalesce(${avisosRecebidos.processadoEm}, ${avisosRecebidos.recebidoEm})`

export interface ConferenciaDePagamentos {
  agora: number
  /** Avisos recebidos antes disto ficam de fora. */
  desde: number
  /** `recebido` sem movimentação há mais que isto: a publicação se perdeu. */
  esperaDoRecebidoMs: number
  /** `falhou` sem falha nova há mais que isto: a fila desistiu de entregar. */
  esperaDoFalhouMs: number
  limite: number
}

/** Mensagem recebida de quem nenhuma campanha abordou (contato pessoal, quem achou o número). */
export const IGNORADO_NAO_ABORDADO = 'contato que nenhuma campanha abordou'
/** Mensagem que o usuário mandou pelo celular para quem nenhuma campanha abordou. */
export const IGNORADO_FORA_DAS_CAMPANHAS = 'conversa fora das campanhas'
/** Conversa do número conectado com ele mesmo (anotações do usuário, sincronização do aparelho). */
export const IGNORADO_PROPRIO_NUMERO = 'conversa com o próprio número conectado'
/** Mensagem de ou para o WhatsApp pessoal cadastrado na Conta. */
export const IGNORADO_WHATSAPP_PESSOAL = 'WhatsApp pessoal do usuário'

/**
 * Motivos de aviso ignorado por ser conversa pessoal do usuário, fora do PJ Closer: o corpo do aviso
 * (texto, telefone, nome do contato, mídia) não fica guardado.
 */
export const MOTIVOS_DE_CONVERSA_PESSOAL = [
  IGNORADO_NAO_ABORDADO,
  IGNORADO_FORA_DAS_CAMPANHAS,
  IGNORADO_PROPRIO_NUMERO,
  IGNORADO_WHATSAPP_PESSOAL,
] as const

/**
 * Acrescentado ao motivo quando o contato veio só com o código opaco (`@lid`), sem telefone. É o
 * único sinal que sobra do contato, e não identifica ninguém: serve para medir quantos avisos
 * chegam assim.
 */
export const SINAL_DE_LID = ' (lid)'

export function ehConversaPessoal(motivo: string): boolean {
  return (MOTIVOS_DE_CONVERSA_PESSOAL as readonly string[]).includes(motivo)
}

/**
 * O que fica no lugar do corpo: só o tipo do aviso (a coluna não aceita nulo). Escrito em SQL para
 * valer também na limpeza das linhas antigas, sem ler o corpo para fora do banco.
 */
const CORPO_SEM_CONTEUDO = sql`json_object('tipo', ${avisosRecebidos.tipo})` as unknown

/** Linha de aviso de conversa pessoal que ainda guarda o conteúdo (tem o contato no corpo). */
const PESSOAL_COM_CONTEUDO = and(
  eq(avisosRecebidos.provedor, 'whatsmiau'),
  eq(avisosRecebidos.estado, 'ignorado'),
  or(...MOTIVOS_DE_CONVERSA_PESSOAL.map((motivo) => like(avisosRecebidos.erro, `${motivo}%`))),
  sql`json_extract(${avisosRecebidos.corpo}, '$.contato') is not null`,
) as SQL

export function repositorioDeAvisos(d1: D1Database) {
  const escopo = global(d1)

  return {
    /** Grava o aviso uma única vez. Ver `AvisoRegistrado` para o que fazer em seguida. */
    async registrar(
      aviso: NovoAviso,
      agora: number,
      /**
       * `paradoAposMs`: a partir de quanto tempo em `recebido` o reenvio do provedor publica de
       * novo. As entradas dos avisos de pagamento passam um valor curto (ver `registrar` nelas).
       */
      opcoes: { paradoAposMs?: number } = {},
    ): Promise<AvisoRegistrado> {
      const [criado] = await escopo
        .inserir(avisosRecebidos, {
          id: crypto.randomUUID(),
          provedor: aviso.provedor,
          idNoProvedor: aviso.idNoProvedor,
          instancia: aviso.instancia,
          tipo: aviso.tipo,
          corpo: aviso.corpo,
          estado: 'recebido',
          recebidoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      if (criado) return { id: criado.id, novo: true, publicar: true }

      const existente = await escopo.primeiro(
        avisosRecebidos,
        and(
          eq(avisosRecebidos.provedor, aviso.provedor),
          eq(avisosRecebidos.idNoProvedor, aviso.idNoProvedor),
        ) as SQL,
      )
      if (!existente) throw new Error('Aviso não gravado e não encontrado.')
      const parado =
        existente.estado === 'falhou' ||
        (existente.estado === 'recebido' &&
          agora - existente.recebidoEm >= (opcoes.paradoAposMs ?? AVISO_PARADO_APOS_MS))
      return { id: existente.id, novo: false, publicar: parado }
    },

    /**
     * Avisos gravados que nunca chegaram ao consumidor da fila: ainda em `recebido` entre
     * `desde` e `ate` (inclusive). Acontece quando o pedido do provedor é cancelado (ele desistiu de esperar)
     * depois de gravar e antes de publicar, e o provedor não reenvia. Só do provedor pedido: os
     * avisos de pagamento têm outro caminho. A conferência periódica
     * (`motor/src/avisos/conferencia.ts`) os publica de novo.
     */
    parados(
      provedor: ProvedorDeAviso,
      desde: number,
      ate: number,
      limite: number,
    ): Promise<Pick<AvisoRecebido, 'id'>[]> {
      return escopo
        .selecionarCampos(
          { id: avisosRecebidos.id },
          avisosRecebidos,
          and(
            eq(avisosRecebidos.provedor, provedor),
            eq(avisosRecebidos.estado, 'recebido'),
            gte(avisosRecebidos.recebidoEm, desde),
            lte(avisosRecebidos.recebidoEm, ate),
          ) as SQL,
        )
        .orderBy(asc(avisosRecebidos.recebidoEm))
        .limit(limite)
    },

    /**
     * Avisos de pagamento pendentes que estão na hora de ir de novo para a fila: `recebido` cuja
     * publicação se perdeu e `falhou` de que a fila já desistiu. A espera cresce com a idade do
     * aviso (metade do tempo que ele já ficou pendente), para um provedor fora do ar por horas não
     * ser consultado a cada rodada.
     */
    pagamentosParaRepublicar(
      c: ConferenciaDePagamentos,
    ): Promise<Pick<AvisoRecebido, 'id' | 'provedor' | 'estado'>[]> {
      return escopo
        .selecionarCampos(
          {
            id: avisosRecebidos.id,
            provedor: avisosRecebidos.provedor,
            estado: avisosRecebidos.estado,
          },
          avisosRecebidos,
          and(
            inArray(avisosRecebidos.provedor, [...PROVEDORES_DE_PAGAMENTO_COM_AVISO]),
            inArray(avisosRecebidos.estado, [...PENDENTES]),
            gte(avisosRecebidos.recebidoEm, c.desde),
            sql`${ULTIMA_MOVIMENTACAO} <= ${c.agora} - case when ${avisosRecebidos.estado} = 'falhou' then ${c.esperaDoFalhouMs} else ${c.esperaDoRecebidoMs} end`,
            sql`(${c.agora} - ${ULTIMA_MOVIMENTACAO}) * 2 >= ${ULTIMA_MOVIMENTACAO} - ${avisosRecebidos.recebidoEm}`,
          ) as SQL,
        )
        .orderBy(asc(ULTIMA_MOVIMENTACAO))
        .limit(c.limite)
    },

    /** A conferência publicou o aviso de novo: a próxima espera conta daqui. */
    async marcarRepublicado(id: string, agora: number): Promise<void> {
      await escopo.atualizar(
        avisosRecebidos,
        { processadoEm: agora },
        and(eq(avisosRecebidos.id, id), inArray(avisosRecebidos.estado, [...PENDENTES])) as SQL,
      )
    },

    /**
     * Avisos de pagamento ainda pendentes, recebidos entre `desde` e `ate`, de que o fundador ainda
     * não foi avisado (sem linha em `avisos_ao_fundador` com `chaveDoAvisoSemResolver`). Sem o
     * corpo e sem o texto do erro: só o que identifica o fato para o fundador conferir.
     */
    pagamentosSemResolver(
      desde: number,
      ate: number,
      limite: number,
    ): Promise<
      Pick<AvisoRecebido, 'id' | 'provedor' | 'tipo' | 'estado' | 'tentativas' | 'recebidoEm'>[]
    > {
      return escopo
        .selecionarCampos(
          {
            id: avisosRecebidos.id,
            provedor: avisosRecebidos.provedor,
            tipo: avisosRecebidos.tipo,
            estado: avisosRecebidos.estado,
            tentativas: avisosRecebidos.tentativas,
            recebidoEm: avisosRecebidos.recebidoEm,
          },
          avisosRecebidos,
          and(
            inArray(avisosRecebidos.provedor, [...PROVEDORES_DE_PAGAMENTO_COM_AVISO]),
            inArray(avisosRecebidos.estado, [...PENDENTES]),
            gte(avisosRecebidos.recebidoEm, desde),
            lte(avisosRecebidos.recebidoEm, ate),
            sql`not exists (select 1 from ${avisosAoFundador} where ${avisosAoFundador.chave} = ${chaveDoAvisoSemResolver('')} || ${avisosRecebidos.id})`,
          ) as SQL,
        )
        .orderBy(asc(avisosRecebidos.recebidoEm))
        .limit(limite)
    },

    obter(id: string): Promise<AvisoRecebido | null> {
      return escopo.primeiro(avisosRecebidos, eq(avisosRecebidos.id, id))
    },

    /** O aviso ainda precisa ser processado (`recebido` ou `falhou`). */
    pendente(aviso: Pick<AvisoRecebido, 'estado'>): boolean {
      return (PENDENTES as readonly string[]).includes(aviso.estado)
    },

    async marcarProcessado(id: string, agora: number): Promise<void> {
      await escopo.atualizar(
        avisosRecebidos,
        { estado: 'processado', processadoEm: agora, erro: null },
        and(eq(avisosRecebidos.id, id), inArray(avisosRecebidos.estado, [...PENDENTES])) as SQL,
      )
    },

    /**
     * Aviso válido que não pede ação (instância desconhecida, número pessoal...). Com
     * `esvaziarCorpo` (conversa pessoal, ver `MOTIVOS_DE_CONVERSA_PESSOAL`), o conteúdo sai na
     * mesma alteração: não existe instante em que a linha está ignorada e ainda com a mensagem.
     */
    async marcarIgnorado(
      id: string,
      motivo: string,
      agora: number,
      opcoes: { esvaziarCorpo?: boolean } = {},
    ): Promise<void> {
      await escopo.atualizar(
        avisosRecebidos,
        {
          estado: 'ignorado',
          processadoEm: agora,
          erro: motivo.slice(0, 500),
          ...(opcoes.esvaziarCorpo ? { corpo: CORPO_SEM_CONTEUDO } : {}),
        },
        and(eq(avisosRecebidos.id, id), inArray(avisosRecebidos.estado, [...PENDENTES])) as SQL,
      )
    },

    /**
     * Limpeza das linhas antigas: avisos de conversa pessoal ignorados antes de o corpo passar a
     * sair na hora, recebidos até `recebidosAte`. Esvazia até `limite` linhas e devolve quantas.
     * Guarda o sinal de `@lid` no motivo antes de o contato sair. Idempotente: a linha já limpa
     * não tem mais o contato e não entra de novo.
     */
    async esvaziarConversasPessoais(recebidosAte: number, limite: number): Promise<number> {
      const soComLid = sql`json_extract(${avisosRecebidos.corpo}, '$.contato.telefone') is null
        and json_extract(${avisosRecebidos.corpo}, '$.contato.jid') like '%@lid'
        and ${avisosRecebidos.erro} not like ${`%${SINAL_DE_LID}`}`
      const limpas = await escopo
        .atualizar(
          avisosRecebidos,
          {
            corpo: CORPO_SEM_CONTEUDO,
            erro: sql`case when ${soComLid} then ${avisosRecebidos.erro} || ${SINAL_DE_LID} else ${avisosRecebidos.erro} end` as unknown as string,
          },
          sql`${avisosRecebidos.id} in (select ${avisosRecebidos.id} from ${avisosRecebidos}
            where ${and(PESSOAL_COM_CONTEUDO, lte(avisosRecebidos.recebidoEm, recebidosAte))}
            limit ${limite})`,
        )
        .returning({ id: avisosRecebidos.id })
      return limpas.length
    },

    /**
     * O processamento falhou e vai ser repetido pela fila. Com `agora` (avisos de pagamento), o
     * instante da falha fica em `processadoEm` para a conferência saber quando a fila desistiu.
     */
    async registrarFalha(id: string, erro: string, agora?: number): Promise<void> {
      const atual = await escopo.primeiro(avisosRecebidos, eq(avisosRecebidos.id, id))
      if (!atual || !(PENDENTES as readonly string[]).includes(atual.estado)) return
      await escopo.atualizar(
        avisosRecebidos,
        {
          estado: 'falhou',
          tentativas: atual.tentativas + 1,
          erro: erro.slice(0, 500),
          ...(agora === undefined ? {} : { processadoEm: agora }),
        },
        eq(avisosRecebidos.id, id),
      )
    },
  }
}
