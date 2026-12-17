// Vendedores sem os gatilhos `transicao_*` (0044 e 0045), apagados na migration 0052 junto com as
// estruturas antigas (`perfis_de_oferta`, `estados_de_envio` e as colunas de janela, contato e
// comemoração em `contas`): a conta nova nasce com o principal e o que a conta grava é lido de volta.
// Linha sem vendedor o banco já recusa (`vendedor_id` NOT NULL desde a 0052).
import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { fichaDaConta } from '../../../suporte/ficha'
import { bancoDeTeste } from '../../testes/isolamento'
import { garantirConta, repositorioDeContas } from '../contas/contas'
import { repositorioDePerfil } from '../perfil/perfil'
import { repositorioDeVendedores } from './vendedores'

const AGORA = Date.UTC(2026, 11, 7, 13, 0, 0)

describe('vendedor principal depois do contract', () => {
  it('a conta nova nasce com o principal, e janela, contato, comemoração e perfil voltam dele', async () => {
    const d1 = bancoDeTeste()
    const usuarioId = `sem-gatilhos-${crypto.randomUUID()}`
    await d1
      .prepare(
        `insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
         values (?, 'Ana Souza', ?, 1, ?, ?)`,
      )
      .bind(
        usuarioId,
        `${usuarioId}@teste.invalid`,
        new Date(AGORA).toISOString(),
        new Date(AGORA).toISOString(),
      )
      .run()
    const { contaId } = await garantirConta(d1, usuarioId, AGORA)
    const vendedoresDaConta = repositorioDeVendedores(d1, contaId)
    expect(await vendedoresDaConta.principal()).not.toBeNull()

    const contas = repositorioDeContas(d1, contaId)
    expect(await contas.contatoConfirmado()).toBe(false)
    await contas.salvarAvisosEJanela(
      { janela: { dias: [6, 1], inicioMinutos: 480, fimMinutos: 1200 } },
      AGORA,
    )
    expect(await contas.contatoConfirmado()).toBe(true)
    expect(await vendedoresDaConta.janela(vendedorPrincipalDa(contaId))).toEqual({
      dias: [1, 6],
      inicioMinutos: 480,
      fimMinutos: 1200,
    })
    expect(await contas.marcarComemoracaoVista(AGORA)).toBe(true)
    expect(await contas.marcarComemoracaoVista(AGORA + 1)).toBe(false)

    await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).salvarRevisado(
      {
        nomeDeApresentacao: 'Ana, da Ana Sites',
        texto: 'Ana cria sites para negócios locais.',
        precoAPartirDeCentavos: 90_000,
        portfolioUrl: null,
      },
      AGORA,
    )
    // A ficha do suporte lia `perfis_de_oferta` antes do contract: o perfil sumia dela sem o gatilho.
    const { texto } = await fichaDaConta(d1, contaId, AGORA, null)
    expect(texto).toContain('Ana, da Ana Sites')
  })
})
