// Repositório do suporte ao vivo (`shared/contratos/suporte.ts`): a conversa do cliente com o
// atendente de IA, o caso aberto para o fundador e a avaliação do fim. Tabelas de cliente: tudo
// passa por `daConta`, menos as leituras da rotina do motor no fim do arquivo.
//
// Toda mudança de estado é condicional (`where estado = ...`) e diz se mudou: o motor recebe os
// eventos "pelo menos uma vez" e a rotina pode cruzar com o evento, então só quem muda de fato
// grava a mensagem que acompanha a mudança.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, gt, gte, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import {
  FINS_COM_SAIDA_PARA_HUMANO,
  INTERVALO_DOS_LEMBRETES_MS,
  LEMBRETES_AO_FUNDADOR_MS,
  MENSAGENS_DO_CLIENTE_POR_HORA,
  TAMANHO_MAXIMO_NO_SUPORTE,
  type AutorNoSuporte,
  type ConversaDeSuporteNaTela,
  type MotivoDoCaso,
  type MotivoDoFimDoSuporte,
  type TarefaDoCaso,
} from '../../../contratos/suporte'
import { daConta, entreContas, type Linha } from '../../dono'
import { conversasDeSuporte, mensagensDeSuporte } from '../../esquema'

export type ConversaDeSuporte = Linha<typeof conversasDeSuporte>
export type MensagemDeSuporte = Linha<typeof mensagensDeSuporte>

/** O cliente passou do limite de mensagens por hora. A mensagem é pronta para a tela. */
export class LimiteDoSuporte extends Error {
  constructor() {
    super('Você mandou muitas mensagens em pouco tempo. Espere alguns minutos e tente de novo.')
    this.name = 'LimiteDoSuporte'
  }
}

const HORA_MS = 60 * 60 * 1000

/** Início do dia de Brasília (UTC-3) que contém `agora`, em ms. */
export function inicioDoDiaDeBrasilia(agora: number): number {
  const deslocamento = 3 * HORA_MS
  const dia = 24 * HORA_MS
  return Math.floor((agora - deslocamento) / dia) * dia + deslocamento
}

/** Texto do cliente limpo: sem espaços nas pontas e cortado no tamanho máximo. */
export function textoDoCliente(texto: string): string {
  return texto.trim().slice(0, TAMANHO_MAXIMO_NO_SUPORTE)
}

const aberta = ne(conversasDeSuporte.estado, 'encerrada')

/** Fim da espera do fundador: ninguém espera mais por ele nesta conversa. */
const SEM_ESPERA = {
  esperandoFundadorDesde: null,
  avisosAoFundadorNaEspera: 0,
  ultimoAvisoAoFundadorEm: null,
} as const

/** Conversa de suporte como o chat recebe, com o que a tela precisa para mostrar quem cuida. */
export interface ConversaDeSuporteNoChat extends ConversaDeSuporteNaTela {
  /**
   * Código do caso aberto para o fundador, só enquanto ele está aberto (`com_fundador`); `null` sem
   * caso aberto, inclusive com o fundador no comando depois de responder um caso antigo.
   */
  caso: string | null
  /** Quando o caso aberto foi aberto (`null` sem caso aberto). Não vai à tela. */
  casoAbertoEm: number | null
  /**
   * Uma pessoa (o fundador) cuida da conversa: o caso foi aberto para ele (`com_fundador`) ou ele
   * está no comando pelo painel. Nunca numa encerrada.
   */
  pessoaCuidando: boolean
}

export function repositorioDeSuporte(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function obter(conversaId: string): Promise<ConversaDeSuporte | null> {
    return escopo.primeiro(conversasDeSuporte, eq(conversasDeSuporte.id, conversaId))
  }

  async function ultima(): Promise<ConversaDeSuporte | null> {
    const [conversa] = await escopo
      .selecionar(conversasDeSuporte)
      .orderBy(desc(conversasDeSuporte.criadoEm), desc(conversasDeSuporte.id))
      .limit(1)
    return conversa ?? null
  }

  async function mensagensDa(conversaId: string, limite = 200): Promise<MensagemDeSuporte[]> {
    const linhas = await escopo
      .selecionar(mensagensDeSuporte, eq(mensagensDeSuporte.conversaId, conversaId))
      .orderBy(desc(mensagensDeSuporte.criadoEm), desc(mensagensDeSuporte.id))
      .limit(limite)
    return [...linhas].reverse()
  }

  async function inserirMensagem(
    conversaId: string,
    autor: AutorNoSuporte,
    texto: string,
    agora: number,
  ): Promise<MensagemDeSuporte> {
    const mensagem = {
      id: crypto.randomUUID(),
      conversaId,
      autor,
      texto,
      repassadaEm: null,
      criadoEm: agora,
    }
    await escopo.lote([
      escopo.inserir(mensagensDeSuporte, mensagem),
      escopo.atualizar(
        conversasDeSuporte,
        { ultimaMensagemEm: agora, atualizadoEm: agora },
        eq(conversasDeSuporte.id, conversaId),
      ),
    ])
    return { ...mensagem, contaId }
  }

  return {
    obter,

    /** A conversa ainda aberta (com o atendente ou com o fundador), ou `null`. */
    aberta(): Promise<ConversaDeSuporte | null> {
      return escopo.primeiro(conversasDeSuporte, aberta)
    },

    /** A conversa mais recente da conta, aberta ou não. */
    ultima,

    /** Mensagens da conversa em ordem de envio (as últimas `limite`). */
    mensagens: mensagensDa,

    /**
     * Grava a mensagem do cliente, abrindo uma conversa nova se não houver uma aberta. Lança
     * `LimiteDoSuporte` se o cliente passou de `MENSAGENS_DO_CLIENTE_POR_HORA`.
     */
    async registrarDoCliente(
      dados: { texto: string; pagina: string | null },
      agora: number,
    ): Promise<{ conversa: ConversaDeSuporte; mensagem: MensagemDeSuporte }> {
      const texto = textoDoCliente(dados.texto)
      if (!texto) throw new Error('Mensagem vazia.')
      const recentes = await escopo.contar(
        mensagensDeSuporte,
        and(
          eq(mensagensDeSuporte.autor, 'cliente'),
          gte(mensagensDeSuporte.criadoEm, agora - HORA_MS),
        ),
      )
      if (recentes >= MENSAGENS_DO_CLIENTE_POR_HORA) throw new LimiteDoSuporte()

      // O índice único parcial garante uma aberta por conta: dois envios juntos usam a mesma.
      await escopo
        .inserir(conversasDeSuporte, {
          id: crypto.randomUUID(),
          estado: 'com_atendente',
          pagina: dados.pagina?.slice(0, 200) ?? null,
          ultimaMensagemEm: agora,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      const conversa = await escopo.primeiro(conversasDeSuporte, aberta)
      if (!conversa) throw new Error('Não foi possível abrir a conversa de suporte.')
      if (dados.pagina && conversa.pagina !== dados.pagina) {
        await escopo.atualizar(
          conversasDeSuporte,
          { pagina: dados.pagina.slice(0, 200) },
          eq(conversasDeSuporte.id, conversa.id),
        )
      }
      const mensagem = await inserirMensagem(conversa.id, 'cliente', texto, agora)
      return { conversa, mensagem }
    },

    /**
     * Grava uma mensagem do atendente, do fundador ou do sistema na conversa. Lança se a conversa
     * não é desta conta (a chave estrangeira aceitaria a de outra conta).
     */
    async registrar(
      conversaId: string,
      autor: Exclude<AutorNoSuporte, 'cliente'>,
      texto: string,
      agora: number,
    ): Promise<MensagemDeSuporte> {
      if (!(await obter(conversaId))) throw new Error('Conversa de suporte não encontrada.')
      return inserirMensagem(conversaId, autor, texto.trim(), agora)
    },

    /**
     * Grava a resposta do atendente de IA à mensagem `mensagemId` do cliente, uma vez só: o id é
     * fixo (`resposta:<mensagemId>`), então a tentativa original e a recolocada na fila pela rotina
     * não gravam duas respostas. E só grava se a conversa ainda está com o atendente, sem o
     * fundador no comando, conferido no mesmo comando da gravação (sem janela entre ler e
     * escrever): o caso aberto ou o fundador que assumiu enquanto a IA pensava não recebem a
     * resposta atrasada. Devolve se gravou.
     */
    async responderPeloAtendente(
      conversaId: string,
      mensagemId: string,
      texto: string,
      agora: number,
    ): Promise<boolean> {
      const id = idDaRespostaDoAtendente(mensagemId)
      const descartada = `descartada:${mensagemId}`
      const comOAtendente = and(
        eq(conversasDeSuporte.id, conversaId),
        eq(conversasDeSuporte.contaId, contaId),
        eq(conversasDeSuporte.estado, 'com_atendente'),
        isNull(conversasDeSuporte.fundadorNoControleDesde),
      )
      // `insert` com o id decidido na hora: com a conversa fora do atendente, a linha entra com o
      // id de descarte e sai no comando seguinte do mesmo lote (uma transação só).
      const idSeAinda = sql`(case when exists (select 1 from ${conversasDeSuporte} where ${comOAtendente}) then ${id} else ${descartada} end)`
      await escopo.lote([
        escopo
          .inserir(mensagensDeSuporte, {
            id: idSeAinda as never,
            conversaId,
            autor: 'atendente',
            texto: texto.trim(),
            repassadaEm: null,
            criadoEm: agora,
          })
          .onConflictDoNothing(),
        escopo.apagar(mensagensDeSuporte, eq(mensagensDeSuporte.id, descartada)),
        escopo.atualizar(
          conversasDeSuporte,
          { ultimaMensagemEm: agora, atualizadoEm: agora },
          and(
            eq(conversasDeSuporte.id, conversaId),
            sql`exists (select 1 from ${mensagensDeSuporte} where ${mensagensDeSuporte.id} = ${id} and ${mensagensDeSuporte.criadoEm} = ${agora})`,
          ),
        ),
      ])
      const gravada = await escopo.primeiro(
        mensagensDeSuporte,
        and(eq(mensagensDeSuporte.id, id), eq(mensagensDeSuporte.criadoEm, agora)),
      )
      return gravada !== null
    },

    /** Respostas do atendente de IA desde o início do dia de Brasília. */
    respostasDoAtendenteHoje(agora: number): Promise<number> {
      return escopo.contar(
        mensagensDeSuporte,
        and(
          eq(mensagensDeSuporte.autor, 'atendente'),
          gte(mensagensDeSuporte.criadoEm, inicioDoDiaDeBrasilia(agora)),
        ),
      )
    },

    /**
     * Abre o caso para o fundador: a conversa passa a `com_fundador`. Só a partir de
     * `com_atendente`; devolve `false` se ela já estava com o fundador ou encerrada.
     */
    async abrirCaso(
      conversaId: string,
      caso: { codigo: string; motivo: MotivoDoCaso; pergunta: string },
      agora: number,
    ): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          {
            estado: 'com_fundador',
            caso: caso.codigo,
            motivoDoCaso: caso.motivo,
            perguntaDoCaso: caso.pergunta.slice(0, 1000),
            casoAbertoEm: agora,
            casoEnviadoEm: null,
            casoTentativas: 0,
            casoErro: null,
            casoCanal: null,
            casoMensagem: null,
            casoTarefas: null,
            casoReconfirmacaoEm: null,
            respondidoPeloFundadorEm: null,
            // A espera do fundador começa com o caso; o primeiro aviso sai na hora.
            esperandoFundadorDesde: agora,
            avisosAoFundadorNaEspera: 0,
            ultimoAvisoAoFundadorEm: null,
            atualizadoEm: agora,
          },
          and(
            eq(conversasDeSuporte.id, conversaId),
            eq(conversasDeSuporte.estado, 'com_atendente'),
            // Com o fundador no comando (painel), o atendente não abre caso.
            isNull(conversasDeSuporte.fundadorNoControleDesde),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /**
     * O caso chegou ao agentes.chat. As mensagens do cliente até `ate` (a última que entrou no
     * texto do caso) foram com ele; as escritas durante o envio saem depois, como complemento.
     */
    async marcarCasoEnviado(
      conversaId: string,
      envio: { tarefa: string; canal: string; ate: number },
      agora: number,
    ): Promise<void> {
      await escopo.lote([
        escopo.atualizar(
          conversasDeSuporte,
          {
            casoEnviadoEm: agora,
            casoMensagem: envio.tarefa,
            casoTarefas: [{ id: envio.tarefa, perguntadaEm: null }],
            casoCanal: envio.canal,
            casoErro: null,
            atualizadoEm: agora,
          },
          and(eq(conversasDeSuporte.id, conversaId), isNull(conversasDeSuporte.casoEnviadoEm)),
        ),
        escopo.atualizar(
          mensagensDeSuporte,
          { repassadaEm: agora },
          and(
            eq(mensagensDeSuporte.conversaId, conversaId),
            eq(mensagensDeSuporte.autor, 'cliente'),
            isNull(mensagensDeSuporte.repassadaEm),
            lt(mensagensDeSuporte.criadoEm, envio.ate + 1),
          ),
        ),
      ])
    },

    /** Guarda mais uma tarefa do caso (um complemento). Mantém as 10 mais recentes. */
    async registrarTarefa(conversaId: string, tarefa: string, agora: number): Promise<void> {
      const conversa = await obter(conversaId)
      if (!conversa?.caso) return
      const tarefas = (conversa.casoTarefas ?? []).filter((t) => t.id !== tarefa)
      tarefas.push({ id: tarefa, perguntadaEm: null })
      await escopo.atualizar(
        conversasDeSuporte,
        { casoTarefas: tarefas.slice(-10), atualizadoEm: agora },
        eq(conversasDeSuporte.id, conversaId),
      )
    },

    /** A tarefa foi vista esperando o fundador (card de pergunta). Só grava a primeira vez. */
    async marcarTarefaPerguntada(conversaId: string, tarefa: string, agora: number): Promise<void> {
      const conversa = await obter(conversaId)
      const tarefas = conversa?.casoTarefas ?? []
      const alvo = tarefas.find((t) => t.id === tarefa)
      if (!alvo || alvo.perguntadaEm !== null) return
      alvo.perguntadaEm = agora
      await escopo.atualizar(
        conversasDeSuporte,
        { casoTarefas: tarefas, atualizadoEm: agora },
        eq(conversasDeSuporte.id, conversaId),
      )
    },

    /** Pedido de confirmação por escrito ao fundador; devolve `false` se já tinha sido feito. */
    async marcarReconfirmacao(conversaId: string, agora: number): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          { casoReconfirmacaoEm: agora, atualizadoEm: agora },
          and(
            eq(conversasDeSuporte.id, conversaId),
            isNull(conversasDeSuporte.casoReconfirmacaoEm),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    async marcarFalhaNoCaso(conversaId: string, erro: string, agora: number): Promise<void> {
      await escopo.atualizar(
        conversasDeSuporte,
        {
          casoTentativas: sql`${conversasDeSuporte.casoTentativas} + 1` as never,
          casoErro: erro.slice(0, 300),
          atualizadoEm: agora,
        },
        eq(conversasDeSuporte.id, conversaId),
      )
    },

    /** Mensagens do cliente escritas depois do caso enviado e ainda não repassadas ao fundador. */
    async complementosParaRepassar(conversaId: string): Promise<MensagemDeSuporte[]> {
      return await escopo
        .selecionar(
          mensagensDeSuporte,
          and(
            eq(mensagensDeSuporte.conversaId, conversaId),
            eq(mensagensDeSuporte.autor, 'cliente'),
            isNull(mensagensDeSuporte.repassadaEm),
          ),
        )
        .orderBy(asc(mensagensDeSuporte.criadoEm), asc(mensagensDeSuporte.id))
    },

    async marcarRepassadas(conversaId: string, ate: number, agora: number): Promise<void> {
      await escopo.atualizar(
        mensagensDeSuporte,
        { repassadaEm: agora },
        and(
          eq(mensagensDeSuporte.conversaId, conversaId),
          eq(mensagensDeSuporte.autor, 'cliente'),
          isNull(mensagensDeSuporte.repassadaEm),
          lt(mensagensDeSuporte.criadoEm, ate + 1),
        ),
      )
    },

    /**
     * A resposta do fundador ao caso chegou: a conversa volta ao atendente. Só se ainda espera
     * ESTE caso; devolve `false` se outro tratamento já aplicou.
     */
    async voltarAoAtendente(conversaId: string, codigo: string, agora: number): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          {
            estado: 'com_atendente',
            respondidoPeloFundadorEm: agora,
            ...SEM_ESPERA,
            atualizadoEm: agora,
          },
          and(
            eq(conversasDeSuporte.id, conversaId),
            eq(conversasDeSuporte.estado, 'com_fundador'),
            eq(conversasDeSuporte.caso, codigo),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /**
     * Encerra a conversa. Devolve `false` se ela já estava encerrada. Com `apenasDoCaso` (resposta
     * do fundador pelo agentes.chat), só se a conversa ainda espera ESTE caso: respondido pelo
     * painel, o caso não está mais esperando e a resposta que chegar depois não vale.
     */
    async encerrar(
      conversaId: string,
      motivo: MotivoDoFimDoSuporte,
      agora: number,
      apenasDoCaso?: string,
    ): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          {
            estado: 'encerrada',
            motivoDoFim: motivo,
            encerradaEm: agora,
            ...(apenasDoCaso ? { respondidoPeloFundadorEm: agora } : {}),
            ...SEM_ESPERA,
            atualizadoEm: agora,
          },
          and(
            eq(conversasDeSuporte.id, conversaId),
            aberta,
            ...(apenasDoCaso
              ? [
                  eq(conversasDeSuporte.caso, apenasDoCaso),
                  eq(conversasDeSuporte.estado, 'com_fundador'),
                ]
              : []),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /**
     * O fundador escreve pelo painel e assume a conversa: o atendente de IA pausa até ele devolver
     * (`devolverAoAssistente`). Se havia caso esperando por ele (`com_fundador`), o caso sai da
     * espera: a conversa volta a `com_atendente` com o fundador no comando e a resposta que vier
     * depois pelo agentes.chat não vale mais (as mudanças do motor exigem `com_fundador`).
     * Devolve `null` se a conversa não existe ou já acabou; senão, o código do caso que saiu da
     * espera agora (ou `null`, se não havia).
     */
    async assumirPeloFundador(
      conversaId: string,
      agora: number,
    ): Promise<{ casoRespondido: string | null } | null> {
      const doCaso = await escopo
        .atualizar(
          conversasDeSuporte,
          {
            estado: 'com_atendente',
            respondidoPeloFundadorEm: agora,
            fundadorNoControleDesde: agora,
            ...SEM_ESPERA,
            atualizadoEm: agora,
          },
          and(eq(conversasDeSuporte.id, conversaId), eq(conversasDeSuporte.estado, 'com_fundador')),
        )
        .returning({ caso: conversasDeSuporte.caso })
      if (doCaso.length > 0) return { casoRespondido: doCaso[0].caso }
      // Já no comando ou assumindo agora: a resposta dele acaba a espera.
      await escopo.atualizar(
        conversasDeSuporte,
        {
          fundadorNoControleDesde:
            sql`coalesce(${conversasDeSuporte.fundadorNoControleDesde}, ${agora})` as never,
          ...SEM_ESPERA,
          atualizadoEm: agora,
        },
        and(eq(conversasDeSuporte.id, conversaId), eq(conversasDeSuporte.estado, 'com_atendente')),
      )
      const conversa = await obter(conversaId)
      if (!conversa || conversa.estado === 'encerrada') return null
      return { casoRespondido: null }
    },

    /** O fundador devolve a conversa ao atendente de IA. Devolve `false` se não estava com ele. */
    async devolverAoAssistente(conversaId: string, agora: number): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          { fundadorNoControleDesde: null, ...SEM_ESPERA, atualizadoEm: agora },
          and(
            eq(conversasDeSuporte.id, conversaId),
            aberta,
            isNotNull(conversasDeSuporte.fundadorNoControleDesde),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /**
     * O cliente escreveu numa conversa com o caso aberto (`com_fundador`) ou com o fundador no
     * comando: começa a espera do fundador, se ainda não havia uma. Uma espera em curso continua
     * (os lembretes contam do começo dela).
     */
    async comecarEspera(conversaId: string, agora: number): Promise<void> {
      await escopo.atualizar(
        conversasDeSuporte,
        {
          esperandoFundadorDesde: agora,
          avisosAoFundadorNaEspera: 0,
          ultimoAvisoAoFundadorEm: null,
        },
        and(
          eq(conversasDeSuporte.id, conversaId),
          isNull(conversasDeSuporte.esperandoFundadorDesde),
          or(
            eq(conversasDeSuporte.estado, 'com_fundador'),
            and(
              eq(conversasDeSuporte.estado, 'com_atendente'),
              isNotNull(conversasDeSuporte.fundadorNoControleDesde),
            ),
          ),
        ),
      )
    },

    /**
     * O aviso número `numero` desta espera foi gravado em `avisos_ao_fundador`. Só conta se a
     * espera ainda é a mesma (`desde`) e o aviso anterior era o `numero - 1`: quem cruzou com outro
     * tratamento (evento repetido, rotina) não conta duas vezes. Devolve se contou.
     */
    async contarAvisoNaEspera(
      conversaId: string,
      espera: { desde: number; numero: number },
      agora: number,
    ): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          { avisosAoFundadorNaEspera: espera.numero, ultimoAvisoAoFundadorEm: agora },
          and(
            eq(conversasDeSuporte.id, conversaId),
            eq(conversasDeSuporte.esperandoFundadorDesde, espera.desde),
            eq(conversasDeSuporte.avisosAoFundadorNaEspera, espera.numero - 1),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /**
     * Trava da recolocação na fila de uma mensagem do cliente sem resposta: marca a conversa como
     * mexida agora, só se ninguém mexeu nela desde `antesDe` e a última mensagem ainda é a de
     * `ultimaMensagemEm`. Devolve se travou; quem não travou não publica o evento (a rotina e um
     * minuto seguinte não empilham eventos repetidos).
     */
    async travarRecolocacao(
      conversaId: string,
      dados: { ultimaMensagemEm: number; antesDe: number },
      agora: number,
    ): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          { atualizadoEm: agora },
          and(
            eq(conversasDeSuporte.id, conversaId),
            eq(conversasDeSuporte.estado, 'com_atendente'),
            isNull(conversasDeSuporte.fundadorNoControleDesde),
            eq(conversasDeSuporte.ultimaMensagemEm, dados.ultimaMensagemEm),
            lt(conversasDeSuporte.atualizadoEm, dados.antesDe),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /**
     * Leitura do fundador no painel. `agora`: marca como lida (abrir a conversa); `null`: volta a
     * "não lida". Mensagem do cliente mais nova que a leitura também volta a "não lida".
     */
    async marcarLeitura(conversaId: string, lidaEm: number | null): Promise<void> {
      await escopo.atualizar(
        conversasDeSuporte,
        { lidaPeloFundadorEm: lidaEm },
        eq(conversasDeSuporte.id, conversaId),
      )
    },

    /** Avaliação do atendimento, uma vez, depois do fim. Devolve `false` se não cabia. */
    async avaliar(
      conversaId: string,
      avaliacao: { nota: number; resolvido: boolean | null; comentario: string | null },
      agora: number,
    ): Promise<boolean> {
      const mudou = await escopo
        .atualizar(
          conversasDeSuporte,
          {
            nota: avaliacao.nota,
            resolvido: avaliacao.resolvido,
            comentario: avaliacao.comentario?.trim().slice(0, 1000) || null,
            avaliadaEm: agora,
            atualizadoEm: agora,
          },
          and(
            eq(conversasDeSuporte.id, conversaId),
            eq(conversasDeSuporte.estado, 'encerrada'),
            isNull(conversasDeSuporte.avaliadaEm),
          ),
        )
        .returning({ id: conversasDeSuporte.id })
      return mudou.length > 0
    },

    /** A conversa como a tela mostra: a aberta, ou a última encerrada se ainda pede avaliação. */
    async naTela(): Promise<ConversaDeSuporteNoChat | null> {
      const conversa = await ultima()
      if (!conversa) return null
      const pedeAvaliacao =
        conversa.estado === 'encerrada' &&
        conversa.motivoDoFim !== null &&
        FINS_COM_SAIDA_PARA_HUMANO.includes(conversa.motivoDoFim)
      // Encerrada há tempo e já avaliada (ou sem avaliação): a tela começa vazia.
      if (conversa.estado === 'encerrada' && (!pedeAvaliacao || conversa.avaliadaEm !== null)) {
        return null
      }
      const mensagens = await mensagensDa(conversa.id)
      const ultimaMensagem = mensagens.at(-1)
      return {
        id: conversa.id,
        estado: conversa.estado,
        motivoDoFim: conversa.motivoDoFim,
        pedeAvaliacao,
        avaliada: conversa.avaliadaEm !== null,
        respondendo:
          conversa.estado === 'com_atendente' &&
          conversa.fundadorNoControleDesde === null &&
          ultimaMensagem?.autor === 'cliente',
        fundadorNoComando:
          conversa.estado !== 'encerrada' && conversa.fundadorNoControleDesde !== null,
        caso: conversa.estado === 'com_fundador' ? conversa.caso : null,
        casoAbertoEm: conversa.estado === 'com_fundador' ? conversa.casoAbertoEm : null,
        pessoaCuidando:
          conversa.estado === 'com_fundador' ||
          (conversa.estado === 'com_atendente' && conversa.fundadorNoControleDesde !== null),
        mensagens: mensagens.map((m) => ({
          id: m.id,
          autor: m.autor,
          texto: m.texto,
          criadoEm: m.criadoEm,
        })),
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Rotina da plataforma (motor)
// ---------------------------------------------------------------------------------------------

export interface CasoEmAberto {
  contaId: IdConta
  conversaId: string
  caso: string
  casoEnviadoEm: number | null
  casoTentativas: number
  casoCanal: string | null
  casoMensagem: string | null
  casoTarefas: TarefaDoCaso[]
  casoReconfirmacaoEm: number | null
}

/** Conversas esperando o fundador, de todas as contas: a rotina envia ou busca a resposta. */
export async function casosEmAberto(d1: D1Database, limite = 100): Promise<CasoEmAberto[]> {
  const linhas = await entreContas(
    d1,
    'suporte: casos esperando o fundador no agentes.chat, de todas as contas',
  )
    .selecionar(conversasDeSuporte, eq(conversasDeSuporte.estado, 'com_fundador'))
    .orderBy(asc(conversasDeSuporte.casoAbertoEm))
    .limit(limite)
  return linhas.flatMap((c) =>
    c.caso
      ? [
          {
            contaId: c.contaId,
            conversaId: c.id,
            caso: c.caso,
            casoEnviadoEm: c.casoEnviadoEm,
            casoTentativas: c.casoTentativas,
            casoCanal: c.casoCanal,
            casoMensagem: c.casoMensagem,
            casoTarefas: c.casoTarefas ?? [],
            casoReconfirmacaoEm: c.casoReconfirmacaoEm,
          },
        ]
      : [],
  )
}

/** Id fixo da resposta do atendente de IA a uma mensagem do cliente (uma resposta por mensagem). */
export const idDaRespostaDoAtendente = (mensagemId: string) => `resposta:${mensagemId}`

/**
 * A conversa com o atendente cuja espera começou depois de o fundador já ter respondido nela (há
 * mensagem dele na conversa). O caso aberto (`com_fundador`) nunca entra: esse espera a primeira
 * resposta do fundador.
 */
const esperaDepoisDaResposta = sql<number>`(${conversasDeSuporte.estado} = 'com_atendente' and exists (select 1 from ${mensagensDeSuporte} where ${mensagensDeSuporte.conversaId} = ${conversasDeSuporte.id} and ${mensagensDeSuporte.autor} = 'fundador'))`

/**
 * Conversas com o atendente sem mensagem desde `antesDe`: a rotina encerra por inatividade. A que
 * espera o fundador fica aberta até ele responder; se a espera começou depois de ele já ter
 * respondido na conversa, encerra sem mensagem desde `esperaAntesDe` (decisões, tema 10).
 */
export async function conversasParadas(
  d1: D1Database,
  dados: { antesDe: number; esperaAntesDe: number },
  limite = 200,
): Promise<{ contaId: IdConta; conversaId: string }[]> {
  const linhas = await entreContas(d1, 'suporte: conversas paradas, de todas as contas')
    .selecionarCampos(
      { contaId: conversasDeSuporte.contaId, conversaId: conversasDeSuporte.id },
      conversasDeSuporte,
      and(
        eq(conversasDeSuporte.estado, 'com_atendente'),
        or(
          and(
            lt(conversasDeSuporte.ultimaMensagemEm, dados.antesDe),
            isNull(conversasDeSuporte.esperandoFundadorDesde),
          ),
          and(
            lt(conversasDeSuporte.ultimaMensagemEm, dados.esperaAntesDe),
            isNotNull(conversasDeSuporte.esperandoFundadorDesde),
            esperaDepoisDaResposta,
          ),
        ),
      ),
    )
    .limit(limite)
  return linhas
}

/** Conversa esperando o fundador, para a rotina dos avisos e lembretes no Telegram. */
export interface EsperaNoSuporte {
  contaId: IdConta
  conversaId: string
  desde: number
  avisos: number
  ultimoAviso: number | null
  /** A espera começou depois de o fundador já ter respondido na conversa (`lembretes.ts`). */
  depoisDaResposta: boolean
}

/**
 * Conversas abertas esperando o fundador, de todas as contas, que podem ter aviso vencido em
 * `agora`. O banco já tira as que ainda não chegaram à hora do próximo aviso sem contar o horário
 * comercial (`base`, abaixo, nunca depois da hora certa) e as esperas depois da resposta do fundador
 * que já passaram do último lembrete; quem chama confere a hora certa (`avisoDaEsperaVencido`). Lê
 * em páginas até o fim: uma espera nova nunca fica de fora por haver muitas antigas.
 */
export async function conversasEsperandoFundador(
  d1: D1Database,
  agora: number,
  tamanhoDaPagina = 100,
): Promise<EsperaNoSuporte[]> {
  const [primeiro, segundo] = LEMBRETES_AO_FUNDADOR_MS
  const c = conversasDeSuporte
  // Hora do próximo aviso antes de empurrar para o horário comercial (`proximoAvisoDaEspera`).
  const base = sql`(case
    when ${c.avisosAoFundadorNaEspera} = 0 or ${c.ultimoAvisoAoFundadorEm} is null then ${c.esperandoFundadorDesde}
    when ${c.ultimoAvisoAoFundadorEm} < ${c.esperandoFundadorDesde} + ${primeiro} then ${c.esperandoFundadorDesde} + ${primeiro}
    when ${c.ultimoAvisoAoFundadorEm} < ${c.esperandoFundadorDesde} + ${segundo} then ${c.esperandoFundadorDesde} + ${segundo}
    else ${c.ultimoAvisoAoFundadorEm} + ${INTERVALO_DOS_LEMBRETES_MS} end)`
  const semMaisLembrete = sql`(${c.avisosAoFundadorNaEspera} > 0 and coalesce(${c.ultimoAvisoAoFundadorEm}, 0) >= ${c.esperandoFundadorDesde} + ${segundo} and ${esperaDepoisDaResposta})`
  const escopo = entreContas(d1, 'suporte: conversas esperando o fundador, de todas as contas')
  const esperas: EsperaNoSuporte[] = []
  let depoisDe: { desde: number; id: string } | null = null
  for (;;) {
    const pagina = await escopo
      .selecionarCampos(
        {
          contaId: c.contaId,
          conversaId: c.id,
          desde: c.esperandoFundadorDesde,
          avisos: c.avisosAoFundadorNaEspera,
          ultimoAviso: c.ultimoAvisoAoFundadorEm,
          depoisDaResposta: esperaDepoisDaResposta,
        },
        c,
        and(
          isNotNull(c.esperandoFundadorDesde),
          aberta,
          sql`${base} <= ${agora}`,
          sql`not ${semMaisLembrete}`,
          depoisDe
            ? or(
                gt(c.esperandoFundadorDesde, depoisDe.desde),
                and(eq(c.esperandoFundadorDesde, depoisDe.desde), gt(c.id, depoisDe.id)),
              )
            : undefined,
        ),
      )
      .orderBy(asc(c.esperandoFundadorDesde), asc(c.id))
      .limit(tamanhoDaPagina)
    for (const l of pagina) {
      if (l.desde === null) continue
      esperas.push({ ...l, desde: l.desde, depoisDaResposta: Boolean(l.depoisDaResposta) })
    }
    const ultima = pagina.at(-1)
    if (pagina.length < tamanhoDaPagina || !ultima || ultima.desde === null) break
    depoisDe = { desde: ultima.desde, id: ultima.conversaId }
  }
  return esperas
}

/**
 * Conversas com o atendente de IA (sem o fundador no comando) paradas desde `antesDe` e mexidas
 * pela última vez antes disso, com a última mensagem depois de `depoisDe`: candidatas a mensagem do
 * cliente sem resposta (evento `suporte.responder` perdido). As paradas desde `casoAntesDe` vêm
 * mesmo mexidas há pouco (recolocadas na fila): a rotina abre o caso delas sem esperar. Quem chama
 * confere o autor da última mensagem.
 */
export async function conversasParadasComOAtendente(
  d1: D1Database,
  dados: { antesDe: number; depoisDe: number; casoAntesDe: number },
  limite = 50,
): Promise<{ contaId: IdConta; conversaId: string; ultimaMensagemEm: number }[]> {
  return await entreContas(d1, 'suporte: mensagens do cliente sem resposta, de todas as contas')
    .selecionarCampos(
      {
        contaId: conversasDeSuporte.contaId,
        conversaId: conversasDeSuporte.id,
        ultimaMensagemEm: conversasDeSuporte.ultimaMensagemEm,
      },
      conversasDeSuporte,
      and(
        eq(conversasDeSuporte.estado, 'com_atendente'),
        isNull(conversasDeSuporte.fundadorNoControleDesde),
        lt(conversasDeSuporte.ultimaMensagemEm, dados.antesDe),
        gte(conversasDeSuporte.ultimaMensagemEm, dados.depoisDe),
        or(
          lt(conversasDeSuporte.atualizadoEm, dados.antesDe),
          lt(conversasDeSuporte.ultimaMensagemEm, dados.casoAntesDe),
        ),
      ),
    )
    .orderBy(asc(conversasDeSuporte.ultimaMensagemEm))
    .limit(limite)
}
