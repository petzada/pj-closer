import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { daConta } from '../../dono'
import { gestorPrincipalDa } from '../../../contratos/usuarios-da-conta'
import { contas, usuariosDaConta } from '../../esquema'
import { repositorioDeVendedores } from '../vendedores/vendedores'
import { DadosDaContaInvalidos, garantirConta, repositorioDeContas } from './contas'

async function criarUsuario(id: string, criadoEm: string) {
  await bancoDeTeste()
    .prepare(
      `insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") values (?, ?, ?, 1, ?, ?)`,
    )
    .bind(id, id, `${id}@teste.invalid`, criadoEm, criadoEm)
    .run()
}

describe('garantirConta', () => {
  it('cria a conta no primeiro acesso e devolve a mesma depois; o usuário mais antigo é o fundador', async () => {
    const d1 = bancoDeTeste()
    await criarUsuario('usuario-antigo', '2020-01-01T00:00:00.000Z')
    await criarUsuario('usuario-novo', '2020-06-01T00:00:00.000Z')

    const cliente = await garantirConta(d1, 'usuario-novo', 1_000)
    const fundador = await garantirConta(d1, 'usuario-antigo', 2_000)
    expect(cliente.papel).toBe('cliente')
    expect(fundador.papel).toBe('fundador')
    expect(cliente.onboardingEtapa).toBe('aceite')
    expect((await repositorioDeVendedores(d1, cliente.contaId).principal())?.janelaDias).toEqual([
      1, 2, 3, 4, 5,
    ])

    const deNovo = await garantirConta(d1, 'usuario-novo', 9_000)
    expect(deNovo.criadoEm).toBe(1_000)
    expect(deNovo.origem).toBeNull()
  })

  it('grava a origem da primeira visita quando a conta nasce e nunca troca depois', async () => {
    const d1 = bancoDeTeste()
    await criarUsuario('usuario-da-bio', '2021-01-01T00:00:00.000Z')
    const bio = {
      fonte: 'ig',
      meio: 'social',
      campanha: null,
      conteudo: 'link_in_bio',
      termo: null,
      referencia: 'https://l.instagram.com/',
      visitaEm: 500,
    }

    const criada = await garantirConta(d1, 'usuario-da-bio', 1_000, bio)
    expect(criada.origem).toEqual(bio)

    const anuncio = { ...bio, fonte: 'meta', meio: 'paid_social', visitaEm: 8_000 }
    const depois = await garantirConta(d1, 'usuario-da-bio', 9_000, anuncio)
    expect(depois.origem).toEqual(bio)
  })

  it('a conta que nasceu sem origem ganha a primeira origem da época do cadastro, e só ela', async () => {
    const d1 = bancoDeTeste()
    await criarUsuario('usuario-sem-origem', '2021-01-02T00:00:00.000Z')
    await criarUsuario('cliente-antigo', '2021-01-03T00:00:00.000Z')
    const anuncio = {
      fonte: 'meta',
      meio: 'paid_social',
      campanha: 'Viral',
      conteudo: null,
      termo: null,
      referencia: null,
      visitaEm: 800,
    }

    await garantirConta(d1, 'usuario-sem-origem', 1_000)
    const preenchida = await garantirConta(d1, 'usuario-sem-origem', 9_000, anuncio)
    expect(preenchida.origem).toEqual(anuncio)
    expect((await repositorioDeContas(d1, preenchida.contaId).obter())?.origem).toEqual(anuncio)
    // A partir daí vale a regra de sempre: a origem não troca mais.
    const outra = { ...anuncio, campanha: 'Outra' }
    expect((await garantirConta(d1, 'usuario-sem-origem', 9_500, outra)).origem).toEqual(anuncio)

    // Visita de mais de um dia depois do cadastro é de quem já era cliente: não vira origem.
    await garantirConta(d1, 'cliente-antigo', 1_000)
    const tarde = { ...anuncio, visitaEm: 1_000 + 24 * 60 * 60 * 1000 + 1 }
    expect((await garantirConta(d1, 'cliente-antigo', tarde.visitaEm, tarde)).origem).toBeNull()
  })
})

describe('garantirConta e o gestor', () => {
  it('a conta nova já nasce com a linha do gestor que a criou, uma só, mesmo chamada de novo', async () => {
    const d1 = bancoDeTeste()
    await criarUsuario('Usuario-Gestor', '2022-01-01T00:00:00.000Z')
    const conta = await garantirConta(d1, 'Usuario-Gestor', 1_000)
    await garantirConta(d1, 'Usuario-Gestor', 2_000)
    const linhas = await daConta(d1, conta.contaId).selecionar(usuariosDaConta)
    expect(linhas).toEqual([
      expect.objectContaining({
        id: gestorPrincipalDa(conta.contaId),
        usuarioId: 'Usuario-Gestor',
        papel: 'gestor',
        estado: 'ativo',
        email: 'usuario-gestor@teste.invalid',
        aceitoEm: 1_000,
      }),
    ])
  })

  it('sem o login no banco, não cria conta pela metade', async () => {
    const d1 = bancoDeTeste()
    await expect(garantirConta(d1, 'login-que-nao-existe', 1_000)).rejects.toThrow()
    expect(await daConta(d1, 'login-que-nao-existe' as never).primeiro(contas)).toBeNull()
  })
})

describe('repositorioDeContas', () => {
  it('altera os dados da própria conta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeContas(d1, conta)

    const depois = await repo.atualizar(
      {
        whatsappPessoal: '5511999990000',
        janela: { dias: [1, 2, 3, 4, 5, 6], inicioMinutos: 480, fimMinutos: 1200 },
        onboardingEtapa: 'concluido',
      },
      5_000,
    )
    expect(depois).toMatchObject({
      whatsappPessoal: '5511999990000',
      onboardingEtapa: 'concluido',
      onboardingConcluidoEm: 5_000,
    })
    // A janela é do vendedor principal.
    expect(await repositorioDeVendedores(d1, conta).principal()).toMatchObject({
      janelaDias: [1, 2, 3, 4, 5, 6],
      janelaInicioMinutos: 480,
      janelaFimMinutos: 1200,
    })
  })

  it('grava o WhatsApp pessoal normalizado e a janela com os dias em ordem', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeContas(d1, contaId)

    const depois = await repo.salvarAvisosEJanela(
      {
        whatsappPessoal: '(11) 91234-5678',
        janela: { dias: [6, 1, 3], inicioMinutos: 480, fimMinutos: 1200 },
      },
      7_000,
    )
    expect(depois).toMatchObject({ whatsappPessoal: '5511912345678' })
    expect(await repositorioDeVendedores(d1, contaId).principal()).toMatchObject({
      janelaDias: [1, 3, 6],
      janelaInicioMinutos: 480,
      janelaFimMinutos: 1200,
      contatoConfirmadoEm: 7_000,
    })
  })

  it('recusa telefone fixo e janela fora dos limites, sem gravar nada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeContas(d1, conta)

    const tentativa = repo.salvarAvisosEJanela(
      {
        whatsappPessoal: '(11) 3333-4444',
        janela: { dias: [0, 1], inicioMinutos: 420, fimMinutos: 1260 },
      },
      7_000,
    )
    await expect(tentativa).rejects.toBeInstanceOf(DadosDaContaInvalidos)
    await expect(tentativa).rejects.toMatchObject({
      erros: [
        'Informe um celular com DDD, por exemplo (11) 91234-5678.',
        'Só é possível enviar de segunda a sábado.',
        'O início não pode ser antes das 8h.',
        'O fim não pode ser depois das 20h.',
      ],
    })
    expect(await repo.obter()).toMatchObject({ whatsappPessoal: null })
    expect(await repositorioDeVendedores(d1, conta).principal()).toMatchObject({
      janelaInicioMinutos: 540,
      contatoConfirmadoEm: null,
    })
  })

  it('o onboarding só anda para a frente e guarda a data em que terminou', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeContas(d1, await criarContaDeTeste(d1))

    expect((await repo.avancarOnboarding('conexao', 1_000))?.onboardingEtapa).toBe('conexao')
    expect((await repo.avancarOnboarding('entrevista', 2_000))?.onboardingEtapa).toBe('conexao')
    expect(await repo.avancarOnboarding('concluido', 3_000)).toMatchObject({
      onboardingEtapa: 'concluido',
      onboardingConcluidoEm: 3_000,
    })
    expect(await repo.avancarOnboarding('concluido', 9_000)).toMatchObject({
      onboardingConcluidoEm: 3_000,
    })
  })
})

testarIsolamento('contas', {
  async semear(d1, contaA) {
    await repositorioDeContas(d1, contaA).atualizar(
      { whatsappPessoal: '5511911112222' },
      Date.now(),
    )
    await daConta(d1, contaA).atualizar(contas, {
      origem: {
        fonte: 'origem-de-a',
        meio: null,
        campanha: null,
        conteudo: null,
        termo: null,
        referencia: null,
        visitaEm: 1,
      },
    })
    return { contaA }
  },
  tentativas: {
    'ler a conta de A': async (d1, contaB, { contaA }) => {
      const lida = await repositorioDeContas(d1, contaB).obter()
      return (
        lida?.contaId === contaA ||
        lida?.whatsappPessoal === '5511911112222' ||
        lida?.origem?.fonte === 'origem-de-a'
      )
    },
    'alterar a conta de A': async (d1, contaB) => {
      await repositorioDeContas(d1, contaB).atualizar(
        { whatsappPessoal: '5500000000000', onboardingEtapa: 'busca' },
        1,
      )
      return null
    },
  },
})
