import { describe, expect, it } from 'vitest'
import { bancoDeTeste } from '../../testes/isolamento'
import {
  AVISO_DE_PAGAMENTO_PARADO_APOS_MS,
  AVISO_PARADO_APOS_MS,
  repositorioDeAvisos,
} from './avisos'

const novo = (id: string) => ({
  provedor: 'whatsmiau' as const,
  idNoProvedor: id,
  instancia: 'inst',
  tipo: 'mensagem_recebida',
  corpo: { id },
})

describe('repositorioDeAvisos', () => {
  it('grava o aviso uma vez; o reenvio imediato é só duplicado', async () => {
    const repo = repositorioDeAvisos(bancoDeTeste())
    const id = `aviso-${crypto.randomUUID()}`
    const primeiro = await repo.registrar(novo(id), 1_000)
    expect(primeiro).toMatchObject({ novo: true, publicar: true })

    const repetido = await repo.registrar(novo(id), 2_000)
    expect(repetido).toEqual({ id: primeiro.id, novo: false, publicar: false })
  })

  it('republica o aviso parado (a publicação pode ter falhado) e o que falhou', async () => {
    const repo = repositorioDeAvisos(bancoDeTeste())
    const id = `aviso-${crypto.randomUUID()}`
    const { id: avisoId } = await repo.registrar(novo(id), 1_000)
    expect((await repo.registrar(novo(id), 1_000 + AVISO_PARADO_APOS_MS)).publicar).toBe(true)

    await repo.registrarFalha(avisoId, 'quebrou')
    expect(await repo.obter(avisoId)).toMatchObject({ estado: 'falhou', tentativas: 1 })
    expect((await repo.registrar(novo(id), 1_001)).publicar).toBe(true)

    await repo.marcarProcessado(avisoId, 5_000)
    const processado = await repo.obter(avisoId)
    expect(processado).toMatchObject({ estado: 'processado', processadoEm: 5_000, erro: null })
    expect(repo.pendente(processado!)).toBe(false)
    expect((await repo.registrar(novo(id), 99_000)).publicar).toBe(false)

    // depois de processado, falha ou ignorado não mudam mais nada
    await repo.registrarFalha(avisoId, 'tarde demais')
    await repo.marcarIgnorado(avisoId, 'tarde demais', 6_000)
    expect(await repo.obter(avisoId)).toMatchObject({ estado: 'processado' })
  })

  it('aviso de pagamento: o reenvio do provedor depois de 3 s publica de novo', async () => {
    const repo = repositorioDeAvisos(bancoDeTeste())
    const pagamento = {
      ...novo(`aviso-${crypto.randomUUID()}`),
      provedor: 'woovi' as const,
      instancia: null,
    }
    const opcoes = { paradoAposMs: AVISO_DE_PAGAMENTO_PARADO_APOS_MS }
    const primeiro = await repo.registrar(pagamento, 1_000, opcoes)
    expect(primeiro).toMatchObject({ novo: true, publicar: true })
    // Duas entregas ao mesmo tempo: a segunda é só duplicado.
    expect((await repo.registrar(pagamento, 1_500, opcoes)).publicar).toBe(false)
    // A publicação falhou, respondemos erro e o provedor reenviou em 5 s: publica.
    expect((await repo.registrar(pagamento, 6_000, opcoes)).publicar).toBe(true)
    // Sem a opção (WhatsApp), o mesmo reenvio continua sendo duplicado.
    expect((await repo.registrar(pagamento, 6_000)).publicar).toBe(false)
    // Já tratado: nenhum reenvio publica.
    await repo.marcarProcessado(primeiro.id, 7_000)
    expect((await repo.registrar(pagamento, 99_000, opcoes)).publicar).toBe(false)
  })

  it('a falha com instante guarda a última movimentação; sem instante, não mexe nela', async () => {
    const repo = repositorioDeAvisos(bancoDeTeste())
    const { id } = await repo.registrar(novo(`aviso-${crypto.randomUUID()}`), 1_000)
    await repo.registrarFalha(id, 'sem instante')
    expect(await repo.obter(id)).toMatchObject({ estado: 'falhou', processadoEm: null })
    await repo.registrarFalha(id, 'com instante', 4_000)
    expect(await repo.obter(id)).toMatchObject({ tentativas: 2, processadoEm: 4_000 })
    await repo.marcarRepublicado(id, 9_000)
    expect(await repo.obter(id)).toMatchObject({ estado: 'falhou', processadoEm: 9_000 })
    // Resolvido: `processadoEm` volta a ser o instante do processamento e não muda mais.
    await repo.marcarProcessado(id, 12_000)
    await repo.marcarRepublicado(id, 20_000)
    expect(await repo.obter(id)).toMatchObject({ estado: 'processado', processadoEm: 12_000 })
  })
})
