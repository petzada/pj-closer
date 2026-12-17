// Troca do cartão da assinatura (seção 20): dinheiro e idempotência, com a AbacatePay simulada
// (nenhuma API real é chamada nem cartão cobrado).
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../assinatura'
import type { IdConta } from '../../contratos/conta'
import { MINUTO_MS } from '../../contratos/tempo'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { repositorioDeTrocasDeCartao } from '../../db/repos/assinaturas/trocas-de-cartao'
import { daConta, global } from '../../db/dono'
import { assinaturas, avisosAoFundador } from '../../db/esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  TETO_DE_TENTATIVAS_NO_CARTAO,
  VALOR_DA_VALIDACAO_CENTAVOS,
  aplicarCobranca,
  aplicarCobrancaDaTroca,
  assinarNoCartao,
  trocarCartaoDaAssinatura,
} from './index'
import { AbacatePaySimulada, CELULAR_DE_TESTE, CPF_DE_TESTE } from './testes/simulada'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }
const T0 = Date.UTC(2026, 11, 9, 12)

function pedido(contaId: IdConta, agora: number, token = 'ctok_cartao_novo') {
  return {
    contaId,
    usuario: { nome: 'Pessoa de Teste', email: `${contaId}@teste.invalid` },
    token,
    cpf: CPF_DE_TESTE,
    celular: CELULAR_DE_TESTE,
    consentimento: true,
    agora,
  }
}

/** Conta com a assinatura mensal ativa no cartão (adesão aprovada na simulada). */
async function assinanteNoCartao(d1: D1Database, api: AbacatePaySimulada, nome: string) {
  const contaId = await criarContaDeTeste(d1, nome)
  const r = await assinarNoCartao({ d1, api, plano: FOLGADO }, pedido(contaId, T0, 'ctok_antigo'))
  expect(r.resultado).toBe('pago')
  const assinatura = (await repositorioDeAssinaturas(d1, contaId).obter())!
  return { contaId, assinatura }
}

/** A cobrança de validação (a última enviada) no provedor simulado. */
function validacao(api: AbacatePaySimulada) {
  const pedidoDaTroca = api.pedidosDeCobranca.at(-1)!
  const chave = pedidoDaTroca.metadata[CAMPO_DA_CHAVE]!
  const cobranca = [...api.cobrancas.values()].find((c) => c.metadata?.[CAMPO_DA_CHAVE] === chave)
  return { chave, cobranca: cobranca!, pedido: pedidoDaTroca }
}

describe('trocar o cartão da assinatura', () => {
  it('validação paga: troca o cartão e o cadastro, devolve R$ 1,00 uma vez e não vira pagamento', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, assinatura: antes } = await assinanteNoCartao(d1, api, 'troca-paga')
    const repo = repositorioDeAssinaturas(d1, contaId)
    const historicoAntes = await repo.historico()

    const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, T0 + 10 * MINUTO_MS))

    expect(r).toEqual({ resultado: 'trocado' })
    const { chave, cobranca, pedido: enviado } = validacao(api)
    expect(chave).toMatch(new RegExp(`^cartao:${antes.id}:troca:`))
    expect(enviado.valorCentavos).toBe(VALOR_DA_VALIDACAO_CENTAVOS)
    expect(enviado.token).toBe('ctok_cartao_novo')
    const depois = (await repo.obter())!
    expect(depois.idNoProvedor).toBe(cobranca.cardToken)
    expect(depois.idNoProvedor).not.toBe(antes.idNoProvedor)
    // Preço, plano, período e próxima cobrança não mudam.
    expect(depois.precoCentavos).toBe(antes.precoCentavos)
    expect(depois.plano).toBe(antes.plano)
    expect(depois.periodoAte).toBe(antes.periodoAte)
    expect(depois.proximaCobrancaEm).toBe(antes.proximaCobrancaEm)
    // Devolvida na hora, uma vez só.
    expect(api.reembolsos).toEqual([{ id: cobranca.id, motivo: expect.any(String) }])
    const troca = (await repositorioDeTrocasDeCartao(d1, contaId).porChave(chave))!
    expect(troca).toMatchObject({ estado: 'trocado', cobrancaId: cobranca.id })
    expect(troca.estornadaEm).not.toBeNull()
    // Fora do histórico de pagamentos: nem mensalidade, nem venda, nem garantia.
    expect(await repo.historico()).toEqual(historicoAntes)
    expect((await repo.resumo(T0 + 10 * MINUTO_MS)).situacao).toBe('ativa')
  })

  it('validação recusada: o cartão de antes continua e nada é devolvido', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, assinatura: antes } = await assinanteNoCartao(d1, api, 'troca-recusada')
    api.proximas.push({ tipo: 'recusar' })

    const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, T0 + 10 * MINUTO_MS))

    expect(r.resultado).toBe('recusado')
    const depois = (await repositorioDeAssinaturas(d1, contaId).obter())!
    expect(depois.idNoProvedor).toBe(antes.idNoProvedor)
    expect(depois.idDoClienteNoProvedor).toBe(antes.idDoClienteNoProvedor)
    expect(api.reembolsos).toHaveLength(0)
    const [troca] = await repositorioDeTrocasDeCartao(d1, contaId).desde(0)
    expect(troca?.estado).toBe('recusada')
  })

  it('aviso repetido (e resposta perdida): troca o cartão uma vez e devolve uma vez', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId } = await assinanteNoCartao(d1, api, 'troca-aviso')
    api.proximas.push({ tipo: 'perder_resposta' })
    const agora = T0 + 10 * MINUTO_MS

    const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, agora))
    expect(r).toEqual({ resultado: 'processando' })
    const { chave, cobranca } = validacao(api)

    // O mesmo aviso entregue três vezes, cada vez com a cobrança lida da API.
    const resultados = []
    for (let i = 0; i < 3; i++) {
      resultados.push(
        await aplicarCobrancaDaTroca(
          { d1, api },
          contaId,
          chave,
          await api.obterCobranca(cobranca.id),
          agora + (i + 1) * MINUTO_MS,
        ),
      )
    }

    expect(resultados).toEqual(['trocado', 'repetido', 'repetido'])
    expect(api.reembolsos).toHaveLength(1)
    expect((await repositorioDeAssinaturas(d1, contaId).obter())!.idNoProvedor).toBe(
      cobranca.cardToken,
    )
    // O estorno dela, se chegar pelo caminho da assinatura, não encerra nada.
    const estornada = await api.obterCobranca(cobranca.id)
    expect(estornada.status).toBe('REFUNDED')
    expect(await aplicarCobranca(d1, contaId, chave, estornada, agora + 5 * MINUTO_MS)).toBe(
      'ignorado',
    )
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.resumo(agora + 5 * MINUTO_MS)).situacao).toBe('ativa')
    expect(await repo.historico()).toHaveLength(1)
  })

  it('aviso antigo da adesão chegando depois da troca: o cartão novo continua', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId } = await assinanteNoCartao(d1, api, 'troca-aviso-antigo')
    const [adesao] = [...api.cobrancas.values()]
    const agora = T0 + 10 * MINUTO_MS

    expect(await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, agora))).toEqual({
      resultado: 'trocado',
    })
    const { cobranca } = validacao(api)
    // O aviso da adesão repetido (com o token antigo) não desfaz a troca.
    const chaveDaAdesao = adesao!.metadata![CAMPO_DA_CHAVE]!
    await aplicarCobranca(
      d1,
      contaId,
      chaveDaAdesao,
      await api.obterCobranca(adesao!.id),
      agora + MINUTO_MS,
    )

    const depois = (await repositorioDeAssinaturas(d1, contaId).obter())!
    expect(depois.idNoProvedor).toBe(cobranca.cardToken)
  })

  it('validação paga com a assinatura cancelada no meio: devolve o R$ 1,00 e não troca', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId, assinatura: antes } = await assinanteNoCartao(d1, api, 'troca-cancelada')
    api.proximas.push({ tipo: 'perder_resposta' })
    const agora = T0 + 10 * MINUTO_MS
    expect(await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, agora))).toEqual({
      resultado: 'processando',
    })
    const { chave, cobranca } = validacao(api)
    await daConta(d1, contaId).atualizar(assinaturas, { canceladaEm: agora + MINUTO_MS })

    const r = await aplicarCobrancaDaTroca(
      { d1, api },
      contaId,
      chave,
      await api.obterCobranca(cobranca.id),
      agora + 2 * MINUTO_MS,
    )

    expect(r).toBe('nao_trocado')
    expect((await repositorioDeAssinaturas(d1, contaId).obter())!.idNoProvedor).toBe(
      antes.idNoProvedor,
    )
    expect(api.reembolsos).toEqual([{ id: cobranca.id, motivo: expect.any(String) }])
  })

  it('devolução recusada pelo provedor: o fundador é avisado uma vez e o cartão novo vale', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId } = await assinanteNoCartao(d1, api, 'troca-sem-devolucao')
    api.recusaDeReembolso = 'Saldo insuficiente para o reembolso.'
    const agora = T0 + 10 * MINUTO_MS

    const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, agora))
    const { chave, cobranca } = validacao(api)
    // O aviso chega depois: não pede a devolução de novo.
    await aplicarCobrancaDaTroca({ d1, api }, contaId, chave, cobranca, agora + MINUTO_MS)

    expect(r).toEqual({ resultado: 'trocado' })
    expect((await repositorioDeAssinaturas(d1, contaId).obter())!.idNoProvedor).toBe(
      cobranca.cardToken,
    )
    const avisos = (await global(d1).selecionar(avisosAoFundador)).filter((a) =>
      a.chave.startsWith('troca-de-cartao-devolucao:'),
    )
    expect(avisos.map((a) => a.chave)).toEqual([`troca-de-cartao-devolucao:${chave}`])
    expect(avisos[0]!.texto).toContain(cobranca.id)
    const troca = (await repositorioDeTrocasDeCartao(d1, contaId).porChave(chave))!
    expect(troca.estornadaEm).toBeNull()
    expect(troca.erro).toMatch(/^devolução: /)
  })

  it(`no teto de ${TETO_DE_TENTATIVAS_NO_CARTAO} tentativas em 24 horas, não cobra mais`, async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const { contaId } = await assinanteNoCartao(d1, api, 'troca-teto')
    api.padrao = { tipo: 'recusar' }
    // A adesão já conta uma tentativa: faltam 4 até o teto.
    for (let i = 1; i < TETO_DE_TENTATIVAS_NO_CARTAO; i++) {
      const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, T0 + i * 3 * MINUTO_MS))
      expect(r.resultado).toBe('recusado')
    }
    const enviadas = api.pedidosDeCobranca.length

    const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, T0 + 60 * MINUTO_MS))

    expect(r.resultado).toBe('limite')
    expect(api.pedidosDeCobranca).toHaveLength(enviadas)
  })

  it('sem assinatura ativa no cartão: indisponível, sem cobrar nada', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const contaId = await criarContaDeTeste(d1, 'troca-sem-assinatura')

    const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, T0))

    expect(r).toEqual({ resultado: 'indisponivel' })
    expect(api.pedidosDeCobranca).toHaveLength(0)
  })
})
