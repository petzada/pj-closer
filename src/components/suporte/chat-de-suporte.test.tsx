import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversaNoChat } from '@/app/api/suporte/servico'

vi.mock('next/navigation', () => ({ usePathname: () => '/numero' }))

import { ChatDeSuporte } from './chat-de-suporte'

/** O chat não tem botão próprio: quem abre é um link para `#suporte` (a tela Suporte, um erro). */
function Tela() {
  return (
    <>
      <a href="#suporte">Abrir o chat</a>
      <ChatDeSuporte />
    </>
  )
}
const abrir = (usuario: ReturnType<typeof userEvent.setup>) =>
  usuario.click(screen.getByRole('link', { name: 'Abrir o chat' }))

const ABERTA: ConversaNoChat = {
  id: 'c1',
  estado: 'com_atendente',
  motivoDoFim: null,
  pedeAvaliacao: false,
  avaliada: false,
  respondendo: false,
  fundadorNoComando: false,
  caso: null,
  pessoaCuidando: false,
  linkDoWhatsapp: null,
  noHorarioComercial: true,
  mensagens: [
    { id: 'm1', autor: 'cliente', texto: 'Como conecto?', criadoEm: 1 },
    {
      id: 'm2',
      autor: 'atendente',
      texto: 'Vá em [Número](/numero) e leia o **QR code**.',
      criadoEm: 2,
    },
  ],
}

let api: ReturnType<typeof vi.fn>

function responder(porCaminho: Record<string, unknown>) {
  api = vi.fn(async (caminho: string) => Response.json(porCaminho[caminho] ?? { conversa: null }))
  vi.stubGlobal('fetch', api)
}

beforeEach(() => responder({}))
afterEach(() => {
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('chat de suporte', () => {
  it('abre por um link para #suporte, envia a mensagem com a tela atual e mostra a resposta formatada', async () => {
    const usuario = userEvent.setup()
    responder({ '/api/suporte/mensagens': { conversa: ABERTA } })
    render(<Tela />)

    await abrir(usuario)
    // Ao abrir em tela inteira, o foco entra no diálogo sem abrir o teclado.
    expect(screen.getByRole('dialog', { name: 'Suporte do PJ Closer' })).toHaveFocus()
    await usuario.type(
      screen.getByRole('textbox', { name: 'Mensagem para o suporte' }),
      'Como conecto?',
    )
    await usuario.click(screen.getByRole('button', { name: 'Enviar' }))

    const envio = api.mock.calls.find(([caminho]) => caminho === '/api/suporte/mensagens')
    expect(JSON.parse(String(envio?.[1]?.body))).toEqual({
      texto: 'Como conecto?',
      pagina: '/numero',
    })
    expect(await screen.findByRole('link', { name: 'Número' })).toHaveAttribute('href', '/numero')
    expect(screen.getByText('QR code').tagName).toBe('STRONG')
  })

  it('não tem botão flutuante: fechado, não desenha nada', () => {
    const { container } = render(<ChatDeSuporte />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('button', { name: 'Abrir o suporte' })).not.toBeInTheDocument()
  })

  it('"Falar com uma pessoa" pede confirmação, encerra e mostra a avaliação com o WhatsApp', async () => {
    const usuario = userEvent.setup()
    const encerrada: ConversaNoChat = {
      ...ABERTA,
      estado: 'encerrada',
      motivoDoFim: 'pediu_humano',
      pedeAvaliacao: true,
      linkDoWhatsapp: 'https://wa.me/5511999990000?text=Oi',
    }
    responder({
      '/api/suporte': { conversa: ABERTA },
      '/api/suporte/encerrar': { conversa: encerrada },
    })
    render(<Tela />)
    await abrir(usuario)
    await usuario.click(await screen.findByRole('button', { name: /Falar com uma pessoa/ }))
    // Nada é encerrado antes da confirmação.
    expect(api.mock.calls.some(([caminho]) => caminho === '/api/suporte/encerrar')).toBe(false)
    await usuario.click(screen.getByRole('button', { name: 'Encerrar e ir para o WhatsApp' }))

    expect(await screen.findByText('Como foi o suporte?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Falar no WhatsApp' })).toHaveAttribute(
      'href',
      'https://wa.me/5511999990000?text=Oi',
    )
    await usuario.click(screen.getByRole('radio', { name: '4 de 5' }))
    await usuario.click(screen.getByRole('button', { name: 'Enviar avaliação' }))
    await waitFor(() =>
      expect(api.mock.calls.some(([caminho]) => caminho === '/api/suporte/avaliacao')).toBe(true),
    )
    const avaliacao = api.mock.calls.find(([caminho]) => caminho === '/api/suporte/avaliacao')
    expect(JSON.parse(String(avaliacao?.[1]?.body))).toMatchObject({ conversaId: 'c1', nota: 4 })
    expect(await screen.findByText('Obrigado pela avaliação!')).toBeInTheDocument()
  })

  it('com uma pessoa cuidando: promete 4 horas úteis, mostra o WhatsApp sem encerrar e avisa ao encerrar', async () => {
    const usuario = userEvent.setup()
    const comPessoa: ConversaNoChat = {
      ...ABERTA,
      estado: 'com_fundador',
      caso: 'G-AB12',
      pessoaCuidando: true,
      linkDoWhatsapp: 'https://wa.me/5511999990000?text=caso',
    }
    responder({ '/api/suporte': { conversa: comPessoa } })
    render(<Tela />)
    await abrir(usuario)

    expect(await screen.findByText('Uma pessoa cuida do seu caso (G-AB12)')).toBeInTheDocument()
    expect(screen.getByText('Uma pessoa responde em até 4 horas úteis.')).toBeInTheDocument()
    expect(screen.queryByText(/responde na hora|foi avisado|Chamamos o Marcio/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Falar com uma pessoa/ })).not.toBeInTheDocument()
    // O WhatsApp abre em nova aba, com o resumo, e o chat continua aberto.
    const whatsapp = screen.getByRole('link', { name: 'Falar no WhatsApp' })
    expect(whatsapp).toHaveAttribute('href', 'https://wa.me/5511999990000?text=caso')
    expect(whatsapp).toHaveAttribute('target', '_blank')

    await usuario.click(screen.getByRole('button', { name: 'Encerrar o chat' }))
    expect(screen.getByText(/a resposta dela não chega aqui/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continuar aqui' })).toHaveFocus()
    await usuario.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveFocus()
    expect(api.mock.calls.some(([caminho]) => caminho === '/api/suporte/encerrar')).toBe(false)
  })

  it('sem conexão ao enviar: recado em português e o texto continua no campo', async () => {
    const usuario = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (caminho: string) => {
        if (caminho === '/api/suporte/mensagens') throw new TypeError('Failed to fetch')
        return Response.json({ conversa: null })
      }),
    )
    render(<Tela />)
    await abrir(usuario)
    const campo = screen.getByRole('textbox', { name: 'Mensagem para o suporte' })
    await usuario.type(campo, 'Oi')
    await usuario.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sem conexão. Confira a internet e tente de novo.',
    )
    expect(campo).toHaveValue('Oi')
  })

  it('mensagem do Marcio pelo painel: "Marcio:" antes do texto, selo acima e sem "escrevendo"', async () => {
    const usuario = userEvent.setup()
    responder({
      '/api/suporte': {
        conversa: {
          ...ABERTA,
          fundadorNoComando: true,
          pessoaCuidando: true,
          noHorarioComercial: false,
          mensagens: [
            ...ABERTA.mensagens,
            { id: 'm3', autor: 'fundador', texto: 'Já liberei seu acesso.', criadoEm: 3 },
            { id: 'm4', autor: 'cliente', texto: 'Obrigado!', criadoEm: 4 },
          ],
        },
      },
    })
    render(<Tela />)
    await abrir(usuario)

    expect(await screen.findByText('Marcio · equipe PJ Closer')).toBeInTheDocument()
    const balao = screen
      .getByText('Já liberei seu acesso.', { exact: false })
      .closest('[data-autor]')
    expect(balao).toHaveAttribute('data-autor', 'fundador')
    expect(balao?.textContent).toBe('Marcio: Já liberei seu acesso.')
    expect(within(balao as HTMLElement).getByText('Marcio:').tagName).toBe('STRONG')
    // Cor diferente da do PJ Closer.
    const doPjCloser = screen.getByText(/Vá em/).closest('[data-autor]')
    expect(balao?.className).not.toBe(doPjCloser?.className)
    // O Marcio está no comando: o PJ Closer não vai responder, então nada de "escrevendo" nem de
    // "responde na hora"; fora do horário comercial, a promessa é o próximo dia útil.
    expect(screen.queryByText('A assistente está escrevendo')).not.toBeInTheDocument()
    expect(screen.queryByText('O PJ Closer responde na hora.')).not.toBeInTheDocument()
    expect(screen.getByText('Uma pessoa responde no próximo dia útil.')).toBeInTheDocument()
  })

  it('leva às dúvidas comuns e fecha ao tocar no link; Esc fecha e devolve o foco a quem abriu', async () => {
    const usuario = userEvent.setup()
    render(<Tela />)
    await abrir(usuario)

    const painel = screen.getByRole('dialog', { name: 'Suporte do PJ Closer' })
    const link = within(painel).getByRole('link', { name: 'Ver as dúvidas comuns' })
    expect(link).toHaveAttribute('href', '/ajuda')

    // O chat cobre a tela inteira no celular: fecha para a tela Suporte aparecer.
    link.addEventListener('click', (evento) => evento.preventDefault())
    await usuario.click(link)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await abrir(usuario)
    await usuario.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir o chat' })).toHaveFocus()
  })
})
