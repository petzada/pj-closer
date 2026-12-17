// Vendedor adicional pelo Pix Automático: assinatura e adicional na mesma conta, contra o
// repositório real (D1 em memória) e a Woovi simulada.
import { beforeAll, describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../assinatura'
import { DIA_MS } from '../../contratos/tempo'
import type { IdConta } from '../../contratos/conta'
import { repositorioDeAdicionais } from '../../db/repos/adicionais/adicionais'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import { encerrarRecorrenciasDosAdicionais, iniciarPixDoAdicional } from './adicional'
import {
  adicionalDoIdentificador,
  comentarioDoAdicional,
  contaDoIdentificador,
  identificadorDaRecorrencia,
  identificadorDoAdicional,
} from './dependencias'
import {
  cancelarPixAutomatico,
  iniciarPixAutomatico,
  receberAvisoDaWoovi,
  tratarAvisoDaWoovi,
  type DadosDoPagador,
} from '.'
import { WooviSimulada, chavesDeTeste, filaDeTeste } from './testes/woovi-simulada'
import { repositorioDeDevolucoes } from '../../db/repos/devolucoes/devolucoes'
import { avisosPendentes } from '../../db/repos/fundador/avisos'
import { comprarAdicionalNoCartao } from '../abacatepay/adicional'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../abacatepay/testes/simulada'
import { encerrarRecorrenciaAntiga } from './encerrar'
import { conferirParcelasDoAdicional } from './conferencia'
import type { Adicional } from '../../db/repos/adicionais/adicionais'
import { repositorioDePermanencia } from '../../db/repos/permanencia/permanencia'
import { daConta } from '../../db/dono'
import { adicionais } from '../../db/esquema'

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
const USUARIO = { nome: 'Ana Souza', email: 'ana@teste.invalid' }

let chaves: Awaited<ReturnType<typeof chavesDeTeste>>
beforeAll(async () => {
  chaves = await chavesDeTeste()
})

let base = Date.UTC(2033, 0, 1)
function instante(): number {
  base += 40 * DIA_MS
  return base
}

function cenario() {
  const d1 = bancoDeTeste()
  const woovi = new WooviSimulada()
  const fila = filaDeTeste()
  return { d1, woovi, fila, deps: { d1, woovi, plano: FOLGADO } }
}
type Cenario = ReturnType<typeof cenario>

async function entregar(c: Cenario, corpo: unknown, agora: number) {
  const bruto = JSON.stringify(corpo)
  const pedido = new Request('https://pj-closer.teste/api/pagamento/pix/aviso', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-webhook-signature': await chaves.assinar(bruto),
    },
    body: bruto,
  })
  const antes = c.fila.enviados.length
  await receberAvisoDaWoovi(pedido, {
    d1: c.d1,
    fila: c.fila,
    chavePublica: chaves.pemEmBase64,
    agora,
  })
  const tratamentos = []
  for (const evento of c.fila.enviados.slice(antes)) {
    tratamentos.push(await tratarAvisoDaWoovi(evento.avisoId, c.deps, agora))
  }
  return tratamentos
}

/** Conta com assinatura ativa no Pix e um adicional pago no Pix, cada um na sua recorrência. */
async function contaComAdicional(c: Cenario) {
  const agora = instante()
  const contaId = await criarContaDeTeste(c.d1, 'pixv')
  const assinaturas = repositorioDeAssinaturas(c.d1, contaId)
  await iniciarPixAutomatico({ ...c.deps, contaId, usuario: USUARIO, agora }, PAGADOR)
  const recDaAssinatura = (await assinaturas.obter())!.idNoProvedor!
  expect(
    await entregar(c, c.woovi.parcela(recDaAssinatura, { pago: true }), agora + 60_000),
  ).toEqual(['processado'])

  const inicio = await iniciarPixDoAdicional(
    { ...c.deps, contaId, usuario: USUARIO, agora: agora + 2 * 60_000 },
    PAGADOR,
  )
  if (inicio.situacao !== 'aguardando_autorizacao') throw new Error(inicio.situacao)
  const adicionalId = inicio.adicionalId
  const recDoAdicional = (await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!
    .idNoProvedor!
  expect(recDoAdicional).not.toBe(recDaAssinatura)
  return {
    contaId: contaId as IdConta,
    assinaturas,
    adicionalId,
    recDaAssinatura,
    recDoAdicional,
    agora,
  }
}

describe('contrato e identificador da recorrência do adicional', () => {
  it('comentário próprio por adicional, diferente do da assinatura e com menos de 30 caracteres', async () => {
    const c = cenario()
    const { recDaAssinatura, recDoAdicional, contaId, agora } = await contaComAdicional(c)
    await entregar(c, c.woovi.parcela(recDoAdicional, { pago: true }), agora + 5 * 60_000)
    const daAssinatura = c.woovi.recorrencias.get(recDaAssinatura)!.corpo.comment
    const doAdicional = c.woovi.recorrencias.get(recDoAdicional)!.corpo.comment as string
    expect(daAssinatura).toBe('Assinatura mensal PJ Closer')
    expect(doAdicional).not.toBe(daAssinatura)
    expect(doAdicional.length).toBeLessThan(30)

    // O segundo adicional da mesma conta (o mesmo CPF) leva outro contrato.
    const segundo = await iniciarPixDoAdicional(
      { ...c.deps, contaId, usuario: USUARIO, agora: agora + DIA_MS },
      PAGADOR,
    )
    if (segundo.situacao !== 'aguardando_autorizacao') throw new Error(segundo.situacao)
    const recDoSegundo = (await repositorioDeAdicionais(c.d1, contaId).obter(segundo.adicionalId))!
      .idNoProvedor!
    expect(c.woovi.recorrencias.get(recDoSegundo)!.corpo.comment).not.toBe(doAdicional)
    expect(comentarioDoAdicional(crypto.randomUUID())).toMatch(/^PJ Closer vendedor [0-9a-f]{8}$/)
  })

  it('o identificador do adicional nunca é lido como conta, e o da assinatura nunca como adicional', () => {
    const adicionalId = crypto.randomUUID()
    const doAdicional = identificadorDoAdicional(adicionalId)
    expect(doAdicional).toMatch(/^pj-closer-v-/)
    expect(contaDoIdentificador(doAdicional)).toBeNull()
    expect(adicionalDoIdentificador(doAdicional)).toBe(adicionalId)

    const contaId = 'conta-123'
    const daAssinatura = identificadorDaRecorrencia(contaId)
    expect(contaDoIdentificador(daAssinatura)).toBe(contaId)
    expect(adicionalDoIdentificador(daAssinatura)).toBeNull()
    // Conta cujo id começa com "v-" segue sendo assinatura (o adicional exige um UUID depois do "v-").
    expect(contaDoIdentificador(identificadorDaRecorrencia('v-abc'))).toBe('v-abc')
  })
})

describe('avisos da Woovi com assinatura e adicional na mesma conta', () => {
  it('a parcela do adicional ativa o vendedor sem tocar na assinatura; repetir não muda nada', async () => {
    const c = cenario()
    const { contaId, assinaturas, adicionalId, recDoAdicional, agora } = await contaComAdicional(c)
    const antes = await assinaturas.obter()
    const historico = (await assinaturas.historico()).length

    const aviso = c.woovi.parcela(recDoAdicional, { pago: true })
    expect(await entregar(c, aviso, agora + 5 * 60_000)).toEqual(['processado'])
    await entregar(c, aviso, agora + 6 * 60_000)

    const adicionais = repositorioDeAdicionais(c.d1, contaId)
    expect((await adicionais.obter(adicionalId))!.estado).toBe('ativo')
    expect(await adicionais.pagamentos(adicionalId)).toHaveLength(1)
    expect((await assinaturas.obter())!.periodoAte).toBe(antes!.periodoAte)
    expect(await assinaturas.historico()).toHaveLength(historico)
  })

  it('a recusa e a revogação do adicional não tocam na assinatura; as da assinatura não tocam no adicional', async () => {
    const c = cenario()
    const { contaId, assinaturas, adicionalId, recDoAdicional, recDaAssinatura, agora } =
      await contaComAdicional(c)
    await entregar(c, c.woovi.parcela(recDoAdicional, { pago: true }), agora + 5 * 60_000)
    const adicionais = repositorioDeAdicionais(c.d1, contaId)

    // Recusa do banco na parcela da assinatura: o adicional segue ativo.
    await entregar(
      c,
      c.woovi.parcela(recDaAssinatura, { pago: false, motivo: 'AM04' }),
      agora + DIA_MS,
    )
    expect((await adicionais.obter(adicionalId))!.estado).toBe('ativo')

    // Recusa na parcela do adicional: só ele sai do ativo.
    const situacaoDaAssinatura = (await assinaturas.resumo(agora + DIA_MS)).situacao
    await entregar(
      c,
      c.woovi.parcela(recDoAdicional, { pago: false, motivo: 'AM04' }),
      agora + DIA_MS + 1,
    )
    expect((await adicionais.obter(adicionalId))!.estado).not.toBe('ativo')
    expect((await assinaturas.resumo(agora + DIA_MS + 1)).situacao).toBe(situacaoDaAssinatura)

    // Revogação no banco da autorização do adicional: ele é cancelado; a assinatura, não.
    await entregar(c, c.woovi.revogar(recDoAdicional), agora + 2 * DIA_MS)
    expect((await adicionais.obter(adicionalId))!.canceladoEm).not.toBeNull()
    expect((await assinaturas.obter())!.canceladaEm ?? null).toBeNull()
  })

  it('cancelar o Pix da assinatura cancela os adicionais e as recorrências deles na Woovi', async () => {
    const c = cenario()
    const { contaId, adicionalId, recDoAdicional, recDaAssinatura, agora } =
      await contaComAdicional(c)
    await entregar(c, c.woovi.parcela(recDoAdicional, { pago: true }), agora + 5 * 60_000)

    const r = await cancelarPixAutomatico({ ...c.deps, contaId, agora: agora + DIA_MS })
    expect(r.resultado).not.toBe('sem_assinatura')
    expect(c.woovi.canceladas).toEqual(expect.arrayContaining([recDaAssinatura, recDoAdicional]))
    const adicional = (await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!
    expect(adicional.canceladoEm).toBe(agora + DIA_MS)
    expect(adicional.proximaCobrancaEm).toBeNull()
  })
})

describe('rede de segurança das recorrências do adicional', () => {
  it('encerra a recorrência viva de adicional encerrado há muito tempo, e só uma vez', async () => {
    const c = cenario()
    const { contaId, adicionalId, recDoAdicional, agora } = await contaComAdicional(c)
    // Encerrado há 10 dias, com a recorrência ainda viva na Woovi (a cascata falhou).
    await daConta(c.d1, contaId).atualizar(adicionais, {
      estado: 'encerrado',
      encerradoEm: agora,
      atualizadoEm: agora,
    })
    const deps = { d1: c.d1, woovi: c.woovi, plano: FOLGADO }

    // O banco dos testes é compartilhado: outros adicionais encerrados entram na mesma rodada.
    expect((await encerrarRecorrenciasDosAdicionais(deps)).falhas).toBe(0)
    expect(c.woovi.canceladas).toContain(recDoAdicional)
    expect(
      (await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!.recorrenciaEncerrada,
    ).toBe(recDoAdicional)
    expect(await encerrarRecorrenciasDosAdicionais(deps)).toEqual({
      conferidas: 0,
      falhas: 0,
    })
  })
})

describe('devolução do desconto de permanência do adicional', () => {
  it('é esperada: fecha a pendência e não alerta o fundador', async () => {
    const c = cenario()
    const { contaId, assinaturas, adicionalId, recDoAdicional, agora } = await contaComAdicional(c)
    const assinatura = (await assinaturas.obter())!
    const permanencia = repositorioDePermanencia(c.d1, contaId)
    await permanencia.aceitar({
      assinaturaId: assinatura.id,
      meio: 'pix_automatico',
      precoBaseCentavos: 9_700,
      periodoAte: assinatura.periodoAte!,
      agora,
    })
    await permanencia.aceitarNosAdicionais([{ id: adicionalId, precoCentavos: 3_700 }], agora)
    // A parcela do Pix vem cheia: os 30% (R$ 11,10) ficam para o fundador devolver.
    const parcela = c.woovi.parcela(recDoAdicional, { pago: true })
    expect(await entregar(c, parcela, agora + 60_000)).toEqual(['processado'])
    const [primeira] = await permanencia.descontosDoAdicional(adicionalId)
    expect(primeira).toMatchObject({ estado: 'aplicada', valorCentavos: 1_110 })
    const devolucoes = repositorioDeDevolucoes(c.d1, contaId)
    expect(await devolucoes.obter('desconto_de_permanencia', primeira.id)).toMatchObject({
      estado: 'a_devolver',
      valorCentavos: 1_110,
    })

    // O fundador devolve pelo painel da Woovi; o aviso da devolução chega.
    const idDaDevolucao = `D${crypto.randomUUID()}`
    const quando = agora + DIA_MS
    const tratamentos = await entregar(
      c,
      {
        event: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
        refundTransaction: { endToEndId: idDaDevolucao, value: 1_110, type: 'REFUND' },
        originalTransaction: {
          endToEndId: `E2E${parcela.globalID as string}`,
          globalID: `transacao-${crypto.randomUUID()}`,
        },
      },
      quando,
    )
    expect(tratamentos).toEqual(['processado'])
    expect(
      (await avisosPendentes(c.d1, quando, 1_000)).filter((a) => a.chave.includes(idDaDevolucao)),
    ).toEqual([])
    expect(await devolucoes.obter('desconto_de_permanencia', primeira.id)).toMatchObject({
      estado: 'devolvida',
      forma: 'aviso_da_woovi',
    })
    expect((await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!.estado).toBe('ativo')
  })
})

describe('troca do Pix para o cartão na compra aberta', () => {
  const outroCartao = { token: TOKEN_DE_TESTE, cpf: CPF_DE_TESTE, celular: CELULAR_DE_TESTE }
  /** O que a rota passa: conferir a parcela paga e encerrar a recorrência, na Woovi simulada. */
  const naWoovi = (c: Cenario, contaId: IdConta, agora: number) => ({
    encerrarRecorrencia: (id: string) => encerrarRecorrenciaAntiga(c.woovi, id),
    conferirRecorrencia: async (a: Adicional) =>
      (
        await conferirParcelasDoAdicional(
          { d1: c.d1, woovi: c.woovi },
          { contaId, adicionalId: a.id },
          a.idNoProvedor!,
          agora,
        )
      ).aplicadas > 0,
  })

  it('com a parcela do Pix já paga e o aviso atrasado, aplica o Pix e não cobra o cartão', async () => {
    const c = cenario()
    const { contaId, adicionalId, recDoAdicional, agora } = await contaComAdicional(c)
    // A pessoa pagou o QR; o aviso da Woovi ainda não chegou.
    c.woovi.parcela(recDoAdicional, { pago: true })
    const api = new AbacatePaySimulada()
    const quando = agora + 3 * 60_000
    const compra = await comprarAdicionalNoCartao(
      { d1: c.d1, api, ...naWoovi(c, contaId, quando) },
      { contaId, usuario: USUARIO, cartao: outroCartao, consentimento: true, agora: quando },
    )
    expect(compra).toEqual({ resultado: 'pago', adicionalId })
    expect(api.pedidosDeCobranca).toEqual([])
    expect(c.woovi.canceladas).not.toContain(recDoAdicional)
    expect((await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!).toMatchObject({
      estado: 'ativo',
      meio: 'pix_automatico',
    })
  })

  it('a recorrência sai na Woovi antes; a parcela que chega depois não soma mês e vai ao fundador', async () => {
    const c = cenario()
    const { contaId, adicionalId, recDoAdicional, agora } = await contaComAdicional(c)
    const compra = await comprarAdicionalNoCartao(
      { d1: c.d1, api: new AbacatePaySimulada(), ...naWoovi(c, contaId, agora + 3 * 60_000) },
      {
        contaId,
        usuario: USUARIO,
        cartao: outroCartao,
        consentimento: true,
        agora: agora + 3 * 60_000,
      },
    )
    expect(compra).toEqual({ resultado: 'pago', adicionalId })
    expect(c.woovi.canceladas).toContain(recDoAdicional)
    const adicionais = repositorioDeAdicionais(c.d1, contaId)
    const pago = (await adicionais.obter(adicionalId))!
    expect(pago).toMatchObject({ estado: 'ativo', meio: 'cartao' })

    // A pessoa aprova o QR antigo depois: a parcela chega e nada muda no vendedor.
    await entregar(c, c.woovi.parcela(recDoAdicional, { pago: true }), agora + 5 * 60_000)
    const depois = (await adicionais.obter(adicionalId))!
    expect(depois.periodoAte).toBe(pago.periodoAte)
    expect(depois.meio).toBe('cartao')
    expect(await adicionais.pagamentos(adicionalId)).toHaveLength(1)
    const alertas = (await avisosPendentes(c.d1, agora + 6 * 60_000, 1_000)).filter((a) =>
      a.chave.startsWith('adicional-reembolso:'),
    )
    expect(alertas).toHaveLength(1)
  })

  it('o aviso do Pix que ativa a compra durante a troca não faz a recorrência ser cancelada', async () => {
    const c = cenario()
    const { contaId, adicionalId, recDoAdicional, agora } = await contaComAdicional(c)
    const api = new AbacatePaySimulada()
    const quando = agora + 3 * 60_000
    const compra = await comprarAdicionalNoCartao(
      {
        d1: c.d1,
        api,
        encerrarRecorrencia: (id: string) => encerrarRecorrenciaAntiga(c.woovi, id),
        // O aviso chega entre a leitura da compra e a conferência, que então não aplica nada.
        conferirRecorrencia: async () => {
          await entregar(c, c.woovi.parcela(recDoAdicional, { pago: true }), quando)
          return false
        },
      },
      { contaId, usuario: USUARIO, cartao: outroCartao, consentimento: true, agora: quando },
    )
    expect(compra).toEqual({ resultado: 'pago', adicionalId })
    expect(api.pedidosDeCobranca).toEqual([])
    expect(c.woovi.canceladas).not.toContain(recDoAdicional)
    expect((await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!).toMatchObject({
      estado: 'ativo',
      meio: 'pix_automatico',
    })
  })

  it('sem como encerrar a recorrência, a compra não troca de meio', async () => {
    const c = cenario()
    const { contaId, adicionalId, agora } = await contaComAdicional(c)
    await expect(
      comprarAdicionalNoCartao(
        { d1: c.d1, api: new AbacatePaySimulada() },
        {
          contaId,
          usuario: USUARIO,
          cartao: outroCartao,
          consentimento: true,
          agora: agora + 3 * 60_000,
        },
      ),
    ).rejects.toThrow()
    expect((await repositorioDeAdicionais(c.d1, contaId).obter(adicionalId))!.meio).toBe(
      'pix_automatico',
    )
  })
})
