import { describe, expect, it } from 'vitest'
import { gestorPrincipalDa, idUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeUsuariosDaConta } from './usuarios'

describe('usuários da conta', () => {
  it('a conta nasce com o gestor; o convite entra uma vez por e-mail', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeUsuariosDaConta(d1, contaId)
    const [gestor] = await repo.listar()
    expect(gestor).toMatchObject({
      id: gestorPrincipalDa(contaId),
      papel: 'gestor',
      estado: 'ativo',
    })

    const convite = {
      email: ' Joao@Exemplo.invalid ',
      papel: 'responsavel' as const,
      conviteHash: 'h1',
    }
    const convidado = await repo.convidar(convite, 1)
    expect(convidado).toMatchObject({ email: 'joao@exemplo.invalid', estado: 'convidado' })
    expect(await repo.convidar({ ...convite, conviteHash: 'h2' }, 2)).toBeNull()

    expect(await repo.remover(convidado!.id, 3)).toBe(true)
    expect((await repo.listar()).map((u) => u.id)).toEqual([gestor.id])
    expect((await repo.obter(convidado!.id))?.conviteHash).toBeNull()

    // Quem saiu pode ser convidado de novo: a linha antiga fica como histórico.
    const reconvidado = await repo.convidar({ ...convite, conviteHash: 'h3' }, 4)
    expect(reconvidado).toMatchObject({ email: 'joao@exemplo.invalid', estado: 'convidado' })
    expect(reconvidado!.id).not.toBe(convidado!.id)
    expect(await repo.convidar({ ...convite, conviteHash: 'h4' }, 5)).toBeNull()
  })
})

testarIsolamento('usuários da conta', {
  async semear(d1, contaA) {
    const convidado = await repositorioDeUsuariosDaConta(d1, contaA).convidar(
      { email: 'ana@exemplo.invalid', papel: 'responsavel', conviteHash: crypto.randomUUID() },
      1,
    )
    return { convidadoId: convidado!.id, gestorId: gestorPrincipalDa(contaA), contaA }
  },
  tentativas: {
    'listar os usuários de A': async (d1, contaB, { convidadoId, gestorId }) =>
      (await repositorioDeUsuariosDaConta(d1, contaB).listar()).filter(
        (u) => u.id === convidadoId || u.id === gestorId,
      ),
    'ler o convidado de A': async (d1, contaB, { convidadoId }) =>
      repositorioDeUsuariosDaConta(d1, contaB).obter(convidadoId),
    'achar o gestor de A pelo login': async (d1, contaB, { contaA }) =>
      repositorioDeUsuariosDaConta(d1, contaB).doLogin(contaA),
    'mudar o WhatsApp do convidado de A': async (d1, contaB, { convidadoId }) =>
      repositorioDeUsuariosDaConta(d1, contaB).definirWhatsapp(convidadoId, '5511900000000', 2),
    'remover o gestor de A': async (d1, contaB, { gestorId }) =>
      repositorioDeUsuariosDaConta(d1, contaB).remover(idUsuarioDaConta(gestorId), 2),
  },
})
