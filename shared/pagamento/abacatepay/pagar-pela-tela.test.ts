// Pagar pela tela o adicional que não está em dia (prancha 07): tentar de novo agora a cobrança
// recusada no cartão e reativar o vencido até o dia 7. D1 em memória e AbacatePay simulada.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../assinatura'
import { podeResponderPelaPlataforma } from '../../vendedores/vigencia'
import { DIA_MS, HORA_MS } from '../../contratos/tempo'
import type { IdConta } from '../../contratos/conta'
import {
  aplicarPrazosDosAdicionais,
  repositorioDeCobrancaDosAdicionais,
} from '../../db/repos/adicionais/cobranca'
import { repositorioDeAdicionais } from '../../db/repos/adicionais/adicionais'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { vendedoresParaEncerrar } from '../../db/repos/vendedores/encerramento'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import { daConta } from '../../db/dono'
import { vendedores } from '../../db/esquema'
import {
  CAMPO_DA_CHAVE,
  assinarNoCartao,
  cobrarRenovacaoDoAdicional,
  comprarAdicionalNoCartao,
  pagarAdicionalNoCartao,
} from '.'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from './testes/simulada'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }
type Banco = ReturnType<typeof bancoDeTeste>

let base = Date.UTC(2034, 0, 1)
function instante(): number {
  base += 120 * DIA_MS
  return base
}

const usuarioDe = (contaId: IdConta) => ({ nome: 'Pessoa', email: `${contaId}@teste.invalid` })

/** Assinatura e um adicional pagos no cartão salvo. */
async function contaComAdicional(d1: Banco, api: AbacatePaySimulada) {
  const agora = instante()
  const contaId = await criarContaDeTeste(d1, 'pgt')
  const adesao = await assinarNoCartao(
    { d1, api, plano: FOLGADO },
    {
      contaId,
      usuario: usuarioDe(contaId),
      token: TOKEN_DE_TESTE,
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
      consentimento: true,
      agora,
    },
  )
  expect(adesao.resultado).toBe('pago')
  const compra = await comprarAdicionalNoCartao(
    { d1, api },
    {
      contaId,
      usuario: usuarioDe(contaId),
      cartao: 'salvo',
      consentimento: true,
      agora: agora + HORA_MS,
    },
  )
  if (compra.resultado !== 'pago') throw new Error(compra.resultado)
  const adicional = (await repositorioDeAdicionais(d1, contaId).obter(compra.adicionalId))!
  return { contaId, adicionalId: compra.adicionalId, adicional, agora }
}

/** A assinatura renova antes do adicional e segue em dia por mais um mês. */
async function renovarAssinatura(d1: Banco, contaId: IdConta, pagoEm: number) {
  const assinaturas = repositorioDeAssinaturas(d1, contaId)
  const assinatura = (await assinaturas.obter())!
  await assinaturas.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor: `renovou-${crypto.randomUUID()}`,
    valorCentavos: assinatura.precoCentavos,
    pagoEm,
    agora: pagoEm,
  })
}

function pagar(
  d1: Banco,
  api: AbacatePaySimulada,
  contaId: IdConta,
  adicionalId: string,
  agora: number,
  cartao: Parameters<typeof pagarAdicionalNoCartao>[1]['cartao'] = 'salvo',
) {
  return pagarAdicionalNoCartao(
    { d1, api },
    { contaId, adicionalId, usuario: usuarioDe(contaId), cartao, consentimento: true, agora },
  )
}

function cobrancasDoAdicional(api: AbacatePaySimulada, adicionalId: string) {
  return [...api.cobrancas.values()].filter((c) =>
    String(c.metadata?.[CAMPO_DA_CHAVE] ?? '').startsWith(`adicional:${adicionalId}:`),
  )
}

/** Renovação recusada: o adicional fica em nova tentativa. */
async function emTentativa(d1: Banco, api: AbacatePaySimulada) {
  const c = await contaComAdicional(d1, api)
  const renova = c.adicional.periodoAte!
  await renovarAssinatura(d1, c.contaId, renova - HORA_MS)
  api.proximas.push({ tipo: 'recusar' })
  await cobrarRenovacaoDoAdicional({ d1, api }, c, renova)
  const recusado = (await repositorioDeAdicionais(d1, c.contaId).obter(c.adicionalId))!
  expect(recusado).toMatchObject({ estado: 'em_tentativa', meio: 'cartao' })
  expect(recusado.proximaCobrancaEm).toBe(recusado.novaTentativaEm)
  return { ...c, renova, recusado }
}

/** Renovação que nunca aconteceu: o adicional vence (a assinatura segue em dia). */
async function vencido(d1: Banco, api: AbacatePaySimulada, assinaturaEmDia = true) {
  const c = await contaComAdicional(d1, api)
  const renova = c.adicional.periodoAte!
  if (assinaturaEmDia) await renovarAssinatura(d1, c.contaId, renova - HORA_MS)
  await aplicarPrazosDosAdicionais(d1, renova + 2 * DIA_MS)
  const a = (await repositorioDeAdicionais(d1, c.contaId).obter(c.adicionalId))!
  expect(a.estado).toBe('vencido')
  return { ...c, vencidoEm: a.vencidoEm! }
}

describe('tentar de novo agora (cobrança recusada no cartão)', () => {
  it('pago no cartão salvo: volta a ativo com o período emendado, R$ 29,90', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, renova } = await emTentativa(d1, api)
    const r = await pagar(d1, api, contaId, adicionalId, renova + HORA_MS)
    expect(r).toEqual({ resultado: 'pago', adicionalId })
    const a = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(a.estado).toBe('ativo')
    expect(a.periodoAte).toBeGreaterThan(renova)
    expect(cobrancasDoAdicional(api, adicionalId).at(-1)!.amount).toBe(2_990)
  })

  it('recusado: segue em nova tentativa, com a automática mantida no horário', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, renova, recusado } = await emTentativa(d1, api)
    api.proximas.push({ tipo: 'recusar' })
    const r = await pagar(d1, api, contaId, adicionalId, renova + HORA_MS)
    expect(r.resultado).toBe('recusado')
    const a = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(a).toMatchObject({ estado: 'em_tentativa', novaTentativaEm: recusado.novaTentativaEm })
    expect(a.proximaCobrancaEm).toBe(recusado.novaTentativaEm)
  })

  it('com a cobrança da tela pendente, a nova tentativa automática não cobra junto', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, renova, recusado } = await emTentativa(d1, api)
    api.proximas.push({ tipo: 'pendente' })
    expect((await pagar(d1, api, contaId, adicionalId, renova + HORA_MS)).resultado).toBe(
      'processando',
    )
    const antes = cobrancasDoAdicional(api, adicionalId).length
    await cobrarRenovacaoDoAdicional(
      { d1, api },
      { contaId, adicionalId },
      recusado.novaTentativaEm!,
    )
    expect(cobrancasDoAdicional(api, adicionalId)).toHaveLength(antes)
  })

  it('outro cartão vira o do adicional, com o final guardado', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, renova, recusado } = await emTentativa(d1, api)
    const r = await pagar(d1, api, contaId, adicionalId, renova + HORA_MS, {
      token: 'ctok_outro987',
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
    })
    expect(r.resultado).toBe('pago')
    const a = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(a.finalDoCartao).toBe('4242')
    expect(a.idNoProvedor).not.toBe(recusado.idNoProvedor)
    expect(api.cartoes.has(a.idNoProvedor!)).toBe(true)
  })
})

describe('pagar o adicional vencido', () => {
  it('no dia 4: a mesma vaga e o mesmo vendedor voltam, com o ciclo novo a partir do pagamento', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, adicional, vencidoEm } = await vencido(d1, api)
    const dia4 = vencidoEm + 4 * DIA_MS

    // Nos 3 primeiros dias lê e responde; depois, só espera o pagamento (ainda conectado).
    const vendedor = adicional.vendedorId
    // O vendedor já trabalhava (a criação terminou): só a vaga venceu.
    await daConta(d1, contaId).atualizar(
      vendedores,
      { estado: 'ativo' },
      eq(vendedores.id, vendedor),
    )
    expect(await podeResponderPelaPlataforma(d1, contaId, vendedor, vencidoEm + 2 * DIA_MS)).toBe(
      true,
    )
    expect(await podeResponderPelaPlataforma(d1, contaId, vendedor, dia4)).toBe(false)
    // No dia 4 o vendedor ainda não sai.
    expect((await vendedoresParaEncerrar(d1, dia4, 1_000)).map((v) => v.vendedorId)).not.toContain(
      adicional.vendedorId,
    )

    expect(await pagar(d1, api, contaId, adicionalId, dia4)).toEqual({
      resultado: 'pago',
      adicionalId,
    })
    const a = (await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!
    expect(a).toMatchObject({
      estado: 'ativo',
      vendedorId: adicional.vendedorId,
      precoCentavos: 2_990,
      canceladoEm: null,
    })
    expect(a.periodoAte).toBeGreaterThan(dia4 + 27 * DIA_MS)
    expect(a.proximaCobrancaEm).toBe(a.periodoAte)
    expect(
      (await vendedoresParaEncerrar(d1, vencidoEm + 8 * DIA_MS, 1_000)).map((v) => v.vendedorId),
    ).not.toContain(adicional.vendedorId)
  })

  it('no dia 8: encerrado, o vendedor sai, a tela não cobra e o pagamento tardio não reativa', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, adicional, vencidoEm } = await vencido(d1, api)
    const dia8 = vencidoEm + 8 * DIA_MS
    await aplicarPrazosDosAdicionais(d1, dia8)
    expect((await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!.estado).toBe(
      'encerrado',
    )
    expect((await vendedoresParaEncerrar(d1, dia8, 1_000)).map((v) => v.vendedorId)).toContain(
      adicional.vendedorId,
    )
    const antes = api.cobrancas.size
    expect((await pagar(d1, api, contaId, adicionalId, dia8)).resultado).toBe('nada_a_pagar')
    expect(api.cobrancas.size).toBe(antes)

    const tardio = await repositorioDeCobrancaDosAdicionais(
      d1,
      contaId,
    ).registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor: `tardio-${crypto.randomUUID()}`,
      adicionalId,
      valorCentavos: 2_990,
      pagoEm: dia8,
      agora: dia8,
    })
    expect(tardio.resultado).toBe('sem_vaga')
    expect((await repositorioDeAdicionais(d1, contaId).obter(adicionalId))!.estado).toBe(
      'encerrado',
    )
  })

  it('com a assinatura fora do dia, não reativa nem cobra', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, adicionalId, vencidoEm } = await vencido(d1, api, false)
    const antes = api.cobrancas.size
    const r = await pagar(d1, api, contaId, adicionalId, vencidoEm + DIA_MS)
    expect(r.resultado).toBe('nao_pode')
    expect(api.cobrancas.size).toBe(antes)
  })
})
