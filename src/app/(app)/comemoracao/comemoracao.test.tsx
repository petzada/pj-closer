import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComemoracaoDaPrimeiraResposta } from '@shared/db/repos/comemoracao/comemoracao'
import { Comemoracao, quandoRespondeu, textosDaComemoracao } from './comemoracao'

// 25/11/2026, 17h em Brasília.
const AGORA = Date.UTC(2026, 10, 25, 20, 0)

const BASE: ComemoracaoDaPrimeiraResposta = {
  conversaId: 'conversa-1',
  empresa: 'Studio Bela Unha',
  onde: 'Manicure · Campinas',
  resposta: 'Oi! Quanto fica um site com agendamento online?',
  respondeuEm: Date.UTC(2026, 10, 25, 17, 2),
  abordadas: 23,
  dias: 4,
  precisaDeVoce: false,
  comInteresse: false,
  responderam: 1,
  outras: [],
}

afterEach(() => vi.unstubAllGlobals())

function preparar(comemoracao: ComemoracaoDaPrimeiraResposta = BASE) {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  render(<Comemoracao comemoracao={comemoracao} agora={AGORA} />)
  return fetch
}

describe('Comemoracao', () => {
  it('mostra a empresa, o que ela respondeu, o esforço e leva à conversa; grava que viu', async () => {
    const fetch = preparar()
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Studio Bela Unha respondeu!' })).toBeTruthy()
    expect(screen.getByText('O PJ Closer já respondeu e segue a conversa.')).toBeTruthy()
    expect(screen.getByText('Oi! Quanto fica um site com agendamento online?')).toBeTruthy()
    expect(screen.getByText('hoje, 14:02')).toBeTruthy()

    const abrir = screen.getByRole('link', { name: 'Abrir a conversa' })
    expect(abrir).toHaveAttribute('href', '/conversas?conversa=conversa-1')
    abrir.addEventListener('click', (evento) => evento.preventDefault())
    await userEvent.click(abrir)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      '/api/conta/comemoracao',
      expect.objectContaining({ method: 'POST' }),
    )
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('"Agora não" fecha e grava uma vez só', async () => {
    const fetch = preparar()
    await userEvent.click(await screen.findByRole('button', { name: 'Agora não' }))
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('primeira resposta com interesse: o botão chama para responder', async () => {
    preparar({ ...BASE, empresa: 'Pet Shop Patinhas', comInteresse: true, precisaDeVoce: true })
    expect(
      await screen.findByRole('heading', { name: 'Pet Shop Patinhas quer um orçamento!' }),
    ).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Responder agora' })).toBeTruthy()
    // Quando a vez é da pessoa, a tela diz.
    expect(screen.getByText('A conversa agora é sua.')).toBeTruthy()
  })
})

describe('textos da comemoração', () => {
  it('várias respostas: a primeira em destaque e as outras numa linha', () => {
    const textos = textosDaComemoracao({
      ...BASE,
      responderam: 3,
      outras: ['Padaria Pão Quente', 'Clínica Sorriso Leve'],
    })
    expect(textos.titulo).toBe('3 empresas responderam!')
    expect(textos.esforco).toEqual({
      antes: 'A primeira foi a ',
      destaque: 'Studio Bela Unha',
      depois: ', depois de 23 empresas abordadas em 4 dias.',
    })
    expect(textos.tambem).toBe('Padaria Pão Quente e Clínica Sorriso Leve também responderam.')
    expect(textos.secundario).toBe('Ver todas as conversas')

    expect(textosDaComemoracao({ ...BASE, responderam: 2, outras: ['B'] }).tambem).toBe(
      'B também respondeu.',
    )
    expect(textosDaComemoracao({ ...BASE, responderam: 5, outras: ['B', 'C'] }).tambem).toBe(
      'B, C e mais 2 empresas também responderam.',
    )
  })

  it('singular no esforço', () => {
    expect(
      textosDaComemoracao({ ...BASE, responderam: 2, outras: ['B'], abordadas: 1, dias: 1 })
        .esforco,
    ).toMatchObject({ depois: ', depois de 1 empresa abordada em 1 dia.' })
  })

  it('quando respondeu, no horário de Brasília', () => {
    expect(quandoRespondeu(Date.UTC(2026, 10, 24, 19, 20), AGORA)).toBe('ontem, 16:20')
    expect(quandoRespondeu(Date.UTC(2026, 10, 20, 12, 10), AGORA)).toBe('20/11, 09:10')
  })
})
