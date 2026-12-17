import { describe, expect, it } from 'vitest'
import { gestorPrincipalDa, idUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelComLoginDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
  testarIsolamentoEntreResponsaveis,
} from '../../testes/isolamento'
import {
  aceitarConviteComPapel,
  aceitarConviteNaConta,
  GestorPrincipalNaoSai,
  SoOGestor,
  repositorioDeUsuariosDaConta,
} from './usuarios'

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

  it('o gestor que criou a conta não sai dela', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeUsuariosDaConta(d1, contaId)
    const principal = gestorPrincipalDa(contaId)
    await expect(repo.remover(principal, 1)).rejects.toThrow(GestorPrincipalNaoSai)
    expect(await repo.obter(principal)).toMatchObject({ estado: 'ativo', removidoEm: null })
  })

  it('o gestor convida outro gestor; o convidado aceito convida, mas não remove o principal', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeUsuariosDaConta(d1, contaId)
    const convite = await repo.convidar(
      { email: 'gestora2@exemplo.invalid', papel: 'gestor', conviteHash: 'g2' },
      1,
    )
    expect(convite).toMatchObject({ papel: 'gestor', estado: 'convidado' })
    const outra = await criarContaDeTeste(d1, 'outra')
    const { id: provisorio, login } = await criarResponsavelComLoginDeTeste(d1, outra)
    await repositorioDeUsuariosDaConta(d1, outra).remover(provisorio, 1)
    expect(
      await aceitarConviteNaConta(
        d1,
        contaId,
        {
          conviteHash: 'g2',
          login,
          emailDoLogin: 'gestora2@exemplo.invalid',
          vencido: () => false,
        },
        2,
      ),
    ).toBe('aceito')
    expect(await repo.doLogin(login)).toMatchObject({ papel: 'gestor', estado: 'ativo' })

    // Como gestor, ele convida e remove responsáveis; o gestor principal ninguém remove.
    const responsavel = await repo.convidar(
      { email: 'resp@exemplo.invalid', papel: 'responsavel', conviteHash: 'r1' },
      3,
    )
    expect(await repo.remover(responsavel!.id, 4)).toBe(true)
    await expect(repo.remover(gestorPrincipalDa(contaId), 5)).rejects.toThrow(GestorPrincipalNaoSai)
  })

  it('o responsável vê e mexe só na própria linha; convidar e remover são do gestor', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const responsavel = await criarResponsavelDeTeste(d1, contaId)
    const dele = repositorioDeUsuariosDaConta(d1, contaId, { responsavelId: responsavel })

    expect((await dele.listar()).map((u) => u.id)).toEqual([responsavel])
    expect(await dele.obter(gestorPrincipalDa(contaId))).toBeNull()
    expect(await dele.definirWhatsapp(responsavel, '5511900000001', 1)).toBe(true)
    expect(await dele.definirWhatsapp(gestorPrincipalDa(contaId), '5511900000002', 2)).toBe(false)
    expect((await dele.obter(responsavel))?.whatsapp).toBe('5511900000001')

    await expect(
      dele.convidar({ email: 'x@exemplo.invalid', papel: 'responsavel', conviteHash: 'hx' }, 3),
    ).rejects.toThrow(SoOGestor)
    await expect(dele.remover(responsavel, 4)).rejects.toThrow(SoOGestor)
    await expect(
      dele.garantirGestorPrincipal({ nome: null, email: 'y@exemplo.invalid' }, 5),
    ).rejects.toThrow(SoOGestor)

    // O gestor vê todos.
    const gestor = repositorioDeUsuariosDaConta(d1, contaId, { gestor: true })
    // Os dois podem nascer no mesmo milissegundo: a ordem não entra aqui.
    expect((await gestor.listar()).map((u) => u.id).sort()).toEqual(
      [gestorPrincipalDa(contaId), responsavel].sort(),
    )
  })
})

describe('aceite do convite', () => {
  it('dois aceites ao mesmo tempo do mesmo login valem os dois, com uma linha só', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeUsuariosDaConta(d1, contaId)
    await repo.convidar(
      { email: 'corrida@exemplo.invalid', papel: 'responsavel', conviteHash: 'c1' },
      1,
    )
    const outra = await criarContaDeTeste(d1, 'outra')
    const { id: provisorio, login } = await criarResponsavelComLoginDeTeste(d1, outra)
    await repositorioDeUsuariosDaConta(d1, outra).remover(provisorio, 1)
    const dados = {
      conviteHash: 'c1',
      login,
      emailDoLogin: 'corrida@exemplo.invalid',
      vencido: () => false,
    }

    const resultados = await Promise.all([
      aceitarConviteComPapel(d1, contaId, dados, 2),
      aceitarConviteComPapel(d1, contaId, dados, 2),
    ])
    expect(resultados).toEqual([
      { resultado: 'aceito', papel: 'responsavel' },
      { resultado: 'aceito', papel: 'responsavel' },
    ])
    expect((await repo.listar()).filter((u) => u.usuarioId === login)).toHaveLength(1)
  })
})

testarIsolamento('usuários da conta', {
  async semear(d1, contaA) {
    const conviteHash = crypto.randomUUID()
    const convidado = await repositorioDeUsuariosDaConta(d1, contaA).convidar(
      { email: 'ana@exemplo.invalid', papel: 'responsavel', conviteHash },
      1,
    )
    return { convidadoId: convidado!.id, gestorId: gestorPrincipalDa(contaA), contaA, conviteHash }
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
    'remover o convidado de A': async (d1, contaB, { convidadoId }) =>
      repositorioDeUsuariosDaConta(d1, contaB).remover(convidadoId, 2),
    'reenviar o convite de A': async (d1, contaB, { convidadoId }) =>
      repositorioDeUsuariosDaConta(d1, contaB).renovarConvite(convidadoId, 'outro-hash', 2),
    // `invalido` é a recusa (vazio); qualquer outro resultado seria o convite de A aceito em B.
    'aceitar o convite de A pela conta B': async (d1, contaB, { conviteHash }) => {
      const resultado = await aceitarConviteNaConta(
        d1,
        contaB,
        {
          conviteHash,
          login: 'login-de-fora',
          emailDoLogin: 'ana@exemplo.invalid',
          vencido: () => false,
        },
        2,
      )
      return resultado === 'invalido' ? null : resultado
    },
  },
})

testarIsolamentoEntreResponsaveis('usuários da conta', {
  async semear(d1, contaId, responsavelA) {
    await repositorioDeUsuariosDaConta(d1, contaId, {
      responsavelId: responsavelA,
    }).definirWhatsapp(responsavelA, '5511900000003', 1)
    return { responsavelA }
  },
  tentativas: {
    'listar o responsável A': async (d1, contaId, responsavelB, { responsavelA }) =>
      (
        await repositorioDeUsuariosDaConta(d1, contaId, { responsavelId: responsavelB }).listar()
      ).filter((u) => u.id === responsavelA),
    'ler o responsável A': async (d1, contaId, responsavelB, { responsavelA }) =>
      repositorioDeUsuariosDaConta(d1, contaId, { responsavelId: responsavelB }).obter(
        responsavelA,
      ),
    'mudar o WhatsApp do responsável A': async (d1, contaId, responsavelB, { responsavelA }) =>
      repositorioDeUsuariosDaConta(d1, contaId, { responsavelId: responsavelB }).definirWhatsapp(
        responsavelA,
        '5511900000004',
        2,
      ),
    'remover o responsável A': async (d1, contaId, responsavelB, { responsavelA }) =>
      repositorioDeUsuariosDaConta(d1, contaId, { responsavelId: responsavelB }).remover(
        responsavelA,
        2,
      ),
    'convidar alguém na conta': async (d1, contaId, responsavelB) =>
      repositorioDeUsuariosDaConta(d1, contaId, { responsavelId: responsavelB }).convidar(
        {
          email: 'intruso@exemplo.invalid',
          papel: 'responsavel',
          conviteHash: crypto.randomUUID(),
        },
        2,
      ),
  },
})
