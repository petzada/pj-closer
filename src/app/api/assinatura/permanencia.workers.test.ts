// Janela de cancelamento e oferta de permanência (decisão do fundador, 25/11/2026) contra o
// repositório real (D1 em memória). Nenhum provedor de pagamento é chamado.
import { describe, expect, it } from 'vitest'
import { somarUmAno, type ConfiguracaoDoPlano } from '@shared/assinatura'
import { DIA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas } from '@shared/db/esquema'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeMotivos } from '@shared/db/repos/motivos/motivos'
import { repositorioDePermanencia } from '@shared/db/repos/permanencia/permanencia'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { corpoDe, pedido } from '../onboarding/_lib/testes/apoio'
import { aceitarPermanencia, lerJanelaDeCancelamento } from './_lib/permanencia'
import { cancelarAssinatura, lerAssinatura, type DependenciasDaAssinatura } from './_lib/tratadores'

const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)
/** Fora dos 7 dias de garantia da primeira assinatura. */
const DEPOIS_DA_GARANTIA = AGORA + 10 * DIA_MS
const COM_FUNDADOR: ConfiguracaoDoPlano = { conexoesContratadas: 1e6 }

let cobrancas = 0
async function assinante(precoCentavos?: number, ciclo: 'mensal' | 'anual' = 'mensal') {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'permanencia')
  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora: AGORA, ciclo })
  const idNoProvedor = `cobranca-perm-${++cobrancas}-${crypto.randomUUID().slice(0, 8)}`
  const aberta = await repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor,
    agora: AGORA,
  })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: AGORA,
    agora: AGORA,
  })
  if (precoCentavos !== undefined) {
    // Preço com desconto travado (Black Friday, recuperação): grava direto, como a reserva faria.
    await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos })
  }
  const deps = (agora: number): DependenciasDaAssinatura => ({
    d1,
    contaId,
    agora,
    plano: COM_FUNDADOR,
  })
  return { d1, contaId, repo, deps }
}

const aceitar = (deps: DependenciasDaAssinatura, corpo: unknown = { aceitar: true }) =>
  aceitarPermanencia(pedido(corpo), deps)

describe('janela de cancelamento', () => {
  it('fora da garantia, pelo preço de fundador: oferece 30% nas 2 próximas mensalidades', async () => {
    const { repo, deps } = await assinante()
    const periodoAte = (await repo.obter())!.periodoAte!
    const janela = await lerJanelaDeCancelamento(deps(DEPOIS_DA_GARANTIA))
    expect(janela.oferta).toMatchObject({
      meio: 'cartao',
      precoCentavos: 9_700,
      descontoCentavos: 2_910,
      precoComDescontoCentavos: 6_790,
      diasUteisParaDevolver: 2,
    })
    expect(janela.oferta!.parcelas[0]).toBe(periodoAte)
    expect(janela.funcionaAte).toBe(periodoAte)
    expect(janela.apagarEm).toBe(periodoAte + 30 * DIA_MS)
    expect(janela.perda).toMatchObject({ conversas: 0, esperando: 0, campanhasAtivas: [] })
  })

  it('na garantia ou pagando com desconto: sem oferta', async () => {
    const naGarantia = await assinante()
    expect((await lerJanelaDeCancelamento(naGarantia.deps(AGORA + DIA_MS))).oferta).toBeNull()
    const comDesconto = await assinante(5_880)
    expect((await lerJanelaDeCancelamento(comDesconto.deps(DEPOIS_DA_GARANTIA))).oferta).toBeNull()
    expect((await aceitar(comDesconto.deps(DEPOIS_DA_GARANTIA))).status).toBe(409)
  })
})

describe('POST /api/assinatura/permanencia', () => {
  it('aceitar não cancela, grava o motivo como permanência e a tela mostra o desconto', async () => {
    const { d1, contaId, repo, deps } = await assinante()
    const resposta = await aceitar(deps(DEPOIS_DA_GARANTIA), {
      aceitar: true,
      comentario: ' Fico se ficar mais barato ',
      precoCentavos: 1,
    })
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toEqual({ ok: true, repetida: false })
    expect((await repo.obter())!.canceladaEm).toBeNull()
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([
      expect.objectContaining({
        origem: 'permanencia',
        motivo: 'preco',
        comentario: 'Fico se ficar mais barato',
      }),
    ])
    const tela = await lerAssinatura(deps(DEPOIS_DA_GARANTIA))
    expect(tela.desconto).toMatchObject({ meio: 'cartao', restantes: 2, descontoCentavos: 2_910 })
    // Depois de aceita, a oferta não aparece de novo.
    expect((await lerJanelaDeCancelamento(deps(DEPOIS_DA_GARANTIA))).oferta).toBeNull()
  })

  it('repetir o aceite devolve o mesmo resultado, sem gravar outro motivo', async () => {
    const { d1, contaId, deps } = await assinante()
    await aceitar(deps(DEPOIS_DA_GARANTIA))
    const repetido = await aceitar(deps(DEPOIS_DA_GARANTIA + 1))
    expect(repetido.status).toBe(200)
    expect(await repositorioDeMotivos(d1, contaId).listar()).toHaveLength(1)
  })

  it('exige a confirmação', async () => {
    const { deps } = await assinante()
    expect((await aceitar(deps(DEPOIS_DA_GARANTIA), {})).status).toBe(422)
  })
})

describe('cancelar depois de ver a oferta', () => {
  it('gasta a oferta: ela não volta a aparecer', async () => {
    const { d1, contaId, deps } = await assinante()
    const resposta = await cancelarAssinatura(
      pedido({ confirmar: true, motivo: 'preco', viuOferta: true }),
      deps(DEPOIS_DA_GARANTIA),
    )
    expect(resposta.status).toBe(200)
    const permanencia = await repositorioDePermanencia(d1, contaId).obter()
    expect(permanencia?.oferta).toMatchObject({ aceitaEm: null, recusadaEm: DEPOIS_DA_GARANTIA })
    expect((await aceitar(deps(DEPOIS_DA_GARANTIA + 1))).status).toBe(409)
  })

  it('anual (seção 17): sem oferta nem aceite; cancelar só desliga a renovação, com acesso até o fim do ano', async () => {
    const { d1, contaId, repo, deps } = await assinante(undefined, 'anual')
    const periodoAte = (await repo.obter())!.periodoAte!
    expect(periodoAte).toBe(somarUmAno(AGORA))
    const janela = await lerJanelaDeCancelamento(deps(DEPOIS_DA_GARANTIA))
    expect(janela.oferta).toBeNull()
    expect(janela.funcionaAte).toBe(periodoAte)
    expect((await aceitar(deps(DEPOIS_DA_GARANTIA))).status).toBe(409)
    expect(await repositorioDePermanencia(d1, contaId).jaTeveOferta()).toBe(false)

    // Mesmo com `viuOferta` (tela adulterada), o cancelamento do anual não gasta a oferta.
    const resposta = await cancelarAssinatura(
      pedido({ confirmar: true, motivo: 'preco', viuOferta: true }),
      deps(DEPOIS_DA_GARANTIA),
    )
    expect(resposta.status).toBe(200)
    expect(await repositorioDePermanencia(d1, contaId).jaTeveOferta()).toBe(false)
    expect((await repo.obter())!).toMatchObject({
      ciclo: 'anual',
      canceladaEm: DEPOIS_DA_GARANTIA,
      proximaCobrancaEm: null,
      periodoAte,
    })
    expect((await repo.resumo(periodoAte - DIA_MS)).situacao).toBe('ativa')
  })

  it('cancelar sem ter visto a oferta não a gasta', async () => {
    const { d1, contaId, deps } = await assinante()
    await cancelarAssinatura(
      pedido({ confirmar: true, motivo: 'sem_tempo' }),
      deps(DEPOIS_DA_GARANTIA),
    )
    expect(await repositorioDePermanencia(d1, contaId).jaTeveOferta()).toBe(false)
  })
})
