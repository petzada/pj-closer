import { beforeEach, describe, expect, it } from 'vitest'
import { CUSTO_DA_CONEXAO_CENTAVOS } from '../../../custo/precos'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import {
  assinaturas,
  conexoes,
  contas,
  conversas,
  eventosDeSaude,
  leads,
  pagamentos,
} from '../../esquema'
import { apagarContasDeTeste, bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioDeUso } from '../uso/uso'
import {
  cambioEmUso,
  compararGrupos,
  gravarCambio,
  movimentoPorFonte,
  renovouNoSegundoMes,
} from './grupos'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

// Estas consultas somam todas as contas do banco. O projeto `workers` reaproveita o processo entre
// arquivos, e conta deixada por outro arquivo (ou por um teste anterior deste) entrava na soma: o
// teste falhava de vez em quando, no CI e fora dele. Cada teste começa sem conta nenhuma.
beforeEach(() => apagarContasDeTeste())

/** Meio-dia de Brasília do dia (mês de 1 a 12). */
const dia = (ano: number, mes: number, d: number) => Date.UTC(ano, mes - 1, d, 15, 0, 0)
const AGORA = dia(2027, 1, 10)
const MES = 30 * DIA_MS

interface Pago {
  estado: 'pago' | 'reembolsado'
  valor: number
  em: number
  /** Anual (seção 17): cobre 12 meses, em `parcelas` vezes. */
  anual?: { parcelas: 1 | 2 | 3 }
}

async function conta(
  apelido: string,
  assinatura: {
    estado: 'pendente' | 'ativa' | 'encerrada'
    preco: number
    canceladaEm?: number
    meio?: 'cartao' | 'isenta'
    ciclo?: 'mensal' | 'anual'
  },
  pagos: Pago[],
  extra: { teste?: boolean } = {},
): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, apelido)
  const escopo = daConta(d1, contaId)
  if (extra.teste) await escopo.atualizar(contas, { teste: true })
  const assinaturaId = crypto.randomUUID()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: assinatura.estado,
    meio: assinatura.meio ?? 'cartao',
    ciclo: assinatura.ciclo ?? 'mensal',
    precoCentavos: assinatura.preco,
    iniciadaEm: pagos[0]?.em ?? null,
    canceladaEm: assinatura.canceladaEm ?? null,
    criadoEm: 1,
    atualizadoEm: 1,
  })
  for (const p of pagos) {
    await escopo.inserir(pagamentos, {
      id: crypto.randomUUID(),
      assinaturaId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: crypto.randomUUID(),
      valorCentavos: p.valor,
      ciclo: p.anual ? 'anual' : 'mensal',
      parcelas: p.anual?.parcelas ?? 1,
      estado: p.estado,
      periodoDe: p.em,
      periodoAte: p.em + (p.anual ? 12 * MES : MES),
      pagoEm: p.em,
      reembolsadoEm: p.estado === 'reembolsado' ? p.em + DIA_MS : null,
      criadoEm: p.em,
      atualizadoEm: p.em,
    })
  }
  return contaId
}

describe('grupos de preço no painel', () => {
  it('soma os assinantes, com renovação, saídas e custo por cliente', async () => {
    const d1 = bancoDeTeste()
    await gravarCambio(d1, 5, AGORA)

    // R$ 58,80, renovou e segue ativa, com uso em janeiro e conexão.
    const renovou = await conta('bf-renovou', { estado: 'ativa', preco: 5_880 }, [
      { estado: 'pago', valor: 5_880, em: dia(2026, 11, 25) },
      { estado: 'pago', valor: 5_880, em: dia(2026, 12, 25) },
    ])
    await repositorioDeUso(d1, renovou).somar(
      { item: 'maps_text_search', chamadas: 40, quantidade: 100 },
      dia(2027, 1, 5),
    )
    // Uso de outro mês não entra.
    await repositorioDeUso(d1, renovou).somar(
      { item: 'maps_text_search', quantidade: 999 },
      dia(2026, 12, 5),
    )
    await daConta(d1, renovou).inserir(conexoes, {
      vendedorId: vendedorPrincipalDa(renovou),
      id: crypto.randomUUID(),
      instancia: `inst-${renovou}`,
      criadoEm: dia(2026, 11, 25),
      atualizadoEm: dia(2026, 11, 25),
    })
    // R$ 44,10: não renovou e cancelou.
    await conta('bf-saiu', { estado: 'encerrada', preco: 4_410, canceladaEm: dia(2026, 12, 1) }, [
      { estado: 'pago', valor: 4_410, em: dia(2026, 11, 26) },
    ])
    // Preço cheio, assinou em janeiro: ainda não chegou à segunda cobrança.
    await conta('cheio', { estado: 'ativa', preco: 9_700 }, [
      { estado: 'pago', valor: 9_700, em: dia(2027, 1, 1) },
    ])
    // Fundador, reembolsado no primeiro mês.
    await conta('fundador-reembolso', { estado: 'encerrada', preco: 9_700 }, [
      { estado: 'reembolsado', valor: 9_700, em: dia(2026, 11, 20) },
    ])
    // Fora: conta de teste, quem nunca pagou e a isenta.
    await conta(
      'teste',
      { estado: 'ativa', preco: 5_880 },
      [{ estado: 'pago', valor: 5_880, em: dia(2026, 11, 25) }],
      { teste: true },
    )
    await conta('so-reservou', { estado: 'pendente', preco: 5_880 }, [])
    await conta('isenta', { estado: 'ativa', preco: 9_700, meio: 'isenta' }, [])
    // Não pagante com uso de IA em janeiro (onboarding): só no custo total do mês.
    const semPagar = await criarContaDeTeste(d1, 'sem-pagar')
    await repositorioDeUso(d1, semPagar).somar(
      { item: 'ia_haiku', chamadas: 1, tokensEntrada: 1_000_000 },
      dia(2027, 1, 3),
    )

    const r = await compararGrupos(d1, AGORA, '2027-01')
    expect(r.cambio).toMatchObject({ valor: 5, padrao: false })
    expect(r.total).toEqual({ pagantes: 2, mrrCentavos: 5_880 + 9_700 })
    expect(r.cortado).toBe(false)

    const custoDoRenovou = 1_750 + CUSTO_DA_CONEXAO_CENTAVOS // 100 chamadas × US$ 0,035 × R$ 5
    const custoMedio = Math.round(custoDoRenovou / 2)
    const receitaMedia = Math.round((5_880 + 9_700) / 2)
    expect(r.assinantes).toEqual({
      assinaram: 4,
      pagantes: 2,
      mrrCentavos: 5_880 + 9_700,
      renovacao: { chegaram: 3, renovaram: 1, taxa: 1 / 3 },
      cancelamentos: 1,
      reembolsos: 1,
      reembolsadoCentavos: 9_700,
      mes: {
        clientes: 2,
        custoMedioCentavos: custoMedio,
        receitaMediaCentavos: receitaMedia,
        margemCentavos: receitaMedia - custoMedio,
      },
    })
    expect(r.custoDoMes).toMatchObject({
      totalCentavos: custoDoRenovou + 50,
      contas: 2,
      deQuemNaoPagouCentavos: 50,
    })
    expect(r.custoDoMes.porRubrica.conexao).toBe(CUSTO_DA_CONEXAO_CENTAVOS)
  })

  it('cancelada no período pago sai do MRR e a receita do mês é o valor pago de fato', async () => {
    const d1 = bancoDeTeste()
    // O banco é o mesmo do teste anterior: compara antes e depois.
    const antes = await compararGrupos(d1, AGORA, '2027-01')
    // Fundador que cancelou em janeiro: o cancelamento gravou R$ 147, mas pagou R$ 97 e segue
    // ativa até o fim do período.
    await conta(
      'fundador-cancelou',
      { estado: 'ativa', preco: 9_700, canceladaEm: dia(2027, 1, 5) },
      [{ estado: 'pago', valor: 9_700, em: dia(2027, 1, 2) }],
    )
    // Outra que cancelou, paga a R$ 58,80.
    await conta('bf-cancelou', { estado: 'ativa', preco: 9_700, canceladaEm: dia(2027, 1, 6) }, [
      { estado: 'pago', valor: 5_880, em: dia(2027, 1, 3) },
    ])
    await conta('fundador-fica', { estado: 'ativa', preco: 9_700 }, [
      { estado: 'pago', valor: 9_700, em: dia(2027, 1, 4) },
    ])

    const r = await compararGrupos(d1, AGORA, '2027-01')
    expect(r.total).toEqual({
      pagantes: antes.total.pagantes + 1,
      mrrCentavos: antes.total.mrrCentavos + 9_700,
    })
    const mudou = () => {
      const [a, d] = [antes.assinantes, r.assinantes]
      return {
        assinaram: d.assinaram - a.assinaram,
        pagantes: d.pagantes - a.pagantes,
        mrrCentavos: d.mrrCentavos - a.mrrCentavos,
        cancelamentos: d.cancelamentos - a.cancelamentos,
        clientes: d.mes.clientes - a.mes.clientes,
        receita:
          (d.mes.receitaMediaCentavos ?? 0) * d.mes.clientes -
          (a.mes.receitaMediaCentavos ?? 0) * a.mes.clientes,
      }
    }
    // Receita somada pelo valor pago (R$ 97 + R$ 58,80 + R$ 97), não pelos R$ 147 gravados.
    expect(mudou()).toEqual({
      assinaram: 3,
      pagantes: 1,
      mrrCentavos: 9_700,
      cancelamentos: 2,
      clientes: 3,
      // A média é arredondada ao centavo: a soma reconstruída pode sobrar alguns centavos.
      receita: expect.closeTo(19_400 + 5_880, -1),
    })
  })

  it('anual: entra no MRR e na receita do mês pelo preço do ano dividido por 12', async () => {
    const d1 = bancoDeTeste()
    // Anual em 3x: pagou R$ 351,25 (com o acréscimo), mas vale R$ 28,50 por mês.
    await conta('anual-3x', { estado: 'ativa', preco: 34_200, ciclo: 'anual' }, [
      { estado: 'pago', valor: 35_125, em: dia(2027, 1, 2), anual: { parcelas: 3 } },
    ])
    await conta('mensal', { estado: 'ativa', preco: 9_700 }, [
      { estado: 'pago', valor: 9_700, em: dia(2027, 1, 3) },
    ])

    const r = await compararGrupos(d1, AGORA, '2027-01')
    expect(r.total).toEqual({ pagantes: 2, mrrCentavos: 9_700 + 2_850 })
    expect(r.assinantes).toMatchObject({
      pagantes: 2,
      mrrCentavos: 9_700 + 2_850,
      mes: { clientes: 2, receitaMediaCentavos: (9_700 + 2_850) / 2 },
    })
  })

  it('renovar é o segundo pagamento confirmado, só depois da data da segunda cobrança', () => {
    const p = (estado: 'pago' | 'reembolsado', em: number) => ({
      contaId: 'x',
      estado,
      ciclo: 'mensal' as const,
      valorCentavos: 1,
      periodoDe: em,
      periodoAte: em + MES,
      pagoEm: em,
      criadoEm: em,
    })
    expect(renovouNoSegundoMes([], AGORA)).toBeNull()
    expect(renovouNoSegundoMes([p('pago', AGORA - 10 * DIA_MS)], AGORA)).toBeNull()
    expect(renovouNoSegundoMes([p('pago', AGORA - 40 * DIA_MS)], AGORA)).toBe(false)
    expect(
      renovouNoSegundoMes(
        [p('pago', AGORA - 40 * DIA_MS), p('reembolsado', AGORA - 9 * DIA_MS)],
        AGORA,
      ),
    ).toBe(false)
    expect(
      renovouNoSegundoMes([p('pago', AGORA - 9 * DIA_MS), p('pago', AGORA - 40 * DIA_MS)], AGORA),
    ).toBe(true)
  })

  it('câmbio: o padrão sem registro, e só grava dentro da faixa', async () => {
    const d1 = bancoDeTeste()
    expect(await gravarCambio(d1, 500, AGORA)).toBe(false)
    expect(await gravarCambio(d1, 5.25, AGORA)).toBe(true)
    expect(await cambioEmUso(d1)).toEqual({ valor: 5.25, padrao: false })
  })
})

describe('resposta e recusa por fonte do lead', () => {
  type Tipo = 'abordagem' | 'resposta' | 'recusa'

  /** Um lead da fonte dada, com a conversa e os eventos de saúde (cada um num instante). */
  async function leadComEventos(
    contaId: IdConta,
    origem: 'google' | 'receita',
    eventos: Partial<Record<Tipo, number>>,
    { abordagemSemConversa = false } = {},
  ) {
    const escopo = daConta(bancoDeTeste(), contaId)
    const leadId = crypto.randomUUID()
    const conversaId = crypto.randomUUID()
    const telefone = `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    await escopo.inserir(leads, {
      id: leadId,
      lugarId: origem === 'receita' ? `receita:${leadId}` : `google:${leadId}`,
      nome: 'Empresa',
      telefone,
      origem,
      criadoEm: 1,
    })
    await escopo.inserir(conversas, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: conversaId,
      leadId,
      telefone,
      criadoEm: 1,
      atualizadoEm: 1,
    })
    for (const [tipo, em] of Object.entries(eventos) as [Tipo, number][]) {
      await escopo.inserir(eventosDeSaude, {
        vendedorId: vendedorPrincipalDa(escopo.contaId),
        id: `${tipo}:${conversaId}`,
        conversaId: tipo === 'abordagem' && abordagemSemConversa ? null : conversaId,
        tipo,
        detalhe: tipo === 'abordagem' ? { leadId } : null,
        criadoEm: em,
      })
    }
  }

  it('separa abordagens, respostas e recusas do mês pela fonte, sem contas de teste', async () => {
    const d1 = bancoDeTeste()
    const cliente = await criarContaDeTeste(d1, 'fonte-cliente')
    const deTeste = await criarContaDeTeste(d1, 'fonte-teste')
    await daConta(d1, deTeste).atualizar(contas, { teste: true })
    const noMes = AGORA - 2 * DIA_MS
    const mesPassado = dia(2026, 12, 20)

    // Google: 4 abordagens, 2 respostas, 1 recusa no mês.
    await leadComEventos(cliente, 'google', { abordagem: noMes, resposta: noMes })
    await leadComEventos(cliente, 'google', { abordagem: noMes, resposta: noMes, recusa: noMes })
    await leadComEventos(cliente, 'google', { abordagem: noMes })
    // A abordagem sem conversa acha o lead pelo `leadId` do detalhe.
    await leadComEventos(cliente, 'google', { abordagem: noMes }, { abordagemSemConversa: true })
    // Receita: 2 abordagens, 1 resposta (que é recusa) no mês.
    await leadComEventos(cliente, 'receita', { abordagem: noMes, resposta: noMes, recusa: noMes })
    await leadComEventos(cliente, 'receita', { abordagem: noMes })
    // Fora: o mês anterior e a conta de teste.
    await leadComEventos(cliente, 'receita', { abordagem: mesPassado, recusa: mesPassado })
    await leadComEventos(deTeste, 'receita', { abordagem: noMes, recusa: noMes })

    const porFonte = await movimentoPorFonte(d1, '2027-01')
    expect(porFonte.google).toEqual({
      abordagens: 4,
      respostas: 2,
      recusas: 1,
      taxaDeResposta: 0.5,
      taxaDeRecusa: 0.25,
    })
    expect(porFonte.receita).toEqual({
      abordagens: 2,
      respostas: 1,
      recusas: 1,
      taxaDeResposta: 0.5,
      taxaDeRecusa: 0.5,
    })
    expect((await movimentoPorFonte(d1, '2026-12')).receita).toMatchObject({
      abordagens: 1,
      recusas: 1,
      taxaDeRecusa: 1,
    })
  })

  it('sem abordagem no mês, as taxas ficam vazias', async () => {
    const porFonte = await movimentoPorFonte(bancoDeTeste(), '2026-11')
    expect(porFonte.receita).toEqual({
      abordagens: 0,
      respostas: 0,
      recusas: 0,
      taxaDeResposta: null,
      taxaDeRecusa: null,
    })
  })
})
