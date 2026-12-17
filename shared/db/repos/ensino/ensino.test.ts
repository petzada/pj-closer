import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { conversas } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDePerfil } from '../perfil/perfil'
import { repositorioDeEnsino, repositorioDeFatosDoLead } from './ensino'

async function criarConversa(d1: D1Database, contaId: IdConta): Promise<string> {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(conversas, {
    id,
    vendedorId: vendedorPrincipalDa(contaId),
    telefone: `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    origem: 'bot',
    criadoEm: 1,
    atualizadoEm: 1,
  })
  return id
}

const ensinoDa = (d1: D1Database, conta: IdConta) =>
  repositorioDeEnsino(d1, conta, vendedorPrincipalDa(conta))

describe('lista "Não soube responder"', () => {
  it('pergunta igual ou quase igual entra uma vez; ensinar cria a pergunta frequente; dispensar tira da lista', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const ensino = ensinoDa(d1, conta)
    const conversaId = await criarConversa(d1, conta)

    expect(await ensino.registrar({ pergunta: 'Vocês parcelam?', conversaId }, 1_000)).toBe(true)
    expect(await ensino.registrar({ pergunta: 'voces  PARCELAM', conversaId }, 2_000)).toBe(false)
    expect(await ensino.registrar({ pergunta: 'Fazem logo?', conversaId: null }, 3_000)).toBe(true)
    const [logo, parcela] = await ensino.listar()
    expect([logo.pergunta, parcela.pergunta]).toEqual(['Fazem logo?', 'Vocês parcelam?'])
    expect(await ensino.contarAbertas()).toBe(2)

    expect(await ensino.ensinar(parcela.id, { resposta: 'Sim, em 3x.' }, 4_000)).toEqual({
      ok: true,
      pergunta: 'Vocês parcelam?',
      resposta: 'Sim, em 3x.',
    })
    expect(await ensino.ensinar(parcela.id, { resposta: 'De novo' }, 4_500)).toEqual({
      ok: false,
      motivo: 'ja_tratada',
    })
    expect(
      (await repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta)).obter())
        ?.perguntasFrequentes,
    ).toEqual([{ pergunta: 'Vocês parcelam?', resposta: 'Sim, em 3x.' }])

    expect(await ensino.dispensar(logo.id, 5_000)).toBe(true)
    expect(await ensino.dispensar(logo.id, 5_500)).toBe(false)
    expect(await ensino.listar()).toEqual([])
    expect((await ensino.listar('ensinada')).map((p) => p.id)).toEqual([parcela.id])
    // A pergunta ensinada não volta à lista se o lead perguntar de novo.
    expect(await ensino.registrar({ pergunta: 'Vocês parcelam?', conversaId }, 6_000)).toBe(false)
    expect(await ensino.medidor()).toMatchObject({ proximo: { id: 'perfil' } })
  })

  it('ensinar recusa a lista cheia de perguntas frequentes e a pergunta longa demais', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const ensino = ensinoDa(d1, conta)
    const perfil = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    await perfil.salvarEnsino(
      {
        perguntasFrequentes: Array.from({ length: 10 }, (_, i) => ({
          pergunta: `P${i}`,
          resposta: 'R',
        })),
      },
      1_000,
    )
    await ensino.registrar(
      { pergunta: `Pergunta longa ${'x'.repeat(130)}`, conversaId: null },
      2_000,
    )
    const [longa] = await ensino.listar()
    expect(await ensino.ensinar(longa.id, { resposta: 'R' }, 3_000)).toEqual({
      ok: false,
      motivo: 'pergunta_longa',
    })
    expect(await ensino.ensinar(longa.id, { resposta: 'R', pergunta: 'Curta?' }, 3_000)).toEqual({
      ok: false,
      motivo: 'lista_cheia',
    })
    expect(await ensino.contarAbertas()).toBe(1)
  })
})

describe('fatos do lead', () => {
  it('grava a lista limpa e não apaga com lista vazia', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const fatos = repositorioDeFatosDoLead(d1, conta)
    expect(await fatos.ler(conversaId)).toBeNull()
    await fatos.gravar(conversaId, ['Usa agenda de papel', 'usa agenda de papel'])
    await fatos.gravar(conversaId, [])
    expect(await fatos.ler(conversaId)).toEqual(['Usa agenda de papel'])
  })
})

testarIsolamento('ensino do vendedor', {
  async semear(d1, contaA) {
    const conversaId = await criarConversa(d1, contaA)
    await ensinoDa(d1, contaA).registrar({ pergunta: 'Vocês parcelam?', conversaId }, 1_000)
    await repositorioDeFatosDoLead(d1, contaA).gravar(conversaId, ['Usa agenda de papel'])
    const [pergunta] = await ensinoDa(d1, contaA).listar()
    return { conversaId, perguntaId: pergunta.id, vendedorA: vendedorPrincipalDa(contaA) }
  },
  tentativas: {
    'listar as perguntas de A': (d1, contaB) => ensinoDa(d1, contaB).listar(),
    'listar as perguntas de A com o vendedor de A': (d1, contaB, { vendedorA }) =>
      repositorioDeEnsino(d1, contaB, vendedorA).listar(),
    'ensinar uma pergunta de A': async (d1, contaB, { perguntaId }) => {
      const r = await ensinoDa(d1, contaB).ensinar(perguntaId, { resposta: 'Sim' }, 2_000)
      return r.ok ? r : null
    },
    'dispensar uma pergunta de A': async (d1, contaB, { perguntaId }) =>
      (await ensinoDa(d1, contaB).dispensar(perguntaId, 2_000)) || null,
    'ler os fatos de uma conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeFatosDoLead(d1, contaB).ler(conversaId),
    'gravar fatos numa conversa de A': async (d1, contaB, { conversaId }) => {
      await repositorioDeFatosDoLead(d1, contaB).gravar(conversaId, ['Fato de B'])
      return null
    },
  },
})
