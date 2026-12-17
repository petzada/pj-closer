// Repositório do ensino do vendedor (tema 5 das melhorias do feedback): a lista "Não soube
// responder" (`perguntas_sem_resposta`), os fatos que o lead contou (`conversas.fatos_do_lead`) e a
// leitura do medidor "O que seu vendedor sabe". Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, type SQL } from 'drizzle-orm'
import {
  LIMITE_DA_PERGUNTA_FREQUENTE,
  LIMITE_DA_RESPOSTA_FREQUENTE,
  type EstadoDaPerguntaSemResposta,
  type FatosDoLead,
} from '../../../contratos/agente'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import {
  chaveDaPergunta,
  limparFatosDoLead,
  medidorDoVendedor,
  perguntaParaGravar,
  problemasDoEnsino,
  type MedidorDoVendedor,
} from '../../../agente/ensino'
import { daConta, type Linha } from '../../dono'
import { conversas, perguntasSemResposta } from '../../esquema'
import { repositorioDePerfil } from '../perfil/perfil'

export type PerguntaSemResposta = Linha<typeof perguntasSemResposta>

/** Quantas perguntas a lista devolve de uma vez, no máximo. */
export const LIMITE_DA_LISTA_DE_PERGUNTAS = 100

/** Resultado de "Ensinar a resposta". */
export type ResultadoDoEnsinar =
  | { ok: true; pergunta: string; resposta: string }
  | { ok: false; motivo: 'nao_encontrada' | 'ja_tratada' | 'lista_cheia' | 'pergunta_longa' }
  /** A pergunta que seria gravada tem link, instrução ou promessa: o usuário precisa editá-la. */
  | { ok: false; motivo: 'pergunta_recusada'; problema: string }

export function repositorioDeEnsino(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  const escopo = daConta(d1, contaId)
  const doVendedor = eq(perguntasSemResposta.vendedorId, vendedorId)
  const doVendedorE = (onde: SQL) => and(doVendedor, onde) as SQL
  const obter = (id: string) =>
    escopo.primeiro(perguntasSemResposta, doVendedorE(eq(perguntasSemResposta.id, id)))

  return {
    /** Uma pergunta da lista do vendedor, em qualquer estado (`null`: não existe). */
    obter,

    /**
     * Grava a pergunta que fez o vendedor passar a conversa (`passar_pergunta`). Pergunta igual ou
     * quase igual (mesma `chaveDaPergunta`) já gravada para este vendedor, em qualquer estado, não
     * entra de novo. Aguenta repetição do evento. Devolve se gravou.
     */
    async registrar(
      pedido: { pergunta: string; conversaId: string | null },
      agora: number,
    ): Promise<boolean> {
      const pergunta = perguntaParaGravar(pedido.pergunta)
      const chave = chaveDaPergunta(pergunta)
      if (!chave) return false
      const gravadas = await escopo
        .inserir(perguntasSemResposta, {
          id: crypto.randomUUID(),
          vendedorId,
          conversaId: pedido.conversaId,
          pergunta,
          chave,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      return gravadas.length > 0
    },

    /** As perguntas do vendedor num estado (padrão: `aberta`), da mais nova para a mais antiga. */
    async listar(estado: EstadoDaPerguntaSemResposta = 'aberta'): Promise<PerguntaSemResposta[]> {
      return await escopo
        .selecionar(perguntasSemResposta, doVendedorE(eq(perguntasSemResposta.estado, estado)))
        .orderBy(desc(perguntasSemResposta.criadoEm))
        .limit(LIMITE_DA_LISTA_DE_PERGUNTAS)
    },

    /** Quantas perguntas abertas o vendedor tem (o selo da lista). */
    contarAbertas(): Promise<number> {
      return escopo.contar(
        perguntasSemResposta,
        doVendedorE(eq(perguntasSemResposta.estado, 'aberta')),
      )
    },

    /**
     * "Ensinar a resposta": cria a pergunta frequente (no fim da lista do perfil) e marca a
     * pergunta `ensinada`. `pergunta` troca o texto do lead pelo que o usuário editou; sem ela,
     * vale o do lead, que precisa caber em `LIMITE_DA_PERGUNTA_FREQUENTE`. A pergunta que vai
     * ser gravada (a editada ou a do lead, que entra nas instruções do agente) passa pela mesma
     * conferência do ensino (link, pedido para negar a automação, promessa): recusada, nada muda.
     * A conferência da resposta é de quem chama.
     */
    async ensinar(
      id: string,
      par: { resposta: string; pergunta?: string | null },
      agora: number,
    ): Promise<ResultadoDoEnsinar> {
      const atual = await obter(id)
      if (!atual) return { ok: false, motivo: 'nao_encontrada' }
      if (atual.estado !== 'aberta') return { ok: false, motivo: 'ja_tratada' }
      const pergunta = (par.pergunta?.trim() || atual.pergunta).trim()
      const resposta = par.resposta.trim().slice(0, LIMITE_DA_RESPOSTA_FREQUENTE)
      if (pergunta.length > LIMITE_DA_PERGUNTA_FREQUENTE)
        return { ok: false, motivo: 'pergunta_longa' }
      const problema = problemasDoEnsino({ perguntasFrequentes: [{ pergunta, resposta }] })[
        'perguntasFrequentes.0.pergunta'
      ]
      if (problema) return { ok: false, motivo: 'pergunta_recusada', problema }
      const perfil = repositorioDePerfil(d1, contaId, vendedorId)
      if (!(await perfil.adicionarPerguntaFrequente({ pergunta, resposta }, agora)))
        return { ok: false, motivo: 'lista_cheia' }
      await escopo.atualizar(
        perguntasSemResposta,
        { estado: 'ensinada', atualizadoEm: agora },
        doVendedorE(eq(perguntasSemResposta.id, id)),
      )
      return { ok: true, pergunta, resposta }
    },

    /** "Dispensar": tira a pergunta da lista. Devolve se havia uma aberta com esse id. */
    async dispensar(id: string, agora: number): Promise<boolean> {
      const alteradas = await escopo
        .atualizar(
          perguntasSemResposta,
          { estado: 'dispensada', atualizadoEm: agora },
          doVendedorE(
            and(eq(perguntasSemResposta.id, id), eq(perguntasSemResposta.estado, 'aberta')) as SQL,
          ),
        )
        .returning({ id: perguntasSemResposta.id })
      return alteradas.length > 0
    },

    /** O medidor "O que seu vendedor sabe" (tema 5, item 4), a partir do perfil gravado. */
    async medidor(): Promise<MedidorDoVendedor> {
      return medidorDoVendedor(await repositorioDePerfil(d1, contaId, vendedorId).obter())
    },
  }
}

/**
 * Fatos que o lead contou (`conversas.fatos_do_lead`, tema 5, item 3). Por conversa da conta: o
 * vendedor é o da conversa.
 */
export function repositorioDeFatosDoLead(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const daConversa = (conversaId: string) => eq(conversas.id, conversaId)

  return {
    /** Os fatos gravados, ou `null` sem conversa ou sem fatos. */
    async ler(conversaId: string): Promise<FatosDoLead | null> {
      const [linha] = await escopo
        .selecionarCampos({ fatos: conversas.fatosDoLead }, conversas, daConversa(conversaId))
        .limit(1)
      return linha?.fatos ?? null
    },

    /**
     * Troca os fatos pela lista atualizada que a decisão devolveu (já limpa; limpa de novo aqui).
     * Lista vazia não apaga o que já havia: o modelo pode ter esquecido de repetir.
     */
    async gravar(conversaId: string, fatos: FatosDoLead): Promise<void> {
      const limpos = limparFatosDoLead(fatos)
      if (!limpos?.length) return
      // Sem mexer em `atualizado_em`: os fatos não são movimento da conversa.
      await escopo.atualizar(conversas, { fatosDoLead: limpos }, daConversa(conversaId))
    },
  }
}
