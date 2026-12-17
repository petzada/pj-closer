import { describe, expect, it } from 'vitest'
import { MINUTO_MS } from '../../../contratos/tempo'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  desfazerAlerta,
  emailsParaEnviar,
  enfileirarAvisosDaAssinatura,
  marcarAlertaEnviado,
  registrarAlerta,
  repositorioDeEmails,
  TRAVA_DO_ENVIO_MS,
} from './emails'

describe('fila de e-mails', () => {
  it('o mesmo fato vira um e-mail só', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeEmails(d1, contaId)
    const pedido = {
      tipo: 'numero_banido' as const,
      chave: 'banimento:c1',
      dados: { conexaoId: 'c1' },
    }

    expect(await repo.enfileirar(pedido, 1_000)).toBe(true)
    expect(await repo.enfileirar(pedido, 2_000)).toBe(false)
    const lista = await repo.listar()
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({
      tipo: 'numero_banido',
      estado: 'pendente',
      tentativas: 0,
      enviarAPartirDe: 1_000,
      dados: { conexaoId: 'c1' },
    })
  })

  it('só sai a partir do horário marcado, e a reserva é de um envio só', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeEmails(d1, contaId)
    const base = Date.now() + 1_000 * MINUTO_MS
    await repo.enfileirar(
      { tipo: 'numero_caiu', chave: 'queda:x:1', enviarAPartirDe: base + 10 * MINUTO_MS },
      base,
    )
    const [email] = await repo.listar()

    const doEmail = async (agora: number) =>
      (await emailsParaEnviar(d1, agora, 500)).filter((e) => e.id === email.id)
    expect(await doEmail(base)).toHaveLength(0)
    expect(await doEmail(base + 10 * MINUTO_MS)).toHaveLength(1)

    const agora = base + 10 * MINUTO_MS
    expect(await repo.reservar(email.id, agora)).toMatchObject({ estado: 'enviando' })
    expect(await repo.reservar(email.id, agora + 1)).toBeNull()
    expect(await doEmail(agora + 1)).toHaveLength(0)

    // Reserva abandonada (o Worker caiu no meio): volta a valer depois da trava.
    const depois = agora + TRAVA_DO_ENVIO_MS
    expect(await doEmail(depois)).toHaveLength(1)
    expect(await repo.reservar(email.id, depois)).not.toBeNull()

    await repo.marcarEnviado(email.id, 'uuid-1', depois)
    expect(await repo.reservar(email.id, depois + TRAVA_DO_ENVIO_MS * 2)).toBeNull()
    expect(await repo.obter(email.id)).toMatchObject({
      estado: 'enviado',
      idNoProvedor: 'uuid-1',
      enviadoEm: depois,
    })
  })

  it('avisos da assinatura: só falha de cobrança e vencimento, um por fato', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const assinatura = { id: 'a1', novaTentativaEm: 5_000, vencidaEm: null }
    await enfileirarAvisosDaAssinatura(d1, contaId, assinatura, ['cobranca_falhou'], 1_000)
    await enfileirarAvisosDaAssinatura(d1, contaId, assinatura, ['cobranca_falhou'], 2_000)
    await enfileirarAvisosDaAssinatura(
      d1,
      contaId,
      { ...assinatura, vencidaEm: 9_000 },
      ['vencida', 'encerrada', 'reserva_expirada'],
      3_000,
    )
    const lista = await repositorioDeEmails(d1, contaId).listar()
    expect(lista.map((e) => [e.tipo, e.chave])).toEqual([
      ['cobranca_falhou', 'cobranca_falhou:a1:5000'],
      ['assinatura_vencida', 'vencida:a1:9000'],
    ])
  })

  it('o e-mail do aviso é o do login', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    expect(await repositorioDeEmails(d1, contaId).enderecoDoUsuario()).toBe(
      `${contaId}@teste.invalid`,
    )
  })
})

describe('alertas ao fundador', () => {
  it('um alerta por chave; desfeito, pode ser registrado de novo', async () => {
    const d1 = bancoDeTeste()
    const chave = `agendador_parado:${crypto.randomUUID()}`
    expect(await registrarAlerta(d1, chave, 1)).toBe(true)
    expect(await registrarAlerta(d1, chave, 2)).toBe(false)
    await desfazerAlerta(d1, chave)
    expect(await registrarAlerta(d1, chave, 3)).toBe(true)
    await marcarAlertaEnviado(d1, chave, 4)
    expect(await registrarAlerta(d1, chave, 5)).toBe(false)
  })
})

testarIsolamento('e-mails', {
  async semear(d1, contaA) {
    const repo = repositorioDeEmails(d1, contaA)
    await repo.enfileirar({ tipo: 'numero_banido', chave: 'banimento:a' }, Date.now())
    const [email] = await repo.listar()
    return { id: email.id }
  },
  tentativas: {
    'listar os e-mails de A': (d1, contaB) => repositorioDeEmails(d1, contaB).listar(),
    'ler um e-mail de A': (d1, contaB, { id }) => repositorioDeEmails(d1, contaB).obter(id),
    'reservar um e-mail de A': (d1, contaB, { id }) =>
      repositorioDeEmails(d1, contaB).reservar(id, Date.now()),
    'marcar como enviado um e-mail de A': (d1, contaB, { id }) =>
      repositorioDeEmails(d1, contaB).marcarEnviado(id, 'x', Date.now()),
    'descartar um e-mail de A': (d1, contaB, { id }) =>
      repositorioDeEmails(d1, contaB).marcarDescartado(id, 'x', Date.now()),
  },
})
