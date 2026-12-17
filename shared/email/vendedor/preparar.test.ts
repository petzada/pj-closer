// Conferência na hora do envio dos e-mails do vendedor (#675), no D1 descartável.
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../contratos/conta'
import { DIA_MS, HORA_MS } from '../../contratos/tempo'
import { vendedorPrincipalDa } from '../../contratos/vendedor'
import { daConta } from '../../db/dono'
import {
  assinaturas,
  campanhas,
  conexoes,
  contas,
  conversas,
  filaDeEnvio,
  leads,
  pagamentos,
} from '../../db/esquema'
import { ligarEmailDoVendedor } from '../../db/repos/emails-do-vendedor/emails-do-vendedor'
import { bancoDeTeste, criarContaDeTeste } from '../../db/testes/isolamento'
import { prepararEmailDoVendedorParado, prepararResumoSemanal } from './preparar'
import { semanaDaSegunda } from './regras'

const brasilia = (dia: string, hora: number) =>
  Date.parse(`${dia}T00:00:00.000Z`) + (hora + 3) * HORA_MS
const PAGO = brasilia('2026-12-01', 10)
const DIA_4 = PAGO + 3 * DIA_MS + HORA_MS
const novoId = () => crypto.randomUUID()
const contexto = (agora: number) => ({
  siteUrl: 'https://pj-closer.teste',
  agora,
  nome: 'Ana Souza',
  segredo: 'segredo-de-teste',
})

/** Pagou em `PAGO`, número desconectado, nenhuma conversa. */
async function pagante(): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'preparar')
  const escopo = daConta(d1, contaId)
  const assinaturaId = novoId()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: 'ativa',
    meio: 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 4_790,
    iniciadaEm: PAGO,
    periodoAte: PAGO + 30 * DIA_MS,
    criadoEm: PAGO,
    atualizadoEm: PAGO,
  })
  await escopo.inserir(pagamentos, {
    id: novoId(),
    assinaturaId,
    provedor: 'abacatepay',
    meio: 'cartao',
    idNoProvedor: novoId(),
    valorCentavos: 4_790,
    estado: 'pago',
    pagoEm: PAGO,
    periodoDe: PAGO,
    periodoAte: PAGO + 30 * DIA_MS,
    criadoEm: PAGO,
    atualizadoEm: PAGO,
  })
  await escopo.inserir(conexoes, {
    id: novoId(),
    vendedorId: vendedorPrincipalDa(contaId),
    instancia: `i-${novoId()}`,
    estado: 'desconectada',
    criadoEm: PAGO,
    atualizadoEm: PAGO,
  })
  return contaId
}

describe('vendedor parado na hora do envio', () => {
  it('monta com o motivo de agora, e descarta se o vendedor voltou ou alguém se interessou', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante()
    const pronto = await prepararEmailDoVendedorParado(d1, { contaId }, contexto(DIA_4))
    expect(pronto).toMatchObject({
      texto: { assunto: 'Seu vendedor está parado: o WhatsApp não está conectado' },
    })
    if ('texto' in pronto) {
      expect(pronto.texto.texto).toContain('Oi, Ana.')
      expect(pronto.texto.texto).toContain('https://pj-closer.teste/numero')
    }

    await daConta(d1, contaId).inserir(conversas, {
      id: novoId(),
      vendedorId: vendedorPrincipalDa(contaId),
      telefone: '5511988887777',
      origem: 'bot',
      estagio: 'interessado',
      abordadoEm: PAGO,
      interessadoEm: DIA_4,
      criadoEm: PAGO,
      atualizadoEm: DIA_4,
    })
    expect(await prepararEmailDoVendedorParado(d1, { contaId }, contexto(DIA_4))).toEqual({
      descartar: 'uma empresa já se interessou',
    })

    const outra = await pagante()
    await daConta(d1, outra).atualizar(contas, { ofertasRecusadasEm: DIA_4 })
    expect(await prepararEmailDoVendedorParado(d1, { contaId: outra }, contexto(DIA_4))).toEqual({
      descartar: 'a pessoa pediu para não receber estes e-mails',
    })
    // Depois da primeira semana (nova tentativa que atrasou), não sai mais.
    const tardia = await pagante()
    expect(
      await prepararEmailDoVendedorParado(d1, { contaId: tardia }, contexto(PAGO + 7 * DIA_MS)),
    ).toEqual({ descartar: 'passou a primeira semana da assinatura' })
  })
})

describe('resumo semanal na hora do envio', () => {
  const segunda = '2026-12-21'
  const { de } = semanaDaSegunda(segunda)
  const chave = `resumo_semanal:${segunda}`

  it('monta com os números da semana e descarta depois da vez ou com a chave desligada', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante()
    await daConta(d1, contaId).inserir(conversas, {
      id: novoId(),
      vendedorId: vendedorPrincipalDa(contaId),
      telefone: '5511977776666',
      origem: 'bot',
      estagio: 'respondeu',
      abordadoEm: de + DIA_MS,
      respondeuEm: de + 2 * DIA_MS,
      ultimaMensagemEm: de + 2 * DIA_MS,
      criadoEm: de,
      atualizadoEm: de,
    })
    const agora = brasilia(segunda, 10)
    const pronto = await prepararResumoSemanal(d1, { contaId, chave }, contexto(agora))
    expect(pronto).toMatchObject({
      texto: { assunto: 'Sua semana no PJ Closer: 1 empresa abordada' },
    })
    if ('texto' in pronto) {
      expect(pronto.texto.texto).toContain('Responderam: 1')
      // O número desconectado vem antes de tudo, com o selo.
      expect(pronto.texto.html).toContain('Envios parados')
    }

    expect(
      await prepararResumoSemanal(d1, { contaId, chave }, contexto(agora + 3 * DIA_MS)),
    ).toEqual({ descartar: 'passou a vez do resumo desta semana' })
    try {
      await ligarEmailDoVendedor(d1, 'resumo_semanal', false, agora)
      expect(await prepararResumoSemanal(d1, { contaId, chave }, contexto(agora))).toEqual({
        descartar: 'o resumo semanal está desligado',
      })
    } finally {
      await ligarEmailDoVendedor(d1, 'resumo_semanal', true, agora)
    }
  })

  it('campanhas pausadas pelo cliente: a frase no lugar da fila vazia; o número caído segue antes', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante()
    const escopo = daConta(d1, contaId)
    const vendedorId = vendedorPrincipalDa(contaId)
    const campanhaId = novoId()
    await escopo.inserir(campanhas, {
      id: campanhaId,
      vendedorId,
      nome: 'Dentistas',
      estilo: 'direto',
      estado: 'pausada',
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
    const leadId = novoId()
    await escopo.inserir(leads, {
      id: leadId,
      lugarId: `lugar-${leadId}`,
      nome: 'Clínica Sorriso',
      telefone: '5511966665555',
      criadoEm: PAGO,
    })
    await escopo.inserir(filaDeEnvio, {
      id: novoId(),
      vendedorId,
      campanhaId,
      leadId,
      criadoEm: PAGO,
    })
    const agora = brasilia(segunda, 10)

    const comNumeroCaido = await prepararResumoSemanal(d1, { contaId, chave }, contexto(agora))
    if (!('texto' in comNumeroCaido)) throw new Error('o resumo deveria sair')
    expect(comNumeroCaido.texto.texto).toContain(
      'Suas campanhas estão pausadas, com 1 empresa esperando. Retome quando quiser.',
    )
    expect(comNumeroCaido.texto.texto).not.toContain('A fila está vazia')
    expect(comNumeroCaido.texto.texto).toContain('https://pj-closer.teste/numero')

    await escopo.atualizar(conexoes, { estado: 'conectada', conectadaEm: agora - DIA_MS })
    const conectado = await prepararResumoSemanal(d1, { contaId, chave }, contexto(agora))
    if (!('texto' in conectado)) throw new Error('o resumo deveria sair')
    expect(conectado.texto.texto).toContain('Ver as campanhas:\nhttps://pj-closer.teste/campanhas')
    expect(conectado.texto.texto).not.toContain('Busque mais empresas')
  })
})
