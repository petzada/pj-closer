// Chave do plano anual pelo painel (seção 17), contra o D1 em memória. A guarda da rota (só o
// fundador) é conferida em `acesso.workers.test.ts`, que descobre as rotas pela pasta.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { CHAVE_DO_PLANO_ANUAL } from '@shared/contratos/assinatura'
import type { IdConta } from '@shared/contratos/conta'
import { global } from '@shared/db/dono'
import { acoesAdministrativas, configuracoes } from '@shared/db/esquema'
import { chaveDoPlanoAnual } from '@shared/db/repos/assinaturas/plano-anual'
import { bancoDeTeste } from '@shared/db/testes/isolamento'
import { chaveDoPlanoAnualPeloPainel } from './tratadores'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)

const pedido = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/admin/plano-anual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })

afterEach(async () => {
  await global(bancoDeTeste()).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DO_PLANO_ANUAL))
})

describe('chave do plano anual (plano_anual)', () => {
  it('o fundador liga e desliga, com a auditoria no nome dele; pedido sem mudança não grava', async () => {
    const d1 = bancoDeTeste()
    const autor = `fundador-anual-${crypto.randomUUID()}` as IdConta
    const deps = { d1, agora: AGORA, autor }

    expect((await chaveDoPlanoAnualPeloPainel(pedido({ ligado: 'sim' }), deps)).status).toBe(400)
    expect(await chaveDoPlanoAnual(d1)).toBe('desligado')

    const ligar = await chaveDoPlanoAnualPeloPainel(
      pedido({ ligado: true, justificativa: 'lançamento' }),
      deps,
    )
    expect(ligar.status).toBe(200)
    expect(await ligar.json()).toEqual({ ok: true, ligado: true })
    expect(await chaveDoPlanoAnual(d1)).toBe('ligado')

    // Já ligado: 409 e nenhuma linha nova na auditoria.
    expect((await chaveDoPlanoAnualPeloPainel(pedido({ ligado: true }), deps)).status).toBe(409)

    expect((await chaveDoPlanoAnualPeloPainel(pedido({ ligado: false }), deps)).status).toBe(200)
    expect(await chaveDoPlanoAnual(d1)).toBe('desligado')

    const auditoria = await global(d1).selecionar(
      acoesAdministrativas,
      eq(acoesAdministrativas.autor, autor),
    )
    expect(auditoria).toHaveLength(2)
    expect(auditoria.map((a) => ({ tipo: a.tipo, detalhe: a.detalhe }))).toEqual(
      expect.arrayContaining([
        { tipo: 'ligar_plano_anual', detalhe: { justificativa: 'lançamento' } },
        { tipo: 'desligar_plano_anual', detalhe: null },
      ]),
    )
  })
})
