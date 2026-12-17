// A /assinar da fase A com as rotas do checkout simuladas: nenhuma chamada real, nenhum pagamento.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { InicioDoCheckout, SituacaoDoCheckout } from '@shared/contratos/checkout'
import { INTERVALO_DA_CONSULTA_MS, type PedidoMarcado, type ResultadoDoCartao } from './fluxo'
import type { PortaDoCheckout } from './porta'
import { TelaDaFaseA } from './tela-da-fase-a'

// next/script não carrega nada no jsdom: avisa que carregou, como se o abacatepay.js tivesse vindo.
vi.mock('next/script', () => ({
  default: function ScriptSimulado({ onReady }: { onReady?: () => void }) {
    useEffect(() => onReady?.(), [onReady])
    return null
  },
}))

function abacatePaySimulado() {
  const tokenizar = vi.fn(async () => ({ token: 'ctok_simulado' }))
  window.AbacatePay = {
    create: () => ({ mount: async () => {}, tokenize: tokenizar, destroy: () => {} }),
  }
  return { tokenizar }
}

const AGORA = Date.UTC(2026, 11, 17, 15)

const CRESCIMENTO_COM_AGENTE: PedidoMarcado = {
  escolha: { plano: 'crescimento', agentesAdicionais: 1, pacotesDeEmpresasExtras: 0 },
  ultimoPlano: 'crescimento',
}

function portaSimulada(opcoes: {
  inicio?: InicioDoCheckout
  cartao?: ResultadoDoCartao
  situacoes?: SituacaoDoCheckout[]
}) {
  const situacoes = [...(opcoes.situacoes ?? [])]
  const porta = {
    iniciar: vi.fn<PortaDoCheckout['iniciar']>(async () => ({
      ok: true,
      dados: opcoes.inicio ?? { tipo: 'cartao', pagamentoId: 'pagamento-1', valorCentavos: 89_400 },
    })),
    pagarNoCartao: vi.fn<PortaDoCheckout['pagarNoCartao']>(async () => ({
      ok: true,
      dados: { resultado: opcoes.cartao ?? 'paga' },
    })),
    situacao: vi.fn<PortaDoCheckout['situacao']>(async () => ({
      ok: true,
      dados: { situacao: situacoes.shift() ?? 'aguardando' },
    })),
  } satisfies PortaDoCheckout
  return porta
}

function abrir(porta: PortaDoCheckout, agora = () => AGORA) {
  render(
    <TelaDaFaseA
      marcado={CRESCIMENTO_COM_AGENTE}
      empresa={{
        razaoSocial: 'Contábil Exemplo Ltda',
        cnpj: '00000000000100',
        celular: '11900000000',
      }}
      email="financeiro@exemplo.invalid"
      chavePublicaDoCartao="chave-publica-de-teste"
      destinoDepois="/inicio"
      porta={porta}
      buscarEndereco={async () => ({
        rua: 'Rua Exemplo',
        bairro: 'Centro',
        cidade: 'Cidade Exemplo',
        uf: 'SP',
      })}
      agora={agora}
    />,
  )
}

afterEach(() => {
  vi.useRealTimers()
  delete window.AbacatePay
})

describe('/assinar da fase A', () => {
  it('abre com o último plano e os extras marcados, e o total acompanha a escolha', async () => {
    const usuario = userEvent.setup()
    abrir(portaSimulada({}))
    expect(screen.getByRole('radio', { name: /Crescimento/ })).toBeChecked()
    expect(screen.getByText('seu último plano')).toBeInTheDocument()
    expect(screen.getByTestId('total')).toHaveTextContent('R$ 894')
    await usuario.click(
      screen.getByRole('button', { name: 'Pôr mais um: +500 empresas abordadas' }),
    )
    expect(screen.getByTestId('total')).toHaveTextContent('R$ 991')
    expect(screen.getByText('3 agentes · 2.000 empresas por mês')).toBeInTheDocument()
  })

  it('Pix: gera o copia e cola com o endereço e muda sozinha quando o pagamento cai', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const porta = portaSimulada({
      inicio: {
        tipo: 'pix',
        pagamentoId: 'pagamento-1',
        valorCentavos: 89_400,
        copiaECola: '00020126exemplo-ficticio',
        expiraEm: AGORA + 30 * 60_000,
      },
      situacoes: ['aguardando', 'paga'],
    })
    abrir(porta)
    await usuario.click(screen.getByRole('button', { name: 'Continuar para o pagamento' }))
    await usuario.type(screen.getByLabelText('CEP'), '01001000')
    await waitFor(() => expect(screen.getByLabelText('Rua')).toHaveValue('Rua Exemplo'))
    await usuario.type(screen.getByLabelText('Número'), '1')
    await usuario.click(screen.getByRole('button', { name: 'Gerar Pix de R$ 894' }))

    expect(porta.iniciar).toHaveBeenCalledWith(
      CRESCIMENTO_COM_AGENTE.escolha,
      'pix',
      expect.objectContaining({ cep: '01001000', numero: '1', uf: 'SP' }),
    )
    expect(await screen.findByLabelText('Pix copia e cola')).toHaveValue('00020126exemplo-ficticio')

    await act(() => vi.advanceTimersByTimeAsync(INTERVALO_DA_CONSULTA_MS * 2))
    expect(await screen.findByText('Pagamento confirmado')).toBeInTheDocument()
    expect(screen.getByText('Crescimento + 1 agente adicional')).toBeInTheDocument()
  })

  it('Pix vencido em 30 minutos: avisa que nada foi cobrado e gera de novo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let agora = AGORA
    const porta = portaSimulada({
      inicio: {
        tipo: 'pix',
        pagamentoId: 'pagamento-1',
        valorCentavos: 89_400,
        copiaECola: '00020126exemplo-ficticio',
        expiraEm: AGORA + 30 * 60_000,
      },
    })
    abrir(porta, () => agora)
    await usuario.click(screen.getByRole('button', { name: 'Continuar para o pagamento' }))
    await usuario.click(screen.getByRole('button', { name: 'Gerar Pix de R$ 894' }))
    await screen.findByLabelText('Pix copia e cola')

    agora += 31 * 60_000
    await act(() => vi.advanceTimersByTimeAsync(INTERVALO_DA_CONSULTA_MS))
    expect(await screen.findByText('O Pix venceu.')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Gerar de novo' }))
    expect(porta.iniciar).toHaveBeenCalledTimes(2)
  })

  it('cartão recusado: mostra o recado, deixa tentar de novo ou ir para o Pix', async () => {
    const usuario = userEvent.setup()
    const { tokenizar } = abacatePaySimulado()
    const porta = portaSimulada({ cartao: 'recusada' })
    abrir(porta)
    await usuario.click(screen.getByRole('button', { name: 'Continuar para o pagamento' }))
    await usuario.click(screen.getByRole('radio', { name: 'Cartão' }))
    await usuario.click(await screen.findByRole('button', { name: 'Pagar R$ 894' }))

    expect(tokenizar).toHaveBeenCalledWith(
      expect.objectContaining({ taxId: '00000000000100', cellphone: '11900000000' }),
    )
    expect(porta.pagarNoCartao).toHaveBeenCalledWith({
      pagamentoId: 'pagamento-1',
      token: 'ctok_simulado',
      celular: null,
    })
    expect(await screen.findByText('O cartão foi recusado.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Pagar com Pix Automático' }))
    expect(screen.getByRole('radio', { name: 'Pix Automático' })).toBeChecked()
  })

  it('cartão sem resposta na hora: confirma e espera a situação', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    abacatePaySimulado()
    abrir(portaSimulada({ cartao: 'confirmando', situacoes: ['paga'] }))
    await usuario.click(screen.getByRole('button', { name: 'Continuar para o pagamento' }))
    await usuario.click(screen.getByRole('radio', { name: 'Cartão' }))
    await usuario.click(await screen.findByRole('button', { name: 'Pagar R$ 894' }))

    expect(await screen.findByText('Confirmando o pagamento')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(INTERVALO_DA_CONSULTA_MS))
    expect(await screen.findByText('Pagamento confirmado')).toBeInTheDocument()
  })
})
