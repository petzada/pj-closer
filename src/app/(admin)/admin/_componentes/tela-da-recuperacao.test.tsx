import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { IdConta } from '@shared/contratos/conta'
import type {
  AssinanteDaRecuperacao,
  ResumoDaRecuperacao,
} from '@shared/db/repos/recuperacao/recuperacao'
import { TelaDaRecuperacao } from './tela-da-recuperacao'

const AGORA = Date.UTC(2026, 10, 16, 15, 0)

function assinante(n: number, precoCentavos: number | null = 11_760): AssinanteDaRecuperacao {
  return {
    contaId: `conta-${n}` as IdConta,
    nome: `Loja ${n}`,
    email: `loja${n}@teste.invalid`,
    percentual: 20,
    precoCentavos,
    pagaEm: AGORA,
  }
}

function resumo(mudancas: Partial<ResumoDaRecuperacao> = {}): ResumoDaRecuperacao {
  return {
    ligada: true,
    contasComOferta: 40,
    emailsEnviados: 75,
    pagas: 6,
    ativas: 4,
    emAberto: 10,
    decididas: 30,
    conversao: 6 / 30,
    assinantes: [assinante(1)],
    ...mudancas,
  }
}

/** O valor do cartão de número com o rótulo dado. */
function cartao(rotulo: string) {
  return screen.getByText(rotulo).parentElement!
}

describe('tela da recuperação', () => {
  it('mostra quem pagou com desconto e, ao lado, quem segue ativo', () => {
    render(<TelaDaRecuperacao resumo={resumo()} />)
    expect(within(cartao('Pagaram com desconto')).getByText('6')).toBeInTheDocument()
    expect(within(cartao('Ainda ativos')).getByText('4')).toBeInTheDocument()
    expect(screen.queryByText('Assinaram com desconto')).not.toBeInTheDocument()
  })

  it('a conversão é sobre as ofertas encerradas e as no prazo aparecem à parte', () => {
    render(<TelaDaRecuperacao resumo={resumo()} />)
    const conversao = cartao('Conversão')
    expect(within(conversao).getByText('20%')).toBeInTheDocument()
    expect(within(conversao).getByText('Pagaram sobre 30 ofertas encerradas')).toBeInTheDocument()
    expect(within(cartao('Em aberto')).getByText('10')).toBeInTheDocument()
  })

  it('sem oferta encerrada, a conversão fica em branco', () => {
    render(
      <TelaDaRecuperacao
        resumo={resumo({ pagas: 0, ativas: 0, decididas: 0, conversao: null, assinantes: [] })}
      />,
    )
    expect(within(cartao('Conversão')).getByText('—')).toBeInTheDocument()
    expect(screen.getByText('Ninguém assinou pela oferta ainda.')).toBeInTheDocument()
  })

  it('a coluna de preço mostra o que a pessoa pagou', () => {
    render(<TelaDaRecuperacao resumo={resumo({ assinantes: [assinante(1, 7_760)] })} />)
    const tabela = screen.getByRole('table', {
      name: 'Contas que assinaram pela oferta de recuperação',
    })
    expect(within(tabela).getByText('Preço pago')).toBeInTheDocument()
    expect(within(tabela).getByText(/77,60/)).toBeInTheDocument()
  })

  it('avisa quando a lista mostra só parte de quem pagou', () => {
    const lista = Array.from({ length: 3 }, (_, i) => assinante(i + 1))
    render(<TelaDaRecuperacao resumo={resumo({ pagas: 250, assinantes: lista })} />)
    expect(within(cartao('Pagaram com desconto')).getByText('250')).toBeInTheDocument()
    expect(screen.getByText(/Mostrando as 3 mais recentes de 250/)).toBeInTheDocument()
  })
})
