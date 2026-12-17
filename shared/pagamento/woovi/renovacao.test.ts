// Renovação do Pix Automático de ponta a ponta (aviso da Woovi -> repositório real, D1 em memória):
// tolerância de 8 dias enquanto a Woovi tenta cobrar (decisão do fundador, 26/11/2026), preço
// promocional mantido, Pix pago depois da reserva vencer, recorrência antiga encerrada quando a
// reserva é refeita e dois inícios simultâneos. Nenhuma API real é chamada.
import { beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  TOLERANCIA_DO_PIX_AUTOMATICO_MS,
  somarUmMes,
  type ConfiguracaoDoPlano,
} from '../../assinatura'
import type { IdConta } from '../../contratos/conta'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../contratos/tempo'
import { daConta } from '../../db/dono'
import { assinaturas } from '../../db/esquema'
import { aplicarPrazos, repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { repositorioDeEmails } from '../../db/repos/emails/emails'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import { assinarNoCartao } from '../abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../abacatepay/testes/simulada'
import type { NovaRecorrencia, Recorrencia } from './cliente'
import {
  iniciarPixAutomatico,
  receberAvisoDaWoovi,
  tratarAvisoDaWoovi,
  type DadosDoPagador,
} from '.'
import { WooviSimulada, chavesDeTeste, filaDeTeste } from './testes/woovi-simulada'

/** A reserva refeita sai pelo preço único (R$ 97). */
const PLANO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }
/** Preço promocional (abaixo do preço único de R$ 97): o da oferta de recuperação de 20%. */
const PROMOCIONAL = 7_760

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

/** Um instante por teste, sempre às 03:00 UTC, longe dos outros testes (o banco é compartilhado). */
let base = Date.UTC(2034, 0, 10, 3, 0)
function instante(): number {
  base += 120 * DIA_MS
  return base
}

function cenario(woovi = new WooviSimulada()) {
  const d1 = bancoDeTeste()
  const fila = filaDeTeste()
  const deps = { d1, woovi, plano: PLANO }
  return { d1, woovi, fila, deps }
}
type Cenario = ReturnType<typeof cenario>

function iniciar(c: Cenario, contaId: IdConta, agora: number) {
  return iniciarPixAutomatico(
    { ...c.deps, contaId, usuario: { nome: 'Ana Souza', email: 'ana@teste.invalid' }, agora },
    PAGADOR,
  )
}

/** Entrega o aviso como a Woovi e roda o consumidor da fila para o que foi publicado. */
async function entregar(c: Cenario, corpo: unknown, agora: number) {
  const antes = c.fila.enviados.length
  const bruto = JSON.stringify(corpo)
  await receberAvisoDaWoovi(
    new Request('https://pj-closer.teste/api/pagamento/pix/aviso', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': await chaves.assinar(bruto),
      },
      body: bruto,
    }),
    { d1: c.d1, fila: c.fila, chavePublica: chaves.pemEmBase64, agora },
  )
  const tratamentos = []
  for (const evento of c.fila.enviados.slice(antes)) {
    tratamentos.push(await tratarAvisoDaWoovi(evento.avisoId, c.deps, agora))
  }
  return tratamentos
}

/** Reserva com o preço promocional gravado, como as assinaturas de hoje, e o QR code criado. */
async function reservaPromocional(c: Cenario, agora: number) {
  const contaId = await criarContaDeTeste(c.d1, 'pix-renovacao')
  const repo = repositorioDeAssinaturas(c.d1, contaId)
  const reserva = await repo.reservarVaga({ meio: 'pix_automatico', agora })
  expect(reserva.resultado).toBe('reservada')
  await daConta(c.d1, contaId).atualizar(
    assinaturas,
    { precoCentavos: PROMOCIONAL },
    eq(assinaturas.contaId, contaId),
  )
  const inicio = await iniciar(c, contaId, agora)
  expect(inicio).toMatchObject({ situacao: 'aguardando_autorizacao', valorCentavos: PROMOCIONAL })
  const idRecorrencia = (await repo.obter())!.idNoProvedor!
  return { contaId, repo, idRecorrencia }
}

/** Assinatura promocional paga às 03:00 UTC: o período vence às 03:00 UTC do mês seguinte. */
async function assinantePromocional(c: Cenario, agora = instante()) {
  const r = await reservaPromocional(c, agora)
  expect(await entregar(c, c.woovi.parcela(r.idRecorrencia, { pago: true }), agora)).toEqual([
    'processado',
  ])
  const periodoAte = (await r.repo.obter())!.periodoAte!
  expect(periodoAte).toBe(somarUmMes(agora))
  return { ...r, agora, periodoAte }
}

/** A rotina de prazos do motor (de hora em hora) nos instantes dados. */
async function rotinaDePrazos(c: Cenario, ...instantes: number[]) {
  for (const t of instantes) await aplicarPrazos(c.d1, t)
}

describe('renovação do Pix Automático', () => {
  it('2ª e 3ª parcelas: o período anda um mês, a assinatura fica ativa e o preço promocional fica', async () => {
    const c = cenario()
    const { repo, idRecorrencia, periodoAte } = await assinantePromocional(c)
    expect(new Date(periodoAte).getUTCHours()).toBe(3)

    // A cobrança do dia sai por volta das 12h UTC, 9 horas depois do fim do período (03h).
    const meioDia = periodoAte + 9 * HORA_MS
    await rotinaDePrazos(c, periodoAte + MINUTO_MS, periodoAte + HORA_MS)
    const esperando = await repo.resumo(periodoAte + 2 * HORA_MS)
    expect(esperando.situacao).toBe('em_tentativa')
    expect(esperando.permissoes).toEqual({
      podeIniciarEnvios: true,
      botPodeResponder: true,
      podeLerEResponder: true,
      manterConexao: true,
    })

    expect(await entregar(c, c.woovi.parcela(idRecorrencia, { pago: true }), meioDia)).toEqual([
      'processado',
    ])
    const segunda = (await repo.obter())!
    expect(segunda).toMatchObject({
      estado: 'ativa',
      precoCentavos: PROMOCIONAL,
      periodoAte: somarUmMes(periodoAte),
      provedor: 'woovi',
      idNoProvedor: idRecorrencia,
    })

    const terceiraEm = segunda.periodoAte! + 9 * HORA_MS
    expect(await entregar(c, c.woovi.parcela(idRecorrencia, { pago: true }), terceiraEm)).toEqual([
      'processado',
    ])
    expect((await repo.obter())!).toMatchObject({
      estado: 'ativa',
      precoCentavos: PROMOCIONAL,
      periodoAte: somarUmMes(somarUmMes(periodoAte)),
    })
    const pagos = (await repo.historico()).filter((p) => p.estado === 'pago')
    expect(pagos.map((p) => p.valorCentavos)).toEqual([PROMOCIONAL, PROMOCIONAL, PROMOCIONAL])
  })

  it('reativação no Pix com R$ 147 gravado cria a recorrência pelo último valor pago e ativa', async () => {
    const c = cenario()
    const agora = instante()
    const { contaId, repo, periodoAte } = await assinantePromocional(c, agora)
    // Vencida, com R$ 147 gravado (como ficou em produção) e sem recorrência viva.
    const vencidaEm = periodoAte + TOLERANCIA_DO_PIX_AUTOMATICO_MS
    await daConta(c.d1, contaId).atualizar(
      assinaturas,
      {
        estado: 'vencida_leitura',
        vencidaEm,
        novaTentativaEm: null,
        proximaCobrancaEm: null,
        precoCentavos: 14_700,
        provedor: null,
        idNoProvedor: null,
      },
      eq(assinaturas.contaId, contaId),
    )
    const volta = vencidaEm + HORA_MS
    const inicio = await iniciar(c, contaId, volta)
    // Quem volta paga o último valor que pagou (regra do fundador, 30/11/2026), não o gravado.
    expect(inicio).toMatchObject({ situacao: 'aguardando_autorizacao', valorCentavos: PROMOCIONAL })
    const nova = (await repo.obter())!.idNoProvedor!
    expect(c.woovi.recorrencias.get(nova)!.valorCentavos).toBe(PROMOCIONAL)
    expect(await entregar(c, c.woovi.parcela(nova, { pago: true }), volta + MINUTO_MS)).toEqual([
      'processado',
    ])
    expect((await repo.obter())!).toMatchObject({ estado: 'ativa', precoCentavos: PROMOCIONAL })
  })

  it.each([2, 5, 7])(
    'parcela recuperada em D+%i: ativa sem valor divergente, mantém o preço, e a seguinte também',
    async (dias) => {
      const c = cenario()
      const { repo, idRecorrencia, periodoAte } = await assinantePromocional(c)
      // A rotina de prazos rodou ao longo dos dias de tolerância.
      const horas = Array.from({ length: dias * 24 }, (_, i) => periodoAte + (i + 1) * HORA_MS)
      await rotinaDePrazos(c, ...horas.filter((_, i) => i % 6 === 0))
      expect((await repo.obter())!).toMatchObject({
        estado: 'em_tentativa',
        precoCentavos: PROMOCIONAL,
      })

      const recuperada = periodoAte + dias * DIA_MS + 9 * HORA_MS
      expect(await entregar(c, c.woovi.parcela(idRecorrencia, { pago: true }), recuperada)).toEqual(
        ['processado'],
      )
      const renovada = (await repo.obter())!
      expect(renovada).toMatchObject({
        estado: 'ativa',
        precoCentavos: PROMOCIONAL,
        // Emenda no período anterior: o dia da cobrança não muda.
        periodoAte: somarUmMes(periodoAte),
      })

      const seguinte = renovada.periodoAte! + 9 * HORA_MS
      expect(await entregar(c, c.woovi.parcela(idRecorrencia, { pago: true }), seguinte)).toEqual([
        'processado',
      ])
      expect((await repo.obter())!).toMatchObject({
        estado: 'ativa',
        precoCentavos: PROMOCIONAL,
        periodoAte: somarUmMes(somarUmMes(periodoAte)),
      })
      // Nenhum e-mail de vencimento nem de falha durante a tolerância.
      const emails = await repositorioDeEmails(c.d1, (await repo.obter())!.contaId).listar()
      expect(
        emails.filter((e) => e.tipo === 'assinatura_vencida' || e.tipo === 'cobranca_falhou'),
      ).toEqual([])
    },
  )

  it('na tolerância tudo funciona; sem pagamento em 8 dias, vence (campanha pausa e sai o e-mail)', async () => {
    const c = cenario()
    const { contaId, repo, periodoAte } = await assinantePromocional(c)
    const quaseNoFim = periodoAte + TOLERANCIA_DO_PIX_AUTOMATICO_MS - MINUTO_MS
    await rotinaDePrazos(c, periodoAte + HORA_MS, periodoAte + 3 * DIA_MS, quaseNoFim)
    const dentro = await repo.resumo(quaseNoFim)
    expect(dentro.situacao).toBe('em_tentativa')
    expect(dentro.permissoes.podeIniciarEnvios).toBe(true)
    expect(dentro.assinatura?.novaTentativaEm).toBe(periodoAte + TOLERANCIA_DO_PIX_AUTOMATICO_MS)
    expect((await repositorioDeEmails(c.d1, contaId).listar()).map((e) => e.tipo)).not.toContain(
      'assinatura_vencida',
    )

    const fim = periodoAte + TOLERANCIA_DO_PIX_AUTOMATICO_MS
    const mudancas = await aplicarPrazos(c.d1, fim)
    expect(mudancas.find((m) => m.contaId === contaId)).toMatchObject({
      de: 'em_tentativa',
      para: 'vencida_leitura',
      avisos: ['vencida'],
    })
    const vencida = await repo.resumo(fim)
    expect(vencida.situacao).toBe('vencida_leitura')
    expect(vencida.permissoes.podeIniciarEnvios).toBe(false)
    expect(vencida.permissoes.podeLerEResponder).toBe(true)
    expect(vencida.assinatura).toMatchObject({ vencidaEm: fim, precoCentavos: PROMOCIONAL })
    expect((await repositorioDeEmails(c.d1, contaId).listar()).map((e) => e.tipo)).toContain(
      'assinatura_vencida',
    )
  })

  it('a recusa definitiva da Woovi (COBR_REJECTED) encerra a tolerância e vence na hora', async () => {
    const c = cenario()
    const { repo, idRecorrencia, periodoAte } = await assinantePromocional(c)
    await rotinaDePrazos(c, periodoAte + HORA_MS)
    const recusa = periodoAte + 7 * DIA_MS + 9 * HORA_MS
    expect(
      await entregar(c, c.woovi.parcela(idRecorrencia, { pago: false, motivo: 'AM04' }), recusa),
    ).toEqual(['processado'])
    const resumo = await repo.resumo(recusa)
    expect(resumo.situacao).toBe('vencida_leitura')
    expect(resumo.permissoes.podeIniciarEnvios).toBe(false)
    expect(resumo.assinatura).toMatchObject({ vencidaEm: recusa, novaTentativaEm: null })
  })

  it('a recorrência cancelada no banco durante a tolerância vence na hora', async () => {
    const c = cenario()
    const { repo, idRecorrencia, periodoAte } = await assinantePromocional(c)
    const cancelamento = periodoAte + 2 * DIA_MS
    expect(await entregar(c, c.woovi.revogar(idRecorrencia), cancelamento)).toEqual(['processado'])
    expect((await repo.resumo(cancelamento)).situacao).toBe('vencida_leitura')
  })
})

describe('Pix pago depois que a reserva venceu', () => {
  it('pago 30 h depois, com o preço já recalculado para cima: ativa pelo valor da recorrência', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reservaPromocional(c, agora)
    // A reserva venceu (24 h) e a rotina de prazos já gravou isso.
    await rotinaDePrazos(c, agora + 25 * HORA_MS)
    expect((await repo.obter())!.estado).toBe('encerrada')

    const pagoEm = agora + 30 * HORA_MS
    expect(await entregar(c, c.woovi.parcela(idRecorrencia, { pago: true }), pagoEm)).toEqual([
      'processado',
    ])
    expect((await repo.obter())!).toMatchObject({
      estado: 'ativa',
      // A reserva refeita daria R$ 97 (o preço único): vale o valor da recorrência.
      precoCentavos: PROMOCIONAL,
      provedor: 'woovi',
      idNoProvedor: idRecorrencia,
      iniciadaEm: pagoEm,
      periodoAte: somarUmMes(pagoEm),
    })
  })

  it('pago mais de 3 dias depois de a reserva vencer: o preço antigo não vale mais', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reservaPromocional(c, agora)
    await rotinaDePrazos(c, agora + 25 * HORA_MS)
    expect((await repo.obter())!.estado).toBe('encerrada')

    // 24 h da reserva + 3 dias de teto + folga: um QR code de oferta antiga não vale para sempre.
    const pagoEm = agora + 5 * DIA_MS
    expect(await entregar(c, c.woovi.parcela(idRecorrencia, { pago: true }), pagoEm)).toEqual([
      'ignorado',
    ])
    expect((await repo.resumo(pagoEm)).situacao).not.toBe('ativa')
  })

  it('parcela abaixo do valor da recorrência continua em valor divergente', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reservaPromocional(c, agora)
    const aviso = c.woovi.parcela(idRecorrencia, { pago: true, valorCentavos: 100 })
    expect(await entregar(c, aviso, agora + HORA_MS)).toEqual(['ignorado'])
    expect((await repo.resumo(agora + HORA_MS)).situacao).toBe('aguardando_pagamento')
  })
})

/** Recorrências que ainda podem ser autorizadas ou cobrar. */
function vivas(woovi: WooviSimulada): Recorrencia[] {
  return [...woovi.recorrencias.values()].filter(
    (r) => r.status === 'ACTIVE' && (r.autorizacao === 'CREATED' || r.autorizacao === 'APPROVED'),
  )
}

describe('recorrência antiga quando a reserva é refeita', () => {
  it('Pix -> Pix: a reserva vencida refeita cancela a recorrência antiga na Woovi', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reservaPromocional(c, agora)

    const volta = agora + 26 * HORA_MS
    const inicio = await iniciar(c, (await repo.obter())!.contaId, volta)
    expect(inicio.situacao).toBe('aguardando_autorizacao')
    const nova = (await repo.obter())!.idNoProvedor!
    expect(nova).not.toBe(idRecorrencia)
    expect(c.woovi.canceladas).toContain(idRecorrencia)
    expect(vivas(c.woovi).map((r) => r.id)).toEqual([nova])
  })

  it('Pix -> Pix: recorrência antiga autorizada e paga sem aviso é aplicada, não cancelada', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reservaPromocional(c, agora)
    // Autorizou e pagou, mas o aviso nunca chegou.
    c.woovi.parcela(idRecorrencia, { pago: true })

    const volta = agora + 26 * HORA_MS
    const criadasAntes = c.woovi.criadas
    expect(await iniciar(c, (await repo.obter())!.contaId, volta)).toEqual({
      situacao: 'ja_assinante',
      motivo: 'em_dia',
    })
    expect(c.woovi.criadas).toBe(criadasAntes)
    expect(c.woovi.canceladas).not.toContain(idRecorrencia)
    expect((await repo.obter())!).toMatchObject({
      estado: 'ativa',
      precoCentavos: PROMOCIONAL,
      idNoProvedor: idRecorrencia,
    })
  })

  it('a Woovi recusa cancelar uma recorrência só criada: o checkout segue', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reservaPromocional(c, agora)
    const { ErroDaWoovi } = await import('./cliente')
    // Consulta (viva), cancelamento recusado (400), consulta de novo (ainda criada).
    const original = c.woovi.cancelarRecorrencia.bind(c.woovi)
    c.woovi.cancelarRecorrencia = async (id: string) => {
      if (id === idRecorrencia)
        throw new ErroDaWoovi('cancelar recorrência', 400, false, 'recusado')
      return original(id)
    }
    const inicio = await iniciar(c, (await repo.obter())!.contaId, agora + 26 * HORA_MS)
    expect(inicio.situacao).toBe('aguardando_autorizacao')
    expect((await repo.obter())!.idNoProvedor).not.toBe(idRecorrencia)
  })

  it('Pix -> cartão: a reserva vencida refeita no cartão cancela a recorrência antiga', async () => {
    const c = cenario()
    const agora = instante()
    const { contaId, repo, idRecorrencia } = await reservaPromocional(c, agora)
    const volta = agora + 26 * HORA_MS
    const cartao = await assinarNoCartao(
      { d1: c.d1, api: new AbacatePaySimulada(), plano: PLANO, woovi: c.woovi },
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
    expect(c.woovi.canceladas).toContain(idRecorrencia)
    expect(vivas(c.woovi)).toEqual([])
    expect((await repo.obter())!).toMatchObject({ estado: 'ativa', meio: 'cartao' })
  })
})

/** Woovi em que outro início acontece no meio da criação da primeira recorrência. */
class WooviComCorrida extends WooviSimulada {
  durante: (() => Promise<unknown>) | null = null
  override async criarRecorrencia(dados: NovaRecorrencia): Promise<Recorrencia> {
    const outro = this.durante
    this.durante = null
    if (outro) await outro()
    return super.criarRecorrencia(dados)
  }
}

describe('dois inícios simultâneos', () => {
  it('a recorrência que perde a corrida é cancelada e a tela mostra a que ficou', async () => {
    const woovi = new WooviComCorrida()
    const c = cenario(woovi)
    const contaId = await criarContaDeTeste(c.d1, 'pix-corrida')
    const agora = instante()
    let segundo: Awaited<ReturnType<typeof iniciar>> | null = null
    woovi.durante = async () => {
      segundo = await iniciar(c, contaId, agora + 1)
    }
    const primeiro = await iniciar(c, contaId, agora)

    expect(woovi.criadas).toBe(2)
    const vivasAgora = vivas(woovi)
    expect(vivasAgora).toHaveLength(1)
    const vinculada = (await repositorioDeAssinaturas(c.d1, contaId).obter())!.idNoProvedor
    expect(vivasAgora[0]!.id).toBe(vinculada)
    // As duas telas mostram o mesmo QR code, o da recorrência que ficou.
    const copiaDaVinculada = woovi.recorrencias.get(vinculada!)!.copiaECola
    expect(primeiro).toMatchObject({
      situacao: 'aguardando_autorizacao',
      copiaECola: copiaDaVinculada,
    })
    expect(segundo).toMatchObject({
      situacao: 'aguardando_autorizacao',
      copiaECola: copiaDaVinculada,
    })
  })

  it('cliques em paralelo não deixam duas recorrências vivas', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'pix-paralelo')
    const agora = instante()
    const resultados = await Promise.all([
      iniciar(c, contaId, agora),
      iniciar(c, contaId, agora),
      iniciar(c, contaId, agora),
    ])
    for (const r of resultados) expect(r.situacao).toBe('aguardando_autorizacao')
    expect(vivas(c.woovi)).toHaveLength(1)
    expect(vivas(c.woovi)[0]!.id).toBe(
      (await repositorioDeAssinaturas(c.d1, contaId).obter())!.idNoProvedor,
    )
  })
})
