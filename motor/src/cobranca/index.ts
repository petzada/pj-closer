// Módulo `cobranca` do motor (T40): cobrança recorrente no cartão e avisos dos provedores de
// pagamento.
// - `rotina` (de hora em hora): prazos, conciliação, cobranças devidas e conexões a remover
//   (`rotina.ts`).
// - `evento` `cobranca.aviso`: aviso de pagamento já conferido e gravado pela interface
//   (`src/app/api/pagamento/cartao/aviso` e `src/app/api/pagamento/pix/aviso`). O da AbacatePay é
//   processado em `avisos.ts`; o da Woovi, em `shared/pagamento/woovi/processar.ts`. Provedor sem
//   tratador fica gravado como `recebido`, sem processar e sem perder.
import type { D1Database } from '@cloudflare/workers-types'
import type { ProvedorDeAviso } from '../../../shared/contratos/eventos'
import type { Instante } from '../../../shared/contratos/tempo'
import { repositorioDeAvisos, type AvisoRecebido } from '../../../shared/db/repos/avisos/avisos'
import { tratarAvisoDaWoovi } from '../../../shared/pagamento/woovi'
import type { Ambiente } from '../ambiente'
import type { ModuloDoMotor } from '../modulo'
import { processarAvisoDoCartao } from './avisos'
import { rotinaDoCheckout, tratarAvisoDoCheckout, type ContextoDoCheckout } from './checkout'
import { DEPENDENCIAS_PADRAO, type DependenciasDaCobranca } from './dependencias'
import { rotinaDeCobranca } from './rotina'

export { DEPENDENCIAS_PADRAO } from './dependencias'

/** O contexto do checkout da fase A, ou `null` se as portas dele não estão ligadas (#104). */
function contextoDoCheckout(
  deps: DependenciasDaCobranca,
  { d1, ambiente, agora }: { d1: D1Database; ambiente: Ambiente; agora: Instante },
): ContextoDoCheckout | null {
  const portas = deps.checkout?.(ambiente) ?? null
  if (!portas) return null
  return {
    d1,
    portas,
    woovi: deps.woovi(ambiente),
    abacatepay: () => deps.abacatepay(ambiente),
    agora,
  }
}

type TratadorDeAviso = (
  deps: DependenciasDaCobranca,
  contexto: { d1: D1Database; ambiente: Ambiente; agora: Instante },
  aviso: AvisoRecebido,
) => Promise<unknown>

/** Quem processa o aviso de cada provedor de pagamento. */
export const TRATADORES_DE_AVISO: Partial<Record<ProvedorDeAviso, TratadorDeAviso>> = {
  abacatepay: (deps, { d1, ambiente, agora }, aviso) =>
    processarAvisoDoCartao(
      { d1, api: () => deps.abacatepay(ambiente), whatsapp: () => deps.whatsapp(ambiente) },
      aviso,
      agora,
    ),
  // Lança nos erros transitórios (Woovi fora, parcela ainda não paga): a fila entrega de novo.
  woovi: (deps, { d1, ambiente, agora }, aviso) =>
    tratarAvisoDaWoovi(aviso.id, { d1, woovi: deps.woovi(ambiente) }, agora),
}

export function criarModuloDeCobranca(
  deps: DependenciasDaCobranca = DEPENDENCIAS_PADRAO,
): ModuloDoMotor {
  return {
    nome: 'cobranca',

    async rotina({ ambiente, agora }) {
      const resumo = await rotinaDeCobranca(
        {
          d1: ambiente.DB,
          api: () => deps.abacatepay(ambiente),
          whatsapp: () => deps.whatsapp(ambiente),
          semCartao: ambiente.AMBIENTE === 'dev',
          woovi: () => deps.woovi(ambiente),
        },
        agora,
      )
      console.log('rotina de cobrança', { ...resumo, erros: resumo.erros.length })
      // Mandatos do Pix do checkout da fase A que ficaram para trás (não lança por conta).
      const checkout = contextoDoCheckout(deps, { d1: ambiente.DB, ambiente, agora })
      if (checkout) {
        try {
          console.log('mandatos do checkout', await rotinaDoCheckout(checkout))
        } catch (erro) {
          resumo.erros.push(`checkout: ${erro instanceof Error ? erro.message : String(erro)}`)
        }
      }
      if (resumo.erros.length > 0) throw new Error(resumo.erros.join(' | ').slice(0, 1000))
    },

    async evento(evento, { ambiente, agora }) {
      if (evento.tipo !== 'cobranca.aviso') {
        console.error('evento fora do módulo de cobrança', { tipo: evento.tipo })
        return
      }
      const aviso = await repositorioDeAvisos(ambiente.DB).obter(evento.avisoId)
      if (!aviso) return
      const tratar = TRATADORES_DE_AVISO[aviso.provedor]
      if (!tratar) {
        console.error('aviso de pagamento sem tratador', { provedor: aviso.provedor })
        return
      }
      // O aviso de um pagamento do checkout da fase A é tratado antes; o resto segue o herdado.
      const checkout = contextoDoCheckout(deps, { d1: ambiente.DB, ambiente, agora })
      if (checkout && (await tratarAvisoDoCheckout(checkout, aviso))) return
      await tratar(deps, { d1: ambiente.DB, ambiente, agora }, aviso)
    },
  }
}

export const modulo: ModuloDoMotor = criarModuloDeCobranca()
