import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import {
  acoesAdministrativas,
  avisosAoFundador,
  descontosDePermanencia,
  devolucoesDePix,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAssinaturas } from '../assinaturas/assinaturas'
import {
  devolucoesPendentes,
  marcarDevolvida,
  repositorioDeDevolucoes,
} from '../devolucoes/devolucoes'
import { repositorioDePermanencia } from './permanencia'

let sequencia = 0
function idCobranca(): string {
  sequencia += 1
  return `perm-${sequencia}-${crypto.randomUUID().slice(0, 8)}`
}

/** Conta com assinatura paga em `agora`, no meio pedido, pelo preço único (R$ 97). */
async function assinante(meio: 'cartao' | 'pix_automatico', agora: number) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, `perm-${meio}`)
  const repo = repositorioDeAssinaturas(d1, contaId)
  expect((await repo.reservarVaga({ meio, agora })).resultado).toBe('reservada')
  const provedor = meio === 'cartao' ? 'abacatepay' : 'woovi'
  const idNoProvedor = idCobranca()
  if (meio === 'cartao') await repo.registrarCobrancaCriada({ provedor, idNoProvedor, agora })
  const pago = await repo.registrarPagamentoConfirmado({
    provedor,
    idNoProvedor,
    valorCentavos: 9_700,
    pagoEm: agora,
    agora,
  })
  expect(pago.resultado).toBe('aplicado')
  const assinatura = (await repo.obter())!
  return { d1, contaId, repo, assinatura, permanencia: repositorioDePermanencia(d1, contaId) }
}

async function aceitar(conta: Awaited<ReturnType<typeof assinante>>, agora: number) {
  return conta.permanencia.aceitar({
    assinaturaId: conta.assinatura.id,
    meio: conta.assinatura.meio,
    precoBaseCentavos: conta.assinatura.precoCentavos,
    periodoAte: conta.assinatura.periodoAte!,
    agora,
  })
}

async function avisosDaConta(d1: D1Database, chave: string) {
  return global(d1).selecionar(avisosAoFundador, eq(avisosAoFundador.chave, chave))
}

/** Cobra a renovação do cartão em `quando` e confirma pelo valor que a cobrança pediu. */
async function renovarNoCartao(conta: Awaited<ReturnType<typeof assinante>>, quando: number) {
  const idNoProvedor = idCobranca()
  const aberta = await conta.repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor,
    agora: quando,
  })
  const pago = await conta.repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: quando,
    agora: quando,
  })
  return { valor: aberta!.valorCentavos, resultado: pago.resultado, idNoProvedor }
}

describe('oferta de permanência', () => {
  it('aceitar grava a oferta e 2 parcelas de 30%; repetir devolve a mesma, sem outro aviso', async () => {
    const agora = Date.now()
    const conta = await assinante('cartao', agora)
    const primeira = await aceitar(conta, agora + DIA_MS)
    expect(primeira.resultado).toBe('aceita')
    if (primeira.resultado !== 'aceita') return
    expect(primeira.permanencia.oferta).toMatchObject({ percentual: 30, precoBaseCentavos: 9_700 })
    expect(primeira.permanencia.descontos.map((d) => [d.ordem, d.valorCentavos, d.estado])).toEqual(
      [
        [1, 2_910, 'prevista'],
        [2, 2_910, 'prevista'],
      ],
    )
    const repetida = await aceitar(conta, agora + 2 * DIA_MS)
    expect(repetida.resultado).toBe('repetida')
    expect(await conta.permanencia.jaTeveOferta()).toBe(true)
    expect(await avisosDaConta(conta.d1, `permanencia:${conta.contaId}`)).toHaveLength(1)
  })

  it('a oferta é uma só: quem cancelou depois de vê-la não pode aceitar depois', async () => {
    const agora = Date.now()
    const conta = await assinante('cartao', agora)
    await conta.permanencia.recusar({
      assinaturaId: conta.assinatura.id,
      precoBaseCentavos: 9_700,
      agora,
    })
    // Recusar de novo não muda nada.
    await conta.permanencia.recusar({
      assinaturaId: conta.assinatura.id,
      precoBaseCentavos: 9_700,
      agora: agora + 1,
    })
    expect(await conta.permanencia.jaTeveOferta()).toBe(true)
    expect((await aceitar(conta, agora + 2)).resultado).toBe('ja_usada')
    expect((await conta.permanencia.obter())!.descontos).toEqual([])
  })

  it('cartão: as 2 próximas cobranças saem com 30% e a terceira volta ao preço', async () => {
    const agora = Date.now()
    const conta = await assinante('cartao', agora)
    await aceitar(conta, agora + DIA_MS)

    let periodoAte = (await conta.repo.obter())!.periodoAte!
    const primeira = await renovarNoCartao(conta, periodoAte)
    expect(primeira).toMatchObject({ valor: 6_790, resultado: 'aplicado' })
    periodoAte = (await conta.repo.obter())!.periodoAte!
    const segunda = await renovarNoCartao(conta, periodoAte)
    expect(segunda).toMatchObject({ valor: 6_790, resultado: 'aplicado' })
    periodoAte = (await conta.repo.obter())!.periodoAte!
    const terceira = await renovarNoCartao(conta, periodoAte)
    expect(terceira).toMatchObject({ valor: 9_700, resultado: 'aplicado' })

    const { descontos } = (await conta.permanencia.obter())!
    expect(descontos.map((d) => d.estado)).toEqual(['aplicada', 'aplicada'])
    // O preço da assinatura nunca mudou: o desconto não trava preço.
    expect((await conta.repo.obter())!.precoCentavos).toBe(9_700)
  })

  it('cartão: a nova tentativa depois de uma falha leva o mesmo desconto', async () => {
    const agora = Date.now()
    const conta = await assinante('cartao', agora)
    await aceitar(conta, agora + DIA_MS)
    const periodoAte = (await conta.repo.obter())!.periodoAte!

    const recusada = idCobranca()
    const aberta = await conta.repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: recusada,
      agora: periodoAte,
    })
    expect(aberta!.valorCentavos).toBe(6_790)
    await conta.repo.registrarFalhaDeCobranca({
      provedor: 'abacatepay',
      idNoProvedor: recusada,
      agora: periodoAte,
      erro: 'recusado',
    })
    const novaTentativa = await renovarNoCartao(conta, periodoAte + DIA_MS)
    expect(novaTentativa).toMatchObject({ valor: 6_790, resultado: 'aplicado' })
    const { descontos } = (await conta.permanencia.obter())!
    expect(descontos.map((d) => d.estado)).toEqual(['aplicada', 'prevista'])
  })

  it('Pix: cada parcela paga vira pendência com um aviso só, mesmo com o aviso repetido', async () => {
    const agora = Date.now()
    const conta = await assinante('pix_automatico', agora)
    await aceitar(conta, agora + DIA_MS)

    const periodoAte = (await conta.repo.obter())!.periodoAte!
    const parcela = idCobranca()
    const pagar = (quando: number) =>
      conta.repo.registrarPagamentoConfirmado({
        provedor: 'woovi',
        idNoProvedor: parcela,
        valorCentavos: 9_700,
        pagoEm: periodoAte,
        agora: quando,
      })
    expect((await pagar(periodoAte)).resultado).toBe('aplicado')
    expect((await pagar(periodoAte + HORA_MS)).resultado).toBe('repetido')

    const { descontos } = (await conta.permanencia.obter())!
    expect(descontos.map((d) => d.estado)).toEqual(['aplicada', 'prevista'])
    expect(await avisosDaConta(conta.d1, `permanencia-pix:${descontos[0].id}`)).toHaveLength(1)

    const pendentes = (await devolucoesPendentes(conta.d1, { estados: ['a_devolver'] })).filter(
      (d) => d.contaId === conta.contaId,
    )
    expect(pendentes).toHaveLength(1)
    expect(pendentes[0]).toMatchObject({
      referencia: descontos[0].id,
      valorCentavos: 2_910,
      pagoCentavos: 9_700,
    })

    // A gravação caiu entre a parcela e a fila: a repetição do aviso completa a pendência.
    await daConta(conta.d1, conta.contaId).apagar(
      devolucoesDePix,
      eq(devolucoesDePix.referencia, descontos[0].id),
    )
    expect((await pagar(periodoAte + 2 * HORA_MS)).resultado).toBe('repetido')
    expect(await repositorioDeDevolucoes(conta.d1, conta.contaId).listar()).toEqual([
      expect.objectContaining({ referencia: descontos[0].id, estado: 'a_devolver' }),
    ])
    expect(await avisosDaConta(conta.d1, `permanencia-pix:${descontos[0].id}`)).toHaveLength(1)
  })

  it('Pix: a pendência mora só na fila única; "Já devolvi" fecha uma vez e audita', async () => {
    const agora = Date.now()
    const conta = await assinante('pix_automatico', agora)
    await aceitar(conta, agora + DIA_MS)
    const periodoAte = (await conta.repo.obter())!.periodoAte!
    await conta.repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 9_700,
      pagoEm: periodoAte,
      agora: periodoAte,
    })
    const [parcela] = (await conta.permanencia.obter())!.descontos
    const fila = await repositorioDeDevolucoes(conta.d1, conta.contaId).listar()
    expect(fila).toEqual([
      expect.objectContaining({
        origem: 'desconto_de_permanencia',
        referencia: parcela.id,
        estado: 'a_devolver',
        valorCentavos: 2_910,
        pagamentoId: parcela.pagamentoId,
      }),
    ])
    // A lista única dos alertas mostra a parcela.
    expect(
      (await devolucoesPendentes(conta.d1, { estados: ['a_devolver'] })).some(
        (d) => d.id === fila[0].id,
      ),
    ).toBe(true)

    const fundador = await criarContaDeTeste(conta.d1, 'fundador')
    expect(
      await marcarDevolvida(conta.d1, { id: fila[0].id, autor: fundador, agora: periodoAte + 1 }),
    ).toBe('devolvida')
    expect(
      await marcarDevolvida(conta.d1, { id: fila[0].id, autor: fundador, agora: periodoAte + 2 }),
    ).toBe('ja_devolvida')
    // A parcela da permanência não guarda a pendência: continua `aplicada`.
    expect((await conta.permanencia.obter())!.descontos[0].estado).toBe('aplicada')
    const auditoria = await global(conta.d1).selecionar(
      acoesAdministrativas,
      eq(acoesAdministrativas.contaAlvo, conta.contaId),
    )
    expect(auditoria.map((a) => a.tipo)).toEqual(['registrar_devolucao_de_pix'])
    // O reembolso desconta o que já voltou.
    expect(
      await repositorioDeDevolucoes(conta.d1, conta.contaId).descontoJaDevolvido(
        parcela.pagamentoId!,
      ),
    ).toBe(2_910)
  })

  it('Pix: o aviso da Woovi com o valor do desconto fecha a pendência; outro valor não', async () => {
    const agora = Date.now()
    const conta = await assinante('pix_automatico', agora)
    await aceitar(conta, agora + DIA_MS)
    const periodoAte = (await conta.repo.obter())!.periodoAte!
    await conta.repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 9_700,
      pagoEm: periodoAte,
      agora: periodoAte,
    })
    const [parcela] = (await conta.permanencia.obter())!.descontos
    const devolucoes = repositorioDeDevolucoes(conta.d1, conta.contaId)
    const pagamento = { id: parcela.pagamentoId!, valorCentavos: 9_700 }
    // Devolução do valor inteiro é reembolso, não o desconto.
    expect(await devolucoes.fecharPeloAvisoDaWoovi(pagamento, 9_700, periodoAte)).toBe(false)
    expect(await devolucoes.fecharPeloAvisoDaWoovi(pagamento, 2_000, periodoAte)).toBe(false)
    expect(await devolucoes.fecharPeloAvisoDaWoovi(pagamento, 2_910, periodoAte)).toBe(true)
    // Repetido: continua reconhecido como a devolução do desconto.
    expect(await devolucoes.fecharPeloAvisoDaWoovi(pagamento, 2_910, periodoAte)).toBe(true)
    expect((await devolucoes.listar())[0]).toMatchObject({
      estado: 'devolvida',
      forma: 'aviso_da_woovi',
    })
    expect(await devolucoes.descontoJaDevolvido(pagamento.id)).toBe(2_910)
  })

  it('Pix: parcela paga antes do aceite não leva desconto', async () => {
    const agora = Date.now()
    const conta = await assinante('pix_automatico', agora)
    const periodoAte = (await conta.repo.obter())!.periodoAte!
    await aceitar(conta, periodoAte + HORA_MS)
    await conta.repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 9_700,
      pagoEm: periodoAte,
      agora: periodoAte + 2 * HORA_MS,
    })
    const { descontos } = (await conta.permanencia.obter())!
    expect(descontos.map((d) => d.estado)).toEqual(['prevista', 'prevista'])
  })

  it('cancelar depois de aceitar tira as parcelas que ainda não foram cobradas', async () => {
    const agora = Date.now()
    const conta = await assinante('cartao', agora)
    await aceitar(conta, agora + DIA_MS)
    await conta.repo.registrarCancelamento({ agora: agora + 2 * DIA_MS, pedidoPeloUsuario: true })
    const { descontos } = (await conta.permanencia.obter())!
    expect(descontos.map((d) => d.estado)).toEqual(['cancelada', 'cancelada'])
    const periodoAte = (await conta.repo.obter())!.periodoAte!
    expect(await conta.permanencia.proximaPrevista(conta.assinatura.id, periodoAte)).toBeNull()
  })

  it('passado o prazo, a parcela que sobrou não vale mais', async () => {
    const agora = Date.now()
    const conta = await assinante('cartao', agora)
    const resultado = await aceitar(conta, agora + DIA_MS)
    if (resultado.resultado !== 'aceita') throw new Error('não aceitou')
    const validaAte = resultado.permanencia.oferta.validaAte!
    expect(await conta.permanencia.proximaPrevista(conta.assinatura.id, validaAte)).not.toBeNull()
    expect(await conta.permanencia.proximaPrevista(conta.assinatura.id, validaAte + 1)).toBeNull()
  })
})

testarIsolamento('oferta de permanência', {
  async semear(d1, contaA) {
    const agora = Date.now()
    const repo = repositorioDeAssinaturas(d1, contaA)
    await repo.reservarVaga({ meio: 'pix_automatico', agora })
    await repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idCobranca(),
      valorCentavos: 9_700,
      pagoEm: agora,
      agora,
    })
    const a = (await repo.obter())!
    await repositorioDePermanencia(d1, contaA).aceitar({
      assinaturaId: a.id,
      meio: a.meio,
      precoBaseCentavos: a.precoCentavos,
      periodoAte: a.periodoAte!,
      agora,
    })
    const [desconto] = await daConta(d1, contaA).selecionar(descontosDePermanencia)
    return { assinaturaId: a.id, descontoId: desconto.id }
  },
  tentativas: {
    'ler a oferta de A': (d1, contaB) => repositorioDePermanencia(d1, contaB).obter(),
    'a próxima parcela de A': (d1, contaB, { assinaturaId }) =>
      repositorioDePermanencia(d1, contaB).proximaPrevista(assinaturaId, Date.now()),
    'ligar a parcela de A a uma cobrança': async (d1, contaB, { descontoId }) => {
      await repositorioDePermanencia(d1, contaB).ligarCobranca(descontoId, 'x', Date.now())
      return null
    },
    'cancelar as parcelas pela conta B': (d1, contaB) =>
      repositorioDePermanencia(d1, contaB).encerrarPrevistas(Date.now()),
    'ler a tabela pelo escopo de B': async (d1, contaB) =>
      await daConta(d1, contaB).selecionar(descontosDePermanencia),
  },
})
