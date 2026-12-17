import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { buttonVariants } from '@/components/ui/button'

import { BarraInferior } from './barra-inferior'
import { Confirmacao } from './confirmacao'
import { BotaoDeEnviar, CampoDeMarcar, CampoDeTexto, Formulario, useFormulario } from './formulario'
import { IndicadorDoNumero } from './indicador-do-numero'
import { iniciais } from './menu-do-usuario'
import { itemEstaAtivo, itensDaLateral, NAVEGACAO, textoDoSelo } from './navegacao'

vi.mock('next/navigation', () => ({
  usePathname: () => '/empresas-novas',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))

const USUARIO = { nome: 'Maria da Silva', email: 'maria@exemplo.com.br', imagem: null }

describe('navegação', () => {
  it('"Buscar" é a entrada das duas buscas: acende também em /empresas-novas', () => {
    const buscar = NAVEGACAO.find((item) => item.href === '/buscar')!
    expect(itemEstaAtivo(buscar, '/buscar')).toBe(true)
    expect(itemEstaAtivo(buscar, '/empresas-novas')).toBe(true)
    expect(NAVEGACAO.some((item) => item.href === '/empresas-novas')).toBe(false)
  })

  it('acende o item da rota atual e das rotas de dentro dela', () => {
    const ativo = (caminho: string) =>
      NAVEGACAO.filter((item) => itemEstaAtivo(item, caminho)).map((item) => item.rotulo)

    expect(ativo('/inicio')).toEqual(['Início'])
    expect(ativo('/campanhas/abc')).toEqual(['Campanhas'])
    expect(ativo('/conta')).toEqual(['Conta'])
    expect(ativo('/contabilidade')).toEqual([])
  })

  it('o funil acende Conversas', () => {
    const conversas = NAVEGACAO.find((item) => item.href === '/conversas')!
    expect(itemEstaAtivo(conversas, '/funil')).toBe(true)
  })

  it('o selo mostra até 99 e depois "99+"', () => {
    expect(textoDoSelo(3)).toBe('3')
    expect(textoDoSelo(99)).toBe('99')
    expect(textoDoSelo(100)).toBe('99+')
  })

  it('na barra lateral, "Agente" e "Número" vêm logo abaixo de "Conversas"', () => {
    const nomes = itensDaLateral().map((item) => item.rotulo)
    expect(nomes).toEqual(['Início', 'Buscar', 'Campanhas', 'Conversas', 'Agente', 'Número'])
  })
})

describe('barra de baixo (celular)', () => {
  const barra = () => within(screen.getByRole('navigation', { name: 'Principal' }))

  it('sai do celular com o teclado aberto e quando a página tem um elemento com data-tela-cheia', () => {
    render(<BarraInferior usuario={USUARIO} estadoDoNumero="conectado" />)
    expect(document.querySelector('[data-slot="barra-inferior"]')).toHaveClass(
      'teclado-aberto:hidden',
      '[body:has([data-tela-cheia])_&]:hidden',
    )
  })

  it('"Mais" abre a folha: quem é a pessoa, Agente, Conta, Número com o estado, Suporte e "Sair da conta"', async () => {
    render(<BarraInferior usuario={USUARIO} estadoDoNumero="pausado" />)
    await userEvent.click(barra().getByRole('button', { name: /^Mais/ }))

    const folha = within(await screen.findByRole('dialog', { name: 'Mais' }))
    expect(folha.getByText('Maria da Silva')).toBeVisible()
    expect(folha.getByText('maria@exemplo.com.br')).toBeVisible()
    const links = folha.getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/agente',
      '/conta',
      '/numero',
      '/ajuda',
    ])
    expect(links[0]).toHaveTextContent('Agente')
    expect(links[1]).toHaveTextContent('Conta')
    expect(links[2]).toHaveTextContent('Número: Pausado')
    expect(links[3]).toHaveTextContent('Suporte')
    expect(folha.queryByRole('link', { name: /Empresas|Ajuda/ })).not.toBeInTheDocument()

    // "Sair da conta" vem por último, depois do fio.
    const sair = folha.getByRole('button', { name: 'Sair da conta' })
    expect(folha.getByRole('separator').compareDocumentPosition(sair)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })
})

describe('menu do usuário', () => {
  it('monta as iniciais com o primeiro e o último nome', () => {
    expect(iniciais('Maria da Silva')).toBe('MS')
    expect(iniciais('  joão ')).toBe('J')
    expect(iniciais('')).toBe('?')
  })
})

describe('pílula do número', () => {
  it.each([
    ['conectado', 'Número conectado', 'Conectado', 'bg-sinal-verde'],
    [null, 'Conecte seu número', 'Sem número', 'bg-sinal-cinza'],
  ] as const)(
    'no estado %s mostra bolinha e palavra, e leva para a tela Número',
    (estado, frase, palavra, ponto) => {
      render(<IndicadorDoNumero estado={estado} />)
      const link = screen.getByRole('link', { name: new RegExp(frase) })
      expect(link).toHaveAttribute('href', '/numero')
      expect(link).toHaveAttribute('data-estado', estado ?? 'nenhum')
      // Nunca só a cor: a palavra vai junto da bolinha.
      expect(link).toHaveTextContent(palavra)
      expect(link.querySelector('[aria-hidden="true"]')).toHaveClass(ponto)
    },
  )
})

describe('link com cara de botão', () => {
  const classes = (texto: string) => texto.split(/\s+/)

  it('o contorno sai com a borda, sem a borda transparente da base por cima', () => {
    const contorno = classes(buttonVariants({ variant: 'outline' }))
    expect(contorno).toContain('border-input')
    expect(contorno).toContain('border-[1.5px]')
    expect(contorno).not.toContain('border-transparent')
  })

  it('as outras variantes continuam com a borda transparente, e a classe extra entra resolvida', () => {
    expect(classes(buttonVariants())).toContain('border-transparent')
    const fantasma = classes(buttonVariants({ variant: 'ghost', size: 'sm', className: 'h-12' }))
    expect(fantasma).toContain('h-12')
    expect(fantasma).not.toContain('h-9')
  })
})

describe('confirmação', () => {
  it('só age depois do sim e fecha quando termina', async () => {
    const confirmar = vi.fn().mockResolvedValue(undefined)
    const mudar = vi.fn()
    render(
      <Confirmacao
        aberta
        aoMudar={mudar}
        titulo="Pausar esta campanha?"
        descricao="As conversas em andamento continuam."
        textoConfirmar="Sim, pausar"
        aoConfirmar={confirmar}
      />,
    )

    expect(screen.getByRole('alertdialog', { name: 'Pausar esta campanha?' })).toBeVisible()
    expect(confirmar).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Sim, pausar' }))
    expect(confirmar).toHaveBeenCalledOnce()
    await waitFor(() => expect(mudar).toHaveBeenCalledWith(false))
  })

  it('voltar fecha sem agir', async () => {
    const confirmar = vi.fn()
    const mudar = vi.fn()
    render(<Confirmacao aberta aoMudar={mudar} titulo="Sair?" aoConfirmar={confirmar} />)

    await userEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(mudar).toHaveBeenCalledWith(false)
    expect(confirmar).not.toHaveBeenCalled()
  })

  it('se a ação falhar, a janela continua aberta', async () => {
    const mudar = vi.fn()
    render(
      <Confirmacao
        aberta
        aoMudar={mudar}
        titulo="Pausar?"
        aoConfirmar={() => Promise.reject(new Error('falhou'))}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar' })).toBeEnabled())
    expect(mudar).not.toHaveBeenCalled()
  })
})

describe('formulário', () => {
  const esquema = z.object({
    nicho: z.string().trim().min(2, 'Diga que tipo de empresa você procura.'),
    semSite: z.boolean(),
  })

  function Busca({
    aoEnviar,
    nicho = '',
  }: {
    aoEnviar: (valores: z.output<typeof esquema>) => void
    nicho?: string
  }) {
    const formulario = useFormulario(esquema, { nicho, semSite: true })
    return (
      <Formulario formulario={formulario} aoEnviar={aoEnviar}>
        <CampoDeTexto nome="nicho" rotulo="Tipo de empresa" ajuda="Ex.: barbearia" />
        <CampoDeMarcar nome="semSite" rotulo="Só empresas sem site" />
        <BotaoDeEnviar>Buscar</BotaoDeEnviar>
      </Formulario>
    )
  }

  it('mostra o erro do esquema e não envia', async () => {
    const enviar = vi.fn()
    render(<Busca aoEnviar={enviar} />)

    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Diga que tipo de empresa você procura.',
    )
    expect(screen.getByLabelText('Tipo de empresa')).toBeInvalid()
    expect(enviar).not.toHaveBeenCalled()
  })

  it('envia os valores validados', async () => {
    const enviar = vi.fn()
    render(<Busca aoEnviar={enviar} />)

    await userEvent.type(screen.getByLabelText('Tipo de empresa'), '  barbearia ')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Só empresas sem site' }))
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    await waitFor(() => expect(enviar).toHaveBeenCalledOnce())
    expect(enviar.mock.calls[0][0]).toEqual({ nicho: 'barbearia', semSite: false })
  })

  it('o campo apagado antes da hidratação continua apagado', async () => {
    const enviar = vi.fn()
    const raiz = document.createElement('div')
    raiz.innerHTML = renderToString(<Busca aoEnviar={enviar} nicho="academia" />)
    document.body.append(raiz)
    const raizDoReact = { atual: null as ReturnType<typeof hydrateRoot> | null }
    try {
      ;(raiz.querySelector('input[name="nicho"]') as HTMLInputElement).value = ''
      await act(async () => {
        raizDoReact.atual = hydrateRoot(raiz, <Busca aoEnviar={enviar} nicho="academia" />)
      })
      await userEvent.click(within(raiz).getByRole('button', { name: 'Buscar' }))

      expect(await within(raiz).findByRole('alert')).toHaveTextContent(
        'Diga que tipo de empresa você procura.',
      )
      expect(within(raiz).getByLabelText('Tipo de empresa')).toHaveValue('')
      expect(enviar).not.toHaveBeenCalled()
    } finally {
      act(() => raizDoReact.atual?.unmount())
      raiz.remove()
    }
  })
})
