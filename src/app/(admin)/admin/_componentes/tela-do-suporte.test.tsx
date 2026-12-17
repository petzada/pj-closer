import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ConversaNoPainel, DetalheDaConversaNoPainel } from '@shared/contratos/suporte'

const som = vi.hoisted(() => ({ tocar: vi.fn() }))
vi.mock('./som-de-aviso', () => ({ tocarSomDeAviso: som.tocar }))

import { ATUALIZAR_CHAT_MS, ATUALIZAR_LISTA_MS, porEspera, TelaDoSuporte } from './tela-do-suporte'

const AGORA = Date.UTC(2026, 10, 25, 15, 0)

function item(id: string, mudancas: Partial<ConversaNoPainel> = {}): ConversaNoPainel {
  return {
    id,
    contaId: `conta-${id}`,
    nomeDoCliente: `Cliente ${id}`,
    situacao: 'com_bot',
    pagina: '/numero',
    caso: null,
    criadoEm: AGORA - 60_000,
    ultimaMensagemEm: AGORA - 30_000,
    ultimaDoClienteEm: AGORA - 30_000,
    encerradaEm: null,
    nota: null,
    resolvido: null,
    naoLida: false,
    ...mudancas,
  }
}

function detalhe(base: ConversaNoPainel, mudancas: Partial<DetalheDaConversaNoPainel> = {}) {
  return {
    ...base,
    naoLida: false,
    emailDoCliente: 'cliente@teste.invalid',
    estado: 'com_atendente',
    motivoDoFim: null,
    motivoDoCaso: null,
    perguntaDoCaso: null,
    comentario: null,
    mensagens: [
      { id: 'm1', autor: 'cliente', texto: 'Meu número caiu', criadoEm: AGORA - 30_000 },
      { id: 'm2', autor: 'atendente', texto: 'Vou ver isso.', criadoEm: AGORA - 20_000 },
    ],
    ...mudancas,
  } satisfies DetalheDaConversaNoPainel
}

const ESPERANDO = item('a', {
  situacao: 'esperando_voce',
  caso: 'G-ABC123',
  naoLida: true,
})
const COM_BOT = item('b', { naoLida: true })
const ENCERRADA = item('c', {
  situacao: 'encerrada',
  encerradaEm: AGORA,
  nota: 4,
  resolvido: true,
})
const INICIAL = { itens: [ESPERANDO, COM_BOT, ENCERRADA], naoLidas: 2 }

let api: ReturnType<typeof vi.fn>
let respostas: Record<string, unknown>
let falhas: Set<string>

beforeEach(() => {
  som.tocar.mockClear()
  respostas = { '/api/admin/suporte': INICIAL }
  falhas = new Set()
  api = vi.fn(async (caminho: string) =>
    falhas.has(caminho)
      ? Response.json({ erro: 'O provedor não respondeu.' }, { status: 502 })
      : Response.json(respostas[caminho] ?? {}),
  )
  vi.stubGlobal('fetch', api)
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const lista = () => screen.getByRole('list', { name: 'Conversas do suporte' })
const nomes = () =>
  within(lista())
    .getAllByRole('listitem')
    .map((l) => l.querySelector('[data-nome]')?.textContent)

async function abrirConversa(usuario: ReturnType<typeof userEvent.setup>, id: string) {
  await usuario.click(within(lista()).getByRole('button', { name: new RegExp(`^Cliente ${id}`) }))
  return screen.findByRole('region', { name: `Conversa com Cliente ${id}` })
}

describe('painel de suporte', () => {
  it('abre em "Esperando você"; os filtros presos ao título contam e trocam a lista', async () => {
    const usuario = userEvent.setup()
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    expect(nomes()).toEqual(['Cliente a'])
    expect(within(lista()).getByText('Caso G-ABC123')).toBeInTheDocument()
    expect(within(lista()).getByText('Não lida')).toBeInTheDocument()
    expect(document.title).toBe('(2) Suporte · PJ Closer')

    await usuario.click(screen.getByRole('button', { name: 'Com a assistente · 1' }))
    expect(nomes()).toEqual(['Cliente b'])
    expect(within(lista()).getByText('Abriu em /numero')).toBeInTheDocument()

    await usuario.click(screen.getByRole('button', { name: 'Encerradas' }))
    expect(within(lista()).getByText('Avaliação 4/5, resolveu')).toBeInTheDocument()
  })

  it('quem espera há mais tempo vem primeiro, com o tempo de espera', () => {
    const recente = item('r', { situacao: 'esperando_voce', ultimaDoClienteEm: AGORA - 5 * 60_000 })
    const antiga = item('v', {
      situacao: 'esperando_voce',
      ultimaDoClienteEm: AGORA - 3 * 3_600_000,
    })
    // O servidor manda da mensagem mais recente para a mais antiga.
    const itens = [recente, antiga, COM_BOT, ENCERRADA]
    expect(porEspera(itens).map((c) => c.id)).toEqual(['v', 'r', 'b', 'c'])

    render(<TelaDoSuporte inicial={{ itens, naoLidas: 1 }} agora={AGORA} />)
    expect(nomes()).toEqual(['Cliente v', 'Cliente r'])
    expect(within(lista()).getByText('há 3 h')).toBeInTheDocument()
    expect(within(lista()).getByText('há 5 min')).toBeInTheDocument()
  })

  it('ninguém esperando: a tela inteira vira o recado, com quantas a assistente cuida', () => {
    render(<TelaDoSuporte inicial={{ itens: [COM_BOT, ENCERRADA], naoLidas: 1 }} agora={AGORA} />)
    expect(screen.getByRole('heading', { name: 'Ninguém esperando você' })).toBeInTheDocument()
    expect(screen.getByText(/A assistente está cuidando de 1 conversa\./)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Conversas do suporte' })).not.toBeInTheDocument()
  })

  it('a cada 30 s relê a lista; mensagem nova de cliente toca o som e muda o título', async () => {
    vi.useFakeTimers()
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    // A primeira carga não toca o som.
    expect(som.tocar).not.toHaveBeenCalled()

    // Sem novidade: relê e não toca.
    await act(() => vi.advanceTimersByTimeAsync(ATUALIZAR_LISTA_MS))
    expect(api).toHaveBeenCalledWith(
      '/api/admin/suporte',
      expect.objectContaining({ cache: 'no-store' }),
    )
    expect(som.tocar).not.toHaveBeenCalled()

    // Chat novo e mensagem nova numa conversa que já existia.
    respostas['/api/admin/suporte'] = {
      itens: [
        ESPERANDO,
        item('nova', {
          situacao: 'esperando_voce',
          naoLida: true,
          ultimaDoClienteEm: AGORA + 1000,
        }),
        { ...COM_BOT, ultimaDoClienteEm: AGORA + 2000 },
        ENCERRADA,
      ],
      naoLidas: 3,
    }
    await act(() => vi.advanceTimersByTimeAsync(ATUALIZAR_LISTA_MS))
    expect(som.tocar).toHaveBeenCalledTimes(1)
    expect(document.title).toBe('(3) Suporte · PJ Closer')
    expect(screen.getByText('Cliente nova')).toBeInTheDocument()

    // Com a aba oculta, não relê.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    const pedidos = api.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(ATUALIZAR_LISTA_MS * 2))
    expect(api.mock.calls.length).toBe(pedidos)
  })

  it('abrir uma conversa mostra o chat inteiro, marca como lida e relê a cada 10 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    respostas['/api/admin/suporte/a/abrir'] = {
      conversa: detalhe(ESPERANDO, {
        estado: 'com_fundador',
        motivoDoCaso: 'dinheiro',
        perguntaDoCaso: 'Cliente pede reembolso.',
      }),
    }
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    const chat = await abrirConversa(usuario, 'a')

    expect(chat).toHaveAttribute('data-tela-cheia')
    expect(within(chat).getByText('Meu número caiu')).toBeInTheDocument()
    expect(within(chat).getByText('Vou ver isso.')).toBeInTheDocument()
    expect(within(chat).getByText(/^Assistente ·/)).toBeInTheDocument()
    expect(within(chat).getByText(/Cliente pede reembolso/)).toBeInTheDocument()
    const abertura = api.mock.calls.find(([caminho]) => caminho === '/api/admin/suporte/a/abrir')
    expect(JSON.parse(String(abertura?.[1]?.body))).toEqual({ marcarLida: true })
    // A linha deixou de ser não lida e o título acompanha.
    await waitFor(() => expect(document.title).toBe('(1) Suporte · PJ Closer'))

    const antes = api.mock.calls.filter(([c]) => c === '/api/admin/suporte/a/abrir').length
    await act(() => vi.advanceTimersByTimeAsync(ATUALIZAR_CHAT_MS))
    expect(api.mock.calls.filter(([c]) => c === '/api/admin/suporte/a/abrir').length).toBe(
      antes + 1,
    )
  })

  it('mandar mensagem: o fundador fica no comando e aparece "Devolver à assistente"', async () => {
    const usuario = userEvent.setup()
    respostas['/api/admin/suporte/b/abrir'] = { conversa: detalhe(COM_BOT) }
    respostas['/api/admin/suporte/b/mensagens'] = {
      conversa: detalhe(COM_BOT, {
        situacao: 'voce_no_comando',
        mensagens: [
          ...detalhe(COM_BOT).mensagens,
          { id: 'm3', autor: 'fundador', texto: 'Oi, aqui é o Marcio.', criadoEm: AGORA },
        ],
      }),
    }
    respostas['/api/admin/suporte/b/devolver'] = { conversa: detalhe(COM_BOT) }
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    await usuario.click(screen.getByRole('button', { name: 'Com a assistente · 1' }))
    const chat = await abrirConversa(usuario, 'b')

    await usuario.type(
      within(chat).getByRole('textbox', { name: 'Mensagem para o cliente' }),
      'Oi, aqui é o Marcio.',
    )
    await usuario.click(within(chat).getByRole('button', { name: 'Enviar' }))
    const envio = api.mock.calls.find(([caminho]) => caminho === '/api/admin/suporte/b/mensagens')
    expect(JSON.parse(String(envio?.[1]?.body))).toEqual({ texto: 'Oi, aqui é o Marcio.' })
    expect(await within(chat).findByText('Oi, aqui é o Marcio.')).toBeInTheDocument()
    expect(within(chat).getByText('Você no comando')).toBeInTheDocument()

    await usuario.click(within(chat).getByRole('button', { name: 'Devolver à assistente' }))
    await waitFor(() =>
      expect(api.mock.calls.some(([caminho]) => caminho === '/api/admin/suporte/b/devolver')).toBe(
        true,
      ),
    )
    expect(await within(chat).findByText('Com a assistente')).toBeInTheDocument()
  })

  it('a mensagem que não saiu fica na conversa e "Tentar de novo" manda o mesmo texto', async () => {
    const usuario = userEvent.setup()
    respostas['/api/admin/suporte/a/abrir'] = { conversa: detalhe(ESPERANDO) }
    falhas.add('/api/admin/suporte/a/mensagens')
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    const chat = await abrirConversa(usuario, 'a')

    const campo = within(chat).getByRole('textbox', { name: 'Mensagem para o cliente' })
    await usuario.type(campo, 'Abra a tela Número.')
    await usuario.click(within(chat).getByRole('button', { name: 'Enviar' }))
    expect(await within(chat).findByText('Abra a tela Número.')).toBeInTheDocument()
    expect(within(chat).getByText(/Não enviada/)).toBeInTheDocument()
    expect(campo).toHaveValue('')

    falhas.clear()
    respostas['/api/admin/suporte/a/mensagens'] = {
      conversa: detalhe(ESPERANDO, {
        situacao: 'voce_no_comando',
        mensagens: [
          ...detalhe(ESPERANDO).mensagens,
          { id: 'm3', autor: 'fundador', texto: 'Abra a tela Número.', criadoEm: AGORA },
        ],
      }),
    }
    await usuario.click(within(chat).getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(within(chat).queryByText(/Não enviada/)).not.toBeInTheDocument())
    const envios = api.mock.calls.filter(([c]) => c === '/api/admin/suporte/a/mensagens')
    expect(envios).toHaveLength(2)
    expect(JSON.parse(String(envios[1]?.[1]?.body))).toEqual({ texto: 'Abra a tela Número.' })
  })

  it('"Marcar como não lida" volta a não lida e a releitura deixa de marcar', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    respostas['/api/admin/suporte/a/abrir'] = { conversa: detalhe(ESPERANDO) }
    respostas['/api/admin/suporte/a/leitura'] = {
      conversa: detalhe(ESPERANDO, { naoLida: true }),
    }
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    const chat = await abrirConversa(usuario, 'a')
    await usuario.click(within(chat).getByRole('button', { name: 'Marcar como não lida' }))
    const leitura = api.mock.calls.find(([caminho]) => caminho === '/api/admin/suporte/a/leitura')
    expect(JSON.parse(String(leitura?.[1]?.body))).toEqual({ lida: false })

    await act(() => vi.advanceTimersByTimeAsync(ATUALIZAR_CHAT_MS))
    const releitura = api.mock.calls.filter(([c]) => c === '/api/admin/suporte/a/abrir').at(-1)
    expect(JSON.parse(String(releitura?.[1]?.body))).toEqual({ marcarLida: false })
  })

  it('conversa encerrada: sem campo de mensagem', async () => {
    const usuario = userEvent.setup()
    respostas['/api/admin/suporte/c/abrir'] = {
      conversa: detalhe(ENCERRADA, { estado: 'encerrada', motivoDoFim: 'cliente' }),
    }
    render(<TelaDoSuporte inicial={INICIAL} agora={AGORA} />)
    await usuario.click(screen.getByRole('button', { name: 'Encerradas' }))
    const chat = await abrirConversa(usuario, 'c')
    expect(within(chat).getByText(/Conversa encerrada: não dá para mandar/)).toBeInTheDocument()
    expect(within(chat).queryByRole('textbox')).not.toBeInTheDocument()
    expect(
      within(chat).queryByRole('button', { name: 'Encerrar conversa' }),
    ).not.toBeInTheDocument()
  })
})
