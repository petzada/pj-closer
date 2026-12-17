import { describe, expect, it } from 'vitest'
import { HORA_MS } from '../../../shared/contratos/tempo'
import { daConta } from '../../../shared/db/dono'
import { contas } from '../../../shared/db/esquema'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { repositorioDeRecuperacao } from '../../../shared/db/repos/recuperacao/recuperacao'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { semAChaveDosPlanos } from '../../../shared/db/repos/assinaturas/testes/chave-fora-do-ar'
import { mudarChaveDosPlanos } from '../../../shared/db/repos/assinaturas/planos'
import { ofertaValeComOsPlanos, rotinaDeRecuperacao } from './index'

const DEPOIS = Date.UTC(2026, 11, 1, 15)

async function contaDaBase() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'motor-bf')
  await daConta(d1, contaId).atualizar(contas, {
    criadoEm: DEPOIS - 5 * 24 * HORA_MS,
    onboardingEtapa: 'conexao',
  })
  return contaId
}

describe('rotina de recuperação com os planos (seções 20 e 21)', () => {
  it('a oferta única de 10% abre com a chave ligada ou desligada', () => {
    expect(ofertaValeComOsPlanos(1, false)).toBe(true)
    // Com a chave, sobre o Essencial (R$ 43,11), abaixo dos R$ 47,90.
    expect(ofertaValeComOsPlanos(1, true)).toBe(true)
  })

  it('com a chave ligada, a conta elegível ganha a oferta e o e-mail de oferta', async () => {
    const d1 = bancoDeTeste()
    await mudarChaveDosPlanos(d1, 'ligado', 'fundador-teste', DEPOIS - 1)
    try {
      const contaId = await contaDaBase()
      // A rotina passa por lotes; repete até a conta entrar (o banco de teste é compartilhado).
      for (let i = 0; i < 50; i++) {
        await rotinaDeRecuperacao(d1, DEPOIS)
        if ((await repositorioDeRecuperacao(d1, contaId).listar()).length > 0) break
      }
      expect(
        (await repositorioDeRecuperacao(d1, contaId).listar()).map((o) => o.percentual),
      ).toEqual([10])
      expect((await repositorioDeEmails(d1, contaId).listar()).map((e) => e.tipo)).toContain(
        'recuperacao_oferta',
      )
    } finally {
      await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', DEPOIS)
    }
  })

  it('sem a leitura da chave, nenhuma oferta abre na passada; o resto segue e o erro aparece', async () => {
    const d1 = bancoDeTeste()
    const contaId = await contaDaBase()
    let resumo
    for (let i = 0; i < 20; i++) {
      resumo = await rotinaDeRecuperacao(semAChaveDosPlanos(d1), DEPOIS)
      if (resumo.ligada === false) break
    }
    expect(resumo!.primeiras).toBe(0)
    expect(resumo!.erros.join(' ')).toMatch(/configuracoes/)
    expect(await repositorioDeRecuperacao(d1, contaId).listar()).toEqual([])
  })
})
