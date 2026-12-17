// Avisos ao fundador pelo Telegram, com o Telegram simulado (nunca a API real).
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { global } from '../../../shared/db/dono'
import { avisosAoFundador } from '../../../shared/db/esquema'
import {
  TENTATIVAS_DO_AVISO,
  avisarFundador,
  avisarNumeroFora,
} from '../../../shared/db/repos/fundador/avisos'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { TelegramNaoConfigurado, criarTelegram } from '../../../shared/telegram'
import { enviarAvisosAoFundador, modulo } from './index'
import type { ContextoDoMotor } from '../modulo'

const d1 = () => bancoDeTeste()
const aviso = (chave: string) =>
  global(d1()).primeiro(avisosAoFundador, eq(avisosAoFundador.chave, chave))

/** Envia até a fila (compartilhada entre os testes) esvaziar. */
async function esvaziar(enviar: (texto: string) => Promise<void>, agora: number) {
  for (let i = 0; i < 20; i++) {
    const resumo = await enviarAvisosAoFundador({ d1: d1(), telegram: () => ({ enviar }), agora })
    if (resumo.enviados === 0) return resumo
  }
  throw new Error('a fila não esvaziou')
}

describe('avisos ao fundador', () => {
  it('o mesmo fato vira um aviso só, e ele sai uma vez', async () => {
    const agora = Date.now()
    const chave = `teste:${crypto.randomUUID()}`
    expect(await avisarFundador(d1(), { chave, texto: 'olá' }, agora)).toBe(true)
    expect(await avisarFundador(d1(), { chave, texto: 'de novo' }, agora)).toBe(false)

    const textos: string[] = []
    const enviar = vi.fn(async (texto: string) => void textos.push(texto))
    await esvaziar(enviar, agora)
    expect(textos.filter((t) => t === 'olá')).toHaveLength(1)
    expect((await aviso(chave))?.enviadoEm).toBe(agora)

    await esvaziar(enviar, agora + 60_000)
    expect(textos.filter((t) => t === 'olá')).toHaveLength(1)
  })

  it('sem os segredos, o aviso espera na fila sem gastar tentativas', async () => {
    const agora = Date.now()
    await esvaziar(async () => {}, agora)
    const chave = `teste:${crypto.randomUUID()}`
    await avisarFundador(d1(), { chave, texto: 'pendente' }, agora)

    const resumo = await enviarAvisosAoFundador({
      d1: d1(),
      telegram: () => {
        throw new TelegramNaoConfigurado()
      },
      agora,
    })
    expect(resumo.erros[0]).toContain('TELEGRAM_BOT_TOKEN')
    expect(await aviso(chave)).toMatchObject({ enviadoEm: null, tentativas: 0 })
    await esvaziar(async () => {}, agora)
  })

  it('sem os segredos, a rotina só acusa erro fora do dev', async () => {
    const agora = Date.now()
    await esvaziar(async () => {}, agora)
    await avisarFundador(d1(), { chave: `teste:${crypto.randomUUID()}`, texto: 'pendente' }, agora)
    const rodar = (ambiente: Record<string, unknown>) =>
      modulo.rotina!({ ambiente: { DB: d1(), ...ambiente }, agora } as unknown as ContextoDoMotor)

    await expect(rodar({ AMBIENTE: 'dev' })).resolves.toBeUndefined()
    await expect(rodar({})).rejects.toThrow('TELEGRAM_BOT_TOKEN')
    await esvaziar(async () => {}, agora)
  })

  it('falha do Telegram conta tentativa e desiste depois do limite', async () => {
    const agora = Date.now()
    await esvaziar(async () => {}, agora)
    const chave = `teste:${crypto.randomUUID()}`
    await avisarFundador(d1(), { chave, texto: 'falha' }, agora)
    const falhar = async () => {
      throw new Error('Telegram recusou o aviso (500)')
    }
    for (let i = 0; i < TENTATIVAS_DO_AVISO + 2; i++) {
      await enviarAvisosAoFundador({ d1: d1(), telegram: () => ({ enviar: falhar }), agora })
    }
    expect(await aviso(chave)).toMatchObject({ enviadoEm: null, tentativas: TENTATIVAS_DO_AVISO })
  })

  it('a queda de número leva quem é o cliente, o número e o motivo', async () => {
    const contaId = await criarContaDeTeste(d1(), 'queda')
    const chave = `queda:${crypto.randomUUID()}`
    await avisarNumeroFora(
      d1(),
      contaId,
      { chave, banido: false, numero: '5511999990000', motivo: 'device_removed' },
      Date.now(),
    )
    const texto = (await aviso(`numero:${chave}`))?.texto ?? ''
    expect(texto).toContain('Número de cliente desconectado')
    expect(texto).toContain(`${contaId}@teste.invalid`)
    expect(texto).toContain('5511999990000')
    expect(texto).toContain('device_removed')
    await esvaziar(async () => {}, Date.now())
  })
})

describe('cliente do Telegram', () => {
  it('manda o texto para a conversa configurada e não repassa o token nos erros', async () => {
    const pedidos: { url: string; corpo: Record<string, unknown> }[] = []
    const telegram = criarTelegram({
      token: '123:segredo',
      chatId: '42',
      fetch: (async (url: string, init: RequestInit) => {
        pedidos.push({ url, corpo: JSON.parse(String(init.body)) })
        return Response.json({ ok: true })
      }) as unknown as typeof fetch,
    })
    await telegram.enviar('oi')
    expect(pedidos[0].url).toBe('https://api.telegram.org/bot123:segredo/sendMessage')
    expect(pedidos[0].corpo).toMatchObject({ chat_id: '42', text: 'oi' })

    const fora = criarTelegram({
      token: '123:segredo',
      chatId: '42',
      fetch: (async () => {
        throw new Error('falha em https://api.telegram.org/bot123:segredo/sendMessage')
      }) as unknown as typeof fetch,
    })
    await expect(fora.enviar('oi')).rejects.toThrow('Telegram sem resposta.')
    const recusa = criarTelegram({
      token: '123:segredo',
      chatId: '42',
      fetch: (async () =>
        Response.json({ ok: false, description: 'chat not found' }, { status: 400 })) as never,
    })
    await expect(recusa.enviar('oi')).rejects.toThrow(
      'Telegram recusou o aviso (400): chat not found',
    )
  })
})
