import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDePerfil } from './perfil'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const REVISADO = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites para salões de beleza.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://anasites.exemplo.com.br',
}

describe('repositorioDePerfil', () => {
  it('grava respostas, texto revisado e estilos, e entrega o perfil ao agente só depois da revisão', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))

    expect(await repo.obter()).toBeNull()
    expect(await repo.paraOAgente()).toBeNull()

    const comRespostas = await repo.salvarRespostas({ oferta: 'Sites', preco: 'R$ 800' }, 1_000)
    expect(comRespostas).toMatchObject({ respostas: { oferta: 'Sites', preco: 'R$ 800' } })
    expect(await repo.paraOAgente()).toBeNull()

    await repo.salvarEstilos(['direto', 'formal', 'direto'], 2_000)
    const revisado = await repo.salvarRevisado(REVISADO, 3_000)
    expect(revisado).toMatchObject({
      ...REVISADO,
      estilos: ['direto', 'formal'],
      respostas: { oferta: 'Sites', preco: 'R$ 800' },
      revisadoEm: 3_000,
      criadoEm: 1_000,
      atualizadoEm: 3_000,
    })
    // As respostas da entrevista vão ao agente (tema 3, item 1); o ensino vazio não vai.
    expect(await repo.paraOAgente()).toEqual({
      ...REVISADO,
      trilha: 'sites',
      respostasDaEntrevista: { oferta: 'Sites', preco: 'R$ 800' },
    })
  })

  it('grava o ensino do vendedor, entrega ao agente só o preenchido e não passa do teto de perguntas', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    await repo.salvarRevisado(REVISADO, 1_000)
    await repo.salvarEnsino(
      {
        comoEuFalo: '  Trato por você.  ',
        garantia: 'Garantia de 90 dias.',
        perguntasFrequentes: [{ pergunta: ' Parcela? ', resposta: 'Sim, em 3x.' }],
      },
      2_000,
    )
    // Ausente não muda; vazio apaga.
    await repo.salvarEnsino({ garantia: '' }, 3_000)
    expect(await repo.paraOAgente()).toEqual({
      ...REVISADO,
      trilha: 'sites',
      comoEuFalo: 'Trato por você.',
      perguntasFrequentes: [{ pergunta: 'Parcela?', resposta: 'Sim, em 3x.' }],
    })

    const par = { pergunta: 'Faz logo?', resposta: 'Faço.' }
    for (let i = 1; i < 10; i += 1)
      expect(await repo.adicionarPerguntaFrequente(par, 4_000)).toBe(true)
    expect(await repo.adicionarPerguntaFrequente(par, 5_000)).toBe(false)
    expect((await repo.obter())?.perguntasFrequentes).toHaveLength(10)
  })

  it('troca uma chave das respostas só se ela ainda guarda o valor esperado', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))

    // Sem perfil gravado não há o que trocar.
    expect(await repo.trocarResposta('_previa', null, 'a', 1_000)).toBe(false)
    await repo.salvarRespostas({ oferta: 'Sites' }, 1_000)

    expect(await repo.trocarResposta('_previa', 'outro', 'a', 2_000)).toBe(false)
    expect(await repo.trocarResposta('_previa', null, '{"tentativas":1}', 2_000)).toBe(true)
    // O valor é texto, não JSON embutido, e as outras chaves ficam como estavam.
    expect(await repo.obter()).toMatchObject({
      respostas: { oferta: 'Sites', _previa: '{"tentativas":1}' },
      atualizadoEm: 2_000,
    })
    // Quem leu "ausente" antes perde: a chave já mudou.
    expect(await repo.trocarResposta('_previa', null, 'b', 3_000)).toBe(false)
    expect(await repo.trocarResposta('_previa', '{"tentativas":1}', null, 3_000)).toBe(true)
    expect((await repo.obter())?.respostas).toEqual({ oferta: 'Sites' })
    await expect(repo.trocarResposta('a.b', null, 'x', 4_000)).rejects.toThrow()
  })

  it('de várias trocas simultâneas a partir do mesmo valor, só uma vale', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    await repo.salvarRespostas({ oferta: 'Sites' }, 1_000)

    const trocas = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((novo) => repo.trocarResposta('_previa', null, novo, 2_000)),
    )
    expect(trocas.filter(Boolean)).toHaveLength(1)
  })

  it('salvarRespostas com `manter` não desfaz a chave gravada no meio-tempo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    await repo.salvarRespostas({ oferta: 'Sites' }, 1_000)

    // A chave não estava gravada: a cópia velha que veio no pedido não entra.
    await repo.salvarRespostas({ oferta: 'Lojas', _previa: 'velha' }, 2_000, {
      manter: ['_previa'],
    })
    expect((await repo.obter())?.respostas).toEqual({ oferta: 'Lojas' })

    // A chave foi gravada depois da leitura: o valor gravado vence.
    await repo.trocarResposta('_previa', null, 'nova', 3_000)
    const salvo = await repo.salvarRespostas({ oferta: 'Sites', prazo: '10 dias' }, 4_000, {
      manter: ['_previa'],
    })
    expect(salvo?.respostas).toEqual({ oferta: 'Sites', prazo: '10 dias', _previa: 'nova' })

    // Sem `manter`, substitui tudo, como sempre.
    await repo.salvarRespostas({ oferta: 'Sites' }, 5_000)
    expect((await repo.obter())?.respostas).toEqual({ oferta: 'Sites' })
  })

  it('recusa texto ou nome vazio', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    await expect(repo.salvarRevisado({ ...REVISADO, texto: '  ' }, 1)).rejects.toThrow()
    await expect(repo.salvarRevisado({ ...REVISADO, nomeDeApresentacao: '' }, 1)).rejects.toThrow()
    expect(await repo.obter()).toBeNull()
  })
})

describe('trilha da oferta', () => {
  it('conta sem perfil, ou de antes das trilhas, vale sites', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    expect(await repo.oferta()).toEqual({ trilha: 'sites', trilhaEscolhida: null })

    // Perfil gravado sem trilha (como as contas existentes): continua sites.
    await repo.salvarRespostas({ oferta: 'Sites' }, 1_000)
    await repo.salvarRevisado(REVISADO, 2_000)
    expect(await repo.obter()).toMatchObject({ trilha: null })
    expect(await repo.oferta()).toEqual({ trilha: 'sites', trilhaEscolhida: null })
    expect((await repo.paraOAgente())?.trilha).toBe('sites')
  })

  it('grava a trilha sem mexer nas respostas', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    await repo.salvarRespostas({ oferta: 'Tráfego pago' }, 1_000)
    const salvo = await repo.salvarTrilha('marketing', 2_000)
    expect(salvo).toMatchObject({
      trilha: 'marketing',
      respostas: { oferta: 'Tráfego pago' },
      atualizadoEm: 2_000,
    })
    await repo.salvarRevisado(REVISADO, 3_000)
    expect((await repo.paraOAgente())?.trilha).toBe('marketing')
    await expect(repo.salvarTrilha('agencia' as never, 4_000)).rejects.toThrow()
    expect(await repo.oferta()).toEqual({ trilha: 'marketing', trilhaEscolhida: 'marketing' })
  })
})

testarIsolamento('perfil de oferta', {
  async semear(d1, contaA) {
    const repo = repositorioDePerfil(d1, contaA, vendedorPrincipalDa(contaA))
    await repo.salvarRespostas({ oferta: 'Sites da conta A' }, 1_000)
    await repo.salvarRevisado({ ...REVISADO, texto: 'Perfil da conta A' }, 2_000)
    await repo.salvarTrilha('marketing', 2_500)
    return { contaA }
  },
  tentativas: {
    'ler o perfil de A': (d1, contaB) =>
      repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).obter(),
    'ler o perfil de A como agente': (d1, contaB) =>
      repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).paraOAgente(),
    'alterar as respostas de A': async (d1, contaB) => {
      await repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).salvarRespostas(
        { oferta: 'invasão' },
        9_000,
      )
      return null
    },
    'trocar uma resposta de A': async (d1, contaB) => {
      await repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).trocarResposta(
        'oferta',
        'Sites da conta A',
        'x',
        9_000,
      )
      return null
    },
    'alterar o texto de A': async (d1, contaB) => {
      await repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).salvarRevisado(
        { ...REVISADO, texto: 'invasão' },
        9_000,
      )
      return null
    },
    'ler a trilha da oferta de A': async (d1, contaB) => {
      const oferta = await repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).oferta()
      return oferta.trilha !== 'sites' || oferta.trilhaEscolhida !== null
    },
    'alterar a trilha de A': async (d1, contaB) => {
      await repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).salvarTrilha(
        'outra',
        9_000,
      )
      return null
    },
    'alterar os estilos de A': async (d1, contaB) => {
      await repositorioDePerfil(d1, contaB, vendedorPrincipalDa(contaB)).salvarEstilos(
        ['formal'],
        9_000,
      )
      return null
    },
  },
})
