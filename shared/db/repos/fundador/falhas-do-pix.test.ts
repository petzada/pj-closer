// Aviso de Pix fora do ar: falhas seguidas da Woovi no checkout, contra o D1 em memória.
import { eq, like } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { global } from '../../dono'
import { avisosAoFundador, configuracoes } from '../../esquema'
import { bancoDeTeste } from '../../testes/isolamento'
import {
  CHAVE_DAS_FALHAS_DO_PIX,
  FALHAS_PARA_AVISAR,
  JANELA_DAS_FALHAS_MS,
  registrarFalhaDoPix,
  registrarSucessoDoPix,
} from './falhas-do-pix'

const d1 = () => bancoDeTeste()
const FALHA = { operacao: 'criarRecorrencia', status: 502, motivo: 'Bad Gateway' }

const DO_PIX = like(avisosAoFundador.chave, 'pix-%')

/** Avisos de Pix na fila, do mais antigo ao mais novo. */
async function avisosDoPix() {
  const linhas = await global(d1()).selecionar(avisosAoFundador, DO_PIX)
  return linhas.sort((a, b) => a.criadoEm - b.criadoEm)
}

describe('falhas seguidas do Pix', () => {
  beforeEach(async () => {
    // O banco é o mesmo entre os testes: cada um começa sem sequência e sem aviso de Pix.
    await global(d1()).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DAS_FALHAS_DO_PIX))
    await global(d1()).apagar(avisosAoFundador, DO_PIX)
  })

  it('avisa uma vez só, na falha que completa a sequência', async () => {
    const inicio = Date.now()
    for (let i = 1; i <= FALHAS_PARA_AVISAR + 2; i++) {
      expect(await registrarFalhaDoPix(d1(), FALHA, inicio + i * 1000)).toBe(i)
    }
    const avisos = await avisosDoPix()
    expect(avisos).toHaveLength(1)
    expect(avisos[0].chave).toBe(`pix-fora:${inicio + FALHAS_PARA_AVISAR * 1000}`)
    expect(avisos[0].texto).toContain('Pix fora do ar')
    expect(avisos[0].texto).toContain('criarRecorrencia · HTTP 502 · Bad Gateway')
  })

  it('falhas simultâneas não se perdem e só uma dispara o aviso', async () => {
    const inicio = Date.now()
    const contagens = await Promise.all(
      Array.from({ length: FALHAS_PARA_AVISAR }, () => registrarFalhaDoPix(d1(), FALHA, inicio)),
    )
    expect(contagens.sort()).toEqual([1, 2, 3])
    expect(await avisosDoPix()).toHaveLength(1)
  })

  it('um sucesso no meio zera a sequência, sem aviso de volta', async () => {
    const inicio = Date.now()
    await registrarFalhaDoPix(d1(), FALHA, inicio)
    await registrarFalhaDoPix(d1(), FALHA, inicio + 1)
    await registrarSucessoDoPix(d1(), inicio + 2)
    expect(await registrarFalhaDoPix(d1(), FALHA, inicio + 3)).toBe(1)
    expect(await avisosDoPix()).toHaveLength(0)
  })

  it('sequência curta parada há mais que a janela recomeça do 1', async () => {
    const inicio = Date.now()
    await registrarFalhaDoPix(d1(), FALHA, inicio)
    await registrarFalhaDoPix(d1(), FALHA, inicio + 1)
    const depois = inicio + 1 + JANELA_DAS_FALHAS_MS + 1
    expect(await registrarFalhaDoPix(d1(), FALHA, depois)).toBe(1)
    expect(await avisosDoPix()).toHaveLength(0)
  })

  it('depois do aviso, o primeiro Pix iniciado avisa que voltou (mesmo horas depois)', async () => {
    const inicio = Date.now()
    for (let i = 0; i < FALHAS_PARA_AVISAR; i++) {
      await registrarFalhaDoPix(d1(), FALHA, inicio + i)
    }
    // Uma falha depois da janela não reabre a sequência: o aviso de queda não se repete.
    const tarde = inicio + 2 * JANELA_DAS_FALHAS_MS
    expect(await registrarFalhaDoPix(d1(), FALHA, tarde)).toBe(FALHAS_PARA_AVISAR + 1)

    await registrarSucessoDoPix(d1(), tarde + 1)
    await registrarSucessoDoPix(d1(), tarde + 2)
    const avisos = await avisosDoPix()
    expect(avisos.map((a) => a.chave)).toEqual([
      `pix-fora:${inicio + FALHAS_PARA_AVISAR - 1}`,
      `pix-voltou:${tarde + 1}`,
    ])
    expect(avisos[1].texto).toContain(`depois de ${FALHAS_PARA_AVISAR + 1} falhas seguidas`)
  })

  it('sem resposta da Woovi, e com o motivo numa linha só', async () => {
    const inicio = Date.now()
    for (let i = 0; i < FALHAS_PARA_AVISAR; i++) {
      await registrarFalhaDoPix(
        d1(),
        { operacao: 'criarRecorrencia', status: null, motivo: 'linha\nquebrada' },
        inicio + i,
      )
    }
    const [aviso] = await avisosDoPix()
    expect(aviso.texto).toContain('sem resposta · linha quebrada')
  })
})
