import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { OfertaEAvisosIniciais } from '@/app/(app)/conta/formularios'
import type { VendedorNaTela } from '@/lib/vendedores'
import { PaginaDoVendedor } from './vendedor'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/vendedores/v1',
}))

const TEXTO =
  'Ana, da Exemplo Web, cria sites institucionais para barbearias e salões. Os projetos saem a partir de R$ 800.'

const INICIAL: OfertaEAvisosIniciais = {
  respostas: {
    apresentacao: 'Ana, da Exemplo Web',
    oferta: 'Sites institucionais',
    publico: 'Barbearias e salões',
    preco: 'R$ 800',
    prazo: '',
    portfolio: 'https://exemplo.com.br/portfolio',
    diferenciais: '',
  },
  texto: TEXTO,
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://exemplo.com.br/portfolio',
  nomeDeApresentacao: 'Ana, da Exemplo Web',
  estilos: ['direto', 'formal'],
  whatsappPessoal: '5511912345678',
  janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
}

const VENDEDOR: VendedorNaTela = {
  id: 'v1',
  nome: 'Sites e sistemas',
  papel: 'principal',
  criando: false,
  numero: 'conectado',
  telefone: '5511988887777',
  motivoDaPausa: null,
  cobranca: null,
}

/** Simula as rotas: cada caminho devolve a resposta combinada. */
function simularApi(rotas: Record<string, { corpo: unknown; status?: number }>) {
  const api = vi.fn(async (...[caminho]: [string, RequestInit?]) => {
    const rota = rotas[caminho]
    return Response.json(rota?.corpo ?? {}, { status: rota?.status ?? 200 })
  })
  vi.stubGlobal('fetch', api)
  return api
}

const corpoDoPedido = (api: ReturnType<typeof simularApi>, indice = 0) =>
  JSON.parse(String(api.mock.calls[indice]?.[1]?.body))

function Conta() {
  return <PaginaDoVendedor vendedor={VENDEDOR} oferta={INICIAL} />
}

/** Toca na linha da seção e devolve a folha que subiu. */
async function abrir(usuario: ReturnType<typeof userEvent.setup>, linha: RegExp) {
  await usuario.click(screen.getByRole('button', { name: linha }))
  return screen.findByRole('dialog')
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('página do vendedor: oferta, estilos e horário nas rotas dele', () => {
  it('mostra o estado em palavra, as linhas e a cobrança do principal, sem "Remover"', () => {
    render(<Conta />)

    expect(screen.getByRole('heading', { name: 'Sites e sistemas' })).toBeInTheDocument()
    expect(screen.getAllByText('Conectado').length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button').map((linha) => linha.textContent)).toEqual([
      'NomeSites e sistemas',
      'OfertaSites institucionais',
      'Estilos de abordagem2 estilos',
      'Dias e horárioSeg a sex',
    ])
    expect(screen.getByRole('link', { name: /Número/ })).toHaveAttribute(
      'href',
      '/vendedores/v1/numero',
    )
    expect(screen.getByText('Vem com a assinatura')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remover vendedor' })).toBeNull()
  })

  it('altera as respostas e o texto do perfil num pedido só', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularApi({
      '/api/vendedores/v1/oferta': {
        corpo: {
          respostas: { ...INICIAL.respostas, oferta: 'Lojas virtuais', prazo: '10 dias' },
          texto: TEXTO,
          precoAPartirDeCentavos: 80_000,
          portfolioUrl: INICIAL.portfolioUrl,
          revisarTexto: false,
        },
      },
    })
    render(<Conta />)

    const folha = await abrir(usuario, /^Oferta/)
    expect(within(folha).getByText('R$ 800')).toBeInTheDocument()
    expect(within(folha).getByText('https://exemplo.com.br/portfolio')).toBeInTheDocument()
    expect(within(folha).getByLabelText('O que você vende?')).toHaveValue('Sites institucionais')
    expect(within(folha).getByLabelText(/^Seu perfil de (oferta|venda)/)).toHaveValue(TEXTO)

    await usuario.type(within(folha).getByLabelText(/Em quanto tempo você entrega\?/), '10 dias')
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar perfil de venda' }))

    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(api.mock.calls[0]?.[0]).toBe('/api/vendedores/v1/oferta')
    expect(corpoDoPedido(api)).toEqual({
      respostas: { ...INICIAL.respostas, prazo: '10 dias' },
      texto: TEXTO,
    })
    // Salvou: a folha fecha e a linha mostra o que ficou valendo.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: /^Oferta/ })).toHaveTextContent('Lojas virtuais')
  })

  it('resposta obrigatória em branco não chega ao servidor, nem para salvar nem para o PJ Closer escrever', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularApi({})
    render(<Conta />)

    const folha = await abrir(usuario, /^Oferta/)
    await usuario.clear(within(folha).getByLabelText('O que você vende?'))
    await usuario.click(
      within(folha).getByRole('button', { name: 'Escrever de novo com o PJ Closer' }),
    )
    expect(await screen.findByText('Responda esta pergunta para continuar.')).toBeInTheDocument()
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar perfil de venda' }))
    expect(api).not.toHaveBeenCalled()
  })

  it('pede nova redação com as respostas da tela e troca só o texto do campo', async () => {
    const usuario = userEvent.setup({ delay: null })
    const novo = 'Texto novo, escrito com as respostas que estão na tela agora.'
    const api = simularApi({ '/api/vendedores/v1/oferta/redigir': { corpo: { texto: novo } } })
    render(<Conta />)

    const folha = await abrir(usuario, /^Oferta/)
    await usuario.clear(within(folha).getByLabelText(/^Para quem você vende?/))
    await usuario.type(within(folha).getByLabelText(/^Para quem você vende?/), 'Clínicas')
    await usuario.click(
      within(folha).getByRole('button', { name: 'Escrever de novo com o PJ Closer' }),
    )

    await waitFor(() =>
      expect(within(folha).getByLabelText(/^Seu perfil de (oferta|venda)/)).toHaveValue(novo),
    )
    expect(api.mock.calls[0]?.[0]).toBe('/api/vendedores/v1/oferta/redigir')
    expect(corpoDoPedido(api).respostas.publico).toBe('Clínicas')

    // Fechar sem salvar descarta: ao abrir de novo, vale o texto gravado.
    await usuario.click(within(folha).getByRole('button', { name: 'Fechar sem salvar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const deNovo = await abrir(usuario, /^Oferta/)
    expect(within(deNovo).getByLabelText(/^Seu perfil de (oferta|venda)/)).toHaveValue(TEXTO)
    expect(api).toHaveBeenCalledTimes(1)
  })

  it('erro do servidor aparece na pergunta certa e a folha continua aberta', async () => {
    const usuario = userEvent.setup({ delay: null })
    simularApi({
      '/api/vendedores/v1/oferta': {
        status: 422,
        corpo: {
          erro: 'Use só o nome, sem link nem site.',
          campos: { 'respostas.apresentacao': 'Use só o nome, sem link nem site.' },
        },
      },
    })
    render(<Conta />)

    const folha = await abrir(usuario, /^Oferta/)
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar perfil de venda' }))
    expect(await screen.findByText('Use só o nome, sem link nem site.')).toBeInTheDocument()
    expect(
      within(folha).getByRole('button', { name: 'Salvar perfil de venda' }),
    ).toBeInTheDocument()
  })

  it('altera os estilos e exige pelo menos um', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularApi({ '/api/vendedores/v1/estilos': { corpo: { estilos: ['formal'] } } })
    render(<Conta />)

    const folha = await abrir(usuario, /Estilos de abordagem/)
    // As descrições falam em "empresa", nunca em "lead".
    expect(within(folha).getByText(/observação sobre o negócio da empresa/)).toBeInTheDocument()
    expect(within(folha).queryByText(/\blead\b/i)).toBeNull()

    const caixas = within(folha).getAllByRole('checkbox')
    await usuario.click(caixas[0]) // desmarca "Direto"
    await usuario.click(caixas[3]) // desmarca "Formal"
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar estilos' }))
    expect(await screen.findByText('Escolha pelo menos um estilo.')).toBeInTheDocument()
    expect(api).not.toHaveBeenCalled()

    await usuario.click(caixas[3])
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar estilos' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(corpoDoPedido(api)).toEqual({ estilos: ['formal'] })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: /Estilos de abordagem/ })).toHaveTextContent('Formal')
  })

  it('troca o nome e os dias e o horário pelas rotas do vendedor', async () => {
    const usuario = userEvent.setup({ delay: null })
    const janela = { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 }
    const api = simularApi({
      '/api/vendedores/v1': { corpo: { nome: 'Sites para clínicas' } },
      '/api/vendedores/v1/horario': { corpo: { janela } },
    })
    render(<Conta />)

    const doNome = await abrir(usuario, /^Nome/)
    const campo = within(doNome).getByLabelText('Nome do vendedor')
    await usuario.clear(campo)
    await usuario.type(campo, 'Sites para clínicas')
    await usuario.click(within(doNome).getByRole('button', { name: 'Salvar nome' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.mock.calls[0]?.[0]).toBe('/api/vendedores/v1')
    expect(api.mock.calls[0]?.[1]?.method).toBe('PATCH')
    expect(screen.getByRole('heading', { name: 'Sites para clínicas' })).toBeInTheDocument()

    const doHorario = await abrir(usuario, /Dias e horário/)
    await usuario.click(within(doHorario).getByRole('button', { name: 'Salvar dias e horário' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
    expect(api.mock.calls[1]?.[0]).toBe('/api/vendedores/v1/horario')
    expect(corpoDoPedido(api, 1)).toEqual({ janela })
  })
})
