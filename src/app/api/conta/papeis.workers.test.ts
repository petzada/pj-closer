// Guarda por papel nas rotas de `/api/conta` (RF2, E1.2), com a sessão de verdade e o banco em
// memória; só o login é simulado. A configuração da conta é do gestor: o responsável recebe 403 em
// todas, e só o gestor que criou a conta a exclui.
import { describe, expect, it, vi } from 'vitest'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import {
  aceitarConviteNaConta,
  repositorioDeUsuariosDaConta,
} from '@shared/db/repos/conta/usuarios'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelComLoginDeTeste,
} from '@shared/db/testes/isolamento'

const simulado = vi.hoisted(() => ({ usuario: null as string | null }))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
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
      revokeSessions: async () => ({ status: true }),
    },
  }),
}))

type Rota = (requisicao: Request, contexto: never) => Promise<Response>

async function rotasDaConta(): Promise<Record<string, [string, Rota]>> {
  const contexto = { params: Promise.resolve({ id: 'qualquer' }) }
  const comParams = (rota: (r: Request, c: typeof contexto) => Promise<Response>): Rota =>
    ((r: Request) => rota(r, contexto)) as Rota
  return {
    'cnpj GET': ['GET', (await import('./cnpj/route')).GET as Rota],
    'cnpj PUT': ['PUT', (await import('./cnpj/route')).PUT as Rota],
    'comemoracao POST': ['POST', (await import('./comemoracao/route')).POST as Rota],
    'contato PUT': ['PUT', (await import('./contato/route')).PUT as Rota],
    'ensino GET': ['GET', (await import('./ensino/route')).GET as Rota],
    'ensino PUT': ['PUT', (await import('./ensino/route')).PUT as Rota],
    'estilos PUT': ['PUT', (await import('./estilos/route')).PUT as Rota],
    'excluir GET': ['GET', (await import('./excluir/route')).GET as Rota],
    'excluir POST': ['POST', (await import('./excluir/route')).POST as Rota],
    'medidor GET': ['GET', (await import('./medidor/route')).GET as Rota],
    'nao-soube-responder GET': ['GET', (await import('./nao-soube-responder/route')).GET as Rota],
    'nao-soube-responder dispensar': [
      'POST',
      comParams((await import('./nao-soube-responder/[id]/dispensar/route')).POST),
    ],
    'nao-soube-responder ensinar': [
      'POST',
      comParams((await import('./nao-soube-responder/[id]/ensinar/route')).POST),
    ],
    'oferta PUT': ['PUT', (await import('./oferta/route')).PUT as Rota],
    'oferta/redigir POST': ['POST', (await import('./oferta/redigir/route')).POST as Rota],
  }
}

function pedido(metodo: string): Request {
  return new Request('https://pj-closer.teste/api/conta', {
    method: metodo,
    body: metodo === 'GET' ? undefined : '{}',
  })
}

describe('guarda por papel em /api/conta', () => {
  it('o responsável recebe 403 em todas as rotas e a conta não muda', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    simulado.usuario = login
    const antes = await repositorioDeContas(d1, contaId).obter()

    for (const [nome, [metodo, rota]] of Object.entries(await rotasDaConta())) {
      const resposta = await rota(pedido(metodo), {} as never)
      expect(resposta.status, nome).toBe(403)
      expect(await resposta.json(), nome).toEqual({ erro: 'Só o gestor da conta pode fazer isso.' })
    }
    // `ultimoAcessoEm` ainda conta o acesso do responsável: `registrarAcesso` só do gestor é a #105.
    expect({ ...(await repositorioDeContas(d1, contaId).obter()), ultimoAcessoEm: null }).toEqual({
      ...antes,
      ultimoAcessoEm: null,
    })
  })

  it('um gestor convidado não exclui a conta de quem o convidou', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    // Um login do Google sem conta própria, convidado como gestor e aceito.
    const outra = await criarContaDeTeste(d1, 'outra')
    const { id: provisorio, login } = await criarResponsavelComLoginDeTeste(d1, outra)
    await repositorioDeUsuariosDaConta(d1, outra).remover(provisorio, 1)
    const email = 'gestor2@exemplo.invalid'
    await repositorioDeUsuariosDaConta(d1, contaId).convidar(
      { email, papel: 'gestor', conviteHash: 'g2' },
      1,
    )
    const aceite = await aceitarConviteNaConta(
      d1,
      contaId,
      { conviteHash: 'g2', login, emailDoLogin: email, vencido: () => false },
      2,
    )
    expect(aceite).toBe('aceito')
    simulado.usuario = login

    const { POST } = await import('./excluir/route')
    const resposta = await POST(
      new Request('https://pj-closer.teste/api/conta/excluir', {
        method: 'POST',
        body: JSON.stringify({ confirmacao: 'EXCLUIR' }),
      }),
      {} as never,
    )
    expect(resposta.status).toBe(403)
    expect(await repositorioDeContas(d1, contaId).obter()).toMatchObject({ exclusaoPedidaEm: null })
  })
})
