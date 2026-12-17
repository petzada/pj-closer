import { useState } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { Municipio } from '@shared/contratos/receita'
import {
  CampoDeCidade,
  CartaoDeGanho,
  formatarCep,
  formatarNumero,
  IndicadorDeEtapas,
  nomeDaCidade,
  RodapeDasEtapas,
  type BuscarNaApi,
} from '.'

const SANTO_ANDRE_SP: Municipio = { codigo: '7075', nome: 'Santo André', uf: 'SP' }
const SANTO_ANDRE_PB: Municipio = { codigo: '2139', nome: 'Santo André', uf: 'PB' }
const SANTO_ANTONIO: Municipio = { codigo: '3881', nome: 'Santo Antônio de Jesus', uf: 'BA' }
const CAMPINAS: Municipio = { codigo: '6291', nome: 'Campinas', uf: 'SP' }

function json(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Fetch simulado das rotas de `/api/cidades` (feitas pela RF3). */
function apiSimulada({
  ultima = null,
  cidades = [SANTO_ANDRE_SP, SANTO_ANDRE_PB, SANTO_ANTONIO],
  cep = {},
  falharCidades = false,
}: {
  ultima?: Municipio | null
  cidades?: Municipio[]
  cep?: Record<string, Municipio>
  falharCidades?: boolean
} = {}) {
  return vi.fn<BuscarNaApi>(async (url) => {
    const endereco = new URL(url, 'https://pj-closer.teste')
    if (endereco.pathname === '/api/cidades/ultima') return json({ cidade: ultima })
    if (endereco.pathname === '/api/cidades/cep') {
      const cidade = cep[endereco.searchParams.get('cep') ?? '']
      return json(cidade ? { encontrado: true, cidade } : { encontrado: false })
    }
    if (endereco.pathname === '/api/cidades') {
      if (falharCidades) return json({ erro: 'fora' }, 500)
      const q = (endereco.searchParams.get('q') ?? '').toLowerCase()
      return json({ cidades: cidades.filter((c) => c.nome.toLowerCase().startsWith(q)) })
    }
    return json({}, 404)
  })
}

function CampoControlado({
  buscar,
  inicial = null,
  aoMudar,
}: {
  buscar: BuscarNaApi
  inicial?: Municipio | null
  aoMudar?: (cidade: Municipio) => void
}) {
  const [cidade, setCidade] = useState<Municipio | null>(inicial)
  return (
    <>
      <CampoDeCidade
        valor={cidade}
        aoMudar={(nova) => {
          setCidade(nova)
          aoMudar?.(nova)
        }}
        buscar={buscar}
      />
      <p data-testid="escolhida">{cidade ? nomeDaCidade(cidade) : 'nenhuma'}</p>
    </>
  )
}

describe('formatar', () => {
  it('formata número, CEP e cidade', () => {
    expect(formatarNumero(18420)).toBe('18.420')
    expect(formatarCep('09010000')).toBe('09010-000')
    expect(formatarCep('0901')).toBe('0901')
    expect(formatarCep('09.010-000 abc 99')).toBe('09010-000')
    expect(nomeDaCidade(SANTO_ANDRE_SP)).toBe('Santo André / SP')
  })
})

describe('IndicadorDeEtapas', () => {
  it('três etapas e o resultado, com as anteriores feitas e a atual marcada', () => {
    render(<IndicadorDeEtapas etapas={['Ramo', 'Lugar', 'Recorte']} atual={1} />)
    const lista = screen.getByRole('list', { name: 'Etapas da busca' })
    const itens = within(lista).getAllByRole('listitem')
    expect(itens.map((item) => item.textContent)).toEqual([
      'Ramo (feita)',
      '2Lugar (você está aqui)',
      '3Recorte',
      'Resultado',
    ])
    expect(itens[1]).toHaveAttribute('aria-current', 'step')
    expect(itens[0]).not.toHaveAttribute('aria-current')
  })

  it('no resultado, todas as etapas feitas e o nó final ativo', () => {
    render(<IndicadorDeEtapas etapas={['Ramo', 'Lugar', 'Recorte']} atual={3} />)
    const itens = screen.getAllByRole('listitem')
    expect(itens.map((item) => item.textContent)).toEqual([
      'Ramo (feita)',
      'Lugar (feita)',
      'Recorte (feita)',
      'Resultado (você está aqui)',
    ])
    expect(itens[3]).toHaveAttribute('aria-current', 'step')
  })
})

describe('CartaoDeGanho', () => {
  it('zero também é número', () => {
    render(<CartaoDeGanho numero={0} titulo="abriram em Ribeirão Pires / SP no último ano" />)
    expect(screen.getByRole('region')).toHaveTextContent(/^0abriram/)
  })
})

describe('RodapeDasEtapas', () => {
  it('Continuar desligado ou ocupado não avança', async () => {
    const aoContinuar = vi.fn()
    const { rerender } = render(<RodapeDasEtapas aoContinuar={aoContinuar} continuarDesligado />)
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    rerender(<RodapeDasEtapas aoContinuar={aoContinuar} continuando />)
    const botao = screen.getByRole('button', { name: 'Continuar' })
    expect(botao).toBeDisabled()
    expect(botao).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(botao)
    expect(aoContinuar).not.toHaveBeenCalled()
  })
})

describe('CampoDeCidade', () => {
  it('vem preenchido com a cidade da última busca', async () => {
    const buscar = apiSimulada({ ultima: SANTO_ANDRE_SP })
    render(<CampoControlado buscar={buscar} />)
    await waitFor(() =>
      expect(screen.getByTestId('escolhida')).toHaveTextContent('Santo André / SP'),
    )
    expect(screen.getByRole('combobox', { name: 'Cidade' })).toHaveValue('Santo André / SP')
    expect(buscar).toHaveBeenCalledWith('/api/cidades/ultima')
  })

  it('não pede a última cidade quando já vem uma', () => {
    const buscar = apiSimulada({ ultima: SANTO_ANDRE_SP })
    render(<CampoControlado buscar={buscar} inicial={CAMPINAS} />)
    expect(screen.getByRole('combobox')).toHaveValue('Campinas / SP')
    expect(buscar).not.toHaveBeenCalled()
  })

  it('a última cidade não passa por cima do que a pessoa já escolheu', async () => {
    let soltar!: () => void
    const espera = new Promise<void>((resolver) => (soltar = resolver))
    const base = apiSimulada({ ultima: CAMPINAS })
    const buscar = vi.fn<BuscarNaApi>(async (url) => {
      if (url === '/api/cidades/ultima') await espera
      return base(url)
    })
    render(<CampoControlado buscar={buscar} />)
    const campo = screen.getByRole('combobox')
    await userEvent.type(campo, 'Santo')
    await userEvent.click(await screen.findByRole('option', { name: /Santo Antônio de Jesus/ }))
    soltar()
    await new Promise((resolver) => setTimeout(resolver, 20))
    expect(screen.getByTestId('escolhida')).toHaveTextContent('Santo Antônio de Jesus / BA')
  })

  it('autocompleta e escolhe pelo teclado', async () => {
    const buscar = apiSimulada()
    const aoMudar = vi.fn()
    render(<CampoControlado buscar={buscar} aoMudar={aoMudar} />)
    const campo = screen.getByRole('combobox', { name: 'Cidade' })
    await userEvent.type(campo, 'Santo An')

    const lista = await screen.findByRole('listbox', { name: 'Cidades encontradas' })
    const opcoes = await within(lista).findAllByRole('option')
    expect(opcoes.map((o) => o.textContent)).toEqual([
      'Santo AndréSP',
      'Santo AndréPB',
      'Santo Antônio de JesusBA',
    ])
    expect(campo).toHaveAttribute('aria-expanded', 'true')
    expect(opcoes[0]).toHaveAttribute('aria-selected', 'true')
    expect(campo).toHaveAttribute('aria-activedescendant', opcoes[0].id)
    expect(buscar).toHaveBeenCalledWith('/api/cidades?q=Santo%20An')

    await userEvent.keyboard('{ArrowDown}')
    expect(opcoes[1]).toHaveAttribute('aria-selected', 'true')
    expect(campo).toHaveAttribute('aria-activedescendant', opcoes[1].id)
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(opcoes[2]).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')

    expect(aoMudar).toHaveBeenCalledWith(SANTO_ANTONIO)
    expect(campo).toHaveValue('Santo Antônio de Jesus / BA')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(campo).toHaveAttribute('aria-expanded', 'false')
  })

  it('escolhe com o mouse', async () => {
    const aoMudar = vi.fn()
    render(<CampoControlado buscar={apiSimulada()} aoMudar={aoMudar} />)
    await userEvent.type(screen.getByRole('combobox'), 'Santo')
    await userEvent.click(await screen.findByRole('option', { name: /André\s*PB/ }))
    expect(aoMudar).toHaveBeenCalledWith(SANTO_ANDRE_PB)
  })

  it('Esc fecha a lista e volta a mostrar a cidade escolhida', async () => {
    render(<CampoControlado buscar={apiSimulada()} inicial={CAMPINAS} />)
    const campo = screen.getByRole('combobox')
    await userEvent.clear(campo)
    await userEvent.type(campo, 'Santo')
    await screen.findByRole('listbox')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(campo).toHaveValue('Campinas / SP')
    expect(screen.getByTestId('escolhida')).toHaveTextContent('Campinas / SP')
  })

  it('com uma letra não busca', async () => {
    const buscar = apiSimulada()
    render(<CampoControlado buscar={buscar} inicial={CAMPINAS} />)
    const campo = screen.getByRole('combobox')
    await userEvent.clear(campo)
    await userEvent.type(campo, 'S')
    await new Promise((resolver) => setTimeout(resolver, 300))
    expect(buscar).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('diz quando não acha cidade e quando a rota falha', async () => {
    const { unmount } = render(<CampoControlado buscar={apiSimulada({ cidades: [] })} />)
    await userEvent.type(screen.getByRole('combobox'), 'Xyz')
    expect(await screen.findByText(/Nenhuma cidade com esse nome/)).toBeInTheDocument()
    unmount()

    render(<CampoControlado buscar={apiSimulada({ falharCidades: true })} />)
    await userEvent.type(screen.getByRole('combobox'), 'Santo')
    expect(await screen.findByText(/Não deu para buscar as cidades agora/)).toBeInTheDocument()
  })

  it('CEP encontrado preenche a cidade', async () => {
    const buscar = apiSimulada({ cep: { '09010000': SANTO_ANDRE_SP } })
    const aoMudar = vi.fn()
    render(<CampoControlado buscar={buscar} aoMudar={aoMudar} />)
    await userEvent.click(screen.getByRole('tab', { name: 'CEP' }))
    const campo = screen.getByRole('textbox', { name: 'CEP' })
    await userEvent.type(campo, '09010000')
    expect(campo).toHaveValue('09010-000')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Santo André / SP'))
    expect(buscar).toHaveBeenCalledWith('/api/cidades/cep?cep=09010000')
    expect(aoMudar).toHaveBeenCalledWith(SANTO_ANDRE_SP)

    await userEvent.click(screen.getByRole('tab', { name: 'Cidade' }))
    expect(screen.getByRole('combobox')).toHaveValue('Santo André / SP')
  })

  it('CEP não encontrado aponta a lista de cidades', async () => {
    const aoMudar = vi.fn()
    render(<CampoControlado buscar={apiSimulada()} aoMudar={aoMudar} />)
    await userEvent.click(screen.getByRole('tab', { name: 'CEP' }))
    const campo = screen.getByRole('textbox', { name: 'CEP' })
    await userEvent.type(campo, '00000000')
    expect(await screen.findByText(/Não achamos esse CEP agora/)).toBeInTheDocument()
    expect(campo).toHaveAttribute('aria-invalid', 'true')
    expect(aoMudar).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Escolha a cidade na lista' }))
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveFocus())
  })

  it('CEP com o serviço fora vira "não encontrado"', async () => {
    const buscar = vi.fn<BuscarNaApi>(async () => json({ erro: 'fora' }, 502))
    render(
      <CampoDeCidade valor={null} aoMudar={vi.fn()} buscar={buscar} usarUltimaCidade={false} />,
    )
    await userEvent.click(screen.getByRole('tab', { name: 'CEP' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'CEP' }), '01001000')
    expect(await screen.findByText(/Não achamos esse CEP agora/)).toBeInTheDocument()
  })

  it('CEP incompleto não busca', async () => {
    const buscar = apiSimulada()
    render(
      <CampoDeCidade valor={null} aoMudar={vi.fn()} buscar={buscar} usarUltimaCidade={false} />,
    )
    await userEvent.click(screen.getByRole('tab', { name: 'CEP' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'CEP' }), '0901')
    expect(buscar).not.toHaveBeenCalled()
    expect(screen.getByText('Digite os 8 números do CEP.')).toBeInTheDocument()
  })
})
