import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { EmailParaEnviar } from '../../../contratos/email'
import { MINUTO_MS } from '../../../contratos/tempo'
import { alertarAgendadorParado } from '../../../email/alertas'
import { global } from '../../dono'
import { rotinas } from '../../esquema'
import { bancoDeTeste } from '../../testes/isolamento'
import { LIMITE_DO_AGENDADOR_MS, respostaDeSaude, situacaoDoAgendador } from './agendador'

async function campanhaRodouEm(instante: number) {
  await global(bancoDeTeste())
    .inserir(rotinas, { modulo: 'campanha', ultimaExecucaoEm: instante, duracaoMs: 10 })
    .onConflictDoUpdate({ target: rotinas.modulo, set: { ultimaExecucaoEm: instante } })
}

describe('agendador', () => {
  it('sem registro (banco novo) responde 200', async () => {
    const d1 = bancoDeTeste()
    await global(d1).apagar(rotinas, sql`1 = 1`)
    expect(await situacaoDoAgendador(d1, 1_000)).toEqual({ situacao: 'sem_registro' })
    const resposta = await respostaDeSaude(d1, 1_000)
    expect(resposta.status).toBe(200)
    expect(await resposta.json()).toMatchObject({ versao: null })
  })

  it('mostra o commit publicado em `versao`, em dia ou parado', async () => {
    const d1 = bancoDeTeste()
    const ultima = 10 * 60 * MINUTO_MS
    await campanhaRodouEm(ultima)
    const commit = 'cae2ea261a5537270a0694cee57d70019d489cf7'

    const emDia = await respostaDeSaude(d1, ultima, commit)
    expect(await emDia.json()).toMatchObject({ ok: true, versao: commit })

    const parado = await respostaDeSaude(d1, ultima + LIMITE_DO_AGENDADOR_MS + MINUTO_MS, commit)
    expect(parado.status).toBe(503)
    expect(await parado.json()).toMatchObject({ ok: false, versao: commit })
  })

  it('em dia até o limite; depois, 503 com o motivo', async () => {
    const d1 = bancoDeTeste()
    const ultima = 10 * 60 * MINUTO_MS
    await campanhaRodouEm(ultima)

    const emDia = await respostaDeSaude(d1, ultima + LIMITE_DO_AGENDADOR_MS)
    expect(emDia.status).toBe(200)
    expect(await emDia.json()).toMatchObject({ ok: true, agendador: { situacao: 'em_dia' } })

    const parado = await respostaDeSaude(d1, ultima + LIMITE_DO_AGENDADOR_MS + MINUTO_MS)
    expect(parado.status).toBe(503)
    expect(parado.headers.get('cache-control')).toBe('no-store')
    const corpo = (await parado.json()) as { ok: boolean; motivo: string }
    expect(corpo.ok).toBe(false)
    expect(corpo.motivo).toContain('6 minutos')
  })

  it('agendador parado: um e-mail ao fundador por parada; falha desfaz para tentar de novo', async () => {
    const d1 = bancoDeTeste()
    const ultima = 20 * 60 * MINUTO_MS
    await campanhaRodouEm(ultima)
    const enviados: EmailParaEnviar[] = []
    const provedor = {
      enviar: vi.fn(async (e: EmailParaEnviar) => (enviados.push(e), { idNoProvedor: 'x' })),
    }
    const agora = ultima + 30 * MINUTO_MS
    const deps = { d1, provedor: () => provedor, siteUrl: 'https://pj-closer.teste', agora }

    expect(await alertarAgendadorParado({ ...deps, agora: ultima + MINUTO_MS })).toBe('em_dia')

    const quebrado = {
      enviar: vi.fn(async () => {
        throw new Error('fora do ar')
      }),
    }
    expect(await alertarAgendadorParado({ ...deps, provedor: () => quebrado })).toBe('falhou')

    expect(await alertarAgendadorParado(deps)).toBe('enviado')
    expect(await alertarAgendadorParado({ ...deps, agora: agora + MINUTO_MS })).toBe('ja_avisado')
    expect(enviados).toHaveLength(1)
    expect(enviados[0]).toMatchObject({
      para: 'suporte@pjcloser.com',
      assunto: 'PJ Closer: o agendador do motor parou',
      chaveDeIdempotencia: `pj-closer-alerta-agendador_parado:${ultima}`,
    })
    expect(enviados[0].texto).toContain('há 30 minutos')

    // Outra parada (o agendador voltou e parou de novo) manda outro alerta.
    await campanhaRodouEm(ultima + 60 * MINUTO_MS)
    expect(await alertarAgendadorParado({ ...deps, agora: ultima + 90 * MINUTO_MS })).toBe(
      'enviado',
    )
    expect(enviados).toHaveLength(2)
  })
})
