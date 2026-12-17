// Cobrança dos planos Essencial e Completo no repositório (seções 20 e 21): o plano gravado em cada
// cobrança, a trava otimista da reserva, o teto do
// Essencial novo.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DIA_MS, HORA_MS } from '../../../contratos/tempo'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioDeAssinaturas } from './assinaturas'
import { mudarChaveDosPlanos } from './planos'

const d1 = bancoDeTeste()
let sequencia = 0

// O banco do arquivo é um só: a chave volta a ficar desligada no fim de cada teste.
afterEach(async () => {
  await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', Date.now())
  vi.restoreAllMocks()
})

type Repo = ReturnType<typeof repositorioDeAssinaturas>

/** Reserva e devolve a assinatura gravada (falha o teste se não reservou). */
async function reservar(repo: Repo, dados: Parameters<Repo['reservarVaga']>[0]) {
  const r = await repo.reservarVaga(dados)
  if (!('assinatura' in r) || !r.assinatura) throw new Error(`reserva: ${r.resultado}`)
  return r.assinatura
}

const chave = (valor: 'ligado' | 'desligado', agora: number) =>
  mudarChaveDosPlanos(d1, valor, 'fundador-teste', agora)

function fato(agora: number) {
  sequencia += 1
  return { provedor: 'abacatepay' as const, idNoProvedor: `cobranca-planos-${sequencia}`, agora }
}

describe('plano gravado em cada cobrança', () => {
  it('o aviso atrasado do Completo, depois de a pessoa pagar o Essencial, vira alerta e não é aplicado', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const contaId = await criarContaDeTeste(d1, 'divergente')
    const repo = repositorioDeAssinaturas(d1, contaId)
    expect((await reservar(repo, { meio: 'cartao', agora, plano: 'crescimento' })).plano).toBe(
      'crescimento',
    )
    const doCompleto = fato(agora)
    const aberta = await repo.registrarCobrancaCriada(doCompleto)
    expect(aberta?.pagamento).toMatchObject({ plano: 'crescimento', valorCentavos: 9_700 })
    // A cobrança do Completo ficou sem resposta e foi dada como não saída; a pessoa reserva e
    // paga o Essencial.
    await repo.registrarFalhaDeCobranca({ ...doCompleto, erro: 'Sem confirmação.' })
    const t = agora + HORA_MS
    expect(await reservar(repo, { meio: 'cartao', agora: t })).toMatchObject({
      plano: 'inicial',
    })
    const doEssencial = fato(t)
    const essencial = await repo.registrarCobrancaCriada(doEssencial)
    expect(essencial?.pagamento.plano).toBe('inicial')
    expect(
      (
        await repo.registrarPagamentoConfirmado({
          ...doEssencial,
          valorCentavos: essencial!.valorCentavos,
          pagoEm: t,
        })
      ).resultado,
    ).toBe('aplicado')
    const antes = (await repo.obter())!

    // Chega o aviso atrasado do Completo, pago.
    const alerta = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await repo.registrarPagamentoConfirmado({
      ...doCompleto,
      agora: t + HORA_MS,
      valorCentavos: 9_700,
      pagoEm: t + HORA_MS,
    })
    expect(r.resultado).toBe('valor_divergente')
    expect(alerta).toHaveBeenCalledWith(
      expect.stringContaining('ALERTA pagamento de um plano'),
      expect.objectContaining({ planoDoPagamento: 'crescimento', planoDaAssinatura: 'inicial' }),
    )
    // Nada muda na assinatura: nem o plano nem o período.
    expect(await repo.obter()).toMatchObject({
      plano: 'inicial',
      periodoAte: antes.periodoAte,
      precoCentavos: antes.precoCentavos,
    })
  })
})

describe('reserva', () => {
  it('duas reservas ao mesmo tempo em planos diferentes nunca deixam o Completo com preço do Essencial', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    for (let i = 0; i < 5; i++) {
      const contaId = await criarContaDeTeste(d1, 'corrida')
      const repo = repositorioDeAssinaturas(d1, contaId)
      await repo.reservarVaga({ meio: 'cartao', agora })
      await Promise.all([
        repo.reservarVaga({ meio: 'cartao', agora: agora + 1, plano: 'crescimento' }),
        repo.reservarVaga({ meio: 'pix_automatico', agora: agora + 1 }),
      ])
      const a = (await repo.obter())!
      expect(a.precoCentavos).toBe(a.plano === 'crescimento' ? 9_700 : 4_790)
    }
  })

  it('com a chave ligada, quem volta depois de um estorno paga o teto do Essencial novo', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const contaId = await criarContaDeTeste(d1, 'estorno')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora })
    const f = fato(agora)
    const aberta = await repo.registrarCobrancaCriada(f)
    await repo.registrarPagamentoConfirmado({
      ...f,
      valorCentavos: aberta!.valorCentavos,
      pagoEm: agora,
    })
    await repo.registrarEstorno({ ...f, agora: agora + DIA_MS })
    const volta = await reservar(repo, { meio: 'cartao', agora: agora + 2 * DIA_MS })
    expect(volta.precoCentavos).toBe(4_790)
  })

  it('com a chave ligada, quem só pagou o anual e volta no mensal paga o teto do Essencial novo', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const contaId = await criarContaDeTeste(d1, 'anual')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora, ciclo: 'anual' })
    const f = fato(agora)
    const aberta = await repo.registrarCobrancaCriada(f)
    await repo.registrarPagamentoConfirmado({
      ...f,
      valorCentavos: aberta!.valorCentavos,
      pagoEm: agora,
    })
    // Passado o ano (e o prazo de tolerância), volta no mensal.
    const depois = agora + 380 * DIA_MS
    const volta = await reservar(repo, { meio: 'cartao', agora: depois, ciclo: 'mensal' })
    expect(volta).toMatchObject({ ciclo: 'mensal', precoCentavos: 4_790 })
  })
})
