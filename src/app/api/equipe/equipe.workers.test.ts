// Convite de responsável de ponta a ponta (RF3, E1.3), com a sessão de verdade e o banco em memória;
// só o login e o envio do e-mail são simulados (nenhum e-mail sai). Cobre a guarda por papel das
// rotas de `/api/equipe` e o link do convite (`src/app/(auth)/convite/[conta]/[token]/page.tsx`),
// que aceita sem criar conta própria para o convidado.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { EmailParaEnviar } from '@shared/contratos/email'
import { idConta } from '@shared/contratos/conta'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDeUsuariosDaConta } from '@shared/db/repos/conta/usuarios'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelComLoginDeTeste,
} from '@shared/db/testes/isolamento'

const simulado = vi.hoisted(() => ({
  usuario: null as { id: string; email: string } | null,
  enviados: [] as EmailParaEnviar[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (destino: string) => {
    throw new Error(`redirect:${destino}`)
  },
  notFound: () => {
    throw new Error('notFound')
  },
}))
vi.mock('@/lib/ambiente', async () => {
  const { env } = await import('cloudflare:workers')
  return { ambiente: () => env }
})
vi.mock('@shared/email', () => ({
  provedorDeEmailDoAmbiente: () => ({
    enviar: async (email: EmailParaEnviar) => {
      simulado.enviados.push(email)
      return { idNoProvedor: null }
    },
  }),
}))
vi.mock('@/lib/auth', () => ({
  obterAuth: () => ({
    api: {
      getSession: async () =>
        simulado.usuario
          ? {
              user: {
                id: simulado.usuario.id,
                name: 'Pessoa de teste',
                email: simulado.usuario.email,
                emailVerified: true,
                image: null,
              },
            }
          : null,
      revokeSessions: async () => ({ status: true }),
    },
  }),
}))

function pedido(metodo: string, corpo?: unknown): Request {
  return new Request('https://pj-closer.teste/api/equipe', {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
}

const semContexto = {} as never
const comId = (id: string) => ({ params: Promise.resolve({ id }) }) as never

type Modulos = {
  convites: typeof import('./convites/route')
  reenviar: typeof import('./convites/[id]/reenviar/route')
  whatsapp: typeof import('./whatsapp/route')
  pagina: typeof import('@/app/(auth)/convite/[conta]/[token]/page')
  aceitar: typeof import('./convite/aceitar/route')
}
let modulos: Modulos

// Carrega as rotas e a página uma vez, antes dos testes: a primeira carga é a parte lenta do
// arquivo (como em `src/app/api/admin/acesso.workers.test.ts`). A página do convite traz as peças
// de tela (botões, ícones, o cliente do login) e passa dos 10 s do gancho na primeira carga: daí o
// tempo limite próprio.
beforeAll(async () => {
  modulos = {
    convites: await import('./convites/route'),
    reenviar: await import('./convites/[id]/reenviar/route'),
    whatsapp: await import('./whatsapp/route'),
    pagina: await import('@/app/(auth)/convite/[conta]/[token]/page'),
    aceitar: await import('./convite/aceitar/route'),
  }
}, 60_000)

async function abrirOLink(conta: string, token: string): Promise<string> {
  const LinkDoConvite = modulos.pagina.default
  try {
    await LinkDoConvite({ params: Promise.resolve({ conta, token }) })
  } catch (erro) {
    const mensagem = (erro as Error).message
    if (mensagem.startsWith('redirect:')) return mensagem.slice('redirect:'.length)
    throw erro
  }
  // Sem redirecionar: a página mostrou a tela (a confirmação ou um dos erros).
  return 'tela'
}

describe('/api/equipe e o link do convite', () => {
  it('o responsável não convida nem reenvia; grava o próprio WhatsApp', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { id, login } = await criarResponsavelComLoginDeTeste(d1, contaId)
    simulado.usuario = { id: login, email: `${login}@teste.invalid` }
    const { convites, reenviar, whatsapp } = modulos

    expect(
      (await convites.POST(pedido('POST', { email: 'x@exemplo.invalid' }), semContexto)).status,
    ).toBe(403)
    expect((await reenviar.POST(pedido('POST'), comId('qualquer'))).status).toBe(403)

    const ruim = await whatsapp.PUT(pedido('PUT', { whatsapp: '123' }), semContexto)
    expect(ruim.status).toBe(422)
    const bom = await whatsapp.PUT(pedido('PUT', { whatsapp: '(11) 90000-0000' }), semContexto)
    expect(await bom.json()).toEqual({ whatsapp: '5511900000000' })
    expect((await repositorioDeUsuariosDaConta(d1, contaId).obter(id))?.whatsapp).toBe(
      '5511900000000',
    )
  })

  it('o gestor convida; o convidado entra pelo link e vira responsável sem conta própria', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    simulado.usuario = { id: contaId, email: `${contaId}@teste.invalid` }
    simulado.enviados = []
    const { convites } = modulos

    const incompleto = await convites.POST(pedido('POST', { email: 'joao@' }), semContexto)
    expect(incompleto.status).toBe(422)
    const convidado = 'convidado@exemplo.invalid'
    const criado = await convites.POST(pedido('POST', { email: convidado }), semContexto)
    expect(criado.status).toBe(200)
    expect(await criado.json()).toMatchObject({ emailEnviado: true })
    const repetido = await convites.POST(pedido('POST', { email: convidado }), semContexto)
    expect(repetido.status).toBe(409)

    const [, conta, token] = /\/convite\/([^/\s]+)\/([A-Za-z0-9_-]{43})/.exec(
      simulado.enviados[0].texto,
    )!

    // Sem login: vai ao /entrar e volta ao link depois do Google.
    simulado.usuario = null
    const semLogin = await abrirOLink(conta, token)
    expect(semLogin).toBe(`/entrar?destino=${encodeURIComponent(`/convite/${conta}/${token}`)}`)

    // Com o login do e-mail convidado (um login do Google novo, sem conta).
    const outra = await criarContaDeTeste(d1, 'outra')
    const novo = await criarResponsavelComLoginDeTeste(d1, outra, 'novo')
    await repositorioDeUsuariosDaConta(d1, outra).remover(novo.id, 1)
    simulado.usuario = { id: novo.login, email: convidado }
    // Abrir o link só mostra a confirmação: nada é aceito no GET.
    expect(await abrirOLink(conta, token)).toBe('tela')
    expect(await repositorioDeUsuariosDaConta(d1, contaId).doLogin(novo.login)).toBeNull()

    const aceito = await modulos.aceitar.POST(
      new Request('https://pj-closer.teste/api/equipe/convite/aceitar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ conta: decodeURIComponent(conta), token }),
      }),
    )
    expect(await aceito.json()).toEqual({ resultado: 'aceito', papel: 'responsavel' })
    // Já aceito, o link leva o responsável aos passos.
    expect(await abrirOLink(conta, token)).toBe('/convite/boas-vindas')
    expect(await repositorioDeUsuariosDaConta(d1, contaId).doLogin(novo.login)).toMatchObject({
      papel: 'responsavel',
      estado: 'ativo',
    })
    expect(await repositorioDeContas(d1, idConta(novo.login)).obter()).toBeNull()
  })

  it('o botão "Aceitar convite" aceita por POST, só da mesma origem e com login', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    simulado.usuario = { id: contaId, email: `${contaId}@teste.invalid` }
    simulado.enviados = []
    const convidado = 'botao@exemplo.invalid'
    await modulos.convites.POST(pedido('POST', { email: convidado }), semContexto)
    const [, conta, token] = /\/convite\/([^/\s]+)\/([A-Za-z0-9_-]{43})/.exec(
      simulado.enviados[0].texto,
    )!
    const corpo = { conta: decodeURIComponent(conta), token }
    const aceitar = (cabecalhos: Record<string, string> = {}) =>
      modulos.aceitar.POST(
        new Request('https://pj-closer.teste/api/equipe/convite/aceitar', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...cabecalhos },
          body: JSON.stringify(corpo),
        }),
      )

    simulado.usuario = null
    expect((await aceitar()).status).toBe(401)

    const outra = await criarContaDeTeste(d1, 'outra')
    const novo = await criarResponsavelComLoginDeTeste(d1, outra, 'botao')
    await repositorioDeUsuariosDaConta(d1, outra).remover(novo.id, 1)
    simulado.usuario = { id: novo.login, email: convidado }

    // De outra origem (CSRF): recusado, e o convite continua pendente.
    expect((await aceitar({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(await repositorioDeUsuariosDaConta(d1, contaId).doLogin(novo.login)).toBeNull()

    const aceito = await aceitar({ 'sec-fetch-site': 'same-origin' })
    expect(aceito.status).toBe(200)
    expect(await aceito.json()).toEqual({ resultado: 'aceito', papel: 'responsavel' })
    expect(await repositorioDeUsuariosDaConta(d1, contaId).doLogin(novo.login)).toMatchObject({
      estado: 'ativo',
    })

    const trocado = await modulos.aceitar.POST(
      new Request('https://pj-closer.teste/api/equipe/convite/aceitar', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conta: outra, token }),
      }),
    )
    expect(trocado.status).toBe(409)
    expect(await trocado.json()).toMatchObject({ resultado: 'invalido' })
  })

  it('o gestor convidado vai direto ao início depois do aceite', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    simulado.usuario = { id: contaId, email: `${contaId}@teste.invalid` }
    simulado.enviados = []
    const email = 'gestor2@exemplo.invalid'
    const criado = await modulos.convites.POST(
      pedido('POST', { email, papel: 'gestor' }),
      semContexto,
    )
    expect(criado.status).toBe(200)
    const [, conta, token] = /\/convite\/([^/\s]+)\/([A-Za-z0-9_-]{43})/.exec(
      simulado.enviados[0].texto,
    )!

    const outra = await criarContaDeTeste(d1, 'outra')
    const novo = await criarResponsavelComLoginDeTeste(d1, outra, 'gestor')
    await repositorioDeUsuariosDaConta(d1, outra).remover(novo.id, 1)
    simulado.usuario = { id: novo.login, email }
    const aceito = await modulos.aceitar.POST(
      new Request('https://pj-closer.teste/api/equipe/convite/aceitar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ conta: decodeURIComponent(conta), token }),
      }),
    )
    expect(await aceito.json()).toEqual({ resultado: 'aceito', papel: 'gestor' })
    expect(await abrirOLink(conta, token)).toBe('/inicio')
  })

  it('o responsável ativo em outra conta recebe 409, com a frase para a tela', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const outra = await criarContaDeTeste(d1, 'outra')
    const ativo = await criarResponsavelComLoginDeTeste(d1, outra, 'ativo')
    const email = `${ativo.login}@teste.invalid`
    simulado.usuario = { id: contaId, email: `${contaId}@teste.invalid` }
    simulado.enviados = []
    await modulos.convites.POST(pedido('POST', { email }), semContexto)
    const [, conta, token] = /\/convite\/([^/\s]+)\/([A-Za-z0-9_-]{43})/.exec(
      simulado.enviados[0].texto,
    )!

    simulado.usuario = { id: ativo.login, email }
    const resposta = await modulos.aceitar.POST(
      new Request('https://pj-closer.teste/api/equipe/convite/aceitar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ conta: decodeURIComponent(conta), token }),
      }),
    )
    expect(resposta.status).toBe(409)
    const corpo = (await resposta.json()) as { resultado: string; erro: string }
    expect(corpo.resultado).toBe('login_em_outra_conta')
    expect(corpo.erro.length).toBeGreaterThan(0)
    expect(await repositorioDeUsuariosDaConta(d1, contaId).doLogin(ativo.login)).toBeNull()
  })

  it('no limite do dia a rota de convite responde 429', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    simulado.usuario = { id: contaId, email: `${contaId}@teste.invalid` }
    for (let i = 0; i < 20; i++) {
      const resposta = await modulos.convites.POST(
        pedido('POST', { email: `rota-${i}@exemplo.invalid` }),
        semContexto,
      )
      expect(resposta.status).toBe(200)
    }
    const recusado = await modulos.convites.POST(
      pedido('POST', { email: 'rota-21@exemplo.invalid' }),
      semContexto,
    )
    expect(recusado.status).toBe(429)
    expect(await recusado.json()).toMatchObject({ codigo: 'limite_do_dia' })
  })
})
