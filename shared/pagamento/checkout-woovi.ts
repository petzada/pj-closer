// A cobrança no Pix do checkout da fase A pela Woovi (Pix Automático, como a assinatura herdada):
// a primeira parcela é paga na própria autorização e as seguintes a Woovi cobra sozinha, todo mês.
//
// O identificador (`correlationID`) leva o pagamento do checkout num formato próprio, que o
// tratamento herdado dos avisos (`contaDoIdentificador`, `adicionalDoIdentificador`) não lê como
// assinatura nem como vendedor adicional.
import { VALIDADE_DA_RESERVA_MS } from '../assinatura/plano'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { CobrancaNoPix } from './checkout'
import type { ClienteWoovi, Pagador } from './woovi/cliente'
import { diaDaCobrancaNaWoovi } from './woovi/dependencias'
import { recorrenciaViva } from './woovi/encerrar'

const PREFIXO = 'pjc-checkout-'

/** `correlationID` da recorrência de um pagamento do checkout. */
export function identificadorDoCheckout(pagamentoId: string): string {
  return `${PREFIXO}${pagamentoId}`
}

/** O pagamento do checkout no identificador, ou `null` se a recorrência não é do checkout. */
export function pagamentoDoIdentificador(identificador: string | null): string | null {
  if (!identificador?.startsWith(PREFIXO)) return null
  return identificador.slice(PREFIXO.length) || null
}

/** A Woovi devolveu a recorrência sem o copia e cola: nada para a pessoa autorizar. */
export class PixSemCopiaECola extends Error {
  constructor() {
    super('A Woovi não devolveu o Pix para autorizar; tente de novo.')
    this.name = 'PixSemCopiaECola'
  }
}

export interface DependenciasDoPixDoCheckout {
  woovi: ClienteWoovi
  /** Quem paga: a empresa da conta (cobrança no CNPJ, RF52). Nunca vem da tela. */
  pagadorDaConta: (contaId: IdConta) => Promise<Pagador>
  agora: () => Instante
}

export function cobrancaNoPixDaWoovi(deps: DependenciasDoPixDoCheckout): CobrancaNoPix {
  return {
    async abrir({ contaId, identificador, valorCentavos, descricao }) {
      const instante = deps.agora()
      const recorrencia = await deps.woovi.criarRecorrencia({
        valorCentavos,
        identificador: identificadorDoCheckout(identificador),
        comentario: descricao,
        diaDaCobranca: diaDaCobrancaNaWoovi(instante),
        pagador: await deps.pagadorDaConta(contaId),
      })
      if (!recorrencia.copiaECola) throw new PixSemCopiaECola()
      return {
        idNoProvedor: recorrencia.id,
        copiaECola: recorrencia.copiaECola,
        expiraEm: instante + VALIDADE_DA_RESERVA_MS,
      }
    },
    async consultar(idNoProvedor) {
      const recorrencia = await deps.woovi.obterRecorrencia(idNoProvedor)
      return {
        vivo: recorrencia !== null && recorrenciaViva(recorrencia),
        autorizado: recorrencia?.autorizacao === 'APPROVED',
      }
    },
    async cancelar(idNoProvedor) {
      // Diferente de `encerrarRecorrenciaAntiga`: qualquer recusa lança, também a de um mandato só
      // criado. Só volta sem erro quando a Woovi mostra que ele não está mais vivo.
      const antes = await deps.woovi.obterRecorrencia(idNoProvedor)
      if (!antes || !recorrenciaViva(antes)) return
      try {
        await deps.woovi.cancelarRecorrencia(antes.id)
      } catch (erro) {
        const depois = await deps.woovi.obterRecorrencia(antes.id)
        if (!depois || !recorrenciaViva(depois)) return
        throw erro
      }
      const depois = await deps.woovi.obterRecorrencia(antes.id)
      if (depois && recorrenciaViva(depois)) {
        throw new Error('A Woovi aceitou o cancelamento, mas o mandato segue vivo.')
      }
    },
  }
}
