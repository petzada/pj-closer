import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ErroDoPedido } from '@/app/(app)/numero/pedir'
import { PagarRenovacao, TELA_DE_OUTRO_CARTAO, type RenovacaoNaTela } from './pagar-renovacao'

const PODE: RenovacaoNaTela = {
  resultado: 'pode',
  valorCentavos: 6_799,
  temCartao: true,
  novaTentativaEm: Date.UTC(2026, 11, 18, 12),
}

describe('PagarRenovacao', () => {
  it('paga com o cartão guardado pelo valor lido do servidor e avisa a folha', async () => {
    const aoFicarEmDia = vi.fn()
    const pagar = vi.fn().mockResolvedValue({ resultado: 'pago' })
    render(<PagarRenovacao aoFicarEmDia={aoFicarEmDia} ler={async () => PODE} pagar={pagar} />)
    await userEvent.click(await screen.findByRole('button', { name: /Pagar agora: R\$\s?67,99/ }))
    expect(pagar).toHaveBeenCalledWith(6_799)
    await waitFor(() => expect(aoFicarEmDia).toHaveBeenCalledWith('pago'))
  })

  it('recusado de novo: diz que nada foi cobrado e o outro cartão vira a saída principal', async () => {
    const aoFicarEmDia = vi.fn()
    const pagar = vi
      .fn()
      .mockRejectedValue(new ErroDoPedido('recusado', 402, {}, { resultado: 'recusado' }))
    render(<PagarRenovacao aoFicarEmDia={aoFicarEmDia} ler={async () => PODE} pagar={pagar} />)
    await userEvent.click(await screen.findByRole('button', { name: /Pagar agora/ }))
    expect(await screen.findByText('O cartão recusou de novo')).toBeInTheDocument()
    // Um recado só: a recusa toma o lugar do "O pagamento não passou".
    expect(screen.queryByText('O pagamento não passou')).not.toBeInTheDocument()
    expect(screen.getByText(/Nada foi cobrado/)).toHaveTextContent('18 de dezembro')
    expect(screen.getByRole('link', { name: 'Usar outro cartão' })).toHaveAttribute(
      'href',
      TELA_DE_OUTRO_CARTAO,
    )
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeEnabled()
    expect(aoFicarEmDia).not.toHaveBeenCalled()
  })

  it('já estava em dia ao abrir: avisa a folha e não mostra botão', async () => {
    const aoFicarEmDia = vi.fn()
    render(
      <PagarRenovacao aoFicarEmDia={aoFicarEmDia} ler={async () => ({ resultado: 'em_dia' })} />,
    )
    await waitFor(() => expect(aoFicarEmDia).toHaveBeenCalledWith('ja_estava'))
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
