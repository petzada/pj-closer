// Pix Automático pela Woovi contra o repositório real (D1 em memória) e a Woovi simulada.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../assinatura'
import { DIA_MS, HORA_MS } from '../../contratos/tempo'
import type { IdConta } from '../../contratos/conta'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { repositorioDeAvisos } from '../../db/repos/avisos/avisos'
import { repositorioDeDevolucoes } from '../../db/repos/devolucoes/devolucoes'
import { avisosPendentes } from '../../db/repos/fundador/avisos'
import { repositorioDePermanencia } from '../../db/repos/permanencia/permanencia'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../db/testes/isolamento'
import { assinarNoCartao } from '../abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../abacatepay/testes/simulada'
import { avisoAutentico, derDaChavePublica } from './assinatura-do-aviso'
import { lerAviso } from './aviso'
import {
  ErroDaWoovi,
  comentarioDoContrato,
  corpoDaRecorrencia,
  lerParcela,
  lerRecorrencia,
} from './cliente'
import { diaQueAWooviPede } from './iniciar'
import {
  contaDoIdentificador,
  diaDaCobrancaNaWoovi,
  identificadorDaRecorrencia,
} from './dependencias'
import {
  WooviNaoConfigurada,
  cancelarPixAutomatico,
  iniciarPixAutomatico,
  receberAvisoDaWoovi,
  tratarAvisoDaWoovi,
  type DadosDoPagador,
} from '.'
import { ESPERA_DO_REEMBOLSO_PELO_PAINEL_MS, PRAZO_DA_PARCELA_NOVA_MS } from './processar'
import { WooviSimulada, chavesDeTeste, filaDeTeste } from './testes/woovi-simulada'

/** Plano sem limite prático (o banco é compartilhado entre os testes). */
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

let chaves: Awaited<ReturnType<typeof chavesDeTeste>>
beforeAll(async () => {
  chaves = await chavesDeTeste()
})

let instanteBase = Date.UTC(2031, 0, 1)
function instante(): number {
  instanteBase += 40 * DIA_MS
  return instanteBase
}

function cenario() {
  const d1 = bancoDeTeste()
  const woovi = new WooviSimulada()
  const fila = filaDeTeste()
  const deps = { d1, woovi, plano: FOLGADO }
  return { d1, woovi, fila, deps }
}

type Cenario = ReturnType<typeof cenario>

async function iniciar(c: Cenario, contaId: IdConta, agora: number) {
  return iniciarPixAutomatico(
    { ...c.deps, contaId, usuario: { nome: 'Ana Souza', email: 'ana@teste.invalid' }, agora },
    PAGADOR,
  )
}

async function pedidoAssinado(corpo: unknown, assinar = true): Promise<Request> {
  const bruto = JSON.stringify(corpo)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (assinar) headers['x-webhook-signature'] = await chaves.assinar(bruto)
  return new Request('https://pj-closer.teste/api/pagamento/pix/aviso', {
    method: 'POST',
    headers,
    body: bruto,
  })
}

/** Entrega o aviso como a Woovi e roda o consumidor da fila para o que foi publicado. */
async function entregar(c: Cenario, corpo: unknown, agora: number) {
  const antes = c.fila.enviados.length
  const resposta = await receberAvisoDaWoovi(await pedidoAssinado(corpo), {
    d1: c.d1,
    fila: c.fila,
    chavePublica: chaves.pemEmBase64,
    agora,
  })
  const tratamentos = []
  for (const evento of c.fila.enviados.slice(antes)) {
    tratamentos.push(await tratarAvisoDaWoovi(evento.avisoId, c.deps, agora))
  }
  return { resposta, tratamentos }
}

/** Conta com assinatura ativa por Pix Automático. */
async function contaAssinante(c: Cenario, agora = instante()) {
  const contaId = await criarContaDeTeste(c.d1, 'pix')
  const inicio = await iniciar(c, contaId, agora)
  expect(inicio.situacao).toBe('aguardando_autorizacao')
  const repo = repositorioDeAssinaturas(c.d1, contaId)
  const idRecorrencia = (await repo.obter())!.idNoProvedor!
  const aviso = c.woovi.parcela(idRecorrencia, { pago: true })
  const { tratamentos } = await entregar(c, aviso, agora + 60_000)
  expect(tratamentos).toEqual(['processado'])
  return { contaId, repo, idRecorrencia, idParcela: aviso.globalID as string, agora }
}

describe('início do Pix Automático', () => {
  it('reserva do anual com a cobrança no cartão sem resposta: o Pix não abre uma mensal de R$ 342', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix-anual')
    const agora = instante()
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora, ciclo: 'anual' })
    await repo.registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: `cartao:${contaId}:adesao:sem-resposta`,
      agora,
      parcelas: 1,
    })
    await repo.vincularProvedor({ provedor: 'abacatepay', idDoClienteNoProvedor: 'cli', agora })
    const antes = await repo.obter()

    // Passou a espera da troca de meio (15 min), mas a cobrança do anual ainda pode chegar.
    expect(await iniciar(c, contaId, agora + HORA_MS)).toEqual({
      situacao: 'cartao_em_andamento',
    })
    expect(c.woovi.recorrencias.size).toBe(0)
    expect(await repo.obter()).toEqual(antes)
  })

  it('fluxo feliz: reserva, cria a recorrência com o preço do servidor e ativa no pagamento', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()

    const inicio = await iniciar(c, contaId, agora)

    expect(inicio).toMatchObject({
      situacao: 'aguardando_autorizacao',
      valorCentavos: 9_700,
      linkDePagamento: expect.stringContaining('https://'),
    })
    if (inicio.situacao !== 'aguardando_autorizacao') return
    expect(inicio.copiaECola).toMatch(/^000201/)
    expect(inicio.validoAte).toBe(agora + DIA_MS)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const assinatura = (await repo.obter())!
    expect(assinatura).toMatchObject({ meio: 'pix_automatico', provedor: 'woovi' })
    const [recorrencia] = [...c.woovi.recorrencias.values()]
    expect(assinatura.idNoProvedor).toBe(recorrencia.id)
    expect(recorrencia.corpo).toMatchObject({
      value: 9_700,
      type: 'PIX_RECURRING',
      frequency: 'MONTHLY',
      dayGenerateCharge: diaDaCobrancaNaWoovi(agora),
      pixRecurringOptions: { journey: 'PAYMENT_ON_APPROVAL' },
      customer: { name: 'Ana Souza', email: 'ana@teste.invalid', taxID: '52998224725' },
    })
    expect(contaDoIdentificador(recorrencia.identificador)).toBe(contaId)
    expect((await repo.resumo(agora)).situacao).toBe('aguardando_pagamento')

    // O cliente lê o QR code: a Woovi aprova e cobra a primeira parcela.
    const aviso = c.woovi.parcela(recorrencia.id, { pago: true })
    const { resposta, tratamentos } = await entregar(c, aviso, agora + 60_000)

    expect(resposta.status).toBe(200)
    expect(c.fila.enviados.at(-1)?.tipo).toBe('cobranca.aviso')
    expect(tratamentos).toEqual(['processado'])
    const resumo = await repo.resumo(agora + 60_000)
    expect(resumo.situacao).toBe('ativa')
    expect(resumo.permissoes.podeIniciarEnvios).toBe(true)
    const [pagamento] = await repo.historico()
    expect(pagamento).toMatchObject({
      provedor: 'woovi',
      meio: 'pix_automatico',
      idNoProvedor: aviso.globalID,
      valorCentavos: 9_700,
      estado: 'pago',
    })
  })

  it('às 22h de Brasília o dia da cobrança é o de hoje em UTC, como a Woovi confere', async () => {
    // Produção, 24/11/2026 22h (Brasília) = 25/11 01h UTC: a Woovi exige `dayGenerateCharge: 25`.
    expect(diaDaCobrancaNaWoovi(Date.UTC(2026, 10, 25, 1, 0))).toBe(25)
    expect(diaDaCobrancaNaWoovi(Date.UTC(2026, 10, 24, 15, 0))).toBe(24)
    expect(diaDaCobrancaNaWoovi(Date.UTC(2031, 0, 1, 2, 0))).toBe(1)

    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const inicio = await iniciar(c, contaId, Date.UTC(2026, 10, 25, 1, 0))
    expect(inicio.situacao).toBe('aguardando_autorizacao')
    const [recorrencia] = [...c.woovi.recorrencias.values()]
    expect(recorrencia.corpo).toMatchObject({ dayGenerateCharge: 25 })
  })

  it('a Woovi pede outro dia de cobrança: o pedido se repete uma vez com o dia que ela pede', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    c.woovi.errosDasProximas = [
      new ErroDaWoovi(
        'criar recorrência',
        400,
        false,
        'dayGenerateCharge deve ser 26 se a viagem for PAYMENT_ON_APPROVAL',
      ),
    ]
    // 23h59 UTC do dia 25: o pedido chegou à Woovi já no dia 26.
    const inicio = await iniciar(c, contaId, Date.UTC(2026, 10, 25, 23, 59, 59))
    expect(inicio.situacao).toBe('aguardando_autorizacao')
    const criadas = [...c.woovi.recorrencias.values()]
    expect(criadas).toHaveLength(1)
    expect(criadas[0].corpo).toMatchObject({ dayGenerateCharge: 26 })
  })

  it('o dia pedido pela Woovi só vale para a recusa de dayGenerateCharge', () => {
    const recusa = (motivo: string, status = 400) =>
      new ErroDaWoovi('criar recorrência', status, false, motivo)
    expect(diaQueAWooviPede(recusa('dayGenerateCharge deve ser 5 se a viagem for X'))).toBe(5)
    expect(diaQueAWooviPede(recusa('dayGenerateCharge must be 31'))).toBe(31)
    expect(diaQueAWooviPede(recusa('dayGenerateCharge deve ser 32'))).toBeNull()
    expect(diaQueAWooviPede(recusa('taxID inválido'))).toBeNull()
    expect(diaQueAWooviPede(recusa('dayGenerateCharge deve ser 26', 500))).toBeNull()
    expect(diaQueAWooviPede(new Error('dayGenerateCharge deve ser 26'))).toBeNull()
  })

  it('o segundo clique devolve o mesmo QR code, sem criar outra recorrência', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    const primeiro = await iniciar(c, contaId, agora)
    const segundo = await iniciar(c, contaId, agora + 5_000)
    expect(segundo).toEqual(primeiro)
    expect(c.woovi.criadas).toBe(1)
  })

  it('quem já assina não abre outra recorrência', async () => {
    const c = cenario()
    const { contaId, agora } = await contaAssinante(c)
    const criadas = c.woovi.criadas
    expect(await iniciar(c, contaId, agora + HORA_MS)).toEqual({
      situacao: 'ja_assinante',
      motivo: 'em_dia',
    })
    expect(c.woovi.criadas).toBe(criadas)
  })

  it('sem WOOVI_APP_ID falha com mensagem clara e não reserva vaga', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    await expect(
      iniciarPixAutomatico(
        {
          ...c.deps,
          woovi: null,
          contaId,
          usuario: { nome: 'A', email: 'a@t.invalid' },
          agora: instante(),
        },
        PAGADOR,
      ),
    ).rejects.toBeInstanceOf(WooviNaoConfigurada)
    expect(await repositorioDeAssinaturas(c.d1, contaId).obter()).toBeNull()
  })

  it('nunca trava por capacidade: com as conexões contadas cheias, abre a recorrência normalmente', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const resultado = await iniciarPixAutomatico(
      {
        ...c.deps,
        plano: { conexoesContratadas: 0 },
        contaId,
        usuario: { nome: 'A', email: 'a@t.invalid' },
        agora: instante(),
      },
      PAGADOR,
    )
    expect(resultado).toMatchObject({ situacao: 'aguardando_autorizacao', valorCentavos: 9_700 })
    expect(c.woovi.criadas).toBe(1)
  })
})

describe('avisos da Woovi', () => {
  it('aviso duplicado: grava e publica uma vez, aplica uma vez', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    await iniciar(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!
    const aviso = c.woovi.parcela(idRecorrencia, { pago: true })

    const primeira = await entregar(c, aviso, agora + 1_000)
    const periodoAte = (await repo.obter())!.periodoAte
    const segunda = await entregar(c, aviso, agora + 2_000)

    expect(primeira.tratamentos).toEqual(['processado'])
    expect(segunda.resposta.status).toBe(200)
    expect(segunda.tratamentos).toEqual([]) // reenvio recente não vai de novo para a fila
    expect((await repo.obter())!.periodoAte).toBe(periodoAte)
    expect(await repo.historico()).toHaveLength(1)

    // A fila entregou o mesmo evento duas vezes: o segundo não faz nada.
    const [evento] = c.fila.enviados.slice(-1)
    expect(await tratarAvisoDaWoovi(evento.avisoId, c.deps, agora + 3_000)).toBe('ja_tratado')
  })

  it('assinatura inválida, ausente ou sem chave cadastrada: recusa sem gravar', async () => {
    const c = cenario()
    const corpo = {
      event: 'PIX_AUTOMATIC_COBR_COMPLETED',
      globalID: `parcela-falsa-${crypto.randomUUID()}`,
      paymentSubscriptionGlobalID: 'rec-falsa',
      value: 9_700,
    }
    const agora = instante()
    const outras = await chavesDeTeste()
    const bruto = JSON.stringify(corpo)
    const pedido = (assinatura?: string) =>
      new Request('https://pj-closer.teste/api/pagamento/pix/aviso', {
        method: 'POST',
        headers: assinatura ? { 'x-webhook-signature': assinatura } : {},
        body: bruto,
      })
    const receber = (req: Request, semChave = false) =>
      receberAvisoDaWoovi(req, {
        d1: c.d1,
        fila: c.fila,
        chavePublica: semChave ? undefined : chaves.pemEmBase64,
        agora,
      })

    expect((await receber(pedido(await outras.assinar(bruto)))).status).toBe(401)
    expect((await receber(pedido())).status).toBe(401)
    expect((await receber(pedido('bm90IGEgc2lnbmF0dXJl'))).status).toBe(401)
    // Corpo alterado depois de assinado.
    const adulterado = new Request('https://pj-closer.teste/api/pagamento/pix/aviso', {
      method: 'POST',
      headers: { 'x-webhook-signature': await chaves.assinar(bruto) },
      body: bruto.replace('9700', '100'),
    })
    expect((await receber(adulterado)).status).toBe(401)
    // Sem a chave pública cadastrada: falha fechada, mesmo com assinatura boa.
    expect((await receber(pedido(await chaves.assinar(bruto)), true)).status).toBe(503)

    expect(c.fila.enviados).toHaveLength(0)
    const gravado = await repositorioDeAvisos(c.d1).registrar(
      {
        provedor: 'woovi',
        idNoProvedor: `sonda-${crypto.randomUUID()}`,
        instancia: null,
        tipo: null,
        corpo: {},
      },
      agora,
    )
    expect(gravado.novo).toBe(true) // o banco funciona; nada do aviso falso foi gravado
  })

  it('aviso assinado de parcela que não existe na nossa conta da Woovi não libera nada', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    await iniciar(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!

    await receberAvisoDaWoovi(
      await pedidoAssinado({
        event: 'PIX_AUTOMATIC_COBR_COMPLETED',
        globalID: `parcela-de-outra-conta-${crypto.randomUUID()}`,
        paymentSubscriptionGlobalID: idRecorrencia,
        value: 9_700,
      }),
      { d1: c.d1, fila: c.fila, chavePublica: chaves.pemEmBase64, agora: agora + 1_000 },
    )
    const { avisoId } = c.fila.enviados.at(-1)!
    const avisos = repositorioDeAvisos(c.d1)

    // Aviso recente: a parcela pode só não ter aparecido ainda na consulta. Nova tentativa.
    await expect(tratarAvisoDaWoovi(avisoId, c.deps, agora + 2_000)).rejects.toThrow(
      'ainda não aparece',
    )
    expect(await avisos.obter(avisoId)).toMatchObject({
      estado: 'falhou',
      processadoEm: agora + 2_000,
    })
    await expect(
      tratarAvisoDaWoovi(avisoId, c.deps, agora + 1_000 + PRAZO_DA_PARCELA_NOVA_MS - 1),
    ).rejects.toThrow('ainda não aparece')

    // Passou o prazo e ela continua sem existir: não é da nossa conta.
    expect(
      await tratarAvisoDaWoovi(avisoId, c.deps, agora + 1_000 + PRAZO_DA_PARCELA_NOVA_MS),
    ).toBe('ignorado')
    expect((await avisos.obter(avisoId))?.erro).toBe('parcela não existe na conta da Woovi')
    expect((await repo.resumo(agora + DIA_MS)).situacao).not.toBe('ativa')
  })

  it('parcela recém-criada que a consulta ainda não devolve: a nova tentativa ativa', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    await iniciar(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!
    const aviso = c.woovi.parcela(idRecorrencia, { pago: true })
    const idParcela = aviso.globalID as string
    await receberAvisoDaWoovi(await pedidoAssinado(aviso), {
      d1: c.d1,
      fila: c.fila,
      chavePublica: chaves.pemEmBase64,
      agora,
    })
    const { avisoId } = c.fila.enviados.at(-1)!

    // A Woovi avisou antes de a consulta da parcela responder.
    const parcela = c.woovi.parcelas.get(idParcela)!
    c.woovi.parcelas.delete(idParcela)
    await expect(tratarAvisoDaWoovi(avisoId, c.deps, agora + 1_000)).rejects.toThrow()
    expect((await repo.resumo(agora + 1_000)).situacao).toBe('aguardando_pagamento')

    c.woovi.parcelas.set(idParcela, parcela)
    expect(await tratarAvisoDaWoovi(avisoId, c.deps, agora + 31_000)).toBe('processado')
    expect((await repo.resumo(agora + 31_000)).situacao).toBe('ativa')
  })

  it('a publicação na fila falhou: o reenvio da Woovi em segundos publica o aviso gravado', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    await iniciar(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const aviso = c.woovi.parcela((await repo.obter())!.idNoProvedor!, { pago: true })
    const filaFora = {
      async send(): Promise<never> {
        throw new Error('fila indisponível')
      },
    }
    const receber = async (fila: typeof c.fila | typeof filaFora, quando: number) =>
      receberAvisoDaWoovi(await pedidoAssinado(aviso), {
        d1: c.d1,
        fila,
        chavePublica: chaves.pemEmBase64,
        agora: quando,
      })

    // Gravou, mas não publicou: responde erro para a Woovi reenviar.
    expect((await receber(filaFora, agora)).status).toBe(500)
    expect(c.fila.enviados).toHaveLength(0)

    // O reenvio chega 5 s depois: o aviso já gravado vai para a fila e ativa a assinatura.
    const reenvio = await receber(c.fila, agora + 5_000)
    expect(reenvio.status).toBe(200)
    expect(await reenvio.json()).toMatchObject({ ok: true, novo: false })
    expect(c.fila.enviados).toHaveLength(1)
    expect(await tratarAvisoDaWoovi(c.fila.enviados[0].avisoId, c.deps, agora + 6_000)).toBe(
      'processado',
    )
    expect((await repo.resumo(agora + 6_000)).situacao).toBe('ativa')
  })

  it('valor divergente: registra para reembolso manual e não ativa', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    await iniciar(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!
    const aviso = c.woovi.parcela(idRecorrencia, { pago: true, valorCentavos: 100 })

    const { tratamentos } = await entregar(c, aviso, agora + 1_000)

    expect(tratamentos).toEqual(['ignorado'])
    expect((await repo.resumo(agora + 1_000)).situacao).toBe('aguardando_pagamento')
    const [pagamento] = await repo.historico()
    expect(pagamento).toMatchObject({ valorCentavos: 100, estado: 'pago' })
    const avisoGravado = await repositorioDeAvisos(c.d1).obter(c.fila.enviados.at(-1)!.avisoId)
    expect(avisoGravado).toMatchObject({ estado: 'ignorado' })
    expect(avisoGravado?.erro).toMatch(/^reembolso manual/)
    // O resumo gravado não leva dado pessoal do pagador.
    expect(JSON.stringify(avisoGravado?.corpo)).not.toMatch(/52998224725|customer/)
  })

  it('Woovi fora do ar ao conferir a parcela: o aviso falha e volta para a fila', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix')
    const agora = instante()
    await iniciar(c, contaId, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idRecorrencia = (await repo.obter())!.idNoProvedor!
    const aviso = c.woovi.parcela(idRecorrencia, { pago: true })
    await receberAvisoDaWoovi(await pedidoAssinado(aviso), {
      d1: c.d1,
      fila: c.fila,
      chavePublica: chaves.spki,
      agora,
    })
    const { avisoId } = c.fila.enviados.at(-1)!

    c.woovi.falharProxima = true
    await expect(tratarAvisoDaWoovi(avisoId, c.deps, agora + 1_000)).rejects.toThrow()
    expect((await repositorioDeAvisos(c.d1).obter(avisoId))?.estado).toBe('falhou')

    expect(await tratarAvisoDaWoovi(avisoId, c.deps, agora + 2_000)).toBe('processado')
    expect((await repo.resumo(agora + 2_000)).situacao).toBe('ativa')
  })

  it('recusa antiga reprocessada depois da troca para o cartão não muda a assinatura', async () => {
    const c = cenario()
    const { contaId, repo, idRecorrencia } = await contaAssinante(c)
    const periodoAte = (await repo.obter())!.periodoAte!

    // A renovação do Pix foi recusada, mas o aviso ficou `falhou` (a Woovi estava fora do ar).
    const recusa = c.woovi.parcela(idRecorrencia, { pago: false, motivo: 'FBRD' })
    const idDaRecusa = await gravar(c, recusa, periodoAte + HORA_MS)
    c.woovi.falharProxima = true
    await expect(tratarAvisoDaWoovi(idDaRecusa, c.deps, periodoAte + HORA_MS)).rejects.toThrow()
    expect((await repositorioDeAvisos(c.d1).obter(idDaRecusa))?.estado).toBe('falhou')

    // A assinatura venceu (passados os 8 dias de tolerância do Pix) e a pessoa voltou pagando com
    // cartão.
    const volta = periodoAte + 9 * DIA_MS
    const cartao = await assinarNoCartao(
      { d1: c.d1, api: new AbacatePaySimulada(), plano: FOLGADO, woovi: c.woovi },
      {
        contaId,
        usuario: { nome: 'Ana Souza', email: 'ana@teste.invalid' },
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora: volta,
      },
    )
    expect(cartao).toEqual({ resultado: 'pago' })
    const antes = (await repo.obter())!
    expect(antes).toMatchObject({ estado: 'ativa', meio: 'cartao', provedor: 'abacatepay' })

    // A conferência publica o aviso antigo de novo (até 3 dias depois): nada pode mudar.
    expect(await tratarAvisoDaWoovi(idDaRecusa, c.deps, volta + HORA_MS)).toBe('ignorado')
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({
      estado: 'ativa',
      meio: 'cartao',
      provedor: 'abacatepay',
      idNoProvedor: antes.idNoProvedor,
      proximaCobrancaEm: antes.proximaCobrancaEm,
      novaTentativaEm: antes.novaTentativaEm,
      periodoAte: antes.periodoAte,
    })
    expect((await repo.resumo(volta + HORA_MS)).situacao).toBe('ativa')
    // Nenhuma falha de cobrança foi registrada para a parcela antiga.
    expect((await repo.historico()).map((p) => p.idNoProvedor)).not.toContain(recusa.globalID)
    expect((await repositorioDeAvisos(c.d1).obter(idDaRecusa))?.erro).toBe(
      'recusa do Pix de uma conta que não assina mais por Pix Automático',
    )
  })

  it('pagamento antigo do Pix reprocessado depois da troca para o cartão não troca o cartão guardado', async () => {
    const c = cenario()
    const { contaId, repo, idRecorrencia, idParcela } = await contaAssinante(c)
    const periodoAte = (await repo.obter())!.periodoAte!
    // Depois dos 8 dias de tolerância do Pix: a assinatura venceu e a pessoa volta pelo cartão.
    const volta = periodoAte + 9 * DIA_MS
    const cartao = await assinarNoCartao(
      { d1: c.d1, api: new AbacatePaySimulada(), plano: FOLGADO, woovi: c.woovi },
      {
        contaId,
        usuario: { nome: 'Ana Souza', email: 'ana@teste.invalid' },
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora: volta,
      },
    )
    expect(cartao).toEqual({ resultado: 'pago' })
    const antes = (await repo.obter())!

    // O aviso da parcela já aplicada chega de novo, como outro aviso (republicação tardia).
    const avisos = repositorioDeAvisos(c.d1)
    const repetido = await avisos.registrar(
      {
        provedor: 'woovi',
        idNoProvedor: `repeticao-${crypto.randomUUID()}`,
        instancia: null,
        tipo: 'PIX_AUTOMATIC_COBR_COMPLETED',
        corpo: {
          tipo: 'pagamento',
          evento: 'PIX_AUTOMATIC_COBR_COMPLETED',
          idRecorrencia,
          idParcela,
          valorCentavos: 9_700,
          motivo: null,
          idsDaDevolucao: [],
          referencia: null,
        },
      },
      volta + HORA_MS,
    )
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await tratarAvisoDaWoovi(repetido.id, c.deps, volta + HORA_MS)).toBe('processado')
    } finally {
      erro.mockRestore()
    }
    expect((await repo.obter())!).toMatchObject({
      meio: 'cartao',
      provedor: 'abacatepay',
      idNoProvedor: antes.idNoProvedor,
      proximaCobrancaEm: antes.proximaCobrancaEm,
      periodoAte: antes.periodoAte,
    })
  })

  it('recusa definitiva da cobrança recorrente: vence na hora, sem outra tentativa', async () => {
    const c = cenario()
    const { repo, idRecorrencia } = await contaAssinante(c)
    const periodoAte = (await repo.obter())!.periodoAte!
    const depois = periodoAte + HORA_MS

    const aviso = c.woovi.parcela(idRecorrencia, { pago: false, motivo: 'FBRD' })
    const { tratamentos } = await entregar(c, aviso, depois)

    expect(tratamentos).toEqual(['processado'])
    // A Woovi só manda a recusa depois das novas tentativas dela: não há outra a esperar.
    expect((await repo.resumo(depois)).situacao).toBe('vencida_leitura')
    const [falha] = await repo.historico()
    expect(falha).toMatchObject({ estado: 'falhou', idNoProvedor: aviso.globalID })
    expect(falha.erro).toContain('FBRD')
  })

  it('cancelamento pelo cliente no banco: não renova e mantém o acesso até o fim do período', async () => {
    const c = cenario()
    const { repo, idRecorrencia, agora } = await contaAssinante(c)

    const { tratamentos } = await entregar(c, c.woovi.revogar(idRecorrencia), agora + DIA_MS)

    expect(tratamentos).toEqual(['processado'])
    const assinatura = (await repo.obter())!
    expect(assinatura.canceladaEm).toBe(agora + DIA_MS)
    expect(assinatura.estado).toBe('ativa')
    expect(assinatura.proximaCobrancaEm).toBeNull()
  })

  it('recusa de um QR code antigo não cancela a recorrência nova', async () => {
    const c = cenario()
    const { repo, idRecorrencia, agora } = await contaAssinante(c)
    const outra = await c.woovi.criarRecorrencia({
      valorCentavos: 9_700,
      identificador: 'pj-closer-outra',
      comentario: 'x',
      diaDaCobranca: 1,
      pagador: {
        nome: 'A',
        email: 'a@t.invalid',
        documento: '52998224725',
        telefone: '5511912345678',
        endereco: PAGADOR.endereco,
      },
    })
    expect(outra.id).not.toBe(idRecorrencia)
    const { tratamentos } = await entregar(c, c.woovi.revogar(outra.id), agora + DIA_MS)
    expect(tratamentos).toEqual(['ignorado'])
    expect((await repo.obter())!.canceladaEm).toBeNull()
  })

  /** Grava o aviso como a rota e devolve o identificador dele (sem rodar o consumidor). */
  async function gravar(c: Cenario, corpo: unknown, agora: number): Promise<string> {
    const antes = c.fila.enviados.length
    const resposta = await receberAvisoDaWoovi(await pedidoAssinado(corpo), {
      d1: c.d1,
      fila: c.fila,
      chavePublica: chaves.pemEmBase64,
      agora,
    })
    expect(resposta.status).toBe(200)
    expect(c.fila.enviados).toHaveLength(antes + 1)
    return c.fila.enviados.at(-1)!.avisoId
  }

  /** Avisos ao fundador gravados com a chave que termina assim. */
  async function alertas(c: Cenario, fimDaChave: string, agora: number) {
    return (await avisosPendentes(c.d1, agora, 10_000)).filter((a) => a.chave.endsWith(fimDaChave))
  }

  /** Corpo do aviso de devolução no formato atual: o Pix original vem pelo `endToEndId`. */
  function devolucao(
    idParcela: string,
    evento = 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
    valor = 9_700,
  ) {
    const idDaDevolucao = `D${crypto.randomUUID()}`
    return {
      idDaDevolucao,
      corpo: {
        event: evento,
        refundTransaction: { endToEndId: idDaDevolucao, value: valor, type: 'REFUND' },
        originalTransaction: {
          endToEndId: `E2E${idParcela}`,
          globalID: `transacao-${crypto.randomUUID()}`,
          payer: { name: 'Fulano de Tal', taxID: { taxID: '52998224725' } },
        },
      },
    }
  }

  it('devolução fora do painel: avisa o fundador com a conta e não mexe na assinatura', async () => {
    const c = cenario()
    const { contaId, repo, idParcela, agora } = await contaAssinante(c)
    const quando = agora + 2 * DIA_MS
    const { idDaDevolucao, corpo } = devolucao(idParcela)
    const avisoId = await gravar(c, corpo, quando)

    // Aviso recente com o pagamento ainda pago: pode ser o reembolso pelo painel no meio do caminho.
    await expect(tratarAvisoDaWoovi(avisoId, c.deps, quando + 1_000)).rejects.toThrow(
      'esperando o registro do reembolso',
    )
    expect(await alertas(c, `${idDaDevolucao}:confirmada`, quando + 1_000)).toEqual([])

    const depois = quando + ESPERA_DO_REEMBOLSO_PELO_PAINEL_MS
    expect(await tratarAvisoDaWoovi(avisoId, c.deps, depois)).toBe('ignorado')
    const [alerta, ...outros] = await alertas(c, `${idDaDevolucao}:confirmada`, depois)
    expect(outros).toEqual([])
    expect(alerta.texto).toContain('devolvido fora do painel')
    expect(alerta.texto).toContain(`${contaId}@teste.invalid`)
    expect(alerta.texto).toContain('R$ 97,00')
    expect(alerta.texto).toContain('Só registrar')
    expect(alerta.texto).not.toMatch(/Fulano|52998224725/)
    // A decisão é do fundador: nada mudou.
    expect((await repo.resumo(depois)).situacao).toBe('ativa')
    expect((await repo.historico())[0].estado).toBe('pago')
    const gravado = await repositorioDeAvisos(c.d1).obter(avisoId)
    expect(gravado?.erro).toMatch(/^conferir à mão: devolução/)
    expect(JSON.stringify(gravado?.corpo)).not.toMatch(/Fulano|52998224725/)

    // A Woovi reenvia o mesmo aviso: nada novo.
    const reenvio = await entregar(c, corpo, depois + 1_000)
    expect(reenvio.tratamentos).toEqual([])
  })

  it('devolução do desconto de permanência fecha a pendência, sem alerta de reembolso por fora', async () => {
    const c = cenario()
    const { contaId, repo, idParcela, agora } = await contaAssinante(c)
    const assinatura = (await repo.obter())!
    const permanencia = repositorioDePermanencia(c.d1, contaId)
    await permanencia.aceitar({
      assinaturaId: assinatura.id,
      meio: 'pix_automatico',
      precoBaseCentavos: 9_700,
      periodoAte: assinatura.periodoAte!,
      agora,
    })
    // A parcela paga depois do aceite vira pendência do fundador.
    const [pagamento] = await repo.historico()
    await permanencia.aoConfirmarPagamento({ ...pagamento, pagoEm: agora + 1 }, agora + 1)
    const devolucoes = repositorioDeDevolucoes(c.d1, contaId)
    expect((await devolucoes.listar())[0]).toMatchObject({
      origem: 'desconto_de_permanencia',
      estado: 'a_devolver',
    })

    // O fundador devolveu os 30% (R$ 29,10) pelo painel da Woovi.
    const quando = agora + DIA_MS
    const { idDaDevolucao, corpo } = devolucao(idParcela, undefined, 2_910)
    const { tratamentos } = await entregar(c, corpo, quando)
    expect(tratamentos).toEqual(['processado'])
    expect(await alertas(c, `${idDaDevolucao}:confirmada`, quando)).toEqual([])
    expect((await devolucoes.listar())[0]).toMatchObject({
      estado: 'devolvida',
      forma: 'aviso_da_woovi',
    })
    expect((await repo.historico())[0].estado).toBe('pago')
  })

  it('devolução do reembolso feito pelo painel não avisa ninguém', async () => {
    const c = cenario()
    const { repo, idParcela, agora } = await contaAssinante(c)
    const quando = agora + 2 * DIA_MS
    // O painel devolveu o Pix e registrou o estorno.
    await repo.registrarEstorno({ provedor: 'woovi', idNoProvedor: idParcela, agora: quando })
    const { idDaDevolucao, corpo } = devolucao(idParcela)

    const { tratamentos } = await entregar(c, corpo, quando + 5_000)
    expect(tratamentos).toEqual(['processado'])
    expect(await alertas(c, `${idDaDevolucao}:confirmada`, quando + 5_000)).toEqual([])
  })

  it('o aviso da devolução chega antes de o painel gravar o estorno: espera e não avisa', async () => {
    const c = cenario()
    const { repo, idParcela, agora } = await contaAssinante(c)
    const quando = agora + 2 * DIA_MS
    const { idDaDevolucao, corpo } = devolucao(idParcela)
    const avisoId = await gravar(c, corpo, quando)
    await expect(tratarAvisoDaWoovi(avisoId, c.deps, quando + 500)).rejects.toThrow()

    await repo.registrarEstorno({
      provedor: 'woovi',
      idNoProvedor: idParcela,
      agora: quando + 2_000,
    })
    expect(await tratarAvisoDaWoovi(avisoId, c.deps, quando + 30_000)).toBe('processado')
    expect(await alertas(c, `${idDaDevolucao}:confirmada`, quando + 30_000)).toEqual([])
  })

  it('devolução que a Woovi não concluiu: avisa mesmo com o pagamento já reembolsado', async () => {
    const c = cenario()
    const { contaId, repo, idParcela, agora } = await contaAssinante(c)
    const quando = agora + 2 * DIA_MS
    await repo.registrarEstorno({ provedor: 'woovi', idNoProvedor: idParcela, agora: quando })
    const { idDaDevolucao, corpo } = devolucao(idParcela, 'PIX_TRANSACTION_REFUND_SENT_REJECTED')

    const { tratamentos } = await entregar(
      c,
      { ...corpo, error: 'ED05 - Pagamento rejeitado pelo PSP do recebedor' },
      quando + 5_000,
    )
    expect(tratamentos).toEqual(['ignorado'])
    const [alerta] = await alertas(c, `${idDaDevolucao}:rejeitada`, quando + 5_000)
    expect(alerta.texto).toContain('não foi concluída')
    expect(alerta.texto).toContain(`${contaId}@teste.invalid`)
    expect(alerta.texto).toContain('ED05')
    expect(alerta.texto).toContain('já consta como reembolsado')
  })

  it('formato antigo do aviso de devolução (com a parcela) também acha a conta', async () => {
    const c = cenario()
    const { contaId, idParcela, agora } = await contaAssinante(c)
    const quando = agora + 2 * DIA_MS
    const idDaDevolucao = `D${crypto.randomUUID()}`
    const avisoId = await gravar(
      c,
      {
        event: 'OPENPIX:TRANSACTION_REFUND_RECEIVED',
        pix: { endToEndId: idDaDevolucao, value: 9_700 },
        installment: { globalID: idParcela },
      },
      quando,
    )
    const depois = quando + ESPERA_DO_REEMBOLSO_PELO_PAINEL_MS
    expect(await tratarAvisoDaWoovi(avisoId, c.deps, depois)).toBe('ignorado')
    const [alerta] = await alertas(c, `${idDaDevolucao}:confirmada`, depois)
    expect(alerta.texto).toContain(`${contaId}@teste.invalid`)
  })

  it('devolução de um Pix que não é de assinatura fica só no registro, sem Telegram', async () => {
    const c = cenario()
    await contaAssinante(c)
    const quando = instante()
    const { idDaDevolucao, corpo } = devolucao(`parcela-de-outro-produto-${crypto.randomUUID()}`)

    const { tratamentos } = await entregar(c, corpo, quando)
    expect(tratamentos).toEqual(['ignorado'])
    expect(await alertas(c, `${idDaDevolucao}:confirmada`, quando)).toEqual([])
    const gravado = await repositorioDeAvisos(c.d1).obter(c.fila.enviados.at(-1)!.avisoId)
    expect(gravado?.erro).toBe('conferir à mão: devolução sem pagamento de assinatura conhecido')
  })

  it('contestação (MED): cada fase avisa o fundador uma vez e a assinatura não muda', async () => {
    const c = cenario()
    const { contaId, repo, idParcela, agora } = await contaAssinante(c)
    const quando = agora + 3 * DIA_MS
    const pix = `E2E${idParcela}`
    const contestacao = (evento: string, status: string) => ({
      event: evento,
      dispute: {
        status,
        endToEndId: pix,
        name: 'Fulano de Tal',
        email: 'fulano@exemplo.com',
        phoneNumber: '5511999990000',
        value: 9_700,
        disputeReason: 'Golpe',
      },
    })

    const aberta = await entregar(c, contestacao('OPENPIX:DISPUTE_CREATED', 'OPENED'), quando)
    expect(aberta.tratamentos).toEqual(['ignorado'])
    const [alerta, ...outros] = await alertas(c, `contestacao:woovi:${pix}:aberta`, quando)
    expect(outros).toEqual([])
    expect(alerta.texto).toContain('Contestação aberta')
    expect(alerta.texto).toContain(`${contaId}@teste.invalid`)
    expect(alerta.texto).toContain('Woovi (Pix Automático) · R$ 97,00')
    expect(alerta.texto).toContain('Golpe')
    expect(alerta.texto).toContain('a decisão é sua')
    expect(alerta.texto).not.toMatch(/Fulano|fulano@|5511999990000/)
    const gravado = await repositorioDeAvisos(c.d1).obter(c.fila.enviados.at(-1)!.avisoId)
    expect(gravado?.erro).toBe('conferir à mão: contestação aberta de um pagamento de assinatura')
    expect(JSON.stringify(gravado?.corpo)).not.toMatch(/Fulano|fulano@|5511999990000/)

    // O mesmo aviso de novo não gera outro alerta; a fase seguinte gera o dela.
    expect(
      (await entregar(c, contestacao('OPENPIX:DISPUTE_CREATED', 'OPENED'), quando + 1)).tratamentos,
    ).toEqual([])
    const aceita = await entregar(
      c,
      contestacao('OPENPIX:DISPUTE_ACCEPTED', 'ACCEPTED'),
      quando + DIA_MS,
    )
    expect(aceita.tratamentos).toEqual(['ignorado'])
    const [daAceita] = await alertas(c, `contestacao:woovi:${pix}:aceita`, quando + DIA_MS)
    expect(daAceita.texto).toContain('Contestação aceita')

    // Nada muda sozinho: a assinatura segue ativa e o pagamento segue pago.
    expect((await repo.resumo(quando + DIA_MS)).situacao).toBe('ativa')
    expect((await repo.historico())[0].estado).toBe('pago')
  })

  it('contestação de um Pix que não é de assinatura avisa do mesmo jeito, sem a conta', async () => {
    const c = cenario()
    const quando = instante()
    const pix = `E${crypto.randomUUID()}`
    const { tratamentos } = await entregar(
      c,
      { event: 'OPENPIX:DISPUTE_CREATED', dispute: { status: 'OPENED', endToEndId: pix } },
      quando,
    )
    expect(tratamentos).toEqual(['ignorado'])
    const [alerta] = await alertas(c, `contestacao:woovi:${pix}:aberta`, quando)
    expect(alerta.texto).toContain('Conta não identificada')
    expect(alerta.texto).toContain(pix)
  })

  it('evento que a documentação não lista: 200, nada gravado e o nome no log', async () => {
    const c = cenario()
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const receber = async (corpo: unknown) =>
        receberAvisoDaWoovi(await pedidoAssinado(corpo), {
          d1: c.d1,
          fila: c.fila,
          chavePublica: chaves.pem,
          agora: instante(),
        })
      const conhecido = await receber({ event: 'PIX_AUTOMATIC_COBR_CREATED', globalID: 'p' })
      expect(conhecido.status).toBe(200)
      expect(aviso).not.toHaveBeenCalled()

      const desconhecido = await receber({
        event: 'OPENPIX:ALGO_NOVO',
        customer: { name: 'Fulano de Tal', taxID: '52998224725' },
      })
      expect(desconhecido.status).toBe(200)
      expect(await desconhecido.json()).toEqual({ ok: true, ignorado: true })
      expect(aviso).toHaveBeenCalledTimes(1)
      expect(aviso).toHaveBeenCalledWith('aviso da Woovi de evento desconhecido', {
        evento: 'OPENPIX:ALGO_NOVO',
      })
      expect(c.fila.enviados).toHaveLength(0)
    } finally {
      aviso.mockRestore()
    }
  })

  it('aviso de um evento que não muda a assinatura responde 200 e não grava', async () => {
    const c = cenario()
    const resposta = await receberAvisoDaWoovi(
      await pedidoAssinado({ event: 'PIX_AUTOMATIC_APPROVED', globalID: 'rec-x' }),
      { d1: c.d1, fila: c.fila, chavePublica: chaves.pem, agora: instante() },
    )
    expect(resposta.status).toBe(200)
    expect(c.fila.enviados).toHaveLength(0)
  })

  it('ping de cadastro do endereço no painel (sem assinatura) responde 200', async () => {
    const c = cenario()
    const resposta = await receberAvisoDaWoovi(
      await pedidoAssinado({ evento: 'teste_webhook' }, false),
      { d1: c.d1, fila: c.fila, chavePublica: chaves.pem, agora: instante() },
    )
    expect(resposta.status).toBe(200)
    expect(c.fila.enviados).toHaveLength(0)
  })

  it('aviso de outro provedor fica para quem chamou', async () => {
    const c = cenario()
    const registrado = await repositorioDeAvisos(c.d1).registrar(
      {
        provedor: 'abacatepay',
        idNoProvedor: `ab-${crypto.randomUUID()}`,
        instancia: null,
        tipo: null,
        corpo: {},
      },
      instante(),
    )
    expect(await tratarAvisoDaWoovi(registrado.id, c.deps, instante())).toBe('nao_e_woovi')
  })

  it('isolamento: o pagamento da recorrência de A nunca ativa a assinatura de B', async () => {
    const c = cenario()
    const agora = instante()
    const contaA = await criarContaDeTeste(c.d1, 'a')
    const contaB = await criarContaDeTeste(c.d1, 'b')
    await iniciar(c, contaA, agora)
    await iniciar(c, contaB, agora)
    const repoA = repositorioDeAssinaturas(c.d1, contaA)
    const repoB = repositorioDeAssinaturas(c.d1, contaB)
    const idA = (await repoA.obter())!.idNoProvedor!

    await entregar(c, c.woovi.parcela(idA, { pago: true }), agora + 1_000)

    expect((await repoA.resumo(agora + 1_000)).situacao).toBe('ativa')
    expect((await repoB.resumo(agora + 1_000)).situacao).toBe('aguardando_pagamento')
    expect(await repoB.historico()).toEqual([])
  })
})

describe('cancelamento pela tela', () => {
  it('encerra a recorrência na Woovi e registra o cancelamento', async () => {
    const c = cenario()
    const { contaId, repo, idRecorrencia, agora } = await contaAssinante(c)

    const resultado = await cancelarPixAutomatico({ ...c.deps, contaId, agora: agora + DIA_MS })

    expect(resultado).toEqual({ resultado: 'cancelada', situacao: 'ativa' })
    expect(c.woovi.canceladas).toEqual([idRecorrencia])
    expect((await repo.obter())!.canceladaEm).toBe(agora + DIA_MS)
    // Cancelar de novo: a Woovi recusa (já cancelada) e o resultado é o mesmo.
    const outra = await cancelarPixAutomatico({ ...c.deps, contaId, agora: agora + DIA_MS + 1 })
    expect(outra.resultado).toBe('cancelada')
  })

  it('assinatura no cartão não é cancelada por aqui', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'cartao')
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora: instante() })
    expect(await cancelarPixAutomatico({ ...c.deps, contaId, agora: instante() })).toEqual({
      resultado: 'outro_meio',
    })
  })
})

testarIsolamento('Pix Automático', {
  async semear(d1, contaA) {
    const woovi = new WooviSimulada()
    const agora = instante()
    await iniciarPixAutomatico(
      {
        d1,
        woovi,
        plano: FOLGADO,
        contaId: contaA,
        usuario: { nome: 'A', email: 'a@t.invalid' },
        agora,
      },
      PAGADOR,
    )
    return { woovi, agora }
  },
  tentativas: {
    'cancelar o Pix Automático de A': async (d1, contaB, { woovi, agora }) => {
      const r = await cancelarPixAutomatico({ d1, woovi, plano: FOLGADO, contaId: contaB, agora })
      return r.resultado === 'cancelada' ? r : null
    },
    'reaproveitar a recorrência de A ao iniciar o próprio Pix': async (
      d1,
      contaB,
      { woovi, agora },
    ) => {
      const r = await iniciarPixAutomatico(
        {
          d1,
          woovi,
          plano: FOLGADO,
          contaId: contaB,
          usuario: { nome: 'B', email: 'b@t.invalid' },
          agora,
        },
        PAGADOR,
      )
      const deA = [...woovi.recorrencias.values()].find((rec) => rec.identificador?.includes('-a-'))
      return r.situacao === 'aguardando_autorizacao' && r.copiaECola === deA?.copiaECola ? r : null
    },
  },
})

describe('peças puras', () => {
  it('lê os avisos de parcela, de autorização e de devolução', () => {
    expect(
      lerAviso({
        event: 'PIX_AUTOMATIC_COBR_COMPLETED',
        globalID: 'p1',
        paymentSubscriptionGlobalID: 'r1',
        value: 9_700,
        customer: { taxID: '1' },
      }),
    ).toEqual({
      acao: 'processar',
      chave: 'PIX_AUTOMATIC_COBR_COMPLETED:p1',
      resumo: {
        tipo: 'pagamento',
        evento: 'PIX_AUTOMATIC_COBR_COMPLETED',
        idRecorrencia: 'r1',
        idParcela: 'p1',
        valorCentavos: 9_700,
        motivo: null,
        idsDaDevolucao: [],
        referencia: null,
      },
    })
    expect(lerAviso({ event: 'PIX_AUTOMATIC_COBR_REJECTED', globalID: 'p1' })).toEqual({
      acao: 'invalido',
      evento: 'PIX_AUTOMATIC_COBR_REJECTED',
    })
    expect(lerAviso({ event: 'PIX_AUTOMATIC_COBR_TRY_REJECTED', globalID: 'p1' }).acao).toBe(
      'ignorar',
    )
    expect(lerAviso({ event: 'OPENPIX:CHARGE_COMPLETED' }).acao).toBe('ignorar')
    expect(
      lerAviso({
        event: 'OPENPIX:TRANSACTION_REFUND_RECEIVED',
        charge: { identifier: 'c1' },
        pix: { endToEndId: 'D1', value: 100 },
      }),
    ).toMatchObject({ acao: 'processar', chave: 'OPENPIX:TRANSACTION_REFUND_RECEIVED:D1' })
  })

  it('lê a devolução rejeitada e a contestação sem guardar dado de quem pagou', () => {
    const rejeitada = lerAviso({
      event: 'PIX_TRANSACTION_REFUND_SENT_REJECTED',
      refundTransaction: { endToEndId: 'D9', value: 9_700, status: 'REJECTED' },
      originalTransaction: { endToEndId: 'E9', payer: { name: 'Fulano de Tal' } },
      error: 'ED05 - Pagamento rejeitado pelo PSP do recebedor',
    })
    expect(rejeitada).toEqual({
      acao: 'processar',
      chave: 'PIX_TRANSACTION_REFUND_SENT_REJECTED:D9',
      resumo: {
        tipo: 'devolucao_rejeitada',
        evento: 'PIX_TRANSACTION_REFUND_SENT_REJECTED',
        idRecorrencia: null,
        idParcela: null,
        valorCentavos: 9_700,
        motivo: 'ED05 - Pagamento rejeitado pelo PSP do recebedor',
        idsDaDevolucao: ['E9'],
        referencia: 'D9',
      },
    })

    const contestacao = (evento: string, extra: Record<string, unknown> = {}) =>
      lerAviso({
        event: evento,
        dispute: {
          status: 'OPENED',
          endToEndId: 'E7',
          name: 'Fulano de Tal',
          email: 'fulano@exemplo.com',
          phoneNumber: '5511999990000',
          value: 1000,
          disputeReason: 'Golpe',
          ...extra,
        },
      })
    const aberta = contestacao('OPENPIX:DISPUTE_CREATED')
    expect(aberta).toEqual({
      acao: 'processar',
      chave: 'OPENPIX:DISPUTE_CREATED:E7',
      resumo: {
        tipo: 'contestacao',
        evento: 'OPENPIX:DISPUTE_CREATED',
        idRecorrencia: null,
        idParcela: null,
        valorCentavos: null,
        motivo: 'Golpe',
        idsDaDevolucao: ['E7'],
        referencia: 'E7',
      },
    })
    expect(JSON.stringify(aberta)).not.toMatch(/Fulano|fulano@|5511999990000/)
    // Cada fase é um fato: a chave muda com o evento.
    for (const evento of ['DISPUTE_ACCEPTED', 'DISPUTE_REJECTED', 'DISPUTE_CANCELED']) {
      expect(contestacao(`OPENPIX:${evento}`)).toMatchObject({
        acao: 'processar',
        chave: `OPENPIX:${evento}:E7`,
      })
    }
    // Contestação que a nossa conta abriu (Pix enviado): não é de assinatura.
    expect(contestacao('OPENPIX:DISPUTE_CREATED', { sentOrReceived: 'SENT' })).toEqual({
      acao: 'ignorar',
      evento: 'OPENPIX:DISPUTE_CREATED',
      conhecido: true,
    })
    expect(contestacao('OPENPIX:DISPUTE_CREATED', { endToEndId: '' }).acao).toBe('invalido')
  })

  it('separa o evento conhecido que não pede ação do evento que a documentação não lista', () => {
    for (const evento of [
      'PIX_AUTOMATIC_APPROVED',
      'PIX_AUTOMATIC_COBR_TRY_REJECTED',
      'OPENPIX:CHARGE_COMPLETED',
      'PIX_TRANSACTION_REFUND_RECEIVED_CONFIRMED',
      'TED_OUT_CONFIRMED',
    ]) {
      expect(lerAviso({ event: evento })).toEqual({ acao: 'ignorar', evento, conhecido: true })
    }
    expect(lerAviso({ event: 'OPENPIX:ALGO_NOVO' })).toEqual({
      acao: 'ignorar',
      evento: 'OPENPIX:ALGO_NOVO',
      conhecido: false,
    })
    // O nome vem do corpo do aviso e vai para o log: uma linha só, curto.
    const estranho = lerAviso({ event: `EVENTO\nforjado ${'x'.repeat(200)}` })
    expect(estranho.acao).toBe('ignorar')
    expect(estranho).not.toHaveProperty('resumo')
    expect((estranho as { evento: string }).evento).not.toContain('\n')
    expect((estranho as { evento: string }).evento.length).toBeLessThanOrEqual(80)
  })

  it('monta o corpo da recorrência e recusa valor ou dia inválidos', () => {
    const base = {
      valorCentavos: 9_700,
      identificador: 'pj-closer-x',
      comentario: 'Assinatura — mensal 🚀 PJ Closer com texto longo demais',
      diaDaCobranca: 31,
      pagador: {
        nome: 'Ana',
        email: 'ana@t.invalid',
        documento: '529.982.247-25',
        telefone: '+55 (11) 91234-5678',
        endereco: { ...PAGADOR.endereco, cep: '01310-100' },
      },
    }
    const corpo = corpoDaRecorrencia(base)
    expect(corpo).toMatchObject({
      value: 9_700,
      customer: { taxID: '52998224725', phone: '5511912345678', address: { zipcode: '01310100' } },
    })
    expect(String(corpo.comment).length).toBeLessThan(30)
    expect(comentarioDoContrato('Assinatura — mensal 🚀')).toBe('Assinatura - mensal')
    expect(() => corpoDaRecorrencia({ ...base, valorCentavos: 0 })).toThrow(RangeError)
    expect(() => corpoDaRecorrencia({ ...base, diaDaCobranca: 32 })).toThrow(RangeError)
  })

  it('lê a recorrência e a parcela nos formatos da documentação', () => {
    expect(
      lerRecorrencia({
        subscription: {
          globalID: 'r1',
          correlationID: 'pj-closer-c',
          value: 9_700,
          status: 'ACTIVE',
          paymentLinkUrl: 'https://woovi.dev/pay/x',
          pixRecurring: { emv: '000201', status: 'CREATED' },
        },
      }),
    ).toEqual({
      id: 'r1',
      identificador: 'pj-closer-c',
      valorCentavos: 9_700,
      status: 'ACTIVE',
      autorizacao: 'CREATED',
      copiaECola: '000201',
      linkDePagamento: 'https://woovi.dev/pay/x',
      documento: null,
    })
    // O CPF do pagador (só para a conferência antifraude da indicação), nos dois formatos.
    expect(
      lerRecorrencia({ subscription: { globalID: 'r2', customer: { taxID: '123.456.789-01' } } })
        ?.documento,
    ).toBe('12345678901')
    expect(
      lerRecorrencia({
        subscription: {
          globalID: 'r3',
          customer: { taxID: { taxID: '12345678000199', type: 'BR:CNPJ' } },
        },
      })?.documento,
    ).toBe('12345678000199')
    expect(lerRecorrencia({ subscription: {} })).toBeNull()
    expect(
      lerParcela({
        globalID: 'p1',
        paymentSubscriptionGlobalID: 'r1',
        value: 1,
        cobr: { status: 'COMPLETED' },
      }),
    ).toMatchObject({ id: 'p1', idDaRecorrencia: 'r1', statusDaCobranca: 'COMPLETED' })
  })

  it('aceita a chave pública em PEM, PEM em Base64 e SPKI cru; recusa lixo', async () => {
    const bruto = '{"event":"x"}'
    const assinatura = await chaves.assinar(bruto)
    for (const chave of [
      chaves.pem,
      chaves.pemEmBase64,
      chaves.spki,
      chaves.pem.replace(/\n/g, '\\n'),
    ]) {
      expect(await avisoAutentico(bruto, assinatura, chave)).toBe(true)
    }
    expect(await avisoAutentico(bruto, assinatura, 'não é chave')).toBe(false)
    expect(await avisoAutentico(bruto, assinatura, '')).toBe(false)
    expect(derDaChavePublica('')).toBeNull()
  })

  it('identificador da recorrência leva a conta', () => {
    expect(contaDoIdentificador(identificadorDaRecorrencia('conta-1-abc'))).toBe('conta-1-abc')
    expect(contaDoIdentificador('outro')).toBeNull()
  })
})
