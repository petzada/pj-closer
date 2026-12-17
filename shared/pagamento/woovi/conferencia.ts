// Conferência das parcelas pagas de uma recorrência do Pix Automático direto na Woovi, para quando o
// aviso (webhook) não chega: a Woovi tenta entregar por uns 42 minutos e desiste, e não há como
// pedir que reenvie. Quem chama: a rotina do motor (`motor/src/avisos/conferencia-do-pix.ts`) e o
// início do Pix, antes de cancelar uma recorrência já autorizada que perdeu o vínculo
// (`iniciar.ts`, `troca.ts`).
//
// A parcela paga que ainda não está registrada como paga é aplicada pelo mesmo caminho do aviso
// (`aplicarParcelaPaga`, em `processar.ts`): idempotente pela parcela, então conferir duas vezes,
// ou conferir e depois receber o aviso atrasado, nunca estende o período duas vezes.
import { and, eq, inArray } from 'drizzle-orm'
import type { IdConta } from '../../contratos/conta'
import { daConta } from '../../db/dono'
import { pagamentos } from '../../db/esquema'
import { repositorioDeCobrancaDosAdicionais } from '../../db/repos/adicionais/cobranca'
import { avisarFundador } from '../../db/repos/fundador/avisos'
import { aplicarParcelaPagaDoAdicional, type DonoDoAdicional } from './adicional'
import type { Parcela } from './cliente'
import { exigirWoovi, type DependenciasDoPix } from './dependencias'
import { aplicarParcelaPaga, parcelaPaga } from './processar'

export interface ResultadoDaConferenciaDoPix {
  /** Parcelas pagas que não estavam registradas e foram aplicadas agora. */
  aplicadas: number
  /** Parcelas pagas que não puderam ser aplicadas (motivo no log; pedem o fundador). */
  ignoradas: number
}

/** A data agendada da parcela, para aplicar as pagas da mais antiga para a mais nova. */
function dataDaParcela(parcela: Parcela): number {
  const data = parcela.dataDaCobranca ? Date.parse(parcela.dataDaCobranca) : Number.NaN
  return Number.isNaN(data) ? Number.MAX_SAFE_INTEGER : data
}

/**
 * Lista as parcelas da recorrência na Woovi e aplica as pagas que a conta ainda não tem como pagas.
 * Lança `ErroDaWoovi` se a Woovi não responder (quem chama decide se tenta depois).
 */
export async function conferirParcelasDaRecorrencia(
  deps: DependenciasDoPix,
  contaId: IdConta,
  idRecorrencia: string,
  agora: number,
): Promise<ResultadoDaConferenciaDoPix> {
  const woovi = exigirWoovi(deps)
  const resultado: ResultadoDaConferenciaDoPix = { aplicadas: 0, ignoradas: 0 }
  const pagas = (await woovi.listarParcelas(idRecorrencia)).filter(
    (p) => parcelaPaga(p) && (p.idDaRecorrencia === null || p.idDaRecorrencia === idRecorrencia),
  )
  if (pagas.length === 0) return resultado

  const registradas = new Set(
    (
      await daConta(deps.d1, contaId).selecionarCampos(
        { idNoProvedor: pagamentos.idNoProvedor },
        pagamentos,
        and(
          eq(pagamentos.provedor, 'woovi'),
          inArray(
            pagamentos.idNoProvedor,
            pagas.map((p) => p.id),
          ),
          inArray(pagamentos.estado, ['pago', 'reembolsado']),
        ),
      )
    ).map((linha) => linha.idNoProvedor),
  )
  const novas = pagas
    .filter((p) => !registradas.has(p.id))
    .sort((a, b) => dataDaParcela(a) - dataDaParcela(b))
  for (const parcela of novas) {
    const desfecho = await aplicarParcelaPaga(deps, woovi, parcela, idRecorrencia, agora)
    if (desfecho.ok) {
      resultado.aplicadas += 1
      console.warn('parcela do Pix paga sem aviso aplicada pela conferência', { contaId })
    } else {
      resultado.ignoradas += 1
      console.error('conferência do Pix pede ação do fundador', {
        contaId,
        motivo: desfecho.motivo,
      })
      // Débito em dobro da migração da faixa: já gravado e com aviso próprio ao fundador.
      const [gravada] = await daConta(deps.d1, contaId).selecionarCampos(
        { tipo: pagamentos.tipo },
        pagamentos,
        and(eq(pagamentos.provedor, 'woovi'), eq(pagamentos.idNoProvedor, parcela.id)),
      )
      if (gravada?.tipo === 'debito_em_dobro') continue
      // Pelo aviso da Woovi sobra um registro ignorado; aqui não sobra nada, e a parcela já ficou
      // gravada como paga (não volta numa próxima rodada). Sem dado de quem paga no texto.
      await avisarFundador(
        deps.d1,
        {
          chave: `pix-conferencia:${parcela.id}`,
          texto: [
            '⚠️ Pix pago e não aplicado',
            'A conferência achou na Woovi uma parcela paga que não ativou nem renovou a assinatura.',
            `Conta: ${contaId}`,
            `Motivo: ${desfecho.motivo.slice(0, 200)}`,
            'Confira no painel da Woovi e na conta: ativar à mão ou devolver o Pix.',
          ].join('\n'),
        },
        agora,
      )
    }
  }
  return resultado
}

/**
 * A mesma conferência para a recorrência de um vendedor adicional (compra pelo Pix esperando o
 * aviso da primeira parcela, ou a tela de espera da autorização). Só confere a autorizada.
 * Idempotente pela parcela; lança `ErroDaWoovi` se a Woovi não responder.
 */
export async function conferirParcelasDoAdicional(
  deps: DependenciasDoPix,
  dono: DonoDoAdicional,
  idRecorrencia: string,
  agora: number,
): Promise<ResultadoDaConferenciaDoPix> {
  const woovi = exigirWoovi(deps)
  const resultado: ResultadoDaConferenciaDoPix = { aplicadas: 0, ignoradas: 0 }
  const recorrencia = await woovi.obterRecorrencia(idRecorrencia)
  if (recorrencia?.autorizacao !== 'APPROVED') return resultado
  const pagas = (await woovi.listarParcelas(idRecorrencia))
    .filter(
      (p) => parcelaPaga(p) && (p.idDaRecorrencia === null || p.idDaRecorrencia === idRecorrencia),
    )
    .sort((a, b) => dataDaParcela(a) - dataDaParcela(b))
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, dono.contaId)
  for (const parcela of pagas) {
    const ja = await repo.pagamentoNoProvedor('woovi', parcela.id)
    if (ja && (ja.estado === 'pago' || ja.estado === 'reembolsado')) continue
    const desfecho = await aplicarParcelaPagaDoAdicional(deps, dono, parcela, idRecorrencia, agora)
    if (desfecho.ok) resultado.aplicadas += 1
    else resultado.ignoradas += 1
  }
  return resultado
}
