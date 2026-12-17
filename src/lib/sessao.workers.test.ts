// Guardas da área logada com a sessão de verdade (`src/lib/sessao.ts`) e o banco em memória. Só o
// login é simulado. Cobre os seis casos que decidem o acesso: conta sem assinatura, ativa, vencida
// em leitura, encerrada, fundador e termos pendentes.
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { DIA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas, contas } from '@shared/db/esquema'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'

const simulado = vi.hoisted(() => ({
  usuario: null as string | null,
  cabecalhos: {} as Record<string, string>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers(simulado.cabecalhos) }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NAO_ENCONTRADO')
  },
  redirect: (destino: string) => {
    throw new Error(`REDIRECIONADO:${destino}`)
  },
}))
vi.mock('@/lib/ambiente', async () => {
  const { env } = await import('cloudflare:workers')
  return { ambiente: () => env }
})
vi.mock('@/lib/auth', () => ({
  obterAuth: () => ({
    api: {
      getSession: async () =>
        simulado.usuario
          ? {
              user: {
                id: simulado.usuario,
                name: 'Pessoa de teste',
                email: `${simulado.usuario}@teste.invalid`,
                image: null,
              },
            }
          : null,
    },
  }),
}))

import {
  acessoDaSessao,
  comAssinante,
  comConta,
  comContaPronta,
  comFundador,
  comLeitura,
  comPagante,
  contaEmExclusao,
  exigirConta,
  exigirContaPronta,
  destinoComONovoAceite,
  type Sessao,
} from './sessao'

type Assinatura = 'nenhuma' | 'pendente' | 'ativa' | 'vencida' | 'encerrada'

interface Cenario {
  assinatura?: Assinatura
  /** Onboarding concluído (padrão) ou ainda na etapa de conexão. */
  onboarding?: 'concluido' | 'conexao'
  /** Aceitou a versão em vigor dos termos e da política (padrão). */
  termos?: boolean
  papel?: 'cliente' | 'fundador'
}

/** Cria a conta do cenário e faz o login simulado nela. */
async function entrarComo(cenario: Cenario = {}): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const agora = Date.now()
  const contaId = await criarContaDeTeste(d1, cenario.assinatura ?? 'conta')
  await daConta(d1, contaId).atualizar(contas, {
    onboardingEtapa: cenario.onboarding ?? 'concluido',
    papel: cenario.papel ?? 'cliente',
  })
  if (cenario.termos ?? true) {
    const aceites = repositorioDeAceites(d1, contaId)
    for (const { tipo, versao } of EXIGENCIAS_DOS_TERMOS)
      await aceites.registrar(tipo, versao, agora)
  }

  const situacao = cenario.assinatura ?? 'nenhuma'
  if (situacao !== 'nenhuma') {
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora })
    if (situacao !== 'pendente') {
      const idNoProvedor = `cobranca-${contaId}`
      await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
      await repo.registrarPagamentoConfirmado({
        provedor: 'abacatepay',
        idNoProvedor,
        valorCentavos: 14_700,
        pagoEm: agora,
        agora,
      })
    }
    if (situacao === 'vencida') {
      // Venceu ontem: ainda dentro dos 3 dias de ler e responder.
      await daConta(d1, contaId).atualizar(assinaturas, {
        estado: 'vencida_leitura',
        periodoAte: agora - 2 * DIA_MS,
        vencidaEm: agora - DIA_MS,
        proximaCobrancaEm: null,
      })
    }
    if (situacao === 'encerrada') {
      await daConta(d1, contaId).atualizar(assinaturas, {
        estado: 'encerrada',
        periodoAte: agora - 12 * DIA_MS,
        vencidaEm: agora - 10 * DIA_MS,
        encerradaEm: agora - 7 * DIA_MS,
        proximaCobrancaEm: null,
      })
    }
  }
  simulado.usuario = contaId
  return contaId
}

const WRAPPERS = {
  comConta,
  comContaPronta,
  comPagante,
  comLeitura,
  comAssinante,
  comFundador,
} as const
type NomeDoWrapper = keyof typeof WRAPPERS

/** Chama uma rota envolvida pelo wrapper e devolve o status e o corpo. */
async function chamar(nome: NomeDoWrapper) {
  const tratar = vi.fn(async (_requisicao: Request, sessao: Sessao) =>
    Response.json({ conta: sessao.contaId }),
  )
  const resposta = await WRAPPERS[nome](tratar)(new Request('https://pj-closer.teste/x'), {})
  return {
    status: resposta.status,
    corpo: (await resposta.json()) as { erro?: string; destino?: string; conta?: string },
    chamou: tratar.mock.calls.length > 0,
  }
}

async function statusDeTodos(): Promise<Record<NomeDoWrapper, number>> {
  const lista = {} as Record<NomeDoWrapper, number>
  for (const nome of Object.keys(WRAPPERS) as NomeDoWrapper[])
    lista[nome] = (await chamar(nome)).status
  return lista
}

/** Para onde a página manda (`null` = deixou passar). */
async function destinoDaPagina(
  opcoes?: Parameters<typeof exigirContaPronta>[0],
): Promise<string | null> {
  try {
    await exigirContaPronta(opcoes)
    return null
  } catch (erro) {
    const mensagem = (erro as Error).message
    if (!mensagem.startsWith('REDIRECIONADO:')) throw erro
    return mensagem.slice('REDIRECIONADO:'.length)
  }
}

async function destinosDasPaginas() {
  return {
    padrao: await destinoDaPagina(),
    leitura: await destinoDaPagina({ assinatura: 'leitura' }),
    qualquer: await destinoDaPagina({ assinatura: 'qualquer' }),
  }
}

describe('guardas: sem login', () => {
  it('as páginas mandam para a entrada e as rotas respondem 401', async () => {
    simulado.usuario = null
    expect(await destinosDasPaginas()).toEqual({
      padrao: '/entrar',
      leitura: '/entrar',
      qualquer: '/entrar',
    })
    for (const status of Object.values(await statusDeTodos())) expect(status).toBe(401)
  })
})

describe('guardas: conta sem assinatura', () => {
  it('a área logada manda para /assinar; Conta e Ajuda ficam livres', async () => {
    const contaId = await entrarComo({ assinatura: 'nenhuma' })
    expect(await destinosDasPaginas()).toEqual({
      padrao: '/assinar',
      leitura: '/assinar',
      qualquer: null,
    })
    expect(await acessoDaSessao(await exigirConta())).toBe('nenhum')
    expect(await statusDeTodos()).toEqual({
      comConta: 200,
      comContaPronta: 200,
      comPagante: 402,
      comLeitura: 402,
      comAssinante: 402,
      comFundador: 404,
    })
    const recusa = await chamar('comAssinante')
    expect(recusa.chamou).toBe(false)
    expect(recusa.corpo).toEqual({
      erro: 'Para continuar, você precisa de uma assinatura ativa.',
      destino: '/assinar',
    })
    expect((await chamar('comConta')).corpo).toEqual({ conta: contaId })
  })

  it('com o pagamento ainda pendente, nada é liberado (nem a conexão do número)', async () => {
    await entrarComo({ assinatura: 'pendente', onboarding: 'conexao' })
    expect((await chamar('comPagante')).status).toBe(402)
    expect((await chamar('comConta')).status).toBe(200)
  })
})

describe('guardas: assinatura ativa', () => {
  it('passa em tudo o que não é do fundador', async () => {
    await entrarComo({ assinatura: 'ativa' })
    expect(await destinosDasPaginas()).toEqual({ padrao: null, leitura: null, qualquer: null })
    expect(await acessoDaSessao(await exigirConta())).toBe('completo')
    expect(await destinoComONovoAceite(await exigirConta(), '/conversas?c=abc')).toBe(
      '/conversas?c=abc',
    )
    expect(await statusDeTodos()).toEqual({
      comConta: 200,
      comContaPronta: 200,
      comPagante: 200,
      comLeitura: 200,
      comAssinante: 200,
      comFundador: 404,
    })
  })

  it('quem pagou e ainda está no onboarding já pode conectar o número, e só isso', async () => {
    await entrarComo({ assinatura: 'ativa', onboarding: 'conexao' })
    expect(await destinoDaPagina()).toBe('/comecar')
    expect(await statusDeTodos()).toEqual({
      comConta: 200,
      comContaPronta: 403,
      comPagante: 200,
      comLeitura: 403,
      comAssinante: 403,
      comFundador: 404,
    })
    expect((await chamar('comAssinante')).corpo.destino).toBe('/comecar')
  })
})

describe('guardas: assinatura vencida, nos 3 dias de leitura', () => {
  it('só lê e responde conversas; o resto manda para /assinar', async () => {
    await entrarComo({ assinatura: 'vencida' })
    expect(await destinosDasPaginas()).toEqual({
      padrao: '/assinar',
      leitura: null,
      qualquer: null,
    })
    expect(await acessoDaSessao(await exigirConta())).toBe('leitura')
    expect(await statusDeTodos()).toEqual({
      comConta: 200,
      comContaPronta: 200,
      comPagante: 402,
      comLeitura: 200,
      comAssinante: 402,
      comFundador: 404,
    })
  })
})

describe('guardas: assinatura encerrada', () => {
  it('fica como quem não assina: só Conta, Ajuda e o caminho de assinar', async () => {
    await entrarComo({ assinatura: 'encerrada' })
    expect(await destinosDasPaginas()).toEqual({
      padrao: '/assinar',
      leitura: '/assinar',
      qualquer: null,
    })
    expect(await statusDeTodos()).toEqual({
      comConta: 200,
      comContaPronta: 200,
      comPagante: 402,
      comLeitura: 402,
      comAssinante: 402,
      comFundador: 404,
    })
  })
})

describe('guardas: conta do fundador', () => {
  it('é isenta: passa em tudo sem ter assinatura', async () => {
    const fundador = await entrarComo({ papel: 'fundador' })
    expect(await repositorioDeAssinaturas(bancoDeTeste(), fundador).obter()).toBeNull()
    expect(await destinosDasPaginas()).toEqual({ padrao: null, leitura: null, qualquer: null })
    expect(await acessoDaSessao(await exigirConta())).toBe('completo')
    for (const status of Object.values(await statusDeTodos())) expect(status).toBe(200)
  })
})

describe('guardas: termos novos para aceitar', () => {
  it('assinante com termos pendentes volta ao /comecar nas páginas e recebe 403 nas rotas', async () => {
    await entrarComo({ assinatura: 'ativa', termos: false })
    expect(await destinosDasPaginas()).toEqual({
      padrao: '/comecar',
      leitura: '/comecar',
      qualquer: '/comecar',
    })
    expect(await statusDeTodos()).toEqual({
      // Só login: é por estas rotas que o aceite novo é gravado.
      comConta: 200,
      comContaPronta: 403,
      comPagante: 403,
      comLeitura: 403,
      comAssinante: 403,
      comFundador: 404,
    })
    expect((await chamar('comContaPronta')).corpo).toEqual({
      erro: 'Os termos de uso mudaram. Aceite a versão nova para continuar.',
      destino: '/comecar',
    })
  })

  it('o fundador também precisa aceitar a versão nova', async () => {
    await entrarComo({ papel: 'fundador', termos: false })
    expect(await destinoDaPagina()).toBe('/comecar')
    expect((await chamar('comFundador')).status).toBe(403)
    expect((await chamar('comConta')).status).toBe(200)
  })
})

describe('guardas: conta com exclusão pedida', () => {
  it('fica como sem login até o expurgo apagar; só o /entrar a enxerga', async () => {
    const contaId = await entrarComo({ assinatura: 'encerrada' })
    expect(await contaEmExclusao()).toBeNull()
    const pedidaEm = Date.now()
    await daConta(bancoDeTeste(), contaId).atualizar(contas, { exclusaoPedidaEm: pedidaEm })
    expect(await destinoDaPagina({ assinatura: 'qualquer' })).toBe('/entrar')
    for (const status of Object.values(await statusDeTodos())) expect(status).toBe(401)
    expect(await contaEmExclusao()).toMatchObject({ contaId, exclusaoPedidaEm: pedidaEm })
  })
})

describe('último acesso', () => {
  const ultimoAcesso = async (contaId: IdConta) =>
    (await daConta(bancoDeTeste(), contaId).primeiro(contas))?.ultimoAcessoEm ?? null

  it('a sessão grava o último acesso da conta, no máximo a cada 15 minutos', async () => {
    const contaId = await entrarComo({ assinatura: 'ativa' })
    expect(await ultimoAcesso(contaId)).toBeNull()

    const antes = Date.now()
    await exigirConta()
    const primeiro = await ultimoAcesso(contaId)
    expect(primeiro).not.toBeNull()
    expect(primeiro).toBeGreaterThanOrEqual(antes)

    // Logo depois: não grava de novo.
    await exigirConta()
    expect(await ultimoAcesso(contaId)).toBe(primeiro)

    // Último acesso antigo: grava o novo.
    await daConta(bancoDeTeste(), contaId).atualizar(contas, { ultimoAcessoEm: antes - DIA_MS })
    await comConta(async () => Response.json({ ok: true }))(
      new Request('https://pj-closer.test/api/x'),
      undefined,
    )
    expect(await ultimoAcesso(contaId)).toBeGreaterThanOrEqual(antes)
  })
})

describe('guardas: pedidos de outra origem (CSRF)', () => {
  async function chamarCom(nome: NomeDoWrapper, metodo: string, cabecalhos: HeadersInit) {
    const tratar = vi.fn(async () => Response.json({ ok: true }))
    const resposta = await WRAPPERS[nome](tratar)(
      new Request('https://pj-closer.teste/api/x', { method: metodo, headers: cabecalhos }),
      {},
    )
    return { status: resposta.status, chamou: tratar.mock.calls.length > 0 }
  }

  it('POST de outro site ou de outro subdomínio é recusado com 403 em todas as guardas', async () => {
    await entrarComo({ assinatura: 'ativa', papel: 'fundador' })
    for (const nome of Object.keys(WRAPPERS) as NomeDoWrapper[]) {
      for (const cabecalhos of <Record<string, string>[]>[
        { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://atacante.invalid' },
        { 'Sec-Fetch-Site': 'same-site', Origin: 'https://outro.pjcloser.com' },
        { 'Sec-Fetch-Site': 'none' },
        { Origin: 'https://outro.pjcloser.com' },
        { Origin: 'null' },
      ]) {
        expect(
          await chamarCom(nome, 'POST', cabecalhos),
          `${nome} ${JSON.stringify(cabecalhos)}`,
        ).toEqual({ status: 403, chamou: false })
      }
    }
    expect(
      (await chamarCom('comConta', 'DELETE', { Origin: 'https://x.pjcloser.com' })).status,
    ).toBe(403)
  })

  it('a mesma origem e o pedido sem os cabeçalhos passam; GET nunca é afetado', async () => {
    await entrarComo({ assinatura: 'ativa', papel: 'fundador' })
    for (const nome of Object.keys(WRAPPERS) as NomeDoWrapper[]) {
      for (const cabecalhos of <Record<string, string>[]>[
        { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://pj-closer.teste' },
        { Origin: 'https://pj-closer.teste' },
        {},
      ]) {
        expect(await chamarCom(nome, 'POST', cabecalhos)).toEqual({ status: 200, chamou: true })
      }
      expect(
        await chamarCom(nome, 'GET', {
          'Sec-Fetch-Site': 'cross-site',
          Origin: 'https://x.invalid',
        }),
      ).toEqual({ status: 200, chamou: true })
    }
  })
})
