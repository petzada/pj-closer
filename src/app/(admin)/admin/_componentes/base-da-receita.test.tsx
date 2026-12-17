import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { BaseDaReceitaNoPainel, CargaNoPainel } from '@shared/db/repos/admin/base-da-receita'

const navegacao = vi.hoisted(() => ({ refresh: vi.fn() }))
const avisos = vi.hoisted(() => ({ sucesso: vi.fn(), erro: vi.fn(), atencao: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => navegacao }))
vi.mock('@/components/base/aviso', () => ({ avisar: avisos }))

import { CartaoDaBaseDaReceita, mesCurto } from './base-da-receita'

const NOV = Date.UTC(2026, 10, 14, 6, 12)

function carga(mudancas: Partial<CargaNoPainel>): CargaNoPainel {
  return {
    id: 1,
    mes: '2026-11',
    inicioEm: NOV,
    fimEm: NOV,
    resultado: 'ok',
    totalDeEmpresas: 4_812_330,
    telefonesDeContadorRemovidos: 182_044,
    falha: null,
    ...mudancas,
  }
}

const OK = carga({})
const FALHA = carga({
  id: 2,
  mes: '2026-12',
  inicioEm: NOV + 30 * 86_400_000,
  resultado: 'falhou',
  totalDeEmpresas: null,
  telefonesDeContadorRemovidos: null,
  falha: 'download interrompido',
})
const SEM_CARGA: BaseDaReceitaNoPainel = {
  emUso: null,
  ultima: null,
  ultimaFalha: null,
  cargas: [],
}

function simularApi(status = 200, corpo: unknown = { ok: true }) {
  const api = vi.fn<(caminho: string, pedido?: RequestInit) => Promise<Response>>(async () =>
    Response.json(corpo, { status }),
  )
  vi.stubGlobal('fetch', api)
  return api
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('cartão da base da Receita', () => {
  it('com carga ok: mês em uso, total, contadores removidos e "Em dia"', () => {
    render(
      <CartaoDaBaseDaReceita
        base={{ emUso: OK, ultima: OK, ultimaFalha: null, cargas: [OK] }}
        ligada={false}
      />,
    )
    expect(screen.getByText('Em dia')).toBeInTheDocument()
    expect(screen.getAllByText('nov/2026').length).toBeGreaterThan(0)
    expect(screen.getAllByText('4.812.330').length).toBe(2)
    expect(screen.getByText('182.044')).toBeInTheDocument()
    expect(screen.getByText('Carregada')).toBeInTheDocument()
    expect(screen.queryByText(/Última falha/)).toBeNull()
  })

  it('com falha: a base anterior segue em uso e o motivo aparece', () => {
    render(
      <CartaoDaBaseDaReceita
        base={{ emUso: OK, ultima: FALHA, ultimaFalha: FALHA, cargas: [FALHA, OK] }}
        ligada
      />,
    )
    expect(screen.getByText('Última carga falhou')).toBeInTheDocument()
    expect(screen.getByText('Falhou: download interrompido')).toBeInTheDocument()
    expect(screen.getByText(/download interrompido$/, { selector: 'p' })).toBeInTheDocument()
    // O mês em uso continua o da carga ok.
    const numeros = screen.getByText('Mês da base em uso').parentElement!
    expect(within(numeros).getByText('nov/2026')).toBeInTheDocument()
  })

  it('sem carga: diz que não há carga', () => {
    render(<CartaoDaBaseDaReceita base={SEM_CARGA} ligada={false} />)
    expect(screen.getByText('Sem carga')).toBeInTheDocument()
    expect(screen.getByText(/Nenhuma carga da Receita ainda/)).toBeInTheDocument()
    expect(screen.queryByText('Últimas cargas')).toBeNull()
  })

  it('ligar as empresas novas pede confirmação e manda o pedido', async () => {
    const usuario = userEvent.setup()
    const api = simularApi(200, { ok: true, ligada: true })
    render(<CartaoDaBaseDaReceita base={SEM_CARGA} ligada={false} />)
    expect(screen.getByText('Desligadas')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Ligar as empresas novas' }))
    expect(api).not.toHaveBeenCalled()
    await usuario.click(screen.getByRole('button', { name: 'Sim, ligar' }))
    await waitFor(() => expect(api).toHaveBeenCalled())
    const [caminho, pedido] = api.mock.calls[0]!
    expect(caminho).toBe('/api/admin/receita')
    expect(JSON.parse(String(pedido?.body))).toMatchObject({ ligada: true })
    expect(navegacao.refresh).toHaveBeenCalled()
  })

  it('desligar oferece o botão de desligar', () => {
    render(<CartaoDaBaseDaReceita base={SEM_CARGA} ligada />)
    expect(screen.getByText('Ligadas')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Desligar as empresas novas' })).toBeInTheDocument()
  })

  it('mês curto', () => {
    expect(mesCurto('2026-01')).toBe('jan/2026')
    expect(mesCurto('2026-12')).toBe('dez/2026')
  })
})
