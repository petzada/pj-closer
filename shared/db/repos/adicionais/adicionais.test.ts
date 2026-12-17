import { describe, expect, it } from 'vitest'
import { br } from '../../../regras/testes/apoio'
import { idVendedor, PRECO_DO_ADICIONAL_CENTAVOS } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { adicionais, contas, pagamentosDeAdicionais, vendedores } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAdicionais } from './adicionais'
import { criarAdicional } from './testes/apoio'

testarIsolamento('adicionais', {
  async semear(d1, contaA) {
    const escopo = daConta(d1, contaA)
    const vendedorId = idVendedor(`${contaA}-adicional`)
    const adicionalId = crypto.randomUUID()
    await escopo.lote([
      escopo.inserir(vendedores, {
        id: vendedorId,
        papel: 'adicional',
        nome: 'Marketing',
        criadoEm: 1,
        atualizadoEm: 1,
      }),
      escopo.inserir(adicionais, {
        id: adicionalId,
        vendedorId,
        origem: 'paga',
        estado: 'ativo',
        meio: 'cartao',
        provedor: 'abacatepay',
        precoCentavos: PRECO_DO_ADICIONAL_CENTAVOS,
        criadoEm: 1,
        atualizadoEm: 1,
      }),
      escopo.inserir(pagamentosDeAdicionais, {
        id: crypto.randomUUID(),
        adicionalId,
        provedor: 'abacatepay',
        meio: 'cartao',
        idNoProvedor: `cobranca-${adicionalId}`,
        valorCentavos: PRECO_DO_ADICIONAL_CENTAVOS,
        estado: 'pago',
        criadoEm: 1,
        atualizadoEm: 1,
      }),
    ])
    return { adicionalId, vendedorId }
  },
  tentativas: {
    'ler a vaga de A': (d1, contaB, { adicionalId }) =>
      repositorioDeAdicionais(d1, contaB).obter(adicionalId),
    'ler a vaga pelo vendedor de A': (d1, contaB, { vendedorId }) =>
      repositorioDeAdicionais(d1, contaB).doVendedor(vendedorId),
    'listar as vagas de A': (d1, contaB) => repositorioDeAdicionais(d1, contaB).listar(),
    'contar as vagas de A no teto': (d1, contaB) =>
      repositorioDeAdicionais(d1, contaB).ocupandoVaga(),
    'contar as vagas de A em vigor no mês': (d1, contaB) =>
      repositorioDeAdicionais(d1, contaB).emVigorNoMes(Date.now()),
    'ler os pagamentos de A': (d1, contaB, { adicionalId }) =>
      repositorioDeAdicionais(d1, contaB).pagamentos(adicionalId),
  },
})

describe('adicionais em vigor no mês', () => {
  const NOV = br('2026-11-10T10:00')
  const DEZ = br('2026-12-10T10:00')
  const JAN = br('2027-01-10T10:00')

  it('a paga conta nos meses que o período pago alcança, mesmo depois de vencer', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'vigor')
    const repo = repositorioDeAdicionais(d1, conta)
    expect(await repo.emVigorNoMes(NOV)).toBe(0)
    await criarAdicional(d1, conta, {
      criadoEm: br('2026-11-20T10:00'),
      pagoEm: br('2026-11-20T10:00'),
      periodoAte: br('2026-12-20T10:00'),
      estado: 'vencido',
    })
    // Pendente que nunca pagou não conta.
    await criarAdicional(d1, conta, { criadoEm: NOV, estado: 'encerrado' })
    expect(await repo.emVigorNoMes(br('2026-11-01T00:00'))).toBe(1)
    expect(await repo.emVigorNoMes(DEZ)).toBe(1)
    expect(await repo.emVigorNoMes(JAN)).toBe(0)
  })

  it('a liberada conta até o fim do mês em que foi encerrada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'vigor')
    await criarAdicional(d1, conta, {
      origem: 'liberada',
      criadoEm: br('2026-10-05T10:00'),
      estado: 'encerrado',
      encerradoEm: br('2026-11-15T10:00'),
    })
    // Conta em trial (dado pelo fundador) até janeiro: a vaga liberada vale.
    await daConta(d1, conta).atualizar(contas, { trialAte: JAN })
    const repo = repositorioDeAdicionais(d1, conta)
    expect(await repo.emVigorNoMes(NOV)).toBe(1)
    expect(await repo.emVigorNoMes(DEZ)).toBe(0)
  })

  it('a liberada não soma na conta de trial vencido', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'vigor')
    await criarAdicional(d1, conta, { origem: 'liberada', criadoEm: br('2026-10-05T10:00') })
    await daConta(d1, conta).atualizar(contas, { trialAte: br('2026-11-01T00:00') })
    const repo = repositorioDeAdicionais(d1, conta)
    expect(await repo.emVigorNoMes(br('2026-10-20T10:00'))).toBe(1)
    expect(await repo.emVigorNoMes(NOV)).toBe(0)
  })
})
