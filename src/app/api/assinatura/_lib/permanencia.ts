// Janela de cancelamento com a perda concreta e a oferta de permanência (decisão do fundador,
// 25/11/2026; regras em `shared/assinatura/permanencia.ts`). A elegibilidade e o valor saem sempre
// do servidor: o navegador só diz que a pessoa aceitou.
import { z } from 'zod'
import {
  DIAS_UTEIS_PARA_DEVOLVER,
  apagarDadosEm,
  diasDasParcelasComDesconto,
  podeReceberOfertaDePermanencia,
  somarUmMes,
  valorDoDescontoDePermanencia,
} from '@shared/assinatura'
import type { Instante } from '@shared/contratos/tempo'
import { repositorioDeAssinaturas, type Assinatura } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import type { DevolucaoDePix } from '@shared/db/repos/devolucoes/devolucoes'
import { repositorioDeMotivos } from '@shared/db/repos/motivos/motivos'
import {
  numerosDaPerda,
  repositorioDePermanencia,
  type NumerosDaPerda,
  type PermanenciaDaConta,
} from '@shared/db/repos/permanencia/permanencia'
import { mascarar } from '@shared/sentry/opcoes'
import { erro, lerCorpo } from '../../onboarding/_lib/http'
import type { DependenciasDaAssinatura } from './tratadores'

/** A oferta de 30% como a janela mostra. */
export interface OfertaDePermanenciaNaTela {
  meio: 'cartao' | 'pix_automatico'
  precoCentavos: number
  descontoCentavos: number
  precoComDescontoCentavos: number
  /** Dias das mensalidades com desconto. */
  parcelas: Instante[]
  /** Primeira mensalidade de novo pelo preço da assinatura. */
  voltaAoPrecoEm: Instante
  /** Pix: prazo da devolução de cada desconto, em dias úteis. */
  diasUteisParaDevolver: number
}

export interface JanelaDeCancelamento {
  perda: NumerosDaPerda
  /** Até quando tudo continua funcionando (fim do período pago). */
  funcionaAte: Instante | null
  /** Dia em que os dados são apagados, se a pessoa cancelar agora. */
  apagarEm: Instante
  /** A oferta de 30%, só para quem pode recebê-la. */
  oferta: OfertaDePermanenciaNaTela | null
}

/** A conta pode receber a oferta agora? Devolve a assinatura gravada quando pode. */
async function assinaturaComOferta(deps: DependenciasDaAssinatura): Promise<Assinatura | null> {
  const repo = repositorioDeAssinaturas(deps.d1, deps.contaId)
  const [resumo, assinatura, jaTeveOferta] = await Promise.all([
    repo.resumo(deps.agora),
    repo.obter(),
    repositorioDePermanencia(deps.d1, deps.contaId).jaTeveOferta(),
  ])
  if (resumo.situacao === 'isenta' || !resumo.assinatura || !assinatura) return null
  // O anual não tem a oferta de 30% (seção 17): nem na janela, nem no aceite.
  if (assinatura.ciclo === 'anual') return null
  const pode = podeReceberOfertaDePermanencia({
    papel: 'cliente',
    assinatura: resumo.assinatura,
    emGarantia: resumo.garantia?.vigente === true,
    emTrial: resumo.trial?.vigente === true,
    jaTeveOferta,
  })
  return pode && resumo.assinatura.periodoAte !== null ? assinatura : null
}

function ofertaNaTela(a: Assinatura): OfertaDePermanenciaNaTela | null {
  if (a.periodoAte === null || (a.meio !== 'cartao' && a.meio !== 'pix_automatico')) return null
  const desconto = valorDoDescontoDePermanencia(a.precoCentavos)
  const parcelas = diasDasParcelasComDesconto(a.periodoAte)
  return {
    meio: a.meio,
    precoCentavos: a.precoCentavos,
    descontoCentavos: desconto,
    precoComDescontoCentavos: a.precoCentavos - desconto,
    parcelas,
    voltaAoPrecoEm: somarUmMes(parcelas[parcelas.length - 1]),
    diasUteisParaDevolver: DIAS_UTEIS_PARA_DEVOLVER,
  }
}

/** O que a janela de cancelamento mostra: números da conta, datas e a oferta (se houver). */
export async function lerJanelaDeCancelamento(
  deps: DependenciasDaAssinatura,
): Promise<JanelaDeCancelamento> {
  const repo = repositorioDeAssinaturas(deps.d1, deps.contaId)
  const [perda, resumo, comOferta] = await Promise.all([
    numerosDaPerda(deps.d1, deps.contaId),
    repo.resumo(deps.agora),
    assinaturaComOferta(deps),
  ])
  const periodoAte = resumo.assinatura?.periodoAte ?? null
  return {
    perda,
    funcionaAte: periodoAte !== null && periodoAte > deps.agora ? periodoAte : null,
    apagarEm: apagarDadosEm(periodoAte, deps.agora),
    oferta: comOferta ? ofertaNaTela(comOferta) : null,
  }
}

const esquemaDaPermanencia = z.object({
  aceitar: z.literal(true, { error: 'Confirme que quer o desconto.' }),
  comentario: z.string().optional().catch(undefined),
})

/**
 * POST /api/assinatura/permanencia: a pessoa ia cancelar por preço e aceitou os 30%. Não cancela
 * nada. Grava a oferta e as 2 parcelas, o motivo (origem `permanencia`) e avisa o fundador.
 * Repetir devolve a mesma oferta.
 */
export async function aceitarPermanencia(
  requisicao: Request,
  deps: DependenciasDaAssinatura,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaPermanencia)
  if (!corpo.ok) return corpo.resposta
  const permanencia = repositorioDePermanencia(deps.d1, deps.contaId)
  const assinatura = await assinaturaComOferta(deps)
  if (!assinatura || assinatura.periodoAte === null) {
    const gravada = await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()
    if (gravada?.ciclo === 'anual') {
      return erro(409, 'Esta oferta não está disponível para a sua conta.')
    }
    const atual = await permanencia.obter()
    if (atual?.oferta.aceitaEm != null) return Response.json({ ok: true, repetida: true })
    return erro(409, 'Esta oferta não está disponível para a sua conta.')
  }
  const resultado = await permanencia.aceitar({
    assinaturaId: assinatura.id,
    meio: assinatura.meio,
    precoBaseCentavos: assinatura.precoCentavos,
    periodoAte: assinatura.periodoAte,
    agora: deps.agora,
  })
  if (resultado.resultado === 'ja_usada') {
    return erro(409, 'Esta oferta não está disponível para a sua conta.')
  }
  // 30% também nas 2 próximas cobranças de cada vendedor adicional pago e ativo no aceite (seção 16).
  // Idempotente: o aceite repetido não grava de novo.
  const adicionaisAtivos = (await repositorioDeAdicionais(deps.d1, deps.contaId).listar()).filter(
    (a) =>
      a.origem === 'paga' &&
      a.canceladoEm === null &&
      a.periodoAte !== null &&
      (a.estado === 'ativo' || a.estado === 'em_tentativa'),
  )
  await permanencia.aceitarNosAdicionais(adicionaisAtivos, deps.agora)
  if (resultado.resultado === 'aceita') {
    try {
      await repositorioDeMotivos(deps.d1, deps.contaId).registrar({
        origem: 'permanencia',
        motivo: 'preco',
        comentario: corpo.dados.comentario,
        agora: deps.agora,
      })
    } catch (falha) {
      console.error('permanência: motivo não gravado', {
        erro: mascarar(falha instanceof Error ? falha.message : String(falha)),
      })
    }
  }
  return Response.json({ ok: true, repetida: resultado.resultado === 'repetida' })
}

/**
 * Cancelamento depois de ver a oferta: ela fica gasta (não aparece de novo, nem se a pessoa voltar
 * a assinar). Melhor-esforço: falhar aqui não barra o cancelamento.
 */
export async function gastarOfertaNoCancelamento(
  deps: DependenciasDaAssinatura,
  assinatura: Pick<Assinatura, 'id' | 'precoCentavos' | 'ciclo'> | null,
): Promise<void> {
  // O anual nunca viu a oferta: cancelar não a gasta (quem voltar no mensal ainda pode recebê-la).
  if (!assinatura || assinatura.ciclo === 'anual') return
  try {
    await repositorioDePermanencia(deps.d1, deps.contaId).recusar({
      assinaturaId: assinatura.id,
      precoBaseCentavos: assinatura.precoCentavos,
      agora: deps.agora,
    })
  } catch (falha) {
    console.error('cancelamento: oferta de permanência não marcada', {
      erro: mascarar(falha instanceof Error ? falha.message : String(falha)),
    })
  }
}

/** O desconto de permanência em curso, para a seção Assinatura da conta. */
export interface DescontoDePermanenciaNaTela {
  meio: 'cartao' | 'pix_automatico'
  descontoCentavos: number
  precoComDescontoCentavos: number
  /** Mensalidades com desconto que ainda não foram cobradas. */
  restantes: number
  /** Pix: descontos de parcelas já pagas que o fundador ainda vai devolver. */
  aDevolver: number
  /** Pix: descontos já devolvidos. */
  devolvidos: number
  diasUteisParaDevolver: number
}

/**
 * `devolucoes`: a fila única das devoluções de Pix da conta, onde mora a pendência da parcela do
 * Pix (origem `desconto_de_permanencia`, `referencia` no id da parcela).
 */
export function descontoNaTela(
  permanencia: PermanenciaDaConta | null,
  meio: Assinatura['meio'] | null,
  devolucoes: Pick<DevolucaoDePix, 'origem' | 'referencia' | 'estado'>[],
): DescontoDePermanenciaNaTela | null {
  if (!permanencia || permanencia.oferta.aceitaEm === null) return null
  if (meio !== 'cartao' && meio !== 'pix_automatico') return null
  const parcelas = new Set(permanencia.descontos.map((d) => d.id))
  const daPermanencia = devolucoes.filter(
    (d) => d.origem === 'desconto_de_permanencia' && parcelas.has(d.referencia),
  )
  const contar = (estado: string) => daPermanencia.filter((d) => d.estado === estado).length
  const restantes = permanencia.descontos.filter((d) => d.estado === 'prevista').length
  const aDevolver = contar('a_devolver')
  if (restantes === 0 && aDevolver === 0) return null
  const desconto = permanencia.descontos[0]?.valorCentavos ?? 0
  return {
    meio,
    descontoCentavos: desconto,
    precoComDescontoCentavos: permanencia.oferta.precoBaseCentavos - desconto,
    restantes,
    aDevolver,
    devolvidos: contar('devolvida'),
    diasUteisParaDevolver: DIAS_UTEIS_PARA_DEVOLVER,
  }
}
