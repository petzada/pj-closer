// Rotina do módulo `email` sem a configuração da MillionSend: no dev o e-mail fica
// desligado de propósito, então a falta da chave lá não é erro; fora do dev continua acusando.
import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { daConta } from '../../../shared/db/dono'
import { conexoes } from '../../../shared/db/esquema'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import type { ContextoDoMotor } from '../modulo'
import { modulo } from './index'

describe('rotina do e-mail sem configuração', () => {
  it('sem a chave, a rotina só acusa erro fora do dev', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'email-rotina')
    const conexaoId = crypto.randomUUID()
    await daConta(d1, contaId).inserir(conexoes, {
      vendedorId: vendedorPrincipalDa(contaId),
      id: conexaoId,
      instancia: `instancia-${conexaoId}`,
      estado: 'banida',
      criadoEm: 1,
      atualizadoEm: 1,
    })
    const agora = Date.now()
    const enfileirar = (n: number) =>
      repositorioDeEmails(d1, contaId).enfileirar(
        { tipo: 'numero_banido', chave: `banimento:${conexaoId}:${n}`, dados: { conexaoId } },
        agora - 1_000,
      )
    const rodar = (ambiente: Record<string, unknown>) =>
      modulo.rotina!({
        ambiente: { DB: d1, SITE_URL: '', ...ambiente },
        agora,
      } as unknown as ContextoDoMotor)

    await enfileirar(1)
    await expect(rodar({ AMBIENTE: 'dev' })).resolves.toBeUndefined()
    await enfileirar(2)
    await expect(rodar({})).rejects.toThrow('MILLIONSEND_API_KEY')
  })
})
