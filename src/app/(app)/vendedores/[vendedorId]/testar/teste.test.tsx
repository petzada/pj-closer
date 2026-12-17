import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TesteDoVendedor, type PropsDoTeste } from './teste'

const PROPS: PropsDoTeste = {
  vendedor: { id: 'v1', nome: 'Marcio' },
  campanhas: [],
  perfilPronto: true,
  semAssinatura: false,
  restantesHoje: 30,
  tetoPorDia: 30,
}

const EMPRESA = { nome: 'Bella Estética', nicho: 'estética', cidade: 'Campinas' }

/** Simula as rotas do teste: cada chamada consome a próxima resposta combinada. */
function simularApi(respostas: { corpo: unknown; status?: number }[]) {
  const api = vi.fn<(url: string, opcoes?: RequestInit) => Promise<Response>>(async () => {
    const { corpo, status = 200 } = respostas.shift() ?? {
      corpo: { erro: 'sem rota' },
      status: 500,
    }
    return new Response(JSON.stringify(corpo), { status })
  })
  vi.stubGlobal('fetch', api)
  return api
}

const corpoDe = (api: ReturnType<typeof simularApi>, chamada: number) =>
  JSON.parse(String(api.mock.calls[chamada][1]?.body))

afterEach(() => vi.unstubAllGlobals())

describe('TesteDoVendedor', () => {
  it('abre a conversa, manda o histórico com a empresa devolvida e mostra a passagem', async () => {
    const api = simularApi([
      { corpo: { texto: 'Oi, tudo bem?', empresa: EMPRESA, restantesHoje: 29 } },
      {
        corpo: {
          resposta: { tipo: 'passaria', motivo: 'interesse', resumo: 'Quer fechar.', fala: null },
          restantesHoje: 28,
        },
      },
    ])
    render(<TesteDoVendedor {...PROPS} />)

    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    expect(await screen.findByText('Oi, tudo bem?')).toBeInTheDocument()
    expect(corpoDe(api, 0)).toEqual({ vendedorId: 'v1', campanhaId: null, empresa: null })

    await userEvent.type(screen.getByLabelText('Sua mensagem, como a empresa'), 'Quero fechar')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }))

    expect(await screen.findByText('Aqui eu te chamaria')).toBeInTheDocument()
    expect(screen.getByText('Motivo: demonstrou interesse.')).toBeInTheDocument()
    expect(screen.getByText('Restam 28 de 30 hoje')).toBeInTheDocument()
    expect(corpoDe(api, 1)).toEqual({
      vendedorId: 'v1',
      campanhaId: null,
      empresa: EMPRESA,
      historico: [{ autor: 'vendedor', texto: 'Oi, tudo bem?' }],
      texto: 'Quero fechar',
    })
  })

  it('quando o vendedor não responde, a mensagem fica na tela e vai de novo sem redigitar', async () => {
    const api = simularApi([
      { corpo: { texto: 'Oi, tudo bem?', empresa: EMPRESA, restantesHoje: 29 } },
      { corpo: { erro: 'O vendedor não conseguiu responder agora.' }, status: 503 },
      // A releitura de quantas restam: a tentativa que falhou gastou uma.
      {
        corpo: { vendedor: PROPS.vendedor, perfilPronto: true, restantesHoje: 28, tetoPorDia: 30 },
      },
      { corpo: { resposta: { tipo: 'respondeu', texto: 'Custa R$ 900.' }, restantesHoje: 27 } },
    ])
    render(<TesteDoVendedor {...PROPS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    await userEvent.type(
      await screen.findByLabelText('Sua mensagem, como a empresa'),
      'Quanto custa?',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }))

    expect(await screen.findByText('Não foi respondida')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Restam 28 de 30 hoje')).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Custa R$ 900.')).toBeInTheDocument()
    expect(screen.queryByText('Não foi respondida')).not.toBeInTheDocument()
    // A mensagem que falhou não entrou no histórico: vai só como o texto novo.
    expect(corpoDe(api, 3)).toMatchObject({
      historico: [{ autor: 'vendedor', texto: 'Oi, tudo bem?' }],
      texto: 'Quanto custa?',
    })
  })

  it('no teto do dia, o campo dá lugar ao recado', async () => {
    simularApi([
      { corpo: { texto: 'Oi, tudo bem?', empresa: EMPRESA, restantesHoje: 1 } },
      { corpo: { erro: 'Teto.', restantesHoje: 0 }, status: 429 },
    ])
    render(<TesteDoVendedor {...PROPS} restantesHoje={2} />)
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    await userEvent.type(await screen.findByLabelText('Sua mensagem, como a empresa'), 'Oi')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }))

    expect(
      await screen.findByText('Você já mandou as 30 mensagens de teste de hoje. Amanhã tem mais.'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Sua mensagem, como a empresa')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar de novo' })).not.toBeInTheDocument()
  })
})
