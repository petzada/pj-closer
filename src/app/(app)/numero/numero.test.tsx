import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SituacaoDoNumero } from '@/app/api/numero/_lib/situacao'
import { PainelDoNumero } from './painel-do-numero'
import { destinoDaRecusa, ErroDoPedido, mensagemDoErro, pedir } from './pedir'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}))

const CONECTADO: SituacaoDoNumero = {
  estado: 'conectado',
  numero: '5511988887777',

  envio: {
    fase: 2,
    limitePorSaude: 40,
    limiteSemRitmo: 40,
    ritmo: 'automatico',
    emRecuperacao: false,
    limiteDeHoje: 40,
    iniciadasHoje: 6,
    pausado: false,
    motivoDaPausa: null,
  },
  janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
}

const pausado = (motivoDaPausa: SituacaoDoNumero['envio']['motivoDaPausa']): SituacaoDoNumero => ({
  ...CONECTADO,
  envio: { ...CONECTADO.envio, pausado: true, motivoDaPausa },
})

function simularApi(resposta: unknown, status = 200) {
  const api = vi.fn(async () => Response.json(resposta, { status }))
  vi.stubGlobal('fetch', api)
  return api
}

afterEach(() => vi.unstubAllGlobals())

describe('tela Número', () => {
  it('conectado: mostra o número, a fase da rampa, o limite de hoje e o horário', () => {
    render(<PainelDoNumero inicial={CONECTADO} />)
    expect(screen.getByText('(11) 98888-7777')).toBeInTheDocument()
    const envios = screen.getByRole('progressbar', { name: 'Envios de hoje' })
    expect(envios).toHaveAttribute('aria-valuenow', '6')
    expect(envios).toHaveAttribute('aria-valuemax', '40')
    expect(screen.getByText('Limite por saúde do número')).toBeInTheDocument()
    expect(screen.getByText(/de segunda a sexta, das 9h às 18h/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pausar os envios' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Trocar de número' })).toBeInTheDocument()
  })

  it('a barra mostra o limite por saúde da conta, sem texto de redução', () => {
    render(
      <PainelDoNumero
        inicial={{
          ...CONECTADO,
          envio: { ...CONECTADO.envio, fase: 1, limiteDeHoje: 40, iniciadasHoje: 0 },
        }}
      />,
    )
    expect(screen.getByRole('progressbar', { name: 'Envios de hoje' })).toHaveAttribute(
      'aria-valuemax',
      '40',
    )
    expect(screen.queryByText(/pausa de proteção/)).not.toBeInTheDocument()
  })

  it('limite reduzido depois de uma pausa de proteção: explica a redução', () => {
    render(
      <PainelDoNumero
        inicial={{
          ...CONECTADO,
          envio: { ...CONECTADO.envio, emRecuperacao: true, limiteDeHoje: 8, iniciadasHoje: 0 },
        }}
      />,
    )
    expect(screen.getByRole('progressbar', { name: 'Envios de hoje' })).toHaveAttribute(
      'aria-valuemax',
      '8',
    )
    expect(screen.getByText(/voltaram de uma pausa de proteção/)).toBeInTheDocument()
  })

  it('pausa manual: explica e oferece retomar; ao retomar, mostra o estado novo', async () => {
    const usuario = userEvent.setup()
    const api = simularApi(CONECTADO)
    render(<PainelDoNumero inicial={pausado('usuario')} />)

    expect(screen.getByText('Você pausou os envios')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pausar os envios' })).not.toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Retomar os envios' }))

    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    const [caminho, opcoes] = api.mock.calls[0] as unknown as [string, RequestInit]
    expect(caminho).toBe('/api/numero/envios')
    expect(JSON.parse(String(opcoes.body))).toEqual({ acao: 'retomar' })
    expect(await screen.findByRole('button', { name: 'Pausar os envios' })).toBeInTheDocument()
  })

  it('pausa de proteção: mostra o motivo e não oferece retomar', () => {
    render(<PainelDoNumero inicial={pausado('recusas')} />)
    expect(screen.getByText('Envios pausados: muitas empresas recusaram')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retomar os envios' })).not.toBeInTheDocument()
  })

  it('número caído: avisa que nada se perdeu e guia a reconexão', () => {
    render(
      <PainelDoNumero
        inicial={{
          ...pausado('conexao_caiu'),
          estado: 'desconectado',
        }}
      />,
    )
    expect(screen.getByText('Seu número caiu')).toBeInTheDocument()
    expect(screen.getByText(/continuam guardadas/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Conectar de novo' })).toBeInTheDocument()
    // O recado da queda já diz que os envios pararam: não repete como pausa.
    expect(screen.queryByText('Envios pausados: o número caiu')).not.toBeInTheDocument()
  })

  it('número banido: só oferece conectar outro', () => {
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'banido' }} />)
    expect(screen.getByText('O WhatsApp bloqueou este número')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Conectar outro número' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Trocar de número' })).not.toBeInTheDocument()
  })

  it('sem número: explica que pode ser o WhatsApp de sempre ou um chip só para o PJ Closer', () => {
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'sem_numero', numero: null }} />)
    expect(screen.getByText(/Pode ser o WhatsApp que você já usa/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Conectar número' })).toBeInTheDocument()
  })

  it('reconexão: prepara a conexão, mostra o QR code e as instruções', async () => {
    const usuario = userEvent.setup()
    const api = vi.fn(async (caminho: string) =>
      caminho === '/api/numero/qr'
        ? Response.json({ estado: 'aguardando_qr', imagem: 'data:image/png;base64,AAAA' })
        : Response.json({ ...CONECTADO, estado: 'aguardando_qr' }),
    )
    vi.stubGlobal('fetch', api)
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)

    await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
    const qr = await screen.findByAltText('QR code para conectar o WhatsApp')
    expect(qr).toHaveAttribute('src', 'data:image/png;base64,AAAA')
    expect(screen.getByText('Como ler o QR code')).toBeInTheDocument()
    expect(screen.getAllByText(/Dispositivos conectados/).length).toBeGreaterThan(0)
    const [caminho, opcoes] = api.mock.calls[0] as unknown as [string, RequestInit]
    expect(caminho).toBe('/api/numero/conexao')
    expect(JSON.parse(String(opcoes.body))).toEqual({ trocar: false })
  })

  it('o QR code se renova a cada 20 s, mesmo com a consulta do estado em andamento', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      let qrs = 0
      const api = vi.fn(async (caminho: string) => {
        if (caminho === '/api/numero/qr') {
          qrs += 1
          return Response.json({
            estado: 'aguardando_qr',
            imagem: `data:image/png;base64,QR${qrs}`,
          })
        }
        // A consulta do estado fica pendurada: no navegador ela saía no mesmo tique do QR e,
        // com uma trava só, o QR nunca era renovado (o cliente lia um código vencido).
        if (caminho === '/api/numero') return new Promise<Response>(() => {})
        return Response.json({ ...CONECTADO, estado: 'aguardando_qr' })
      })
      vi.stubGlobal('fetch', api)
      render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)

      await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
      const qr = await screen.findByAltText('QR code para conectar o WhatsApp')
      expect(qr).toHaveAttribute('src', 'data:image/png;base64,QR1')
      expect(qrs).toBe(1)

      await act(() => vi.advanceTimersByTimeAsync(20_000))
      await waitFor(() =>
        expect(screen.getByAltText('QR code para conectar o WhatsApp')).toHaveAttribute(
          'src',
          'data:image/png;base64,QR2',
        ),
      )
      await act(() => vi.advanceTimersByTimeAsync(20_000))
      await waitFor(() => expect(qrs).toBe(3))
    } finally {
      vi.useRealTimers()
    }
  })

  it('QR ainda em preparo no provedor: espera e busca de novo sem os 20 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      let qrs = 0
      const api = vi.fn(async (caminho: string) => {
        if (caminho === '/api/numero/qr') {
          qrs += 1
          return Response.json({
            estado: 'aguardando_qr',
            imagem: qrs === 1 ? null : 'data:image/png;base64,QR2',
          })
        }
        return Response.json({ ...CONECTADO, estado: 'aguardando_qr' })
      })
      vi.stubGlobal('fetch', api)
      render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)

      await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
      expect(await screen.findByText('Gerando o QR code…')).toBeInTheDocument()
      expect(screen.queryByText('Não conseguimos preparar a conexão')).not.toBeInTheDocument()

      await act(() => vi.advanceTimersByTimeAsync(4_000))
      expect(await screen.findByAltText('QR code para conectar o WhatsApp')).toHaveAttribute(
        'src',
        'data:image/png;base64,QR2',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('no celular abre no código de digitar: pede o número e mostra o código do WhatsApp', async () => {
    const usuario = userEvent.setup()
    // Celular na mão: a tela não tem como ser lida pela câmera do próprio aparelho.
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const pedidos: string[] = []
    const api = vi.fn(async (caminho: string) => {
      pedidos.push(caminho)
      if (caminho.startsWith('/api/numero/qr')) {
        return Response.json({ estado: 'aguardando_qr', imagem: null, codigo: 'ABCD1234' })
      }
      return Response.json({ ...CONECTADO, estado: 'aguardando_qr' })
    })
    vi.stubGlobal('fetch', api)
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)

    await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
    const campo = await screen.findByLabelText('Número do WhatsApp que você vai conectar')
    // Sem o número, nada é pedido ao WhatsApp (pedir o QR começaria o outro jeito de conectar).
    expect(pedidos.some((p) => p.startsWith('/api/numero/qr'))).toBe(false)
    expect(screen.queryByAltText('QR code para conectar o WhatsApp')).not.toBeInTheDocument()

    await usuario.type(campo, '(11) 98888-7777')
    await usuario.click(screen.getByRole('button', { name: 'Gerar código' }))
    expect(await screen.findByText('Código: A B C D - 1 2 3 4')).toBeInTheDocument()
    expect(pedidos).toContain('/api/numero/qr?numero=11988887777')
    expect(screen.getByRole('button', { name: /Copiar código/ })).toBeInTheDocument()

    // "Ler o QR code" volta para o QR code.
    await usuario.click(screen.getByRole('tab', { name: 'Ler o QR code' }))
    await waitFor(() => expect(pedidos.at(-1)).toBe('/api/numero/qr'))
  })

  it('mostra as dicas de quando a leitura não conecta (limite de 4 aparelhos)', async () => {
    const usuario = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (caminho: string) =>
        caminho === '/api/numero/qr'
          ? Response.json({ estado: 'aguardando_qr', imagem: 'data:image/png;base64,AAAA' })
          : Response.json({ ...CONECTADO, estado: 'aguardando_qr' }),
      ),
    )
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)

    await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
    await screen.findByAltText('QR code para conectar o WhatsApp')
    expect(screen.getByText('Leu o código e não conectou?')).toBeInTheDocument()
    expect(screen.getByText('4 aparelhos conectados')).toBeInTheDocument()
    expect(screen.getByText(/no mesmo celular/)).toBeInTheDocument()
  })

  it('aba escondida por mais de 2 min: ao voltar, o QR venceu e a pessoa gera outro', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let escondida = false
    const hidden = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => escondida)
    try {
      const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      let qrs = 0
      vi.stubGlobal(
        'fetch',
        vi.fn(async (caminho: string) => {
          if (caminho === '/api/numero/qr') {
            qrs += 1
            return Response.json({
              estado: 'aguardando_qr',
              imagem: `data:image/png;base64,QR${qrs}`,
            })
          }
          return Response.json({ ...CONECTADO, estado: 'aguardando_qr' })
        }),
      )
      render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)
      await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
      await screen.findByAltText('QR code para conectar o WhatsApp')

      // Foi abrir o WhatsApp: a aba escondida não renova o código.
      escondida = true
      document.dispatchEvent(new Event('visibilitychange'))
      await act(() => vi.advanceTimersByTimeAsync(150_000))
      expect(qrs).toBe(1)

      escondida = false
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(await screen.findByText('Este QR code venceu')).toBeInTheDocument()
      expect(screen.queryByAltText('QR code para conectar o WhatsApp')).not.toBeInTheDocument()

      await usuario.click(screen.getByRole('button', { name: 'Gerar outro QR code' }))
      const qr = await screen.findByAltText('QR code para conectar o WhatsApp')
      expect(qr).toHaveAttribute('src', 'data:image/png;base64,QR2')
    } finally {
      hidden.mockRestore()
      vi.useRealTimers()
    }
  })

  it('sem conexão livre no provedor: mostra o erro e o botão que abre o chat de suporte', async () => {
    const usuario = userEvent.setup()
    simularApi(
      {
        erro: 'Não foi possível conectar o seu número agora. Fale com o suporte pelo chat que a gente resolve para você.',
        contato: true,
      },
      503,
    )
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'desconectado' }} />)

    await usuario.click(screen.getByRole('button', { name: 'Conectar de novo' }))
    expect(await screen.findByText('Não foi possível conectar o seu número')).toBeInTheDocument()
    const contato = screen.getByRole('link', { name: 'Falar com o suporte' })
    expect(contato).toHaveAttribute('href', '#suporte')
    // Sem "tentar de novo": a saída é o suporte.
    expect(screen.queryByRole('button', { name: /tentar de novo/i })).not.toBeInTheDocument()
  })

  it('conectar abre o QR code direto, sem aviso de risco na tela (o risco fica nos Termos)', async () => {
    const usuario = userEvent.setup()
    const api = vi.fn(async () => Response.json({ erro: 'Sem conexão livre.' }, { status: 503 }))
    vi.stubGlobal('fetch', api)
    render(<PainelDoNumero inicial={{ ...CONECTADO, estado: 'sem_numero' }} />)
    await usuario.click(screen.getByRole('button', { name: 'Conectar número' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/numero/conexao', expect.anything()))
    expect(document.body).not.toHaveTextContent(/banid|banimento/i)
  })
})

describe('pedir', () => {
  it('devolve o corpo quando dá certo', async () => {
    simularApi({ ok: 1 })
    expect(await pedir('/api/numero')).toEqual({ ok: 1 })
  })

  it('erro da rota vira ErroDoPedido com a mensagem e os campos', async () => {
    simularApi({ erro: 'Escolha pelo menos um dia.', campos: { janela: 'x' } }, 422)
    const falha = await pedir('/api/onboarding/contato', 'PUT', {}).catch((e) => e)
    expect(falha).toBeInstanceOf(ErroDoPedido)
    expect(falha).toMatchObject({ status: 422, campos: { janela: 'x' } })
    expect(mensagemDoErro(falha)).toBe('Escolha pelo menos um dia.')
  })

  describe('recusa de acesso com destino', () => {
    const assign = vi.fn()
    const original = window.location
    beforeEach(() => {
      assign.mockClear()
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...original, assign },
      })
    })
    afterEach(() => {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    })

    /** O pedido fica em aberto (a página está saindo): o teste só espera a navegação. */
    async function pedirERecusar(corpo: unknown, status: number) {
      simularApi(corpo, status)
      let terminou = false
      void pedir('/api/numero/conexao', 'POST', {}).then(
        () => (terminou = true),
        () => (terminou = true),
      )
      await new Promise((resolver) => setTimeout(resolver, 20))
      return terminou
    }

    it('402 sem assinatura: leva a /assinar em vez de mostrar o erro', async () => {
      const terminou = await pedirERecusar(
        { erro: 'Para continuar, você precisa de uma assinatura ativa.', destino: '/assinar' },
        402,
      )
      expect(assign).toHaveBeenCalledExactlyOnceWith('/assinar')
      expect(terminou).toBe(false)
    })

    it('403 de onboarding ou termos novos: leva a /comecar', async () => {
      const terminou = await pedirERecusar(
        { erro: 'Os termos de uso mudaram.', destino: '/comecar' },
        403,
      )
      expect(assign).toHaveBeenCalledExactlyOnceWith('/comecar')
      expect(terminou).toBe(false)
    })

    it('403 sem destino continua sendo erro com a mensagem da rota', async () => {
      simularApi({ erro: 'Sem permissão para conectar.' }, 403)
      const falha = await pedir('/api/numero/conexao', 'POST', {}).catch((e) => e)
      expect(falha).toBeInstanceOf(ErroDoPedido)
      expect(mensagemDoErro(falha)).toMatch(/Sem permissão/)
      expect(assign).not.toHaveBeenCalled()
    })

    it('só aceita destino dentro do PJ Closer, e só em 402 e 403', () => {
      expect(destinoDaRecusa(402, { destino: '/assinar' })).toBe('/assinar')
      expect(destinoDaRecusa(403, { destino: '/comecar' })).toBe('/comecar')
      expect(destinoDaRecusa(402, { destino: 'https://outro.site/assinar' })).toBeNull()
      expect(destinoDaRecusa(402, { destino: '//outro.site' })).toBeNull()
      expect(destinoDaRecusa(402, { destino: '/\\outro.site' })).toBeNull()
      expect(destinoDaRecusa(402, {})).toBeNull()
      expect(destinoDaRecusa(409, { destino: '/assinar' })).toBeNull()
      expect(destinoDaRecusa(200, { destino: '/buscar' })).toBeNull()
    })
  })

  it('sem internet ou com resposta quebrada, a mensagem continua sendo para gente', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(mensagemDoErro(await pedir('/api/numero').catch((e) => e))).toMatch(
      /Confira sua internet/,
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>502</html>', { status: 502 })),
    )
    expect(mensagemDoErro(await pedir('/api/numero').catch((e) => e))).toMatch(/do nosso lado/)
    expect(mensagemDoErro(new Error('x'))).toMatch(/do nosso lado/)
  })
})
