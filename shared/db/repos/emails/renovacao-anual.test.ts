import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, MINUTO_MS } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import { assinaturas } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioDeEmails } from './emails'
import {
  ANTECEDENCIA_DO_AVISO_DE_RENOVACAO_MS,
  chaveDoAvisoDeRenovacao,
  enfileirarAvisosDeRenovacaoAnual,
} from './renovacao-anual'

const RENOVA = Date.UTC(2027, 11, 14, 15)

async function contaComAssinatura(dados: {
  ciclo?: 'mensal' | 'anual'
  canceladaEm?: number | null
  proximaCobrancaEm?: number
}) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'renovacao')
  const assinaturaId = crypto.randomUUID()
  const renova = dados.proximaCobrancaEm ?? RENOVA
  await daConta(d1, contaId).inserir(assinaturas, {
    id: assinaturaId,
    estado: 'ativa',
    meio: 'cartao',
    provedor: 'abacatepay',
    ciclo: dados.ciclo ?? 'anual',
    precoCentavos: dados.ciclo === 'mensal' ? 9_700 : 34_200,
    iniciadaEm: renova - 365 * DIA_MS,
    periodoAte: renova,
    proximaCobrancaEm: dados.canceladaEm ? null : renova,
    canceladaEm: dados.canceladaEm ?? null,
    criadoEm: 1,
    atualizadoEm: 1,
  })
  return { d1, contaId, assinaturaId }
}

const avisos = async (contaId: IdConta) =>
  (await repositorioDeEmails(bancoDeTeste(), contaId).listar()).filter(
    (e) => e.tipo === 'renovacao_anual',
  )

describe('e-mail da renovação anual', () => {
  it('sai 7 dias antes da renovação (não antes), uma vez só, com a data e o valor gravado', async () => {
    const { d1, contaId, assinaturaId } = await contaComAssinatura({})
    const seteDiasAntes = RENOVA - ANTECEDENCIA_DO_AVISO_DE_RENOVACAO_MS

    await enfileirarAvisosDeRenovacaoAnual(d1, seteDiasAntes - MINUTO_MS)
    expect(await avisos(contaId)).toHaveLength(0)

    // O gatilho de um minuto passa do horário: "não antes de", nunca por igualdade.
    await enfileirarAvisosDeRenovacaoAnual(d1, seteDiasAntes + 4_000)
    await enfileirarAvisosDeRenovacaoAnual(d1, seteDiasAntes + MINUTO_MS)
    const lista = await avisos(contaId)
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({
      chave: chaveDoAvisoDeRenovacao(assinaturaId, RENOVA),
      dados: { assinaturaId, renovacaoEm: RENOVA, valorCentavos: 34_200 },
    })
  })

  it('com a descida do Completo marcada, manda o valor e o plano da renovação (Essencial de tabela, R$ 383,20)', async () => {
    const { d1, contaId } = await contaComAssinatura({})
    await daConta(d1, contaId).atualizar(assinaturas, {
      plano: 'crescimento',
      precoCentavos: 77_600,
      descidaDoPlanoEm: RENOVA,
    })
    await enfileirarAvisosDeRenovacaoAnual(d1, RENOVA - DIA_MS)
    // Sem preço de antes da subida, a descida cai no Essencial anual de tabela (seção 21).
    expect((await avisos(contaId))[0]?.dados).toMatchObject({
      valorCentavos: 38_320,
      plano: 'inicial',
    })

    // Sem descida, o Completo renova pelo preço dele.
    const completo = await contaComAssinatura({})
    await daConta(completo.d1, completo.contaId).atualizar(assinaturas, {
      plano: 'crescimento',
      precoCentavos: 77_600,
    })
    await enfileirarAvisosDeRenovacaoAnual(completo.d1, RENOVA - DIA_MS)
    expect((await avisos(completo.contaId))[0]?.dados).toMatchObject({
      valorCentavos: 77_600,
      plano: 'crescimento',
    })
  })

  it('não sai para a assinatura cancelada nem para a mensal', async () => {
    const cancelada = await contaComAssinatura({ canceladaEm: RENOVA - 30 * DIA_MS })
    const mensal = await contaComAssinatura({ ciclo: 'mensal' })
    await enfileirarAvisosDeRenovacaoAnual(bancoDeTeste(), RENOVA - DIA_MS)
    expect(await avisos(cancelada.contaId)).toHaveLength(0)
    expect(await avisos(mensal.contaId)).toHaveLength(0)
  })

  it('sai de novo no período seguinte (e quando a renovação é adiada)', async () => {
    const { d1, contaId, assinaturaId } = await contaComAssinatura({})
    await enfileirarAvisosDeRenovacaoAnual(d1, RENOVA - DIA_MS)
    expect(await avisos(contaId)).toHaveLength(1)

    // Renovou (ou o mês grátis da indicação adiou): a próxima cobrança muda de data.
    const seguinte = RENOVA + 30 * DIA_MS
    await daConta(d1, contaId).atualizar(assinaturas, {
      periodoAte: seguinte,
      proximaCobrancaEm: seguinte,
    })
    await enfileirarAvisosDeRenovacaoAnual(d1, RENOVA + DIA_MS)
    expect(await avisos(contaId)).toHaveLength(1)
    await enfileirarAvisosDeRenovacaoAnual(d1, seguinte - 6 * DIA_MS)
    const lista = await avisos(contaId)
    expect(lista.map((e) => e.chave)).toEqual([
      chaveDoAvisoDeRenovacao(assinaturaId, RENOVA),
      chaveDoAvisoDeRenovacao(assinaturaId, seguinte),
    ])
  })
})
