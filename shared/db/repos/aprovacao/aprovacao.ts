// Fila de aprovação das 20 primeiras conversas de cada agente (RF29). Base da M0.3, completada no
// E5.3: chave fixa por mensagem do lead (repetição), avisos de 15 em 15 minutos, liberação do
// agente e a chave da plataforma que liga a aprovação. Fala com o banco por `daConta`, menos
// `pendentesParaAvisar` (rotina do motor, `entreContas`) e a chave da plataforma (`global`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, countDistinct, eq, inArray, isNull, lte, ne, or } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { daConta, entreContas, global, type Linha } from '../../dono'
import { configuracoes, filaDeAprovacao, vendedores } from '../../esquema'
import { exigirDaConta } from '../referencias/referencias'

export type RespostaEmAprovacao = Linha<typeof filaDeAprovacao>

/** O que o gestor decide: aprovar como está, aprovar editada, ou recusar. */
export type DecisaoDaAprovacao =
  { estado: 'aprovada' } | { estado: 'editada'; textoFinal: string } | { estado: 'recusada' }

/** Quantas conversas aprovadas encerram a aprovação inicial do agente (RF29). */
export const CONVERSAS_DA_APROVACAO_INICIAL = 20

/**
 * Chave em `configuracoes` que liga a aprovação inicial na plataforma (`valor = 'ligado'`). Sem
 * registro, desligada: ligar é decisão do fundador, depois que o teste de fumaça e os testes da
 * campanha liberarem o agente no cenário deles (pendência registrada no PR do E5.3).
 */
export const CHAVE_DA_APROVACAO_INICIAL = 'aprovacao_das_20_primeiras'

/** A aprovação inicial está ligada na plataforma? */
export async function aprovacaoInicialLigada(d1: D1Database): Promise<boolean> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DA_APROVACAO_INICIAL),
  )
  return linha?.valor === 'ligado'
}

/**
 * O pedido de passagem que espera a fala de passagem ser decidida (o motivo e o resumo que vão à
 * pessoa responsável quando a conversa passar).
 */
export interface PedidoDePassagemEmAprovacao {
  motivo: string
  resumo: string
}

/**
 * Id da linha que guarda o pedido de passagem de uma proposta. Até a fila ter coluna própria para
 * ele (pendência serial do E5.3), o pedido fica numa linha irmã, já `expirada`: nunca é pendente,
 * nunca conta como aprovada, nunca é avisada, e sai junto com a conversa.
 */
const idDoPedido = (chave: string) => `pedido:${chave}`

/** Como está a aprovação inicial de um agente (a tela e a decisão do motor). */
export interface SituacaoDaAprovacao {
  /** Cada resposta deste agente espera o gestor agora. */
  ligada: boolean
  /** Conversas com ao menos uma resposta aprovada. */
  aprovadas: number
  /** Quando o gestor liberou o agente antes das 20, ou `null`. */
  liberadaEm: Instante | null
}

export function repositorioDeAprovacao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function conversasAprovadas(vendedorId: IdVendedor): Promise<number> {
    const [linha] = await escopo.selecionarCampos(
      { n: countDistinct(filaDeAprovacao.conversaId) },
      filaDeAprovacao,
      and(
        eq(filaDeAprovacao.vendedorId, vendedorId),
        inArray(filaDeAprovacao.estado, ['aprovada', 'editada']),
      ),
    )
    return linha?.n ?? 0
  }

  return {
    /**
     * Põe a resposta do agente na fila. Uma pendente por conversa (índice único parcial).
     *
     * Com `chave` (o motor passa uma por mensagem do lead), ela é o id: repetir o mesmo pedido
     * devolve a mesma linha, decidida ou não, sem gravar outra; e a pendente de uma mensagem
     * anterior da conversa expira (o lead escreveu de novo, a resposta velha não sai). Sem
     * `chave`, repetir enquanto há uma pendente devolve a que existe.
     */
    async propor(
      vendedorId: IdVendedor,
      conversaId: string,
      textoProposto: string,
      agora: Instante,
      chave?: string,
    ): Promise<RespostaEmAprovacao> {
      await exigirDaConta(escopo, { vendedorId, conversaId })
      if (chave) {
        const existente = await escopo.primeiro(filaDeAprovacao, eq(filaDeAprovacao.id, chave))
        if (existente) return existente
        await escopo.atualizar(
          filaDeAprovacao,
          { estado: 'expirada', atualizadoEm: agora },
          and(
            eq(filaDeAprovacao.conversaId, conversaId),
            eq(filaDeAprovacao.estado, 'pendente'),
            ne(filaDeAprovacao.id, chave),
          ),
        )
      }
      const [linha] = await escopo
        .inserir(filaDeAprovacao, {
          id: chave ?? crypto.randomUUID(),
          vendedorId,
          conversaId,
          textoProposto,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      if (linha) return linha
      const ja =
        (chave && (await escopo.primeiro(filaDeAprovacao, eq(filaDeAprovacao.id, chave)))) ||
        (await escopo.primeiro(
          filaDeAprovacao,
          and(eq(filaDeAprovacao.conversaId, conversaId), eq(filaDeAprovacao.estado, 'pendente')),
        ))
      if (!ja) throw new Error('A resposta não entrou na fila.')
      return ja
    },

    /** Guarda o pedido de passagem da proposta `chave` (repetir não muda o que já está). */
    async guardarPedidoDePassagem(
      vendedorId: IdVendedor,
      conversaId: string,
      chave: string,
      pedido: PedidoDePassagemEmAprovacao,
      agora: Instante,
    ): Promise<void> {
      await exigirDaConta(escopo, { vendedorId, conversaId })
      await escopo
        .inserir(filaDeAprovacao, {
          id: idDoPedido(chave),
          vendedorId,
          conversaId,
          textoProposto: JSON.stringify(pedido),
          estado: 'expirada',
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
    },

    /** O pedido de passagem guardado para a proposta, ou `null`. */
    async pedidoDePassagem(chave: string): Promise<PedidoDePassagemEmAprovacao | null> {
      const linha = await escopo.primeiro(
        filaDeAprovacao,
        eq(filaDeAprovacao.id, idDoPedido(chave)),
      )
      if (!linha) return null
      try {
        const lido = JSON.parse(linha.textoProposto) as Partial<PedidoDePassagemEmAprovacao>
        return typeof lido.motivo === 'string' && typeof lido.resumo === 'string'
          ? { motivo: lido.motivo, resumo: lido.resumo }
          : null
      } catch {
        return null
      }
    },

    /** Alguma destas propostas existe (decidida ou não)? */
    async algumaExiste(ids: string[]): Promise<boolean> {
      if (!ids.length) return false
      return (await escopo.primeiro(filaDeAprovacao, inArray(filaDeAprovacao.id, ids))) !== null
    },

    /**
     * A resposta aprovada não saiu (a conversa mudou antes do envio): deixa de contar como
     * aprovada. `true` só para quem mudou o estado, para o aviso ao gestor sair uma vez só.
     */
    async naoSaiu(id: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          filaDeAprovacao,
          { estado: 'expirada', atualizadoEm: agora },
          and(eq(filaDeAprovacao.id, id), inArray(filaDeAprovacao.estado, ['aprovada', 'editada'])),
        )
        .returning({ id: filaDeAprovacao.id })
      return linhas.length > 0
    },

    async obter(id: string): Promise<RespostaEmAprovacao | null> {
      return escopo.primeiro(filaDeAprovacao, eq(filaDeAprovacao.id, id))
    },

    /** A pendente da conversa, se houver. */
    async pendenteDaConversa(conversaId: string): Promise<RespostaEmAprovacao | null> {
      return escopo.primeiro(
        filaDeAprovacao,
        and(eq(filaDeAprovacao.conversaId, conversaId), eq(filaDeAprovacao.estado, 'pendente')),
      )
    },

    /** Pendentes do agente (ou de todos, sem `vendedorId`), da mais antiga à mais nova. */
    async pendentes(vendedorId?: IdVendedor): Promise<RespostaEmAprovacao[]> {
      return escopo
        .selecionar(
          filaDeAprovacao,
          and(
            vendedorId ? eq(filaDeAprovacao.vendedorId, vendedorId) : undefined,
            eq(filaDeAprovacao.estado, 'pendente'),
          ),
        )
        .orderBy(asc(filaDeAprovacao.criadoEm))
    },

    /**
     * Decide uma pendente. `false` se ela não existe ou já foi decidida. `por`: quem decidiu, ou
     * `null` quando a decisão veio por um WhatsApp que não é de um usuário da conta (o pessoal
     * cadastrado na conta).
     */
    async decidir(
      id: string,
      decisao: DecisaoDaAprovacao,
      por: IdUsuarioDaConta | null,
      agora: Instante,
    ): Promise<boolean> {
      if (por) await exigirDaConta(escopo, { usuarios: [por] })
      const linhas = await escopo
        .atualizar(
          filaDeAprovacao,
          {
            estado: decisao.estado,
            textoFinal: decisao.estado === 'editada' ? decisao.textoFinal : null,
            decididaPor: por,
            decididaEm: agora,
            atualizadoEm: agora,
          },
          and(eq(filaDeAprovacao.id, id), eq(filaDeAprovacao.estado, 'pendente')),
        )
        .returning({ id: filaDeAprovacao.id })
      return linhas.length > 0
    },

    /** A pendente não vale mais (conversa passada, assumida ou encerrada). */
    async expirar(id: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          filaDeAprovacao,
          { estado: 'expirada', atualizadoEm: agora },
          and(eq(filaDeAprovacao.id, id), eq(filaDeAprovacao.estado, 'pendente')),
        )
        .returning({ id: filaDeAprovacao.id })
      return linhas.length > 0
    },

    /**
     * Reserva o próximo aviso ao gestor: só uma entrega da fila (ou uma rodada da rotina) passa,
     * a que acha `avisos` ainda no valor lido. `false`: outra já reservou, ou a pendente foi
     * decidida.
     */
    async reservarAviso(id: string, avisosLidos: number, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          filaDeAprovacao,
          { avisos: avisosLidos + 1, ultimoAvisoEm: agora, atualizadoEm: agora },
          and(
            eq(filaDeAprovacao.id, id),
            eq(filaDeAprovacao.estado, 'pendente'),
            eq(filaDeAprovacao.avisos, avisosLidos),
          ),
        )
        .returning({ id: filaDeAprovacao.id })
      return linhas.length > 0
    },

    /** Desfaz a reserva quando o aviso não saiu (a nova tentativa reserva de novo). */
    async liberarAviso(
      id: string,
      avisosLidos: number,
      ultimoAvisoEmLido: Instante | null,
    ): Promise<void> {
      await escopo.atualizar(
        filaDeAprovacao,
        { avisos: avisosLidos, ultimoAvisoEm: ultimoAvisoEmLido },
        and(eq(filaDeAprovacao.id, id), eq(filaDeAprovacao.avisos, avisosLidos + 1)),
      )
    },

    /** Conversas do agente com ao menos uma resposta aprovada (a conta das 20). */
    conversasAprovadas,

    /**
     * A situação da aprovação inicial do agente: ligada enquanto a plataforma a liga, o gestor não
     * liberou o agente e ainda não há 20 conversas aprovadas.
     */
    async situacao(vendedorId: IdVendedor): Promise<SituacaoDaAprovacao> {
      const agente = await escopo.primeiro(vendedores, eq(vendedores.id, vendedorId))
      const aprovadas = await conversasAprovadas(vendedorId)
      const liberadaEm = agente?.aprovacaoLiberadaEm ?? null
      const ligada =
        Boolean(agente) &&
        liberadaEm === null &&
        aprovadas < CONVERSAS_DA_APROVACAO_INICIAL &&
        (await aprovacaoInicialLigada(d1))
      return { ligada, aprovadas, liberadaEm }
    },

    /**
     * O gestor libera o agente antes das 20 (RF29): as próximas respostas saem sem aprovação. As
     * pendentes continuam esperando a decisão. Repetir não muda a data. `false`: o agente não é
     * da conta.
     */
    async liberar(vendedorId: IdVendedor, agora: Instante): Promise<boolean> {
      const agente = await escopo.primeiro(vendedores, eq(vendedores.id, vendedorId))
      if (!agente) return false
      await escopo.atualizar(
        vendedores,
        { aprovacaoLiberadaEm: agora, atualizadoEm: agora },
        and(eq(vendedores.id, vendedorId), isNull(vendedores.aprovacaoLiberadaEm)),
      )
      return true
    },
  }
}

/** Intervalo entre os avisos de uma pendente (RF29). */
export const INTERVALO_DOS_AVISOS_MS = 15 * 60 * 1000
/** Pendente que ficou sem o primeiro aviso (o evento se perdeu) é avisada pela rotina depois disto. */
export const ESPERA_DO_PRIMEIRO_AVISO_MS = 2 * 60 * 1000

/**
 * Pendentes de todas as contas que pedem aviso agora: a que nunca foi avisada depois de
 * `ESPERA_DO_PRIMEIRO_AVISO_MS`, e a avisada há `INTERVALO_DOS_AVISOS_MS` ou mais. Da mais antiga à
 * mais nova, no máximo `limite`. Só a rotina do motor chama.
 */
export async function pendentesParaAvisar(
  d1: D1Database,
  agora: Instante,
  limite: number,
): Promise<RespostaEmAprovacao[]> {
  return entreContas(d1, 'avisos de 15 em 15 minutos da aprovação inicial (rotina do motor)')
    .selecionar(
      filaDeAprovacao,
      and(
        eq(filaDeAprovacao.estado, 'pendente'),
        or(
          and(
            eq(filaDeAprovacao.avisos, 0),
            lte(filaDeAprovacao.criadoEm, agora - ESPERA_DO_PRIMEIRO_AVISO_MS),
          ),
          lte(filaDeAprovacao.ultimoAvisoEm, agora - INTERVALO_DOS_AVISOS_MS),
        ),
      ),
    )
    .orderBy(asc(filaDeAprovacao.criadoEm))
    .limit(limite)
}
