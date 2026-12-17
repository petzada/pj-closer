import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, HORA_MS } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import { assinaturas, contas, conversas, pagamentos } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { ativacaoNoPainel, pagantesNaAtivacao } from './ativacao'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const AGORA = Date.UTC(2026, 11, 20, 15, 0)
const novoId = () => crypto.randomUUID()

/** Conta com assinatura e os pagamentos dados (em ms antes de `AGORA`). */
async function pagante(
  pagos: { ha: number; estado?: 'pago' | 'reembolsado' | 'falhou' }[],
  marca: Partial<{ teste: boolean; papel: 'fundador' }> = {},
): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'ativacao')
  if (Object.keys(marca).length) await daConta(d1, contaId).atualizar(contas, marca)
  const assinaturaId = novoId()
  const escopo = daConta(d1, contaId)
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: 'ativa',
    meio: 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 14_700,
    iniciadaEm: AGORA - 60 * DIA_MS,
    criadoEm: AGORA - 60 * DIA_MS,
    atualizadoEm: AGORA - 60 * DIA_MS,
  })
  for (const pago of pagos) {
    const estado = pago.estado ?? 'pago'
    await escopo.inserir(pagamentos, {
      id: novoId(),
      assinaturaId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: novoId(),
      valorCentavos: 14_700,
      estado,
      periodoDe: AGORA - pago.ha,
      periodoAte: AGORA - pago.ha + 30 * DIA_MS,
      pagoEm: estado === 'falhou' ? null : AGORA - pago.ha,
      criadoEm: AGORA - pago.ha,
      atualizadoEm: AGORA - pago.ha,
    })
  }
  return contaId
}

async function resposta(contaId: IdConta, em: number, origem: 'bot' | 'externa' = 'bot') {
  await daConta(bancoDeTeste(), contaId).inserir(conversas, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: novoId(),
    telefone: `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    origem,
    estagio: origem === 'bot' ? 'respondeu' : null,
    abordadoEm: em - HORA_MS,
    respondeuEm: em,
    criadoEm: em - HORA_MS,
    atualizadoEm: em,
  })
}

describe('ativação no painel', () => {
  it('lê o primeiro pagamento, o fim do período, o segundo pagamento e a primeira resposta depois dele', async () => {
    const d1 = bancoDeTeste()
    const antes = await pagantesNaAtivacao(d1)

    // Ativou (resposta em 2 dias) e renovou.
    const a = await pagante([{ ha: 40 * DIA_MS }, { ha: 10 * DIA_MS }])
    await resposta(a, AGORA - 38 * DIA_MS)
    await resposta(a, AGORA - 20 * DIA_MS)
    // Resposta antes do pagamento (trial) e conversa externa não contam; renovação reembolsada.
    const b = await pagante([{ ha: 40 * DIA_MS }, { ha: 10 * DIA_MS, estado: 'reembolsado' }])
    await resposta(b, AGORA - 41 * DIA_MS)
    await resposta(b, AGORA - 39 * DIA_MS, 'externa')
    // Cobrança que falhou não é pagamento.
    await pagante([{ ha: 40 * DIA_MS }, { ha: 10 * DIA_MS, estado: 'falhou' }])
    // Fora: conta de teste, conta do fundador e quem nunca pagou.
    await pagante([{ ha: 40 * DIA_MS }], { teste: true })
    await pagante([{ ha: 40 * DIA_MS }], { papel: 'fundador' })
    await pagante([{ ha: 40 * DIA_MS, estado: 'falhou' }])

    const depois = await pagantesNaAtivacao(d1)
    expect(depois.length - antes.length).toBe(3)
    const novos = depois.filter((p) => !antes.some((q) => JSON.stringify(q) === JSON.stringify(p)))
    expect(novos).toEqual(
      expect.arrayContaining([
        {
          primeiroPagoEm: AGORA - 40 * DIA_MS,
          fimDoPrimeiroPeriodo: AGORA - 10 * DIA_MS,
          primeiraRespostaEm: AGORA - 38 * DIA_MS,
          segundoPagamento: 'pago',
        },
        {
          primeiroPagoEm: AGORA - 40 * DIA_MS,
          fimDoPrimeiroPeriodo: AGORA - 10 * DIA_MS,
          primeiraRespostaEm: null,
          segundoPagamento: 'reembolsado',
        },
        {
          primeiroPagoEm: AGORA - 40 * DIA_MS,
          fimDoPrimeiroPeriodo: AGORA - 10 * DIA_MS,
          primeiraRespostaEm: null,
          segundoPagamento: null,
        },
      ]),
    )
  })

  it('resume para a tela', async () => {
    const d1 = bancoDeTeste()
    const ativou = await pagante([{ ha: 40 * DIA_MS }, { ha: 10 * DIA_MS }])
    await resposta(ativou, AGORA - 39 * DIA_MS)
    const resumo = await ativacaoNoPainel(d1, AGORA)
    expect(resumo.truncado).toBe(false)
    expect(resumo.pagantes).toBeGreaterThanOrEqual(1)
    expect(resumo.ativados).toBeGreaterThanOrEqual(1)
    expect(resumo.renovacao.ativaram.renovaram).toBeGreaterThanOrEqual(1)
  })
})
