// Troca do cartão da assinatura (seção 20) no motor: a conciliação das validações sem resposta e
// das devoluções presas, e o despacho dos avisos da AbacatePay pela chave da troca. AbacatePay e
// WhatsApp simulados (nenhuma API real é chamada nem cartão cobrado).
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../../shared/assinatura'
import type { IdConta } from '../../../shared/contratos/conta'
import { MINUTO_MS } from '../../../shared/contratos/tempo'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeTrocasDeCartao } from '../../../shared/db/repos/assinaturas/trocas-de-cartao'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  assinarNoCartao,
  trocarCartaoDaAssinatura,
} from '../../../shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
} from '../../../shared/pagamento/abacatepay/testes/simulada'
import { processarAvisoDoCartao } from './avisos'
import { conciliarPendentes } from './conciliacao'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

function pedido(contaId: IdConta, agora: number, token: string) {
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

/** Conta assinante no cartão e a troca pedida em `agora`, com `comportamento` na validação. */
async function trocaPedida(
  d1: D1Database,
  api: AbacatePaySimulada,
  agora: number,
  comportamento: AbacatePaySimulada['padrao'],
) {
  const contaId = await criarContaDeTeste(d1, 'troca-motor')
  const adesao = await assinarNoCartao(
    { d1, api, plano: FOLGADO },
    pedido(contaId, agora - 60 * MINUTO_MS, 'ctok_antigo'),
  )
  expect(adesao.resultado).toBe('pago')
  api.proximas.push(comportamento)
  const r = await trocarCartaoDaAssinatura({ d1, api }, pedido(contaId, agora, 'ctok_novo'))
  const [troca] = await repositorioDeTrocasDeCartao(d1, contaId).desde(0)
  return { contaId, resultado: r.resultado, chave: troca!.chave }
}

function cobrancaDaTroca(api: AbacatePaySimulada, chave: string) {
  return [...api.cobrancas.values()].find((c) => c.metadata?.[CAMPO_DA_CHAVE] === chave)!
}

async function avisoDoEvento(d1: D1Database, evento: string, cobrancaId: string, agora: number) {
  const avisos = repositorioDeAvisos(d1)
  const id = `log_${crypto.randomUUID()}`
  const registrado = await avisos.registrar(
    {
      provedor: 'abacatepay',
      idNoProvedor: id,
      instancia: null,
      tipo: evento,
      corpo: { id, evento, cobrancaId, devMode: true },
    },
    agora,
  )
  return (await avisos.obter(registrado.id))!
}

describe('conciliação da troca de cartão', () => {
  it('validação sem resposta achada no provedor: troca o cartão e devolve o R$ 1,00', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const { contaId, resultado, chave } = await trocaPedida(d1, api, agora, {
      tipo: 'perder_resposta',
    })
    expect(resultado).toBe('processando')

    await conciliarPendentes({ d1, api }, agora + 3 * MINUTO_MS)

    const cobranca = cobrancaDaTroca(api, chave)
    expect((await repositorioDeTrocasDeCartao(d1, contaId).porChave(chave))!.estado).toBe('trocado')
    expect((await repositorioDeAssinaturas(d1, contaId).obter())!.idNoProvedor).toBe(
      cobranca.cardToken,
    )
    expect(api.reembolsos.map((r) => r.id)).toEqual([cobranca.id])
  })

  it('validação que não saiu: depois do prazo, fecha como sem resposta e o cartão não muda', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const { contaId, chave } = await trocaPedida(d1, api, agora, { tipo: 'fora_do_ar' })
    const antes = (await repositorioDeAssinaturas(d1, contaId).obter())!.idNoProvedor

    await conciliarPendentes({ d1, api }, agora + 11 * MINUTO_MS)

    expect((await repositorioDeTrocasDeCartao(d1, contaId).porChave(chave))!.estado).toBe(
      'sem_resposta',
    )
    expect((await repositorioDeAssinaturas(d1, contaId).obter())!.idNoProvedor).toBe(antes)
    expect(api.reembolsos).toHaveLength(0)
  })

  it('devolução pedida e sem resposta (o Worker caiu): a conciliação pede de novo, uma vez', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const { contaId, chave } = await trocaPedida(d1, api, agora, { tipo: 'perder_resposta' })
    const cobranca = cobrancaDaTroca(api, chave)
    const trocas = repositorioDeTrocasDeCartao(d1, contaId)
    // O pedido de devolução ficou gravado, mas a chamada ao provedor não aconteceu.
    await trocas.registrarCobranca(chave, cobranca.id, agora)
    expect(await trocas.pedirEstorno(chave, agora)).toBe(true)

    await conciliarPendentes({ d1, api }, agora + 11 * MINUTO_MS)
    await conciliarPendentes({ d1, api }, agora + 30 * MINUTO_MS)

    expect(api.reembolsos.map((r) => r.id)).toEqual([cobranca.id])
    expect((await trocas.porChave(chave))!.estornadaEm).not.toBeNull()
  })
})

describe('avisos da AbacatePay com a chave da troca', () => {
  it('aprovada, estornada e contestação perdida: troca uma vez, não encerra nada e avisa o fundador', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const whatsapp = { removidas: [] as string[], removerConexao: async () => undefined }
    const deps = {
      d1,
      api: () => api,
      whatsapp: () => whatsapp as unknown as ProvedorWhatsApp,
    }
    const agora = Date.now()
    const { contaId, chave } = await trocaPedida(d1, api, agora, { tipo: 'perder_resposta' })
    const cobranca = cobrancaDaTroca(api, chave)

    const aprovada = await avisoDoEvento(d1, 'transparent.completed', cobranca.id, agora)
    expect(await processarAvisoDoCartao(deps, aprovada, agora + MINUTO_MS)).toBe('trocado')
    // A devolução deixou a cobrança REFUNDED: o aviso do estorno é da troca, não da assinatura.
    const estorno = await avisoDoEvento(d1, 'transparent.refunded', cobranca.id, agora)
    expect(await processarAvisoDoCartao(deps, estorno, agora + 2 * MINUTO_MS)).toBe('repetido')
    const perdida = await avisoDoEvento(d1, 'transparent.lost', cobranca.id, agora)
    expect(await processarAvisoDoCartao(deps, perdida, agora + 3 * MINUTO_MS)).toBe('repetido')

    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await repo.obter())!.idNoProvedor).toBe(cobranca.cardToken)
    expect((await repo.resumo(agora + 3 * MINUTO_MS)).situacao).toBe('ativa')
    expect(api.reembolsos).toHaveLength(1)
    const alertas = (await avisosPendentes(d1, agora + 3 * MINUTO_MS, 10_000)).filter((a) =>
      a.chave.startsWith(`contestacao:abacatepay:${cobranca.id}:`),
    )
    expect(alertas).toHaveLength(1)
  })
})
