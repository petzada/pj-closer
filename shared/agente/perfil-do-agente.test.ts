import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../contratos/vendedor'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { perfilParaOAgente } from './perfil-do-agente'

// O responder lê a linha do perfil uma vez só e converte aqui: a conversão não pode divergir da do
// repositório (`paraOAgente`).
describe('perfilParaOAgente', () => {
  it('dá o mesmo que o repositório, antes e depois da revisão e com o ensino', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta))
    const iguais = async () =>
      expect(perfilParaOAgente(await repo.obter())).toEqual(await repo.paraOAgente())

    await iguais()
    await repo.salvarRespostas({ oferta: 'Contabilidade', vazia: ' ' }, 1_000)
    await iguais()
    await repo.salvarRevisado(
      {
        nomeDeApresentacao: 'Bia, da Contábil Exemplo',
        texto: 'Escritório de contabilidade para empresas de serviço.',
        precoAPartirDeCentavos: 50_000,
        portfolioUrl: null,
      },
      2_000,
    )
    await repo.salvarTrilha('outra', 3_000)
    await repo.salvarEnsino(
      {
        comoEuFalo: ' Trato por você. ',
        condicoes: 'Pix ou boleto.',
        perguntasFrequentes: [{ pergunta: 'Atende MEI?', resposta: 'Sim.' }],
      },
      4_000,
    )
    expect(await repo.paraOAgente()).not.toBeNull()
    await iguais()
  })
})
