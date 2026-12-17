// Expurgo da conta com pedido de exclusão (tema 11 das melhorias do feedback) e o que todo
// apagamento passou a fazer: registros de cobrança, marca de teste grátis, rastros globais,
// domínios próprios no provedor e a auditoria. As regras antigas (cancelamento) estão em
// `manutencao.test.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import { PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS } from '../../../shared/contratos/exclusao'
import { DIA_MS } from '../../../shared/contratos/tempo'
import { daConta, global } from '../../../shared/db/dono'
import {
  acoesAdministrativas,
  adicionais,
  bloqueios,
  contas,
  marcasDeTesteGratis,
  registrosDeCobranca,
  usuarios,
} from '../../../shared/db/esquema'
import {
  contaTemMarcaDeTesteGratis,
  repositorioDeExclusao,
} from '../../../shared/db/repos/exclusao/exclusao'
import { adicionalDeTeste, assinaturaDeTeste } from '../../../shared/db/repos/exclusao/testes/apoio'
import {
  bancoDeTeste,
  criarContaDeTeste,
  retratoDaConta,
} from '../../../shared/db/testes/isolamento'
import { br } from '../../../shared/regras/testes/apoio'
import { apagarContasCanceladas } from './expurgo'
import { criarOrcamento } from './orcamento'

const T0 = br('2026-12-08T10:00')
const semLimite = () => criarOrcamento({ tempoMs: 60_000, lotes: 10_000 })

const existe = async (d1: D1Database, contaId: IdConta) =>
  (await global(d1).primeiro(usuarios, eq(usuarios.id, contaId))) !== null

/** O pedido feito com o prazo para desistir já vencido em `T0`. */
async function pedirExclusao(
  d1: D1Database,
  contaId: IdConta,
  agora = T0 - PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS,
) {
  const pedido = await repositorioDeExclusao(d1, contaId).pedir('EXCLUIR', agora)
  expect(pedido.ok).toBe(true)
}

describe('expurgo da conta com pedido de exclusão', () => {
  it('apaga na rodada seguinte ao fim do prazo para desistir, mesmo em trial e isenta; as outras ficam', async () => {
    const d1 = bancoDeTeste()
    const excluida = await criarContaDeTeste(d1, 'excluida')
    // Trial em vigor e isenta: no cancelamento, cada uma dessas seguraria a conta.
    await daConta(d1, excluida).atualizar(contas, { trialAte: T0 + 10 * DIA_MS })
    await assinaturaDeTeste(d1, excluida, T0, { meio: 'isenta', provedor: null }, [])
    await pedirExclusao(d1, excluida)

    // Pedido ainda dentro do prazo para desistir: fica até o prazo vencer.
    const noPrazo = await criarContaDeTeste(d1, 'no-prazo')
    await pedirExclusao(d1, noPrazo, T0 - PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS + 2 * 60_000)

    // Sem marca e fora das regras antigas: trial em vigor, cancelada há pouco, cliente comum.
    const emTrial = await criarContaDeTeste(d1, 'em-trial')
    await daConta(d1, emTrial).atualizar(contas, { trialAte: T0 + 10 * DIA_MS })
    const canceladaHaPouco = await criarContaDeTeste(d1, 'cancelada-ha-pouco')
    await daConta(d1, canceladaHaPouco).atualizar(contas, {
      canceladaEm: T0,
      apagarEm: T0 + 30 * DIA_MS,
    })
    const ativa = await criarContaDeTeste(d1, 'ativa')
    await assinaturaDeTeste(d1, ativa, T0)
    const retratos = await Promise.all(
      [emTrial, canceladaHaPouco, ativa].map((c) => retratoDaConta(d1, c)),
    )

    await apagarContasCanceladas(d1, T0 + 60_000, semLimite())

    expect(await existe(d1, excluida)).toBe(false)
    expect(await existe(d1, noPrazo)).toBe(true)
    const sobrou = Object.values(await retratoDaConta(d1, excluida)).flat()
    expect(sobrou).toEqual([])
    for (const [i, conta] of [emTrial, canceladaHaPouco, ativa].entries()) {
      expect(await existe(d1, conta)).toBe(true)
      expect(await retratoDaConta(d1, conta)).toEqual(retratos[i])
    }
  })

  it('o fundador nunca é apagado, mesmo com a marca gravada por fora', async () => {
    const d1 = bancoDeTeste()
    const fundador = await criarContaDeTeste(d1, 'fundador')
    await daConta(d1, fundador).atualizar(contas, {
      papel: 'fundador',
      exclusaoPedidaEm: T0 - PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS,
    })
    await apagarContasCanceladas(d1, T0 + 60_000, semLimite())
    expect(await existe(d1, fundador)).toBe(true)
  })

  it('espera a rede de segurança encerrar a recorrência do Pix de um adicional cancelado', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'pix-por-encerrar')
    const { adicionalId } = await adicionalDeTeste(d1, conta, T0, {
      meio: 'pix_automatico',
      provedor: 'woovi',
      idNoProvedor: 'recorrencia-1',
      canceladoEm: T0,
    })
    await pedirExclusao(d1, conta)

    await apagarContasCanceladas(d1, T0 + 60_000, semLimite())
    expect(await existe(d1, conta)).toBe(true)

    // A rotina da cobrança encerrou a recorrência na Woovi: a conta sai na rodada seguinte.
    await daConta(d1, conta).atualizar(
      adicionais,
      { recorrenciaEncerrada: 'recorrencia-1' },
      eq(adicionais.id, adicionalId),
    )
    await apagarContasCanceladas(d1, T0 + 2 * 60_000, semLimite())
    expect(await existe(d1, conta)).toBe(false)
  })

  it('encerra na Woovi o Pix Automático pendente da assinatura antes de apagar; sem quem encerre, a conta espera', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'pix-pendente')
    // Pix Automático aberto e ainda não autorizado no banco: não trava o pedido.
    await assinaturaDeTeste(
      d1,
      conta,
      T0,
      {
        estado: 'pendente',
        iniciadaEm: null,
        periodoAte: null,
        meio: 'pix_automatico',
        provedor: 'woovi',
        idNoProvedor: 'recorrencia-assinatura',
      },
      [],
    )
    await pedirExclusao(d1, conta)

    const sem = await apagarContasCanceladas(d1, T0 + 60_000, semLimite())
    expect(sem.pendentes).toBeGreaterThanOrEqual(1)
    expect(await existe(d1, conta)).toBe(true)

    const falhou = await apagarContasCanceladas(
      d1,
      T0 + 2 * 60_000,
      semLimite(),
      undefined,
      async () => {
        throw new Error('Woovi fora do ar')
      },
    )
    expect(falhou.pendentes).toBeGreaterThanOrEqual(1)
    expect(await existe(d1, conta)).toBe(true)

    const encerradas: string[] = []
    await apagarContasCanceladas(d1, T0 + 3 * 60_000, semLimite(), undefined, async (id) => {
      encerradas.push(id)
    })
    expect(encerradas).toEqual(['recorrencia-assinatura'])
    expect(await existe(d1, conta)).toBe(false)
  })

  it('copia a cobrança, grava a marca de teste grátis, limpa os rastros e audita sem dado pessoal', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'completa')
    await daConta(d1, conta).atualizar(contas, { whatsappPessoal: '5511988887777' })
    const { pagamentoIds } = await assinaturaDeTeste(d1, conta, T0, { canceladaEm: T0 }, [
      'pago',
      'reembolsado',
      'falhou',
    ])
    const adicional = await adicionalDeTeste(d1, conta, T0, { canceladoEm: T0 })
    const numero = `5521${String(Date.now()).slice(-9)}`
    await global(d1).inserir(bloqueios, {
      telefone: numero,
      motivo: 'recusa',
      origemConta: conta,
      criadoEm: T0,
    })
    const email = (await global(d1).primeiro(usuarios, eq(usuarios.id, conta)))!.email
    await pedirExclusao(d1, conta)
    const auditoriasAntes = new Set(
      (
        await global(d1).selecionar(
          acoesAdministrativas,
          eq(acoesAdministrativas.tipo, 'excluir_conta'),
        )
      ).map((a) => a.id),
    )

    const resultado = await apagarContasCanceladas(d1, T0 + 60_000, semLimite())
    expect(await existe(d1, conta)).toBe(false)
    expect(resultado.linhas.registros_de_cobranca).toBeGreaterThanOrEqual(3)

    // Os pagos e reembolsados dos dois tipos ficam, sem dono; o que falhou, não.
    const origens = [...pagamentoIds, ...adicional.pagamentoIds]
    const registros = (await global(d1).selecionar(registrosDeCobranca)).filter((r) =>
      origens.includes(r.origemId),
    )
    expect(registros.map((r) => r.origemId).sort()).toEqual(
      [pagamentoIds[0], pagamentoIds[1], adicional.pagamentoIds[0]].sort(),
    )

    // O bloqueio segue valendo, sem a origem.
    expect(await global(d1).primeiro(bloqueios, eq(bloqueios.telefone, numero))).toMatchObject({
      origemConta: null,
    })

    // A marca: uma conta nova com o mesmo e-mail ou WhatsApp não ganha trial sem confirmação.
    const nova = await criarContaDeTeste(d1, 'volta')
    await daConta(d1, nova).atualizar(contas, { whatsappPessoal: '5511988887777' })
    expect(await contaTemMarcaDeTesteGratis(d1, nova, T0 + DIA_MS)).toBe(true)
    const marcas = await global(d1).selecionar(marcasDeTesteGratis)
    expect(JSON.stringify(marcas)).not.toContain(email)

    // Auditoria da exclusão: sem conta, sem telefone, autor `usuario`, só contagens.
    const auditoria = (
      await global(d1).selecionar(
        acoesAdministrativas,
        eq(acoesAdministrativas.tipo, 'excluir_conta'),
      )
    ).filter((a) => !auditoriasAntes.has(a.id))
    expect(auditoria).toHaveLength(1)
    expect(auditoria[0]).toMatchObject({ contaAlvo: null, telefone: null, autor: 'usuario' })
    expect(JSON.stringify(auditoria[0].detalhe)).not.toContain(conta)
    expect(JSON.stringify(auditoria[0].detalhe)).not.toContain(email)
  })

  it('o apagamento por cancelamento também copia a cobrança, mas não grava marca nem auditoria de exclusão', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'cancelamento')
    await daConta(d1, conta).atualizar(contas, {
      canceladaEm: T0,
      apagarEm: T0 + 30 * DIA_MS,
      whatsappPessoal: '5511977776666',
    })
    const { pagamentoIds } = await assinaturaDeTeste(d1, conta, T0, {
      estado: 'encerrada',
      canceladaEm: T0,
    })
    const auditoriasAntes = await global(d1).contar(
      acoesAdministrativas,
      eq(acoesAdministrativas.tipo, 'excluir_conta'),
    )

    await apagarContasCanceladas(d1, T0 + 30 * DIA_MS, semLimite())

    expect(await existe(d1, conta)).toBe(false)
    expect(
      await global(d1).primeiro(
        registrosDeCobranca,
        eq(registrosDeCobranca.origemId, pagamentoIds[0]),
      ),
    ).toMatchObject({ tipo: 'assinatura', estado: 'pago' })
    const nova = await criarContaDeTeste(d1, 'volta-do-cancelamento')
    await daConta(d1, nova).atualizar(contas, { whatsappPessoal: '5511977776666' })
    expect(await contaTemMarcaDeTesteGratis(d1, nova, T0 + 31 * DIA_MS)).toBe(false)
    expect(
      await global(d1).contar(acoesAdministrativas, eq(acoesAdministrativas.tipo, 'excluir_conta')),
    ).toBe(auditoriasAntes)
  })

  it('registros de cobrança e marcas vencidos saem em toda execução', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'vencidos')
    await assinaturaDeTeste(d1, conta, T0, { canceladaEm: T0 })
    await pedirExclusao(d1, conta)
    await apagarContasCanceladas(d1, T0 + 60_000, semLimite())
    expect(await global(d1).contar(registrosDeCobranca)).toBeGreaterThan(0)
    expect(await global(d1).contar(marcasDeTesteGratis)).toBeGreaterThan(0)

    // Passados os 5 anos (e os 12 meses da marca) de tudo o que foi gravado neste arquivo, sai.
    const depois = await apagarContasCanceladas(d1, T0 + 1900 * DIA_MS, semLimite())
    expect(depois.linhas.registros_de_cobranca_vencidos).toBeGreaterThan(0)
    expect(await global(d1).contar(registrosDeCobranca)).toBe(0)
    expect(await global(d1).contar(marcasDeTesteGratis)).toBe(0)
  })
})
