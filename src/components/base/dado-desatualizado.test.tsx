import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import useSWR, { SWRConfig } from 'swr'
import { describe, expect, it } from 'vitest'

import {
  DadoDesatualizado,
  textoDoDadoDesatualizado,
  useUltimaAtualizacao,
} from './dado-desatualizado'

/** Uma tela que se atualiza sozinha, como as do PJ Closer: swr + a linha de "sem conexão". */
function Tela({ buscar }: { buscar: () => Promise<string> }) {
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao()
  const { data, error, mutate } = useSWR('tela', buscar, {
    onSuccess: marcarAtualizacao,
    shouldRetryOnError: false,
  })
  return (
    <>
      <DadoDesatualizado falhou={!!error} temDado={!!data} ultimaEm={ultimaEm} />
      <p>{data ?? (error ? 'erro da tela' : 'carregando')}</p>
      <button type="button" onClick={() => void mutate().catch(() => undefined)}>
        Atualizar
      </button>
    </>
  )
}

function montar(buscar: () => Promise<string>) {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <Tela buscar={buscar} />
    </SWRConfig>,
  )
}

describe('linha de sem conexão', () => {
  it('aparece quando a atualização falha com dado na tela e some quando a próxima dá certo', async () => {
    const usuario = userEvent.setup()
    let falhar = false
    montar(async () => {
      if (falhar) throw new Error('sem internet')
      return 'dado'
    })
    expect(await screen.findByText('dado')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    falhar = true
    await usuario.click(screen.getByRole('button', { name: 'Atualizar' }))
    const linha = await screen.findByRole('status')
    expect(linha).toHaveTextContent(/^Sem conexão, mostrando o de \d{2}:\d{2}$/)
    // O dado antigo continua na tela.
    expect(screen.getByText('dado')).toBeInTheDocument()

    falhar = false
    await usuario.click(screen.getByRole('button', { name: 'Atualizar' }))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  it('não aparece quando o primeiro carregamento falha: aí vale o estado de erro da tela', async () => {
    montar(async () => {
      throw new Error('sem internet')
    })
    expect(await screen.findByText('erro da tela')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('mostra a hora da última atualização que deu certo, no fuso do navegador', () => {
    const quando = new Date(2026, 10, 30, 14, 5).getTime()
    expect(textoDoDadoDesatualizado(quando)).toBe('Sem conexão, mostrando o de 14:05')
    expect(textoDoDadoDesatualizado(null)).toBe('Sem conexão, mostrando o que já tinha carregado')
  })

  it('tela que abriu com o dado do servidor já tem a hora da primeira atualização', () => {
    function ComDadoDoServidor() {
      const [ultimaEm] = useUltimaAtualizacao(true)
      return <DadoDesatualizado falhou temDado ultimaEm={ultimaEm} />
    }
    render(<ComDadoDoServidor />)
    expect(screen.getByRole('status')).toHaveTextContent(/mostrando o de \d{2}:\d{2}$/)
  })
})
