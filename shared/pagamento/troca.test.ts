// Troca do meio de pagamento (cartão <-> Pix Automático) ao assinar ou voltar a assinar, contra o
// repositório real (D1 em memória), a AbacatePay e a Woovi simuladas. Nenhuma API real é chamada.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { somarUmMes, type ConfiguracaoDoPlano } from '../assinatura'
import type { IdConta } from '../contratos/conta'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../contratos/tempo'
import { cobrancasDevidas, repositorioDeAssinaturas } from '../db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  aplicarCobranca,
  assinarNoCartao,
  prepararAssinaturaNoCartao,
} from './abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from './abacatepay/testes/simulada'
import { ESPERA_DA_COBRANCA_NO_CARTAO_MS } from './troca'
import {
  WooviNaoConfigurada,
  clienteDoAmbiente,
  iniciarPixAutomatico,
  type DadosDoPagador,
} from './woovi'
import { WOOVI_URL_PADRAO } from './woovi/cliente'
import { WooviSimulada } from './woovi/testes/woovi-simulada'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

const PAGADOR: DadosDoPagador = {
  cpf: '52998224725',
  telefone: '5511912345678',
  endereco: {
    cep: '01310100',
    rua: 'Avenida Paulista',
    numero: '1000',
    bairro: 'Bela Vista',
    cidade: 'São Paulo',
    uf: 'SP',
  },
}

function cenario() {
  return { d1: bancoDeTeste(), api: new AbacatePaySimulada(), woovi: new WooviSimulada() }
}
type Cenario = ReturnType<typeof cenario>

function cartao(c: Cenario, contaId: IdConta, agora: number) {
  return assinarNoCartao(
    { d1: c.d1, api: c.api, plano: FOLGADO, woovi: c.woovi },
    {
      contaId,
      usuario: { nome: 'Ana', email: `${contaId}@teste.invalid` },
      token: TOKEN_DE_TESTE,
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
      consentimento: true,
      agora,
    },
  )
}

function pix(c: Cenario, contaId: IdConta, agora: number) {
  return iniciarPixAutomatico(
    {
      d1: c.d1,
      woovi: c.woovi,
      plano: FOLGADO,
      contaId,
      usuario: { nome: 'Ana', email: `${contaId}@teste.invalid` },
      agora,
    },
    PAGADOR,
  )
}

/** Confirma a parcela do Pix como o aviso da Woovi faria. */
async function pagarPix(c: Cenario, contaId: IdConta, agora: number) {
  const repo = repositorioDeAssinaturas(c.d1, contaId)
  const r = await repo.registrarPagamentoConfirmado({
    provedor: 'woovi',
    idNoProvedor: `parcela-${crypto.randomUUID()}`,
    valorCentavos: (await repo.obter())!.precoCentavos,
    pagoEm: agora,
    agora,
  })
  expect(r.resultado).toBe('aplicado')
}

/** Cancela e deixa vencer: um dia depois do fim do período a vaga ainda é da conta (reativar). */
async function cancelarEVencer(c: Cenario, contaId: IdConta, pagoEm: number) {
  const repo = repositorioDeAssinaturas(c.d1, contaId)
  await repo.registrarCancelamento({ agora: pagoEm + DIA_MS, pedidoPeloUsuario: true })
  const depois = somarUmMes(pagoEm) + HORA_MS
  expect((await repo.resumo(depois)).situacao).toBe('vencida_leitura')
  return depois
}

afterEach(() => vi.restoreAllMocks())

describe('do cartão para o Pix Automático', () => {
  it('vencida no cartão volta pelo Pix: o cartão guardado sai e nada mais é cobrado nele', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'troca-cp')
    const agora = Date.now()
    expect(await cartao(c, contaId, agora)).toEqual({ resultado: 'pago' })
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    expect((await repo.obter())!.provedor).toBe('abacatepay')
    const volta = await cancelarEVencer(c, contaId, agora)

    const inicio = await pix(c, contaId, volta)

    expect(inicio.situacao).toBe('aguardando_autorizacao')
    const trocada = (await repo.obter())!
    expect(trocada).toMatchObject({ meio: 'pix_automatico', provedor: 'woovi' })
    expect(trocada.idDoClienteNoProvedor).toBeNull()
    expect(c.woovi.recorrencias.has(trocada.idNoProvedor!)).toBe(true)

    await pagarPix(c, contaId, volta + MINUTO_MS)
    expect((await repo.resumo(volta + MINUTO_MS)).situacao).toBe('ativa')
    // O cobrador do cartão não enxerga mais esta conta, nem no fim do novo período.
    const devidas = await cobrancasDevidas(c.d1, somarUmMes(volta) + DIA_MS, 'cartao', 10_000)
    expect(devidas.map((d) => d.contaId)).not.toContain(contaId)
  })

  it('cobrança no cartão ainda sem resposta segura a troca até a conciliação resolver', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'troca-pendente')
    const agora = Date.now()
    c.api.proximas.push({ tipo: 'pendente' })
    expect((await cartao(c, contaId, agora)).resultado).toBe('processando')

    expect(await pix(c, contaId, agora + MINUTO_MS)).toEqual({ situacao: 'cartao_em_andamento' })
    expect(c.woovi.criadas).toBe(0)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    expect((await repo.obter())!).toMatchObject({ meio: 'cartao', provedor: 'abacatepay' })

    const depois = agora + ESPERA_DA_COBRANCA_NO_CARTAO_MS + MINUTO_MS
    expect((await pix(c, contaId, depois)).situacao).toBe('aguardando_autorizacao')
    expect((await repo.obter())!.provedor).toBe('woovi')

    // A cobrança antiga é aprovada tarde: conta o pagamento, mas o cartão não volta a ser o meio.
    const [antiga] = [...c.api.cobrancas.values()].filter((x) => x.metadata?.[CAMPO_DA_CHAVE])
    c.api.mudarStatus(antiga!.id, 'APPROVED')
    const chave = antiga!.metadata![CAMPO_DA_CHAVE]!
    await aplicarCobranca(c.d1, contaId, chave, await c.api.obterCobranca(antiga!.id), depois)
    expect((await repo.obter())!).toMatchObject({ meio: 'pix_automatico', provedor: 'woovi' })
  })
})

describe('do Pix Automático para o cartão', () => {
  it('reserva no Pix ainda sem autorização: a recorrência é cancelada na Woovi e o cartão assina', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'troca-pc')
    const agora = Date.now()
    expect((await pix(c, contaId, agora)).situacao).toBe('aguardando_autorizacao')
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!

    expect(await cartao(c, contaId, agora + MINUTO_MS)).toEqual({ resultado: 'pago' })

    expect(c.woovi.canceladas).toEqual([idRecorrencia])
    const assinatura = (await repo.obter())!
    expect(assinatura).toMatchObject({ meio: 'cartao', provedor: 'abacatepay', estado: 'ativa' })
    expect(c.api.cartoes.has(assinatura.idNoProvedor!)).toBe(true)
  })

  it('Pix já autorizado na reserva: não troca, a confirmação está chegando', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'troca-autorizado')
    const agora = Date.now()
    await pix(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!
    c.woovi.recorrencias.get(idRecorrencia)!.autorizacao = 'APPROVED'

    expect(
      await prepararAssinaturaNoCartao(c.d1, contaId, agora + MINUTO_MS, FOLGADO, c.woovi),
    ).toEqual({ resultado: 'pix_em_andamento' })
    expect(c.woovi.canceladas).toEqual([])
    expect(c.api.pedidosDeCobranca).toHaveLength(0)
    expect((await repo.obter())!.provedor).toBe('woovi')
  })

  it('vencida no Pix volta pelo cartão: a autorização antiga é cancelada antes da cobrança', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'troca-pix-vencida')
    const agora = Date.now()
    await pix(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!
    c.woovi.recorrencias.get(idRecorrencia)!.autorizacao = 'APPROVED'
    await pagarPix(c, contaId, agora)
    const volta = await cancelarEVencer(c, contaId, agora)

    expect(await cartao(c, contaId, volta)).toEqual({ resultado: 'pago' })

    expect(c.woovi.canceladas).toEqual([idRecorrencia])
    expect((await repo.obter())!).toMatchObject({ meio: 'cartao', provedor: 'abacatepay' })
    expect((await repo.resumo(volta)).situacao).toBe('ativa')
  })

  it('sem a Woovi configurada não troca: o Pix antigo não pode ficar cobrando', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'troca-sem-woovi')
    const agora = Date.now()
    await pix(c, contaId, agora)
    await expect(
      prepararAssinaturaNoCartao(c.d1, contaId, agora + MINUTO_MS, FOLGADO, null),
    ).rejects.toBeInstanceOf(WooviNaoConfigurada)
    expect((await repositorioDeAssinaturas(c.d1, contaId).obter())!.provedor).toBe('woovi')
  })
})

describe('endereço da API da Woovi', () => {
  function chamadas() {
    const urls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      urls.push(String(url))
      return new Response('', { status: 404 })
    })
    return urls
  }

  it('usa WOOVI_API_URL quando configurada', async () => {
    const urls = chamadas()
    const cliente = clienteDoAmbiente({
      WOOVI_APP_ID: 'app-de-teste',
      WOOVI_API_URL: 'https://api.woovi-sandbox.com/',
    })
    expect(await cliente!.obterParcela('p1')).toBeNull()
    expect(urls).toEqual(['https://api.woovi-sandbox.com/api/v1/installments/p1'])
  })

  it('sem a variável, usa o endereço de produção', async () => {
    const urls = chamadas()
    const cliente = clienteDoAmbiente({ WOOVI_APP_ID: 'app-de-teste', WOOVI_API_URL: ' ' })
    await cliente!.obterParcela('p1')
    expect(urls[0]).toBe(`${WOOVI_URL_PADRAO}/api/v1/installments/p1`)
    expect(clienteDoAmbiente({ WOOVI_APP_ID: '' })).toBeNull()
  })
})
