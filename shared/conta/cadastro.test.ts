// Cadastro do CNPJ (RF1, E1.1) contra o D1 em memória, com o banco da Receita semeado e o `fetch`
// simulado: nenhuma consulta sai para a BrasilAPI ou a Minha Receita de verdade.
import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '../contratos/conta'
import { daConta } from '../db/dono'
import { contas } from '../db/esquema'
import { repositorioDoCnpjDaConta } from '../db/repos/conta/cnpj'
import { semearReceita } from '../db/repos/receita/testes/semear'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { cadastrarCnpj, MENSAGEM_DA_RECUSA } from './cadastro'
import { cnpjDeTeste } from './testes/cnpj-de-teste'

const AGORA = 1_800_000_000_000

/** `fetch` simulado: cada serviço (pelo endereço) responde o que o teste mandar. */
function servicos(respostas: {
  brasilapi?: () => Response | Promise<Response>
  minhareceita?: () => Response | Promise<Response>
}) {
  return vi.fn(async (entrada: RequestInfo | URL) => {
    const url = String(entrada)
    const responder = url.startsWith('https://brasilapi.com.br/api/cnpj/v1/')
      ? respostas.brasilapi
      : url.startsWith('https://minhareceita.org/')
        ? respostas.minhareceita
        : undefined
    if (!responder) throw new Error(`endereço inesperado: ${url}`)
    return responder()
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>
}

const ATIVA =
  (razaoSocial = 'CONTABIL EXEMPLO LTDA') =>
  () =>
    Response.json({
      razao_social: razaoSocial,
      descricao_situacao_cadastral: 'ATIVA',
      situacao_cadastral: 2,
      municipio: 'CAMPINAS',
      uf: 'SP',
    })
const BAIXADA = () =>
  Response.json({
    razao_social: 'EXEMPLO ENCERRADA LTDA',
    descricao_situacao_cadastral: 'BAIXADA',
    situacao_cadastral: 8,
  })
const NAO_ACHOU = () => Response.json({ message: 'CNPJ não encontrado' }, { status: 404 })
const FORA = () => new Response('erro', { status: 502 })

function dependencias(contaId: IdConta, fetch: typeof globalThis.fetch, agora = AGORA) {
  return { d1: bancoDeTeste(), contaId, agora, fetch }
}

describe('cadastro do CNPJ', () => {
  it('CNPJ com dígito errado não consulta ninguém e não grava', async () => {
    const contaId = await criarContaDeTeste()
    const fetch = servicos({})
    const resultado = await cadastrarCnpj(dependencias(contaId, fetch), '11.222.333/0001-80')
    expect(resultado).toEqual({
      ok: false,
      recusa: 'invalido',
      mensagem: MENSAGEM_DA_RECUSA.invalido,
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).obter()).toBeNull()
  })

  it('empresa ativa: grava CNPJ e razão social na conta e devolve a empresa para a tela', async () => {
    const contaId = await criarContaDeTeste()
    const cnpj = cnpjDeTeste()
    const mascarado = `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
    const resultado = await cadastrarCnpj(
      dependencias(contaId, servicos({ brasilapi: ATIVA() })),
      mascarado,
    )
    expect(resultado).toEqual({
      ok: true,
      cnpj,
      cnpjFormatado: mascarado,
      conferido: true,
      empresa: { razaoSocial: 'CONTABIL EXEMPLO LTDA', municipio: 'CAMPINAS', uf: 'SP' },
    })
    expect(await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).obter()).toEqual({
      cnpj,
      razaoSocial: 'CONTABIL EXEMPLO LTDA',
    })
  })

  it('o mesmo CNPJ não abre duas contas; a própria conta pode mandar o mesmo de novo', async () => {
    const primeira = await criarContaDeTeste()
    const segunda = await criarContaDeTeste()
    const cnpj = cnpjDeTeste()
    const fetch = servicos({ brasilapi: ATIVA() })

    expect((await cadastrarCnpj(dependencias(primeira, fetch), cnpj)).ok).toBe(true)
    expect(await cadastrarCnpj(dependencias(segunda, fetch), cnpj)).toEqual({
      ok: false,
      recusa: 'em_outra_conta',
      mensagem: MENSAGEM_DA_RECUSA.em_outra_conta,
    })
    expect(await repositorioDoCnpjDaConta(bancoDeTeste(), segunda).obter()).toBeNull()

    // Repetir o pedido (duplo clique, voltar ao quadro 01) não é "outra conta".
    expect((await cadastrarCnpj(dependencias(primeira, fetch), cnpj)).ok).toBe(true)
  })

  it('empresa que não está ativa na Receita não abre conta', async () => {
    const contaId = await criarContaDeTeste()
    const resultado = await cadastrarCnpj(
      dependencias(contaId, servicos({ brasilapi: BAIXADA })),
      cnpjDeTeste(),
    )
    expect(resultado).toMatchObject({ ok: false, recusa: 'inativo' })
    expect(await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).obter()).toBeNull()
  })

  it('empresa no banco da Receita: ativa sem consultar os serviços públicos', async () => {
    const contaId = await criarContaDeTeste()
    const cnpj = cnpjDeTeste()
    await semearReceita(env.RECEITA, {
      municipios: [
        { codigo: '9901', nome: 'Cidade Exemplo', uf: 'RJ', nomeNormalizado: 'cidade exemplo' },
      ],
      empresas: [
        {
          cnpj,
          cnae: '6920601',
          municipio: '9901',
          abertaEm: AGORA - 86_400_000,
          razaoSocial: 'EXEMPLO RECENTE LTDA',
        },
      ],
    })
    const fetch = servicos({})
    const resultado = await cadastrarCnpj(
      { ...dependencias(contaId, fetch), receita: env.RECEITA },
      cnpj,
    )
    expect(resultado).toMatchObject({
      ok: true,
      empresa: { razaoSocial: 'EXEMPLO RECENTE LTDA', municipio: 'Cidade Exemplo', uf: 'RJ' },
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fora do banco da Receita, consulta os serviços públicos; a BrasilAPI fora passa à Minha Receita', async () => {
    const contaId = await criarContaDeTeste()
    const fetch = servicos({ brasilapi: FORA, minhareceita: ATIVA('EXEMPLO ANTIGA LTDA') })
    const resultado = await cadastrarCnpj(
      { ...dependencias(contaId, fetch), receita: env.RECEITA },
      cnpjDeTeste(),
    )
    expect(resultado).toMatchObject({ ok: true, empresa: { razaoSocial: 'EXEMPLO ANTIGA LTDA' } })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('um serviço desatualizado não basta para dizer que o CNPJ não existe', async () => {
    const contaId = await criarContaDeTeste()
    const achouNoOutro = await cadastrarCnpj(
      dependencias(contaId, servicos({ brasilapi: NAO_ACHOU, minhareceita: ATIVA() })),
      cnpjDeTeste(),
    )
    expect(achouNoOutro.ok).toBe(true)

    const nenhum = await cadastrarCnpj(
      dependencias(contaId, servicos({ brasilapi: NAO_ACHOU, minhareceita: NAO_ACHOU })),
      cnpjDeTeste(),
    )
    expect(nenhum).toMatchObject({ ok: false, recusa: 'nao_encontrado' })
  })

  it('sem resposta de nenhum serviço, aceita pelos dígitos e deixa a situação a conferir', async () => {
    const contaId = await criarContaDeTeste()
    const avisos = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const cnpj = cnpjDeTeste()
    const fora = servicos({
      brasilapi: () => Promise.reject(new TypeError('rede fora')),
      minhareceita: FORA,
    })
    const resultado = await cadastrarCnpj(dependencias(contaId, fora), cnpj)
    expect(resultado).toMatchObject({ ok: true, cnpj, conferido: false, empresa: null })
    // Razão social nula com CNPJ: a marca do "a conferir", sem coluna nova.
    expect(await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).obter()).toEqual({
      cnpj,
      razaoSocial: null,
    })
    // O CNPJ do cliente não vai para o log.
    expect(JSON.stringify(avisos.mock.calls)).not.toContain(cnpj)

    // A Receita volta: o mesmo CNPJ ganha a conferência; fora de novo, a razão conferida fica.
    await cadastrarCnpj(dependencias(contaId, servicos({ brasilapi: ATIVA() })), cnpj)
    await cadastrarCnpj(dependencias(contaId, fora), cnpj)
    expect((await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).obter())?.razaoSocial).toBe(
      'CONTABIL EXEMPLO LTDA',
    )
    avisos.mockRestore()
  })

  it('corrige o CNPJ durante o onboarding; depois de concluído, o CNPJ não muda mais', async () => {
    const contaId = await criarContaDeTeste()
    const fetch = servicos({ brasilapi: ATIVA() })
    const errado = cnpjDeTeste()
    const certo = cnpjDeTeste()
    expect((await cadastrarCnpj(dependencias(contaId, fetch), errado)).ok).toBe(true)
    expect((await cadastrarCnpj(dependencias(contaId, fetch), certo)).ok).toBe(true)
    expect((await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).obter())?.cnpj).toBe(certo)

    // O CNPJ errado ficou livre para a empresa dona dele.
    const outra = await criarContaDeTeste()
    expect((await cadastrarCnpj(dependencias(outra, fetch), errado)).ok).toBe(true)

    await daConta(bancoDeTeste(), contaId).atualizar(contas, { onboardingConcluidoEm: AGORA })
    fetch.mockClear()
    expect(await cadastrarCnpj(dependencias(contaId, fetch), cnpjDeTeste())).toMatchObject({
      ok: false,
      recusa: 'travado',
    })
    // A trava vem antes da consulta externa.
    expect(fetch).not.toHaveBeenCalled()
    // E vale na própria gravação, que é atômica (pedido que passou pela conferência antes de concluir).
    expect(
      await repositorioDoCnpjDaConta(bancoDeTeste(), contaId).gravar(
        { cnpj: cnpjDeTeste(), razaoSocial: 'OUTRA EXEMPLO LTDA' },
        AGORA,
      ),
    ).toBe('travado')
    expect((await cadastrarCnpj(dependencias(contaId, fetch), certo)).ok).toBe(true)
  })
})
