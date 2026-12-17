// Guardas da área logada com a sessão de verdade (`src/lib/sessao.ts`) e o banco em memória. Só o
// login é simulado. Cobre os seis casos que decidem o acesso: conta sem assinatura, ativa, vencida
// em leitura, encerrada, fundador e termos pendentes. E o papel na conta (RF2): gestor, responsável
// convidado, removido e login novo.
import { describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { idConta, type IdConta } from '@shared/contratos/conta'
import { gestorPrincipalDa } from '@shared/contratos/usuarios-da-conta'
import { DIA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas, contas, usuariosDaConta } from '@shared/db/esquema'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeUsuariosDaConta, type UsuarioDaConta } from '@shared/db/repos/conta/usuarios'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelComLoginDeTeste,
} from '@shared/db/testes/isolamento'
import { EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'

const simulado = vi.hoisted(() => ({
  usuario: null as string | null,
  cabecalhos: {} as Record<string, string>,
  /** Linha ativa devolvida no lugar da do banco (casos que o banco não deixa montar). */
  vinculoForcado: null as UsuarioDaConta | null,
  /** A chave `EXIGIR_CNPJ_NA_CONTA_PRONTA` (desligada no código). */
  exigirCnpj: false,
}))

vi.mock('./exigencia-do-cnpj', () => ({
  get EXIGIR_CNPJ_NA_CONTA_PRONTA() {
    return simulado.exigirCnpj
  },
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
vi.mock('@shared/db/repos/conta/usuarios', async (original) => {
  const modulo = await original<typeof import('@shared/db/repos/conta/usuarios')>()
  return {
    ...modulo,
    vinculoAtivoDoLogin: async (...args: Parameters<typeof modulo.vinculoAtivoDoLogin>) =>
      simulado.vinculoForcado ?? modulo.vinculoAtivoDoLogin(...args),
  }
})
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
  MENSAGEM_DE_ACESSO_REMOVIDO,
  acessoDaSessao,
  acessoRemovido,
  comAssinante,
  comConta,
  comContaPronta,
  comFundador,
  comGestor,
  comLeitura,
  comPagante,
  comResponsavel,
  contaEmExclusao,
  exigirConta,
  exigirContaPronta,
  exigirFundador,
  exigirGestor,
  exigirResponsavel,
  destinoComONovoAceite,
  sessaoAtual,
  visaoDaSessao,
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
  comGestor,
  comResponsavel,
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
      comGestor: 200,
      comResponsavel: 403,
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
      comGestor: 200,
      comResponsavel: 403,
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
      comGestor: 403,
      comResponsavel: 403,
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
      comGestor: 200,
      comResponsavel: 403,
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
      comGestor: 200,
      comResponsavel: 403,
    })
  })
})

describe('guardas: conta do fundador', () => {
  it('é isenta: passa em tudo sem ter assinatura', async () => {
    const fundador = await entrarComo({ papel: 'fundador' })
    expect(await repositorioDeAssinaturas(bancoDeTeste(), fundador).obter()).toBeNull()
    expect(await destinosDasPaginas()).toEqual({ padrao: null, leitura: null, qualquer: null })
    expect(await acessoDaSessao(await exigirConta())).toBe('completo')
    const { comResponsavel: doResponsavel, ...demais } = await statusDeTodos()
    expect(doResponsavel).toBe(403)
    for (const status of Object.values(demais)) expect(status).toBe(200)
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
      comGestor: 403,
      comResponsavel: 403,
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

  it('o acesso do responsável não conta como acesso da conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const { login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    simulado.usuario = login
    await exigirConta({ papeis: ['gestor', 'responsavel'] })
    expect(await ultimoAcesso(contaId)).toBeNull()
  })
})

describe('guardas: CNPJ da conta (RF1)', () => {
  it('com a chave desligada, a conta pronta sem CNPJ passa como antes', async () => {
    simulado.exigirCnpj = false
    await entrarComo({ assinatura: 'ativa' })
    expect(await destinosDasPaginas()).toEqual({ padrao: null, leitura: null, qualquer: null })
    expect((await chamar('comContaPronta')).status).toBe(200)
  })

  it('com a chave ligada, a conta de cliente sem CNPJ volta ao /comecar; com CNPJ, ou do fundador, passa', async () => {
    simulado.exigirCnpj = true
    try {
      const contaId = await entrarComo({ assinatura: 'ativa' })
      expect(await destinosDasPaginas()).toEqual({
        padrao: '/comecar',
        leitura: '/comecar',
        qualquer: '/comecar',
      })
      expect(await chamar('comContaPronta')).toMatchObject({
        status: 403,
        corpo: { destino: '/comecar' },
        chamou: false,
      })
      expect((await chamar('comAssinante')).status).toBe(403)
      // O quadro 01 continua aberto: as rotas de só login passam.
      expect((await chamar('comConta')).status).toBe(200)

      await daConta(bancoDeTeste(), contaId).atualizar(contas, { cnpj: '11222333000181' })
      expect(await destinosDasPaginas()).toEqual({ padrao: null, leitura: null, qualquer: null })

      await entrarComo({ assinatura: 'nenhuma', papel: 'fundador' })
      expect(await destinoDaPagina()).toBeNull()
    } finally {
      simulado.exigirCnpj = false
    }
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
    // O fundador é gestor: a guarda do responsável o recusa por papel, não pela origem.
    const nomes = (Object.keys(WRAPPERS) as NomeDoWrapper[]).filter((n) => n !== 'comResponsavel')
    for (const nome of nomes) {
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

/** Para onde a guarda da página manda (`null` = deixou passar; `404` = a página não existe). */
async function desfechoDa(guarda: () => Promise<unknown>): Promise<string | null> {
  try {
    await guarda()
    return null
  } catch (erro) {
    const mensagem = (erro as Error).message
    if (mensagem === 'NAO_ENCONTRADO') return '404'
    if (mensagem.startsWith('REDIRECIONADO:')) return mensagem.slice('REDIRECIONADO:'.length)
    throw erro
  }
}

describe('papel na conta (RF2)', () => {
  it('o gestor que criou a conta vê tudo e não entra na área do responsável', async () => {
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const sessao = await exigirConta()
    expect(sessao).toMatchObject({
      contaId,
      usuarioId: gestorPrincipalDa(contaId),
      papel: 'gestor',
    })
    expect(visaoDaSessao(sessao)).toEqual({ gestor: true })
    expect(await desfechoDa(() => exigirGestor())).toBeNull()
    expect(await desfechoDa(() => exigirResponsavel())).toBe('404')
    expect((await chamar('comGestor')).status).toBe(200)
    expect(await chamar('comResponsavel')).toMatchObject({ status: 403, chamou: false })
    // Onde a rota aceita os dois, o gestor passa.
    const dosDois = await comAssinante(async () => Response.json({ ok: true }), {
      papeis: ['gestor', 'responsavel'],
    })(new Request('https://pj-closer.teste/x'), {})
    expect(dosDois.status).toBe(200)
  })

  it('a conta sem a linha do gestor entra pelo dono, como gestor, e a linha é criada', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    await daConta(d1, contaId).apagar(usuariosDaConta)
    expect(await exigirConta()).toMatchObject({
      contaId,
      usuarioId: gestorPrincipalDa(contaId),
      papel: 'gestor',
    })
    expect((await chamar('comGestor')).status).toBe(200)
    expect(
      await repositorioDeUsuariosDaConta(d1, contaId).obter(gestorPrincipalDa(contaId)),
    ).toMatchObject({ usuarioId: contaId, papel: 'gestor', estado: 'ativo' })
  })

  it('sem como criar a linha do gestor, o dono não entra (nada de usuarioId sem linha)', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    await daConta(d1, contaId).apagar(usuariosDaConta)
    // O e-mail do login já está na conta, num convite: a linha do gestor não entra.
    await repositorioDeUsuariosDaConta(d1, contaId).convidar(
      { email: `${contaId}@teste.invalid`, papel: 'responsavel', conviteHash: crypto.randomUUID() },
      1,
    )
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await sessaoAtual()).toBeNull()
    expect(erro).toHaveBeenCalledWith('login sem conta', {
      evento: 'sessao_sem_conta',
      motivo: 'gestor_principal_sem_linha',
    })
    erro.mockRestore()
  })

  it('o responsável entra na conta de quem convidou, só onde a guarda o admite', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa', papel: 'fundador' })
    const { id: responsavelId, login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    expect(responsavelId).not.toBe(login)
    simulado.usuario = login

    const sessao = await exigirConta({ papeis: ['gestor', 'responsavel'] })
    expect(sessao).toMatchObject({ contaId, usuarioId: responsavelId, papel: 'responsavel' })
    expect(visaoDaSessao(sessao)).toEqual({ responsavelId })
    // Entrar não cria conta própria para ele.
    expect(await repositorioDeContas(d1, idConta(login)).obter()).toBeNull()

    // Por padrão, toda guarda é só do gestor.
    expect(await desfechoDa(() => exigirConta())).toBe('404')
    expect(await desfechoDa(() => exigirContaPronta({ assinatura: 'qualquer' }))).toBe('404')
    expect(await desfechoDa(() => exigirGestor())).toBe('404')
    // A conta é do fundador, mas o painel administrativo é só do login dono dela.
    expect(await desfechoDa(() => exigirFundador())).toBe('404')
    expect(await statusDeTodos()).toEqual({
      comConta: 403,
      comContaPronta: 403,
      comPagante: 403,
      comLeitura: 403,
      comAssinante: 403,
      comFundador: 404,
      comGestor: 403,
      comResponsavel: 200,
    })
    expect((await chamar('comGestor')).corpo).toEqual({
      erro: 'Só o gestor da conta pode fazer isso.',
    })

    // Só onde a página ou a rota o lista.
    expect(await desfechoDa(() => exigirResponsavel())).toBeNull()
    expect(
      await desfechoDa(() => exigirContaPronta({ papeis: ['gestor', 'responsavel'] })),
    ).toBeNull()
    const dosDois = await comLeitura(
      async (_r: Request, s: Sessao) => Response.json({ conta: s.contaId }),
      { papeis: ['gestor', 'responsavel'] },
    )(new Request('https://pj-closer.teste/x'), {})
    expect(await dosDois.json()).toEqual({ conta: contaId })
  })

  it('as rotas herdadas recusam o responsável antes de qualquer tratamento', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const { login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    simulado.usuario = login
    const rotas = {
      'conta/excluir': (await import('@/app/api/conta/excluir/route')).POST,
      'assinatura/cancelamento': (await import('@/app/api/assinatura/cancelamento/route')).POST,
      'pagamento/cartao': (await import('@/app/api/pagamento/cartao/route')).POST,
      'numero/conexao': (await import('@/app/api/numero/conexao/route')).POST,
      'onboarding/concluir': (await import('@/app/api/onboarding/concluir/route')).POST,
    }
    for (const [nome, rota] of Object.entries(rotas)) {
      const resposta = await rota(
        new Request(`https://pj-closer.teste/api/${nome}`, { method: 'POST', body: '{}' }),
        {} as never,
      )
      expect(resposta.status, nome).toBe(403)
    }
    // A conta do gestor segue intacta.
    expect(await repositorioDeContas(d1, contaId).obter()).toMatchObject({ exclusaoPedidaEm: null })
  })

  it('o responsável removido não entra, não ganha conta própria e recebe o aviso', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const { id, login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    await repositorioDeUsuariosDaConta(d1, contaId).remover(id, Date.now())
    simulado.usuario = login

    expect(await sessaoAtual()).toBeNull()
    expect(await acessoRemovido()).toBe(true)
    expect(await contaEmExclusao()).toBeNull()
    expect(await desfechoDa(() => exigirContaPronta({ assinatura: 'qualquer' }))).toBe(
      '/entrar?motivo=removido',
    )
    for (const nome of Object.keys(WRAPPERS) as NomeDoWrapper[]) {
      expect(await chamar(nome), nome).toMatchObject({
        status: 403,
        chamou: false,
        corpo: { erro: MENSAGEM_DE_ACESSO_REMOVIDO },
      })
    }
    expect(await repositorioDeContas(d1, idConta(login)).obter()).toBeNull()
  })

  it('o dono removido da própria conta não entra', async () => {
    const contaId = await entrarComo({ assinatura: 'ativa' })
    await daConta(bancoDeTeste(), contaId).atualizar(
      usuariosDaConta,
      { estado: 'removido', removidoEm: Date.now() },
      eq(usuariosDaConta.id, gestorPrincipalDa(contaId)),
    )
    expect(await sessaoAtual()).toBeNull()
    expect(await acessoRemovido()).toBe(true)
  })

  it('o convite ainda não ativo ligado ao login não dá acesso nem conta própria', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const { id, login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    await daConta(d1, contaId).atualizar(
      usuariosDaConta,
      { estado: 'convidado', aceitoEm: null },
      eq(usuariosDaConta.id, id),
    )
    simulado.usuario = login
    expect(await sessaoAtual()).toBeNull()
    expect(await acessoRemovido()).toBe(false)
    expect(await repositorioDeContas(d1, idConta(login)).obter()).toBeNull()
    expect((await chamar('comConta')).status).toBe(401)
  })

  it('a linha ativa que aponta para conta que não existe não dá acesso', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const { id, login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    simulado.usuario = login
    const linha = await repositorioDeUsuariosDaConta(d1, contaId).obter(id)
    simulado.vinculoForcado = { ...linha!, contaId: idConta('conta-que-nao-existe') }
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await sessaoAtual()).toBeNull()
      expect(erro).toHaveBeenCalledWith('login sem conta', {
        evento: 'sessao_sem_conta',
        motivo: 'linha_ativa_sem_conta',
      })
    } finally {
      simulado.vinculoForcado = null
      erro.mockRestore()
    }
  })

  it('o responsável removido que já tinha conta própria entra nela, como gestor', async () => {
    const d1 = bancoDeTeste()
    const outraConta = await entrarComo({ assinatura: 'ativa' })
    const propria = await criarContaDeTeste(d1)
    // Convidado na outra conta com outro id de linha (como o convite de verdade) e removido.
    const convite = await repositorioDeUsuariosDaConta(d1, outraConta).convidar(
      { email: 'removido@teste.invalid', papel: 'responsavel', conviteHash: crypto.randomUUID() },
      1,
    )
    await daConta(d1, outraConta).atualizar(
      usuariosDaConta,
      { usuarioId: propria, estado: 'removido', removidoEm: 2 },
      eq(usuariosDaConta.id, convite!.id),
    )
    simulado.usuario = propria
    expect(await exigirConta()).toMatchObject({ contaId: propria, papel: 'gestor' })
  })

  it('o login novo, sem conta nenhuma, ganha a conta própria como gestor', async () => {
    const d1 = bancoDeTeste()
    const outraConta = await criarContaDeTeste(d1)
    // Um login que existe no Better Auth e não está em conta nenhuma.
    const { id, login } = await criarResponsavelComLoginDeTeste(d1, outraConta, 'novo')
    await daConta(d1, outraConta).apagar(usuariosDaConta, eq(usuariosDaConta.id, id))
    simulado.usuario = login

    expect(await exigirConta()).toMatchObject({
      contaId: login,
      usuarioId: gestorPrincipalDa(idConta(login)),
      papel: 'gestor',
    })
    expect(await repositorioDeUsuariosDaConta(d1, idConta(login)).listar()).toMatchObject([
      { id: login, usuarioId: login, papel: 'gestor', estado: 'ativo' },
    ])
  })

  it('o responsável de uma conta com exclusão pedida fica como sem login e não a enxerga', async () => {
    const d1 = bancoDeTeste()
    const contaId = await entrarComo({ assinatura: 'ativa' })
    const { login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    await daConta(d1, contaId).atualizar(contas, { exclusaoPedidaEm: Date.now() })
    simulado.usuario = login
    expect(await sessaoAtual()).toBeNull()
    expect(await contaEmExclusao()).toBeNull()
  })
})
