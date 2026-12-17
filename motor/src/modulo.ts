// Contrato dos módulos do motor. Cada módulo mora em `motor/src/<nome>/` e exporta `modulo` em
// `index.ts`. Quem liga cada módulo às rotas, às rotinas e aos eventos é `motor/src/registro.ts`.
import type { ExecutionContext } from '@cloudflare/workers-types'
import type { EventoDoMotor, NomeDoModulo, ProvedorDeAviso } from '../../shared/contratos/eventos'
import type { Instante } from '../../shared/contratos/tempo'
import type { Ambiente } from './ambiente'

export interface ContextoDoMotor {
  ambiente: Ambiente
  execucao: ExecutionContext
  /** Horário real em que o motor começou a tratar o pedido, a rotina ou o evento. */
  agora: Instante
}

export interface ModuloDoMotor {
  readonly nome: NomeDoModulo

  /**
   * Rotina periódica. A frequência de cada módulo está em `ROTINAS` (registro). O gatilho dispara
   * perto do segundo 56 de cada minuto: compare horários agendados com `contexto.agora` usando
   * "não antes de" (`agendado <= agora`), nunca igualdade. Erro lançado aqui é registrado e não
   * impede as rotinas dos outros módulos.
   */
  rotina?(contexto: ContextoDoMotor): Promise<void>

  /**
   * Evento da fila de avisos destinado a este módulo (ver `EVENTOS` no registro). Se lançar erro, a
   * mensagem volta para a fila e é entregue de novo: o tratamento precisa aguentar repetição. Um
   * evento com mais de um módulo interessado volta inteiro quando qualquer um deles falha, e então
   * este módulo trata de novo o que já tinha tratado.
   */
  evento?(evento: EventoDoMotor, contexto: ContextoDoMotor): Promise<void>

  /**
   * Aviso (webhook) de um provedor, já com o segredo do caminho conferido. Deve responder rápido:
   * gravar o aviso com o identificador único, publicar na fila e devolver 2xx.
   */
  aviso?(
    provedor: ProvedorDeAviso,
    requisicao: Request,
    contexto: ContextoDoMotor,
  ): Promise<Response>
}
