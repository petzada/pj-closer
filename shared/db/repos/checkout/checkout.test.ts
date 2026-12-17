import { beforeEach, describe, expect, it } from 'vitest'
import type { PagamentoDoCheckout } from '../../../contratos/checkout'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { registroDoCheckout } from './checkout'

/** Ids únicos por teste: o D1 do arquivo é o mesmo entre os testes. */
let rodada = 0
beforeEach(() => {
  rodada += 1
})
const pc = (nome: string) => `pc-${rodada}-${nome}`

function novo(id: string, extra: Partial<PagamentoDoCheckout> = {}): PagamentoDoCheckout {
  return {
    id,
    pedido: {
      plano: 'crescimento',
      meio: 'cartao',
      agentesAdicionais: 1,
      pacotesDeEmpresasExtras: 2,
    },
    valorCentavos: 69_700 + 19_700 + 2 * 9_700,
    estado: 'aguardando',
    criadoEm: 1_000,
    pix: null,
    ...extra,
  }
}

const pix = {
  idNoProvedor: 'rec-teste-1',
  copiaECola: '00020126-pix-de-teste',
  expiraEm: 9_000,
  mandatoCanceladoEm: null,
}

describe('registro do checkout no D1', () => {
  it('abre em ordem, substitui o aberto e devolve o pedido e o Pix como gravados', async () => {
    const d1 = bancoDeTeste()
    const registro = registroDoCheckout(d1, await criarContaDeTeste(d1))
    expect(await registro.listar()).toEqual([])

    expect(await registro.abrir(novo(pc('1')), null)).toBe(true)
    const comPix = novo(pc('2'), {
      pedido: { plano: 'escala', meio: 'pix', agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 },
      valorCentavos: 149_700,
      criadoEm: 2_000,
      pix,
    })
    expect(await registro.abrir(comPix, pc('1'))).toBe(true)

    expect(await registro.listar()).toEqual([{ ...novo(pc('1')), estado: 'substituida' }, comPix])
  })

  it('dois cliques ao mesmo tempo: só o primeiro grava; anterior que não é o mais novo é recusado', async () => {
    const d1 = bancoDeTeste()
    const registro = registroDoCheckout(d1, await criarContaDeTeste(d1))
    const [a, b] = await Promise.all([
      registro.abrir(novo(pc('a')), null),
      registro.abrir(novo(pc('b')), null),
    ])
    expect([a, b].sort()).toEqual([false, true])
    const primeiro = (await registro.listar())[0]!.id
    expect(await registro.abrir(novo(pc('c')), primeiro)).toBe(true)
    // A tela ainda via o primeiro como o mais novo: outro pedido passou na frente.
    expect(await registro.abrir(novo(pc('d')), primeiro)).toBe(false)
    expect(await registro.abrir(novo(pc('e')), 'nao-existe')).toBe(false)
    expect((await registro.listar()).map((p) => p.id)).toEqual([primeiro, pc('c')])
  })

  it('troca de estado com trava otimista e no máximo um pago por conta (repetição segura)', async () => {
    const d1 = bancoDeTeste()
    const registro = registroDoCheckout(d1, await criarContaDeTeste(d1))
    await registro.abrir(novo(pc('1')), null)
    await registro.abrir(
      novo(pc('2'), { pedido: { ...novo('').pedido, meio: 'pix' }, pix }),
      pc('1'),
    )

    expect(await registro.trocarEstado(pc('2'), 'aguardando', 'paga')).toBe(true)
    // O mesmo aviso de novo: o estado já não é `aguardando`.
    expect(await registro.trocarEstado(pc('2'), 'aguardando', 'paga')).toBe(false)
    // O Pix antigo pago depois: não vira outro `paga`.
    expect(await registro.trocarEstado(pc('1'), 'substituida', 'paga')).toBe(false)
    expect(await registro.trocarEstado(pc('1'), 'substituida', 'paga_em_dobro')).toBe(true)
    expect((await registro.listar()).map((p) => p.estado)).toEqual(['paga_em_dobro', 'paga'])
  })
})

describe('mandatos do Pix', () => {
  it('lista os vivos e marca o cancelamento uma vez só (repetição segura)', async () => {
    const d1 = bancoDeTeste()
    const registro = registroDoCheckout(d1, await criarContaDeTeste(d1))
    await registro.abrir(novo(pc('1'), { pix }), null)
    await registro.abrir(novo(pc('2')), pc('1'))
    const pix3 = { ...pix, idNoProvedor: 'rec-teste-3' }
    await registro.abrir(novo(pc('3'), { pix: pix3 }), pc('2'))
    expect((await registro.mandatosVivos()).map((p) => p.id)).toEqual([pc('1'), pc('3')])

    await registro.marcarMandatoCancelado(pc('1'), 5_000)
    // Repetir não troca a data; pagamento no cartão não tem mandato.
    await registro.marcarMandatoCancelado(pc('1'), 6_000)
    await registro.marcarMandatoCancelado(pc('2'), 6_000)
    expect((await registro.listar())[1]?.pix).toBeNull()
    expect((await registro.mandatosVivos()).map((p) => p.id)).toEqual([pc('3')])
    expect((await registro.listar())[0]?.pix).toEqual({ ...pix, mandatoCanceladoEm: 5_000 })
  })

  it('o órfão de corrida fica `descartada`, fora da sequência e com o mandato a cancelar', async () => {
    const d1 = bancoDeTeste()
    const registro = registroDoCheckout(d1, await criarContaDeTeste(d1))
    await registro.abrir(novo(pc('1')), null)
    const orfao = novo(pc('2'), { pix })
    await registro.descartar(orfao)
    // Repetir não duplica nem lança.
    await registro.descartar(orfao)
    expect((await registro.listar()).map((p) => [p.id, p.estado])).toEqual([
      [pc('1'), 'aguardando'],
      [pc('2'), 'descartada'],
    ])
    expect((await registro.mandatosVivos()).map((p) => p.id)).toEqual([pc('2')])
    // O descartado não é "o mais novo": o próximo pedido vem depois do 1, não dele.
    expect(await registro.abrir(novo(pc('3')), pc('2'))).toBe(false)
    expect(await registro.abrir(novo(pc('3')), pc('1'))).toBe(true)
    expect((await registro.listar()).map((p) => p.estado)).toEqual([
      'substituida',
      'descartada',
      'aguardando',
    ])
  })
})

describe('conta já paga', () => {
  it('não abre outro pagamento, nem com o anterior certo', async () => {
    const d1 = bancoDeTeste()
    const registro = registroDoCheckout(d1, await criarContaDeTeste(d1))
    await registro.abrir(novo(pc('1')), null)
    expect(await registro.trocarEstado(pc('1'), 'aguardando', 'paga')).toBe(true)
    expect(await registro.abrir(novo(pc('2')), pc('1'))).toBe(false)
    expect((await registro.listar()).map((p) => [p.id, p.estado])).toEqual([[pc('1'), 'paga']])
  })
})

testarIsolamento('pagamentos do checkout', {
  async semear(d1, contaA) {
    await registroDoCheckout(d1, contaA).abrir(novo(`pc-${contaA}`, { pix }), null)
    return { id: `pc-${contaA}` }
  },
  tentativas: {
    'listar os pagamentos de A': (d1, contaB) => registroDoCheckout(d1, contaB).listar(),
    'abrir um pagamento depois do de A': (d1, contaB, { id }) =>
      registroDoCheckout(d1, contaB).abrir(novo(`pc-b-${id}`), id),
    'confirmar o pagamento de A': (d1, contaB, { id }) =>
      registroDoCheckout(d1, contaB).trocarEstado(id, 'aguardando', 'paga'),
    'recusar o pagamento de A': (d1, contaB, { id }) =>
      registroDoCheckout(d1, contaB).trocarEstado(id, 'aguardando', 'recusada'),
    'listar os mandatos de A': (d1, contaB) => registroDoCheckout(d1, contaB).mandatosVivos(),
    'descartar com o id do pagamento de A': (d1, contaB, { id }) =>
      registroDoCheckout(d1, contaB).descartar(novo(id, { pix })),
    'cancelar o mandato de A': (d1, contaB, { id }) =>
      registroDoCheckout(d1, contaB).marcarMandatoCancelado(id, 3),
  },
})
