import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TITULO_DO_ESTOQUE_CHEIO, type SituacaoDoEstoque } from '@shared/cotas/estoque'
import type {
  Atividade,
  BuscaAnteriorDaReceita,
  CotaDaReceita,
  EmpresaDaReceita,
  FiltrosDaReceita,
  Municipio,
  RespostaDaBuscaDaReceita,
  RespostaDaContagem,
} from '@shared/contratos/receita'
import { DIA_MS } from '@shared/contratos/tempo'
import { enderecoDa, ESCOLHAS_INICIAIS, lerEscolhas, lerTela } from './estado'
import { TelaDeEmpresasNovas, type DadosDeEmpresasNovas } from './tela-de-empresas-novas'
import {
  abertaHa,
  explicacaoDoResultado,
  formatarCnae,
  resumoDosPortes,
  tituloDoRecorte,
} from './textos'
import { esquecerContagens } from './use-contagem'

// O endereço é a fonte das etapas: o `useSearchParams` simulado lê `window.location.search` e
// acompanha o `pushState`, o `replaceState` e o "Voltar" do navegador, como o do Next.
const navegacao = vi.hoisted(() => ({
  ouvintes: new Set<() => void>(),
  refresh: vi.fn(),
}))

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react')
  const assinar = (ouvinte: () => void) => {
    navegacao.ouvintes.add(ouvinte)
    window.addEventListener('popstate', ouvinte)
    return () => {
      navegacao.ouvintes.delete(ouvinte)
      window.removeEventListener('popstate', ouvinte)
    }
  }
  return {
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(assinar, () => window.location.search)),
    useRouter: () => ({ refresh: navegacao.refresh, push: vi.fn(), replace: vi.fn() }),
  }
})

const AGORA = Date.parse('2026-11-30T15:00:00Z')
const ESTETICA: Atividade = { cnae: '9602502', descricao: 'Estética e cuidados com a beleza' }
const CABELEIREIROS: Atividade = {
  cnae: '9602501',
  descricao: 'Cabeleireiros, manicure e pedicure',
}
const SANTO_ANDRE: Municipio = { codigo: '7075', nome: 'Santo André', uf: 'SP' }
const RIBEIRAO_PIRES: Municipio = { codigo: '7083', nome: 'Ribeirão Pires', uf: 'SP' }
const SAO_PAULO: Municipio = { codigo: '7107', nome: 'São Paulo', uf: 'SP' }
const CAMPINAS: Municipio = { codigo: '6291', nome: 'Campinas', uf: 'SP' }

const COTA: CotaDaReceita = { usadas: 12, limite: 100, ilimitada: false }
const ESTOQUE_LIVRE: SituacaoDoEstoque = {
  travada: false,
  naFila: 0,
  emBuscas: 0,
  total: 0,
  ritmo: 20,
  dias: 0,
  limite: 60,
}
const FILTROS: FiltrosDaReceita = {
  fonte: 'receita',
  cnaes: [ESTETICA.cnae, CABELEIREIROS.cnae],
  municipio: SANTO_ANDRE.codigo,
  janelaDias: 90,
  portes: ['mei', 'micro', 'pequena', 'demais'],
}

function dados(mais: Partial<DadosDeEmpresasNovas> = {}): DadosDeEmpresasNovas {
  return {
    cota: COTA,
    renovaEm: '01/12',
    anteriores: [],
    estoque: ESTOQUE_LIVRE,
    conectado: true,
    campanhas: [],
    trilha: null,
    atividades: [],
    cidade: null,
    agora: AGORA,
    ...mais,
  }
}

function empresa(mais: Partial<EmpresaDaReceita> & Pick<EmpresaDaReceita, 'leadId' | 'nome'>) {
  return {
    cnpj: `1234567800019${mais.leadId.slice(-1)}`,
    categoria: ESTETICA.descricao,
    porte: 'micro',
    abertaEm: AGORA - 18 * DIA_MS,
    bairro: 'Jardim',
    telefone: '5511999990000',
    whatsapp: 'confirmado',
    jaEraLead: false,
    ...mais,
  } satisfies EmpresaDaReceita
}

const EMPRESAS: EmpresaDaReceita[] = [
  empresa({ leadId: 'l1', nome: 'Studio Bella Estética' }),
  empresa({
    leadId: 'l2',
    nome: 'Ana Paula Ribeiro (MEI)',
    porte: 'mei',
    categoria: CABELEIREIROS.descricao,
  }),
  empresa({ leadId: 'l3', nome: 'Clínica Renova Pele', whatsapp: 'nao_confirmado' }),
  empresa({ leadId: 'l4', nome: 'Espaço Lumi', jaEraLead: true }),
]

const ANTERIOR: BuscaAnteriorDaReceita = {
  id: 'b1',
  nicho: 'clínica de estética',
  filtros: FILTROS,
  cidade: SANTO_ANDRE,
  empresas: 17,
  criadoEm: Date.parse('2026-11-27T15:00:00Z'),
}

function contagem(pedido: { municipio?: string; portes?: string[] }): RespostaDaContagem {
  const base = { brasil: 18420, mesDaBase: '2026-10' }
  if (!pedido.municipio) {
    return { ...base, municipio: null, porJanela: null, cidadesSugeridas: [] }
  }
  if (pedido.municipio === RIBEIRAO_PIRES.codigo) {
    return {
      ...base,
      municipio: 0,
      porJanela: [30, 90, 180, 365].map((janelaDias) => ({
        janelaDias: janelaDias as 30,
        total: 0,
        comCelular: 0,
      })),
      cidadesSugeridas: [
        { cidade: SAO_PAULO, total: 1240 },
        { cidade: CAMPINAS, total: 311 },
        { cidade: SANTO_ANDRE, total: 214 },
      ],
    }
  }
  const semMei = pedido.portes && !pedido.portes.includes('mei')
  return {
    ...base,
    municipio: 214,
    porJanela: [
      { janelaDias: 30, total: 21, comCelular: 15 },
      { janelaDias: 90, total: semMei ? 40 : 87, comCelular: semMei ? 30 : 61 },
      { janelaDias: 180, total: 142, comCelular: 100 },
      { janelaDias: 365, total: 214, comCelular: 150 },
    ],
    cidadesSugeridas: [],
  }
}

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

type Rota = (corpo: Record<string, unknown> | null, url: URL) => Response

/** O servidor simulado: as rotas de `/api/cidades/**` e `/api/receita/**`. */
function servidor(trocas: Record<string, Rota> = {}) {
  const rotas: Record<string, Rota> = {
    'GET /api/cidades/ultima': () => json({ cidade: RIBEIRAO_PIRES }),
    'GET /api/cidades': () => json({ cidades: [SANTO_ANDRE] }),
    'GET /api/cidades/cep': (_corpo, url) =>
      url.searchParams.get('cep') === '09010000'
        ? json({ encontrado: true, cidade: SANTO_ANDRE })
        : json({ encontrado: false }),
    'POST /api/receita/sugestao': () => json({ atividades: [ESTETICA, CABELEIREIROS] }),
    'GET /api/receita/cnaes': () => json({ atividades: [ESTETICA] }),
    'POST /api/receita/contagem': (corpo) => json(contagem(corpo ?? {})),
    'POST /api/receita/busca': () =>
      json({
        buscaId: 'b2',
        nicho: 'clínica de estética',
        filtros: FILTROS,
        cidade: SANTO_ANDRE,
        empresas: EMPRESAS,
        lidas: 60,
        descartadasSemWhatsapp: 19,
        verificacao: 'ok',
        contouNaCota: true,
        cota: { ...COTA, usadas: 13 },
      } satisfies RespostaDaBuscaDaReceita),
    'GET /api/receita/buscas/b1': () => json({ busca: ANTERIOR, empresas: EMPRESAS.slice(0, 2) }),
    ...trocas,
  }
  const pedidos: { rota: string; corpo: Record<string, unknown> | null }[] = []
  const fetch = vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(entrada), 'https://pj-closer.teste')
    const rota = `${init?.method ?? 'GET'} ${url.pathname}`
    const corpo = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    pedidos.push({ rota, corpo })
    const tratar = rotas[rota]
    return tratar ? tratar(corpo, url) : json({ erro: 'rota não simulada' }, 404)
  })
  vi.stubGlobal('fetch', fetch)
  return { pedidos }
}

const originais = { push: window.history.pushState, replace: window.history.replaceState }

beforeEach(() => {
  esquecerContagens()
  navegacao.refresh.mockReset()
  const avisarOuvintes = () => navegacao.ouvintes.forEach((ouvinte) => ouvinte())
  window.history.pushState = function (...args: Parameters<History['pushState']>) {
    originais.push.apply(this, args)
    avisarOuvintes()
  }
  window.history.replaceState = function (...args: Parameters<History['replaceState']>) {
    originais.replace.apply(this, args)
    avisarOuvintes()
  }
  originais.replace.call(window.history, null, '', '/empresas-novas')
})

afterEach(() => {
  window.history.pushState = originais.push
  window.history.replaceState = originais.replace
  vi.unstubAllGlobals()
})

const ESPERA = { timeout: 3000 }

describe('estado no endereço', () => {
  it('ida e volta das escolhas, com o padrão fora do endereço', () => {
    const escolhas = {
      ...ESCOLHAS_INICIAIS,
      nicho: 'clínica de estética',
      cnaes: ['9602502', '9602501'],
      municipio: '7075',
    }
    const endereco = enderecoDa({ tipo: 'etapa', etapa: 'recorte' }, escolhas)
    expect(endereco).not.toContain('janela')
    expect(endereco).not.toContain('portes')
    const lido = new URLSearchParams(endereco)
    expect(lerEscolhas(lido)).toEqual(escolhas)
    expect(lerTela(lido)).toEqual({ tipo: 'etapa', etapa: 'recorte' })
    const semMei = enderecoDa(
      { tipo: 'etapa', etapa: 'recorte' },
      { ...escolhas, janela: 180, portes: ['micro', 'pequena', 'demais'] },
    )
    expect(lerEscolhas(new URLSearchParams(semMei))).toMatchObject({
      janela: 180,
      portes: ['micro', 'pequena', 'demais'],
    })
  })

  it('etapa sem as escolhas de antes volta para a primeira que falta', () => {
    expect(lerTela(new URLSearchParams('etapa=recorte&nicho=pet&cnaes=4789004'))).toEqual({
      tipo: 'etapa',
      etapa: 'lugar',
    })
    expect(lerTela(new URLSearchParams('etapa=lugar&nicho=pet'))).toEqual({
      tipo: 'etapa',
      etapa: 'ramo',
    })
    expect(lerTela(new URLSearchParams('etapa=xyz'))).toEqual({ tipo: 'entrada' })
    expect(lerTela(new URLSearchParams('busca=b1'))).toEqual({ tipo: 'resultado', buscaId: 'b1' })
  })

  it('valores estranhos voltam ao padrão', () => {
    expect(
      lerEscolhas(new URLSearchParams('cnaes=abc,9602502,1,2,3,4,5,6&janela=45&portes=gigante')),
    ).toMatchObject({
      cnaes: ['9602502', '1', '2', '3', '4', '5'],
      janela: 90,
      portes: ESCOLHAS_INICIAIS.portes,
    })
  })
})

describe('textos', () => {
  it('CNAE, portes, janela e o resultado', () => {
    expect(formatarCnae('9602502')).toBe('9602-5/02')
    expect(resumoDosPortes(['mei', 'micro', 'pequena', 'demais'])).toBe('todos os portes')
    expect(resumoDosPortes(['micro', 'pequena', 'demais'])).toBe('sem MEI')
    expect(resumoDosPortes(['micro', 'pequena'])).toBe('só microempresa e pequena empresa')
    expect(tituloDoRecorte(90, 61)).toBe('empresas abertas nos últimos 90 dias, 61 com celular')
    expect(tituloDoRecorte(365, 150)).toBe('empresas abertas no último ano, 150 com celular')
    expect(abertaHa(AGORA - 18 * DIA_MS, AGORA)).toBe('Aberta há 18 dias')
    expect(abertaHa(AGORA, AGORA)).toBe('Aberta hoje')
    expect(explicacaoDoResultado(60, 19, 90)).toBe(
      'O PJ Closer conferiu 60 empresas abertas nos últimos 90 dias: 19 não têm WhatsApp em nenhum número e ficaram de fora.',
    )
  })
})

describe('entrada', () => {
  it('mostra a escolha da fonte, a cota e as buscas anteriores', () => {
    servidor()
    render(<TelaDeEmpresasNovas {...dados({ anteriores: [ANTERIOR] })} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Buscar empresas' })).toBeVisible()
    // O mesmo seletor do topo de "Buscar": aqui a fonte acesa é a das recém-abertas.
    const fontes = within(screen.getByRole('tablist', { name: 'Onde buscar' }))
    expect(fontes.getByRole('tab', { name: 'Google Maps' })).toHaveAttribute(
      'aria-selected',
      'false',
    )
    expect(fontes.getByRole('tab', { name: 'Recém-abertas' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    // As etapas só aparecem dentro da busca, no indicador de verdade.
    expect(screen.queryByRole('list', { name: 'Etapas da busca' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Começar nova busca' })).toBeEnabled()
    expect(screen.getByText(/Buscas de empresas recém-abertas do mês/)).toHaveTextContent(
      '12 de 100',
    )
    expect(screen.getByText(/Renova em 01\/12/)).toBeVisible()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '12')
    expect(screen.getByText('Clínica de estética em Santo André / SP')).toBeVisible()
    expect(
      screen.getByText('Até 90 dias · todos os portes · feita em 27/11 · 17 empresas com WhatsApp'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ver empresas' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Buscar as próximas 60' })).toBeEnabled()
  })

  it('cota do mês acabou: o aviso fica no lugar do botão', () => {
    servidor()
    render(
      <TelaDeEmpresasNovas
        {...dados({ cota: { ...COTA, usadas: 100 }, anteriores: [ANTERIOR] })}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Começar nova busca' })).not.toBeInTheDocument()
    expect(
      screen.getByText('Você usou as 100 buscas de empresas recém-abertas deste mês'),
    ).toBeVisible()
    expect(screen.getByText(/Elas renovam em 01\/12/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Buscar no Google Maps' })).toHaveAttribute(
      'href',
      '/buscar',
    )
    expect(screen.getByRole('link', { name: 'Ver buscas anteriores' })).toHaveAttribute(
      'href',
      '#buscas-anteriores',
    )
    expect(screen.getByRole('button', { name: 'Buscar as próximas 60' })).toBeDisabled()
  })

  it('trava de estoque com o texto de hoje', () => {
    servidor()
    render(
      <TelaDeEmpresasNovas
        {...dados({
          estoque: { ...ESTOQUE_LIVRE, travada: true, naFila: 70, total: 70, dias: 4 },
        })}
      />,
    )
    expect(screen.getByText(TITULO_DO_ESTOQUE_CHEIO)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Começar nova busca' })).not.toBeInTheDocument()
  })

  it('"Ver empresas" abre a busca anterior direto no resultado', async () => {
    const { pedidos } = servidor()
    render(<TelaDeEmpresasNovas {...dados({ anteriores: [ANTERIOR] })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Ver empresas' }))
    expect(await screen.findByText('2 empresas com WhatsApp')).toBeVisible()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Clínica de estética em Santo André / SP' }),
    ).toBeVisible()
    expect(window.location.search).toBe('?busca=b1')
    expect(pedidos.map((p) => p.rota)).toContain('GET /api/receita/buscas/b1')
    expect(
      screen.getByText('As empresas desta busca que ainda não entraram em campanha.'),
    ).toBeVisible()
  })

  it('"Buscar as próximas 60" repete a busca e vai ao resultado', async () => {
    const { pedidos } = servidor()
    render(<TelaDeEmpresasNovas {...dados({ anteriores: [ANTERIOR] })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar as próximas 60' }))
    expect(await screen.findByText('4 empresas com WhatsApp')).toBeVisible()
    expect(pedidos.find((p) => p.rota === 'POST /api/receita/busca')?.corpo).toEqual({
      repetirDe: 'b1',
    })
    expect(navegacao.refresh).toHaveBeenCalled()
  })
})

describe('etapas', () => {
  it('do ramo ao resultado, com o ganho afunilando e o estado no endereço', async () => {
    const { pedidos } = servidor()
    render(<TelaDeEmpresasNovas {...dados()} />)

    // Etapa 1: o nicho vira atividades sugeridas, e o ganho mostra o Brasil.
    await userEvent.click(screen.getByRole('button', { name: 'Começar nova busca' }))
    expect(
      screen.getByRole('heading', { level: 1, name: 'Que tipo de empresa você procura?' }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Tipo de empresa'), 'clínica de estética')
    expect(await screen.findByText('Estética e cuidados com a beleza', {}, ESPERA)).toBeVisible()
    expect(screen.getByText('9602-5/02')).toBeVisible()
    const ganho = await screen.findByRole('region', { name: 'O que a busca já achou' }, ESPERA)
    await waitFor(() => expect(ganho).toHaveTextContent('18.420'), ESPERA)
    expect(ganho).toHaveTextContent('empresas desse tipo abriram no último ano no Brasil')
    expect(new URLSearchParams(window.location.search).get('cnaes')).toBe('9602502,9602501')

    // Todas as sugeridas vêm marcadas. Desmarcar deixa na tela; marcar de novo volta.
    const estetica = screen.getByRole('checkbox', { name: /Estética e cuidados com a beleza/ })
    expect(estetica).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Cabeleireiros/ })).toBeChecked()
    await userEvent.click(estetica)
    expect(estetica).not.toBeChecked()
    expect(new URLSearchParams(window.location.search).get('cnaes')).toBe('9602501')
    await userEvent.click(estetica)
    expect(new URLSearchParams(window.location.search).get('cnaes')).toBe('9602502,9602501')

    // Desmarcar e pôr de volta pela lista da Receita.
    await userEvent.click(estetica)
    expect(new URLSearchParams(window.location.search).get('cnaes')).toBe('9602501')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    await userEvent.type(screen.getByLabelText('Procurar atividade'), 'estética')
    const encontradas = await screen.findByRole('list', { name: 'Atividades encontradas' }, ESPERA)
    await userEvent.click(within(encontradas).getByRole('button', { name: /Estética/ }))
    expect(new URLSearchParams(window.location.search).get('cnaes')).toBe('9602501,9602502')

    // Etapa 2: vem a última cidade, que não tem nenhuma empresa do ramo (nada gasto).
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Em que cidade?' })).toBeVisible()
    expect(
      within(screen.getByRole('list', { name: 'Suas escolhas' })).getByText(
        'Clínica de estética · 2 atividades',
      ),
    ).toBeVisible()
    expect(
      await screen.findByText(
        'Nenhuma empresa desse tipo abriu em Ribeirão Pires no último ano',
        {},
        ESPERA,
      ),
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Cidades do seu estado com empresas desse tipo' }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'São Paulo / SP, 1.240 empresas' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()

    // Uma das cidades sugeridas.
    await userEvent.click(screen.getByRole('button', { name: 'Santo André / SP, 214 empresas' }))
    await waitFor(
      () =>
        expect(screen.getByRole('region', { name: 'O que a busca já achou' })).toHaveTextContent(
          'Brasil 18.420→Santo André 214',
        ),
      ESPERA,
    )
    expect(screen.getByRole('combobox', { name: 'Cidade' })).toHaveValue('Santo André / SP')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled())

    // Etapa 3: o número de cada janela, o ganho com celular e a cota.
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(
      screen.getByRole('heading', { level: 1, name: 'Quão novas e de que porte?' }),
    ).toBeVisible()
    const ganhoDoRecorte = () => screen.getByRole('region', { name: 'O que a busca já achou' })
    await waitFor(
      () =>
        expect(ganhoDoRecorte()).toHaveTextContent(
          'empresas abertas nos últimos 90 dias, 61 com celular',
        ),
      ESPERA,
    )
    expect(ganhoDoRecorte()).toHaveTextContent('Gasta 1 das suas 100 buscas do mês (12 usadas).')
    expect(screen.getByRole('radio', { name: /90 dias/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /6 meses/ }).closest('label')).toHaveTextContent('142')
    // Antes do resultado, nunca "com WhatsApp" (R7.2).
    expect(document.body).not.toHaveTextContent(/com WhatsApp/)

    // Tirar o MEI reconta.
    await userEvent.click(screen.getByRole('checkbox', { name: 'MEI' }))
    expect(new URLSearchParams(window.location.search).get('portes')).toBe('micro,pequena,demais')
    await waitFor(() => expect(ganhoDoRecorte()).toHaveTextContent('30 com celular'), ESPERA)

    // O "Voltar" do navegador volta uma etapa, e a recarga não perde nada.
    act(() => window.history.back())
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Em que cidade?' }, ESPERA),
    ).toBeVisible()
    act(() => window.history.forward())
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Quão novas e de que porte?' }, ESPERA),
    ).toBeVisible()
    expect(screen.getByRole('checkbox', { name: 'MEI' })).toHaveAttribute('aria-checked', 'false')

    // A busca de verdade.
    await userEvent.click(screen.getByRole('button', { name: 'Buscar empresas' }))
    expect(await screen.findByText('4 empresas com WhatsApp')).toBeVisible()
    expect(pedidos.find((p) => p.rota === 'POST /api/receita/busca')?.corpo).toEqual({
      nicho: 'clínica de estética',
      filtros: {
        ...FILTROS,
        cnaes: ['9602501', '9602502'],
        portes: ['micro', 'pequena', 'demais'],
      },
    })
    expect(window.location.search).toBe('?busca=b2')
    expect(navegacao.refresh).toHaveBeenCalled()
  }, 20_000) // o caminho inteiro, com muitos cliques: passa de 5 s no CI

  it('a recarga no meio das etapas volta com as escolhas e os nomes', () => {
    servidor()
    originais.replace.call(
      window.history,
      null,
      '',
      '/empresas-novas?etapa=recorte&nicho=cl%C3%ADnica+de+est%C3%A9tica&cnaes=9602502,9602501&municipio=7075&janela=180',
    )
    render(
      <TelaDeEmpresasNovas
        {...dados({ atividades: [ESTETICA, CABELEIREIROS], cidade: SANTO_ANDRE })}
      />,
    )
    expect(
      screen.getByRole('heading', { level: 1, name: 'Quão novas e de que porte?' }),
    ).toBeVisible()
    const escolhas = within(screen.getByRole('list', { name: 'Suas escolhas' }))
    expect(escolhas.getByText('Clínica de estética · 2 atividades')).toBeVisible()
    expect(escolhas.getByText('Santo André / SP')).toBeVisible()
    expect(screen.getByRole('radio', { name: /6 meses/ })).toBeChecked()
  })

  it('o CEP encontrado preenche a cidade; o não encontrado aponta a lista', async () => {
    servidor({ 'GET /api/cidades/ultima': () => json({ cidade: null }) })
    originais.replace.call(
      window.history,
      null,
      '',
      '/empresas-novas?etapa=lugar&nicho=pet+shop&cnaes=4789004',
    )
    render(<TelaDeEmpresasNovas {...dados()} />)
    await userEvent.click(screen.getByRole('tab', { name: 'CEP' }))
    const cep = screen.getByRole('textbox', { name: 'CEP' })
    await userEvent.type(cep, '00000000')
    expect(await screen.findByText(/Não achamos esse CEP agora/)).toBeVisible()
    await userEvent.clear(cep)
    await userEvent.type(cep, '09010000')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Santo André / SP'))
    expect(new URLSearchParams(window.location.search).get('municipio')).toBe('7075')
  })

  it('a busca recusada mostra a mensagem da rota no recorte', async () => {
    servidor({
      'POST /api/receita/busca': () =>
        json(
          {
            erro: 'cota_esgotada',
            mensagem: 'Você usou as 100 buscas de empresas novas deste mês.',
          },
          429,
        ),
    })
    originais.replace.call(
      window.history,
      null,
      '',
      '/empresas-novas?etapa=recorte&nicho=pet+shop&cnaes=4789004&municipio=7075',
    )
    render(<TelaDeEmpresasNovas {...dados({ cidade: SANTO_ANDRE })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar empresas' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você usou as 100 buscas de empresas novas deste mês.',
    )
    expect(
      screen.getByRole('heading', { level: 1, name: 'Quão novas e de que porte?' }),
    ).toBeVisible()
  })
})

describe('resultado', () => {
  async function abrirResultado(resposta: Partial<RespostaDaBuscaDaReceita> = {}) {
    servidor({
      'POST /api/receita/busca': () =>
        json({
          buscaId: 'b2',
          nicho: 'pet shop',
          filtros: FILTROS,
          cidade: SANTO_ANDRE,
          empresas: EMPRESAS,
          lidas: 60,
          descartadasSemWhatsapp: 19,
          verificacao: 'ok',
          contouNaCota: true,
          cota: COTA,
          ...resposta,
        }),
    })
    originais.replace.call(
      window.history,
      null,
      '',
      '/empresas-novas?etapa=recorte&nicho=pet+shop&cnaes=4789004&municipio=7075',
    )
    render(<TelaDeEmpresasNovas {...dados({ cidade: SANTO_ANDRE })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar empresas' }))
  }

  it('o número em destaque, a folha de tirar algumas e "Abordar as N"', async () => {
    await abrirResultado()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Pet shop em Santo André / SP' }),
    ).toBeVisible()
    expect(screen.getByText('empresas recém-abertas prontas para abordar')).toBeVisible()
    expect(screen.getByText('4 empresas com WhatsApp')).toBeVisible()
    expect(
      screen.getByText(
        'O PJ Closer conferiu 60 empresas abertas nos últimos 90 dias: 19 não têm WhatsApp em nenhum número e ficaram de fora. Primeiro as que têm celular, depois as mais recentes.',
      ),
    ).toBeVisible()
    const escolhas = within(screen.getByRole('list', { name: 'Suas escolhas' }))
    expect(escolhas.getByText('Até 90 dias · todos os portes')).toBeVisible()

    // A que a conta já tinha buscado vem desmarcada: são 3 prontas para abordar.
    expect(screen.getByRole('button', { name: 'Abordar as 3' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Buscar as próximas 60' })).toBeEnabled()
    expect(screen.getByText(/Gasta 1 das suas 100 buscas do mês \(12 usadas\)/)).toBeVisible()

    // A lista abre em folha, para tirar algumas.
    await userEvent.click(screen.getByRole('button', { name: 'Ver a lista e tirar algumas' }))
    const folha = within(await screen.findByRole('dialog'))
    expect(folha.getByText('3 de 4 marcadas')).toBeVisible()
    const lista = within(folha.getByRole('list', { name: 'Empresas encontradas' }))
    expect(lista.getByText('Você já buscou esta empresa')).toBeVisible()
    expect(lista.getAllByText('Aberta há 18 dias')).toHaveLength(4)
    expect(lista.getByText('WhatsApp não confirmado')).toBeVisible()
    expect(lista.getByText(/A conferência falhou agora/)).toBeVisible()
    expect(lista.getByText('(MEI)')).toBeVisible()

    await userEvent.click(lista.getByRole('checkbox', { name: /Studio Bella/ }))
    expect(folha.getByText('2 de 4 marcadas')).toBeVisible()
    await userEvent.click(folha.getByRole('button', { name: 'Ficar com 2 empresas' }))

    // A folha "Pôr para rodar?" só pede o nome, já sugerido, e não põe o foco no campo.
    await userEvent.click(await screen.findByRole('button', { name: 'Abordar as 2' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'O PJ Closer vai abordar 2 empresas',
    )
    const nome = screen.getByLabelText('Nome da campanha')
    expect(nome).toHaveValue('Pet shop em Santo André')
    expect(nome).not.toHaveFocus()
  })

  it('ninguém com WhatsApp: não conta na cota e oferece ampliar ou mudar a cidade', async () => {
    await abrirResultado({
      empresas: [],
      lidas: 14,
      descartadasSemWhatsapp: 14,
      contouNaCota: false,
    })
    expect(await screen.findByText('Nenhuma das 14 empresas tem WhatsApp')).toBeVisible()
    expect(
      screen.getByText(
        'Pet shop em Santo André / SP, até 90 dias: nenhuma delas tem WhatsApp em nenhum número. Esta busca não contou nas suas 100 do mês.',
      ),
    ).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Ampliar para 6 meses' }))
    expect(
      screen.getByRole('heading', { level: 1, name: 'Quão novas e de que porte?' }),
    ).toBeVisible()
    expect(screen.getByRole('radio', { name: /6 meses/ })).toBeChecked()

    act(() => window.history.back())
    await userEvent.click(await screen.findByRole('button', { name: 'Mudar a cidade' }, ESPERA))
    expect(screen.getByRole('heading', { level: 1, name: 'Em que cidade?' })).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Cidade' })).toHaveValue('Santo André / SP')
  })
})
