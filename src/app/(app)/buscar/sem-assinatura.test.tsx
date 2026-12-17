import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const navegar = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => navegar }))

import type { PreviaDoOnboarding } from '@/app/api/onboarding/_lib/previa'
import { NumeroSemAssinatura } from '../numero/numero-sem-assinatura'
import { BuscaSemAssinatura } from './busca-sem-assinatura'

const PREVIA: PreviaDoOnboarding = {
  nicho: 'Barbearia',
  cidade: 'Santo André',
  encontradas: 20,
  semSite: 12,
  paraAbordar: 8,
  empresas: [{ nome: 'Barbearia do Zé', categoria: 'Barbearia', site: 'sem_site', avaliacoes: 42 }],
  mensagem: { empresa: 'Barbearia do Zé', texto: 'Oi, tudo bem?' },
  tentativas: 1,
  pulada: false,
  criadaEm: 0,
}

describe('busca sem assinatura', () => {
  it('convida a assinar, mostra o formulário travado e a busca de exemplo do onboarding', () => {
    render(<BuscaSemAssinatura previa={PREVIA} emNomeDe="Marcio" />)
    expect(screen.getByText('Assine para buscar empresas')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Assinar' })).toHaveAttribute('href', '/assinar')
    expect(screen.getByText(/Sua busca de exemplo: Barbearia em Santo André/)).toBeInTheDocument()
    expect(screen.getAllByText('Barbearia do Zé').length).toBeGreaterThan(0)
    // O formulário é só de mostrar: nada vai ao Google sem assinatura.
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Buscar empresas' })).toBeNull()
  })

  it('sem prévia com resultado, chama para assinar', () => {
    render(<BuscaSemAssinatura previa={null} emNomeDe="você" />)
    expect(screen.getByRole('link', { name: 'Assinar' })).toHaveAttribute('href', '/assinar')
  })
})

describe('número sem assinatura', () => {
  it('"Conectar meu WhatsApp" leva para /assinar, sem QR code e sem falar de banimento', () => {
    render(
      <NumeroSemAssinatura
        previa={{ nicho: 'Barbearia', cidade: 'Sorocaba', empresas: [], reservadaAte: null }}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Conecte seu WhatsApp' })).toBeInTheDocument()
    expect(screen.getByText(/começando pelas de barbearia em Sorocaba/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Conectar meu WhatsApp' })).toHaveAttribute(
      'href',
      '/assinar',
    )
    expect(document.body).not.toHaveTextContent(/banid|banimento/i)
    expect(screen.queryByAltText(/QR code/)).toBeNull()
  })
})
