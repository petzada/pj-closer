// O que o motor de campanhas faz nas conversas, sobre o repositório de conversas
// (`shared/db/repos/conversas`). A ordem de todo envio é a do README de lá: abrir a conversa, gravar
// a mensagem pendente ANTES de chamar o provedor e confirmar DEPOIS, com o identificador devolvido.
// É isso que faz o eco do WhatsApp ser reconhecido como eco, e não como mensagem digitada à mão
// (que calaria o bot). Nenhuma escrita direta na tabela: tudo passa pelo repositório.
import type { D1Database } from '@cloudflare/workers-types'
import type { MensagemDoHistorico } from '../../../shared/contratos/agente'
import type { IdConta } from '../../../shared/contratos/conta'
import type { IdVendedor } from '../../../shared/contratos/vendedor'
import {
  repositorioDeConversas,
  type Conversa,
  type Mensagem,
} from '../../../shared/db/repos/conversas/conversas'
import type { Lead } from '../../../shared/db/repos/leads/leads'

export function conversasDaCampanha(d1: D1Database, contaId: IdConta, vendedorId?: IdVendedor) {
  // Com o vendedor, a conversa aberta pela campanha nasce dele (e a abordagem marca o lead como dele).
  const repo = repositorioDeConversas(d1, contaId, vendedorId)

  return {
    /**
     * A conta já tem conversa com o lead (em qualquer estágio)? Uma conversa por empresa por conta:
     * quem já tem não é abordado de novo, nem por outra campanha.
     */
    jaTemConversa(lead: Lead): Promise<boolean> {
      return repo.jaTemConversa(lead.telefone)
    },

    /** Abre (ou devolve) a conversa do lead, antes da abordagem. Idempotente. */
    abrir(lead: Lead, campanhaId: string, agora: number): Promise<Conversa> {
      return repo.abrirConversaDoBot(
        { leadId: lead.id, campanhaId, telefone: lead.telefone, nomeDoContato: lead.nome },
        agora,
      )
    },

    obter(conversaId: string): Promise<Conversa | null> {
      return repo.obter(conversaId)
    },

    /** Grava a mensagem pendente, antes de chamar o provedor. Devolve o identificador dela. */
    async prepararEnvio(conversaId: string, texto: string, agora: number): Promise<string> {
      const { mensagem } = await repo.prepararEnvio(
        conversaId,
        { autor: 'bot', texto, iniciadaPeloBot: true },
        agora,
      )
      return mensagem.id
    },

    /**
     * O provedor aceitou: confirma a mensagem (a conversa passa a "abordado" e o lead fica marcado
     * como abordado). Na retomada, soma uma em `conversas.retomadas`.
     */
    async confirmarEnvio(
      envio: {
        mensagemId: string
        conversaId: string
        idProvedor: string | null
        retomada: boolean
      },
      agora: number,
    ): Promise<void> {
      await repo.confirmarEnvio(envio.mensagemId, envio.idProvedor, agora)
      if (envio.retomada) await repo.registrarRetomada(envio.conversaId, agora)
    },

    /** A mensagem como está agora (o eco pode tê-la confirmado enquanto o provedor demorava). */
    mensagem(mensagemId: string): Promise<Mensagem | null> {
      return repo.obterMensagem(mensagemId)
    },

    /** Envio sem confirmação até o prazo: a mensagem pendente daquele texto fica como falha. */
    falharSemConfirmacao(conversaId: string, texto: string, erro: string): Promise<void> {
      return repo.falharSemConfirmacao(conversaId, texto, erro)
    },

    /** O envio falhou em definitivo: a mensagem fica registrada como falha. */
    falhaDoEnvio(mensagemId: string, erro: string): Promise<void> {
      return repo.registrarFalhaDoEnvio(mensagemId, erro)
    },

    /** A mensagem não saiu e o item volta para a fila: apaga a pendente, para não sobrar rastro. */
    descartarPendente(mensagemId: string): Promise<void> {
      return repo.descartarPendente(mensagemId)
    },

    /**
     * Encerra por falta de resposta depois da retomada. Não faz nada se a conversa já foi
     * encerrada ou se o lead respondeu nesse meio-tempo.
     */
    encerrarSemResposta(conversaId: string, agora: number): Promise<boolean> {
      return repo.encerrarSemResposta(conversaId, agora)
    },

    /** O histórico da conversa como o agente o vê (enviadas e recebidas, em ordem). */
    historico(conversaId: string): Promise<MensagemDoHistorico[]> {
      return repo.historico(conversaId)
    },

    /** Encerra por falta de resposta depois do acompanhamento enviado em `enviadoEm`. */
    encerrarAposAcompanhamento(
      conversaId: string,
      enviadoEm: number,
      agora: number,
    ): Promise<boolean> {
      return repo.encerrarAposAcompanhamento(conversaId, enviadoEm, agora)
    },
  }
}

export type ConversasDaCampanha = ReturnType<typeof conversasDaCampanha>
