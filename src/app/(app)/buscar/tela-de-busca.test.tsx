// Busca do Google (RF10), no navegador simulado: o formulário de uma tela, a escolha da fonte, o
// resultado em um número e a folha de tirar algumas. O fetch é simulado: nenhum teste chama o Google nem o WhatsApp.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const navegar = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => navegar }))

import type { Municipio } from '@shared/contratos/receita'
import type { SituacaoDaCota } from '@shared/cotas/busca'
import type { SituacaoDoEstoque } from '@shared/cotas/estoque'
import type { BuscaAnterior, BuscaNaTela } from '@/app/api/busca/tipos'
import { TelaDeBusca } from './tela-de-busca'

const SANTO_ANDRE: Municipio = { codigo: '7107', nome: 'Santo André', uf: 'SP' }

const COTA: SituacaoDaCota = {
  nivel: 'livre',
  usadas: 69,
  limite: 300,
  restantes: 231,
  percentual: 23,
  renovaEm: Date.UTC(2026, 11, 1, 3),
  podeBuscar: true,
}

const ESTOQUE: SituacaoDoEstoque = {
  travada: false,
  naFila: 0,
  emBuscas: 0,
  total: 0,
  ritmo: 10,
  dias: 0,
  limite: 200,
}

const RESULTADO: BuscaNaTela = {
  buscaId: 'b-1',
  nicho: 'barbearia',
  cidade: 'Santo André',
  reaberta: false,
  semSite: false,
  empresas: [
    {
      id: 'l-1',
      nome: 'Barbearia Mais Avaliada',
      categoria: 'Barbearia',
      cidade: 'Santo André',
      grupo: 'com_site',
      avaliacoes: 120,
      usada: false,
      whatsappConfirmado: true,
    },
    {
      id: 'l-2',
      nome: 'Barbearia Nova',
      categoria: 'Barbearia',
      cidade: 'Santo André',
      grupo: 'sem_site',
      avaliacoes: 3,
      usada: false,
      whatsappConfirmado: true,
    },
  ],
  resultadosBrutos: 20,
  incompleta: false,
  verificacao: 'ok',
  funil: {
    comSite: 0,
    noFiltro: 20,
    semTelefone: 2,
    indisponiveis: 0,
    semWhatsapp: 16,
    naoConfirmadas: 0,
  },
  cota: { ...COTA, usadas: 72, percentual: 24 },
}

/** O campo de cidade: a última cidade é Santo André. */
function apiDeCidades(url: string): Promise<Response> {
  if (url.startsWith('/api/cidades/ultima')) {
    return Promise.resolve(Response.json({ cidade: SANTO_ANDRE }))
  }
  return Promise.resolve(Response.json({ cidades: [SANTO_ANDRE] }))
}

function tela(extra: Partial<Parameters<typeof TelaDeBusca>[0]> = {}): ReturnType<typeof render> {
  return render(
    <TelaDeBusca
      conectado
      anteriores={[]}
      campanhas={[]}
      cota={COTA}
      estoque={ESTOQUE}
      buscarNaApi={apiDeCidades}
      {...extra}
    />,
  )
}

beforeEach(() => {
  // O jsdom não rola a página; a tela sobe para o topo ao trocar de modo.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Nenhuma cidade na última busca e nenhuma na lista. */
function apiSemCidades(url: string): Promise<Response> {
  return Promise.resolve(
    url.startsWith('/api/cidades/ultima')
      ? Response.json({ cidade: null })
      : Response.json({ cidades: [] }),
  )
}

describe('busca do Google numa tela', () => {
  it('abre no formulário e busca mandando o município e a opção de site', async () => {
    const usuario = userEvent.setup()
    const chamadas: { url: string; corpo: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        chamadas.push({ url, corpo: init?.body ? JSON.parse(String(init.body)) : undefined })
        if (url === '/api/busca' && init?.method === 'POST') return Response.json(RESULTADO)
        return Response.json({ buscas: [], estoque: ESTOQUE })
      }),
    )
    tela()

    // A tela já abre com os dois campos e o botão: sem tela de entrada nem etapas.
    expect(screen.getByRole('heading', { level: 1, name: 'Buscar empresas' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Começar nova busca' })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Etapas da busca' })).toBeNull()
    // "Só empresas sem site" é escolha antes de buscar e vem desmarcada: traz todas.
    expect(screen.getByRole('checkbox', { name: 'Só empresas sem site' })).not.toBeChecked()
    const tipo = screen.getByLabelText('Tipo de empresa')
    // Nenhum campo ganha o foco sozinho (o teclado do celular cobriria o botão).
    expect(tipo).not.toHaveFocus()
    expect(screen.getByRole('tab', { name: 'Cidade' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'CEP' })).toBeVisible()
    // A cidade vem da última busca, e a frase diz o que a busca gasta da cota.
    await waitFor(() => expect(screen.getByLabelText('Cidade')).toHaveValue('Santo André / SP'))
    expect(screen.getByText(/O PJ Closer procura até 60 no Google Maps/)).toHaveTextContent(
      'Gasta 1 das suas 100 buscas do mês (23% usadas).',
    )
    // Sem a chave da Receita, não há escolha de fonte.
    expect(screen.queryByRole('tablist', { name: 'Onde buscar' })).toBeNull()

    await usuario.type(tipo, 'barbearia')
    // Nada foi ao Google ainda: cada chamada é paga.
    expect(chamadas.filter((c) => c.url === '/api/busca')).toHaveLength(0)
    await usuario.click(screen.getByRole('button', { name: 'Buscar empresas' }))

    // Resultado: o número das prontas para abordar, todas já marcadas, e o que ficou de fora.
    expect(await screen.findByRole('button', { name: 'Abordar as 2' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Barbearia em Santo André' })).toBeVisible()
    expect(chamadas.find((c) => c.url === '/api/busca')?.corpo).toEqual({
      nicho: 'barbearia',
      municipio: '7107',
      semSite: false,
    })
    expect(screen.getByText('empresas prontas para abordar')).toBeVisible()
    expect(screen.getByText('O Google Maps trouxe 20 empresas')).toBeVisible()
    expect(screen.getByText('Ficaram de fora: 16 sem WhatsApp · 2 sem telefone.')).toBeVisible()

    // A lista abre em folha, na ordem do servidor, com o selo do site de cada empresa.
    await usuario.click(screen.getByRole('button', { name: 'Ver a lista e tirar algumas' }))
    const folha = within(await screen.findByRole('dialog'))
    const nomes = folha.getAllByText(/^Barbearia (Mais Avaliada|Nova)$/).map((n) => n.textContent)
    expect(nomes).toEqual(['Barbearia Mais Avaliada', 'Barbearia Nova'])
    expect(folha.getByText('Tem site')).toBeVisible()
    expect(folha.getByText('Sem site')).toBeVisible()
    // Sem empresa separada, o grupo não aparece.
    expect(folha.queryByRole('heading', { name: 'Não parecem do ramo' })).toBeNull()
    // Tirar uma empresa atualiza o número e o botão.
    await usuario.click(folha.getByRole('checkbox', { name: /Barbearia Nova/ }))
    await usuario.click(folha.getByRole('button', { name: 'Ficar com 1 empresa' }))
    expect(await screen.findByRole('button', { name: 'Abordar 1 empresa' })).toBeVisible()
    expect(screen.getByText(/1 tirada por você/)).toBeVisible()

    // "Nova busca" volta ao formulário, com o que foi buscado e o atalho de volta ao resultado.
    await usuario.click(screen.getByRole('button', { name: 'Nova busca' }))
    expect(screen.getByLabelText('Tipo de empresa')).toHaveValue('barbearia')
    await usuario.click(screen.getByRole('button', { name: 'Voltar a Barbearia em Santo André' }))
    expect(screen.getByRole('heading', { name: 'Barbearia em Santo André' })).toBeVisible()
  })

  it('só busca com uma cidade escolhida na lista e com o tipo de empresa', async () => {
    const usuario = userEvent.setup()
    const api = vi.fn()
    vi.stubGlobal('fetch', api)
    const { unmount } = tela({ buscarNaApi: apiSemCidades })
    // Sem cidade, o botão fica apagado e a tela diz por quê; o "Enter" do teclado não busca.
    expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeDisabled()
    expect(screen.getByText('Escolha a cidade na lista ou pelo CEP para buscar.')).toBeVisible()
    await usuario.type(screen.getByLabelText('Tipo de empresa'), 'pet shop{Enter}')
    expect(api).not.toHaveBeenCalled()
    unmount()

    // Com a cidade e sem o tipo de empresa, o formulário diz o que falta.
    tela()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeEnabled(),
    )
    await usuario.click(screen.getByRole('button', { name: 'Buscar empresas' }))
    expect(await screen.findByText('Diga que tipo de empresa você procura.')).toBeVisible()
    expect(api).not.toHaveBeenCalled()
  })

  it('a primeira busca vem com o tipo de empresa da prévia do onboarding', () => {
    tela({ sugestao: { nicho: 'Clínicas de estética' }, buscarNaApi: apiSemCidades })
    expect(screen.getByLabelText('Tipo de empresa')).toHaveValue('Clínicas de estética')
  })

  it('a busca que falha mostra a mensagem da rota e deixa tentar de novo', async () => {
    const usuario = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ erro: 'O Google não respondeu. Tente de novo.' }, { status: 502 }),
      ),
    )
    tela({ sugestao: { nicho: 'barbearia' } })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeEnabled(),
    )
    await usuario.click(screen.getByRole('button', { name: 'Buscar empresas' }))
    expect(await screen.findByText('A busca não deu certo')).toBeVisible()
    // Falha do Google: a rota devolve a reserva, e a tela diz que a busca não foi descontada.
    expect(
      screen.getByText(
        'O Google não respondeu. Tente de novo. Esta busca não foi descontada do seu mês.',
      ),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeEnabled()
    expect(screen.getByRole('link', { name: 'Falar com o suporte' })).toHaveAttribute(
      'href',
      '#suporte',
    )
    // "Mudar a busca" volta ao formulário com o que foi digitado.
    await usuario.click(screen.getByRole('button', { name: 'Mudar a busca' }))
    expect(screen.getByLabelText('Tipo de empresa')).toHaveValue('barbearia')
    expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeVisible()
  })

  it('com a chave da Receita, o seletor oferece as duas fontes, com o Google aceso', async () => {
    const usuario = userEvent.setup()
    const api = vi.fn()
    vi.stubGlobal('fetch', api)
    tela({ receitaLigada: true, buscarNaApi: apiSemCidades })
    const fontes = within(screen.getByRole('tablist', { name: 'Onde buscar' }))
    expect(fontes.getByRole('tab', { name: 'Google Maps' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    // Trocar a fonte leva à outra tela e não dispara busca nenhuma.
    await usuario.click(fontes.getByRole('tab', { name: 'Recém-abertas' }))
    expect(navegar.push).toHaveBeenCalledWith('/empresas-novas')
    expect(api).not.toHaveBeenCalled()
  })

  it('abre com as empresas já buscadas em destaque; as outras buscas ficam em "Buscas anteriores"', async () => {
    const usuario = userEvent.setup()
    const anteriores: BuscaAnterior[] = [
      { buscaId: 'b-0', nicho: 'barbearia', cidade: 'Mauá', feitaEm: Date.now(), naoUsadas: 7 },
      { buscaId: 'b-9', nicho: 'pet shop', cidade: 'Mauá', feitaEm: Date.now(), naoUsadas: 3 },
    ]
    const api = vi.fn(async () => Response.json({ ...RESULTADO, reaberta: true, funil: null }))
    vi.stubGlobal('fetch', api)
    tela({ anteriores })
    expect(screen.getByText('empresas buscadas e ainda não abordadas')).toBeVisible()
    expect(screen.getByText(/^Barbearia em Mauá, busca de/)).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Ou faça uma busca nova' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Buscas anteriores' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ver empresas de Pet shop em Mauá' })).toBeVisible()
    expect(screen.queryByText(/próximas 60/i)).toBeNull()

    // "Usar estas empresas" reabre a busca guardada: não é uma busca nova.
    await usuario.click(screen.getByRole('button', { name: 'Usar estas empresas' }))
    expect(await screen.findByRole('button', { name: 'Abordar as 2' })).toBeVisible()
    expect(api).toHaveBeenCalledExactlyOnceWith('/api/busca/b-0', expect.anything())
  })

  it('cota esgotada ou fila cheia põem o recado no lugar da busca; sem número, o formulário fica travado atrás do recado', () => {
    const { unmount } = tela({ cota: { ...COTA, nivel: 'esgotada', podeBuscar: false } })
    expect(screen.queryByRole('button', { name: 'Buscar empresas' })).toBeNull()
    expect(screen.getByText('As buscas deste mês acabaram')).toBeVisible()
    unmount()

    const cheia = tela({ estoque: { ...ESTOQUE, travada: true, naFila: 200, total: 200 } })
    expect(screen.queryByRole('button', { name: 'Buscar empresas' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Ver campanhas' })).toBeVisible()
    cheia.unmount()

    const api = vi.fn()
    tela({ conectado: false, buscarNaApi: api })
    expect(screen.getByRole('link', { name: 'Conectar meu número' })).toHaveAttribute(
      'href',
      '/numero',
    )
    expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeDisabled()
    expect(screen.getByLabelText('Tipo de empresa')).toBeDisabled()
    // Travado, o campo de cidade nem vai atrás da última cidade.
    expect(api).not.toHaveBeenCalled()
  })

  it('as que não parecem do ramo vêm separadas e desmarcadas; dá para marcar de volta, acertar o nome e excluir', async () => {
    const usuario = userEvent.setup()
    const chamadas: { url: string; metodo?: string; corpo: unknown }[] = []
    const triada: BuscaNaTela = {
      ...RESULTADO,
      triagem: 'feita',
      empresas: [
        {
          ...RESULTADO.empresas[0]!,
          nomeNaConversa: 'Barbearia Mais',
          nota: 4.6,
          triagem: 'do_ramo',
        },
        {
          ...RESULTADO.empresas[1]!,
          nome: 'Villa Real Eventos',
          triagem: 'fora_do_ramo',
          motivoDaTriagem: 'é um salão de festas.',
        },
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const corpo = init?.body ? JSON.parse(String(init.body)) : undefined
        chamadas.push({ url, metodo: init?.method, corpo })
        if (url === '/api/busca' && init?.method === 'POST') return Response.json(triada)
        if (init?.method === 'PATCH') {
          return Response.json({ id: 'l-1', nomeNaConversa: corpo.nome, nomeEditado: true })
        }
        if (url === '/api/empresas/excluir') {
          return Response.json({ ok: true, itensTirados: 0, conversasEncerradas: 0 })
        }
        return Response.json({ buscas: [], estoque: ESTOQUE })
      }),
    )
    tela({ sugestao: { nicho: 'barbearia' } })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeEnabled(),
    )
    await usuario.click(screen.getByRole('button', { name: 'Buscar empresas' }))

    // Só a aprovada vem marcada; a separada aparece no resumo, com o motivo, sem contar como tirada.
    expect(await screen.findByRole('button', { name: 'Abordar 1 empresa' })).toBeVisible()
    expect(screen.getByText('1 não parece do ramo')).toBeVisible()
    expect(screen.getByText('Villa Real Eventos: é um salão de festas.')).toBeVisible()
    expect(screen.queryByText(/tirada por você/)).toBeNull()

    await usuario.click(screen.getByRole('button', { name: 'Ver a separada' }))
    const folha = within(await screen.findByRole('dialog'))
    expect(folha.getByRole('heading', { name: 'Não parecem do ramo' })).toBeVisible()
    // O nome da lista é o que vai na conversa, com a nota e as avaliações.
    expect(folha.getByText('4,6 · 120 avaliações')).toBeVisible()
    const separada = folha.getByRole('checkbox', { name: /Villa Real Eventos/ })
    expect(separada).not.toBeChecked()
    expect(folha.getByRole('checkbox', { name: /Barbearia Mais/ })).toBeChecked()
    // Marcar de volta entra na conta.
    await usuario.click(separada)
    expect(folha.getByRole('button', { name: 'Ficar com 2 empresas' })).toBeVisible()

    // Editar o nome: link não passa (erro no campo, sem chamada); o nome certo é gravado.
    await usuario.click(folha.getByRole('button', { name: 'Editar o nome de Barbearia Mais' }))
    const campo = folha.getByLabelText('Nome na conversa')
    await usuario.clear(campo)
    await usuario.type(campo, 'barbearia.com.br')
    await usuario.click(folha.getByRole('button', { name: 'Salvar nome' }))
    expect(folha.getByText('O nome não pode ter link nem endereço de site.')).toBeVisible()
    expect(chamadas.some((c) => c.metodo === 'PATCH')).toBe(false)
    await usuario.clear(campo)
    await usuario.type(campo, 'Barbearia do Zé')
    await usuario.click(folha.getByRole('button', { name: 'Salvar nome' }))
    expect(await folha.findByRole('checkbox', { name: /Barbearia do Zé/ })).toBeChecked()
    expect(chamadas.find((c) => c.metodo === 'PATCH')).toMatchObject({
      url: '/api/busca/empresas/l-1/nome',
      corpo: { nome: 'Barbearia do Zé' },
    })

    // Excluir pede confirmação, diz o que acontece e tira a empresa da lista e da conta.
    await usuario.click(folha.getByRole('button', { name: 'Excluir Villa Real Eventos' }))
    const janela = within(await screen.findByRole('alertdialog'))
    expect(janela.getByText(/some das buscas desta conta para sempre/)).toBeVisible()
    await usuario.click(janela.getByRole('button', { name: 'Sim, excluir' }))
    await waitFor(() => expect(folha.queryByText('Villa Real Eventos')).toBeNull())
    expect(chamadas.find((c) => c.url === '/api/empresas/excluir')?.corpo).toEqual({
      leadId: 'l-2',
    })
    expect(folha.getByRole('button', { name: 'Ficar com 1 empresa' })).toBeVisible()
  })

  it('quando a conferência do tipo de empresa falha, todas vêm marcadas e a tela avisa sem alarme', async () => {
    const usuario = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        url === '/api/busca' && init?.method === 'POST'
          ? Response.json({ ...RESULTADO, triagem: 'falhou' })
          : Response.json({ buscas: [], estoque: ESTOQUE }),
      ),
    )
    tela({ sugestao: { nicho: 'barbearia' } })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Buscar empresas' })).toBeEnabled(),
    )
    await usuario.click(screen.getByRole('button', { name: 'Buscar empresas' }))
    expect(await screen.findByRole('button', { name: 'Abordar as 2' })).toBeVisible()
    expect(screen.getByText('Não deu para conferir o tipo de empresa')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
