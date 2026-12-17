// Chave dos planos Essencial e Completo pelo painel (seção 20), contra o D1 em memória. A guarda da
// rota (só o fundador) é conferida em `acesso.workers.test.ts`, que descobre as rotas pela pasta.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { CHAVE_DOS_PLANOS } from '@shared/contratos/assinatura'
import type { IdConta } from '@shared/contratos/conta'
import { global } from '@shared/db/dono'
import { acoesAdministrativas, configuracoes } from '@shared/db/esquema'
import { chaveDosPlanos } from '@shared/db/repos/assinaturas/planos'
import { bancoDeTeste } from '@shared/db/testes/isolamento'
import { chaveDosPlanosPeloPainel } from './planos/tratador'

const AGORA = Date.UTC(2026, 11, 9, 15, 0, 0)

const pedido = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/admin/planos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })

afterEach(async () => {
  await global(bancoDeTeste()).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DOS_PLANOS))
})

describe('chave dos planos (planos)', () => {
  it('o fundador liga e desliga, com a auditoria no nome dele; pedido sem mudança não grava', async () => {
    const d1 = bancoDeTeste()
    const autor = `fundador-planos-${crypto.randomUUID()}` as IdConta
    const deps = { d1, agora: AGORA, autor }

    expect((await chaveDosPlanosPeloPainel(pedido({ ligado: 'sim' }), deps)).status).toBe(400)
    expect(await chaveDosPlanos(d1)).toBe('desligado')

    const ligar = await chaveDosPlanosPeloPainel(
      pedido({ ligado: true, justificativa: 'lançamento' }),
      deps,
    )
    expect(ligar.status).toBe(200)
    expect(await ligar.json()).toEqual({ ok: true, ligado: true })
    expect(await chaveDosPlanos(d1)).toBe('ligado')

    // Já ligada: 409 e nenhuma linha nova na auditoria.
    expect((await chaveDosPlanosPeloPainel(pedido({ ligado: true }), deps)).status).toBe(409)

    expect((await chaveDosPlanosPeloPainel(pedido({ ligado: false }), deps)).status).toBe(200)
    expect(await chaveDosPlanos(d1)).toBe('desligado')

    const auditoria = await global(d1).selecionar(
      acoesAdministrativas,
      eq(acoesAdministrativas.autor, autor),
    )
    expect(auditoria.map((a) => ({ tipo: a.tipo, detalhe: a.detalhe }))).toEqual(
      expect.arrayContaining([
        { tipo: 'ligar_planos', detalhe: { justificativa: 'lançamento' } },
        { tipo: 'desligar_planos', detalhe: null },
      ]),
    )
    expect(auditoria).toHaveLength(2)
  })
})
