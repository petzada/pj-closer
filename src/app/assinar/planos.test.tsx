// O `/assinar` com os planos Essencial e Completo (decisões, seção 20): só com a chave
// `configuracoes.planos` ligada a tela recebe `planos`. Sem ela, valem os testes de `assinar.test.tsx`.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { OfertaDeAssinatura } from '@/app/api/assinatura/_lib/tratadores'
import { TelaDeAssinar, type PlanosNoAssinar } from './assinar'
import { portaDasRotas, type PortaDePagamento } from './pagamento'
import { precoNoBloco } from './tela-do-plano'

const navegar = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => navegar }))
vi.mock('next/script', () => ({
  default: function ScriptSimulado({ onReady }: { onReady?: () => void }) {
    useEffect(() => onReady?.(), [onReady])
    return null
  },
}))

/** abacatepay.js simulado: o cartão "digitado" no quadro vira um token de uso único. */
function abacatePaySimulado() {
  const montar = vi.fn<(seletor: string) => Promise<void>>(async () => {})
  const criar = vi.fn((opcoes: unknown) => {
    void opcoes
    return { mount: montar, tokenize: async () => ({ token: 'ctok_simulado' }), destroy: vi.fn() }
  })
  window.AbacatePay = { create: criar }
  return { criar, montar }
}

const OFERTA: OfertaDeAssinatura = {
  vagaGarantida: false,
  precoCentavos: 6_799,
  precoCheioCentavos: 9_700,
}

/** Os preços de tabela, como a página os monta para quem nunca pagou. */
function planos(inicial: PlanosNoAssinar['inicial'] = 'crescimento'): PlanosNoAssinar {
  return {
    inicial,
    precos: {
      crescimento: {
        mensalCentavos: 11_990,
        anualCentavos: 59_900,
      },
      inicial: {
        mensalCentavos: 6_799,
        anualCentavos: 34_200,
      },
    },
  }
}

function abrir(
  extras: Partial<PortaDePagamento> = {},
  props: Partial<Parameters<typeof TelaDeAssinar>[0]> = {},
) {
  const porta: PortaDePagamento = {
    disponivel: vi.fn(async () => true),
    iniciarPix: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
    prepararCartao: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
    assinarComCartao: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
    jaConfirmou: vi.fn(async () => false),
    ...extras,
  }
  const medir = { passo: vi.fn(), erro: vi.fn() }
  render(
    <TelaDeAssinar
      oferta={OFERTA}
      situacao="sem_assinatura"
      email="ana@teste.invalid"
      nome="Ana Souza"
      chavePublicaDoCartao="pk_teste"
      planos={planos()}
      porta={porta}
      medir={medir}
      {...props}
    />,
  )
  return { porta, medir }
}

afterEach(() => {
  vi.unstubAllGlobals()
  navegar.refresh.mockClear()
  delete window.AbacatePay
})

describe('/assinar com os dois planos', () => {
  it('abre no Completo; o Essencial escolhido vai ao Pix com o preço dele', async () => {
    const usuario = userEvent.setup({ delay: null })
    const { porta, medir } = abrir({
      iniciarPix: vi.fn(async () => ({
        tipo: 'aguardando' as const,
        copiaECola: '000201',
        linkDoQrCode: null,
        valorCentavos: 6_799,
        validoAte: null,
      })),
    })
    expect(screen.getByRole('radio', { name: /^Completo/ })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Continuar com o Completo' })).toBeInTheDocument()

    await usuario.click(screen.getByRole('radio', { name: /^Essencial/ }))
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Essencial' }))
    expect((await screen.findAllByText('Essencial · R$ 67,99 por mês')).length).toBeGreaterThan(0)
    expect(medir.passo).toHaveBeenCalledWith('escolheu_pix', 'inicial, mensal')

    await usuario.type(screen.getByLabelText('CPF'), '123.456.789-09')
    await usuario.type(screen.getByLabelText('CEP'), '01310-100')
    await usuario.type(screen.getByLabelText('Rua'), 'Av. Paulista')
    await usuario.type(screen.getByLabelText('Bairro'), 'Bela Vista')
    await usuario.type(screen.getByLabelText('Cidade'), 'São Paulo')
    await usuario.type(screen.getByLabelText('Estado'), 'sp')
    await usuario.click(screen.getByRole('button', { name: 'Gerar Pix · R$ 67,99' }))
    await waitFor(() =>
      expect(porta.iniciarPix).toHaveBeenCalledWith(
        expect.objectContaining({ cpf: '12345678909' }),
        'inicial',
      ),
    )
    // O Pix aberto, na tela escura: o código fica aqui e o QR code, na página do provedor.
    expect(await screen.findByRole('heading', { name: 'Pague com Pix' })).toBeInTheDocument()
    expect(screen.getByLabelText('Código Pix copia e cola')).toBeInTheDocument()
  })

  it('anual: as parcelas preparam de novo com o total; chave desligada no meio volta à escolha, sem cobrar', async () => {
    const usuario = userEvent.setup({ delay: null })
    abacatePaySimulado()
    const prepararCartao = vi
      .fn<PortaDePagamento['prepararCartao']>()
      .mockResolvedValueOnce({ tipo: 'pronto', valorCentavos: 59_900, plano: 'crescimento' })
      .mockResolvedValueOnce({ tipo: 'plano_indisponivel' })
    abrir({ prepararCartao }, { anualDisponivel: true, cicloInicial: 'anual' })
    expect(screen.getAllByRole('button', { name: /^Anual, 58% de desconto/ })[0]).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('radio', { name: /^Completo.*R\$ 599/ })).toBeChecked()
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Completo' }))
    expect(prepararCartao).toHaveBeenCalledWith({
      ciclo: 'anual',
      parcelas: 1,
      plano: 'crescimento',
    })

    // Até 3x no Completo: cada troca de parcelas prepara o cartão de novo com o total.
    await usuario.click(await screen.findByRole('button', { name: '3x de R$ 205,07' }))
    expect(prepararCartao).toHaveBeenLastCalledWith({
      ciclo: 'anual',
      parcelas: 3,
      plano: 'crescimento',
    })

    // O recado diz que nada foi cobrado e recebe o foco.
    const recado = await screen.findByText('Os planos mudaram')
    expect(screen.getByText(/Nada foi cobrado/)).toBeInTheDocument()
    await waitFor(() => expect(recado.closest('[tabindex="-1"]')).toHaveFocus())
    expect(navegar.refresh).toHaveBeenCalled()
  })

  it('Pix com a reserva em outro plano: o mesmo aviso do cartão, sem mostrar o código', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir({
      iniciarPix: vi.fn(async () => ({
        tipo: 'aguardando' as const,
        copiaECola: '000201',
        linkDoQrCode: null,
        valorCentavos: 6_799,
        validoAte: null,
        plano: 'inicial' as const,
      })),
    })
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Completo' }))
    await usuario.type(await screen.findByLabelText('CPF'), '123.456.789-09')
    await usuario.type(screen.getByLabelText('CEP'), '01310-100')
    await usuario.type(screen.getByLabelText('Rua'), 'Av. Paulista')
    await usuario.type(screen.getByLabelText('Bairro'), 'Bela Vista')
    await usuario.type(screen.getByLabelText('Cidade'), 'São Paulo')
    await usuario.type(screen.getByLabelText('Estado'), 'sp')
    await usuario.click(screen.getByRole('button', { name: 'Gerar Pix · R$ 119,90' }))
    expect(await screen.findByRole('radio', { name: /^Completo/ })).toBeChecked()
    expect(screen.queryByText('000201')).not.toBeInTheDocument()
  })

  it('anual fora do ar no meio da compra: a saída é o mensal do plano marcado', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir(
      { prepararCartao: vi.fn(async () => ({ tipo: 'anual_indisponivel' as const })) },
      { anualDisponivel: true, cicloInicial: 'anual' },
    )
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Completo' }))
    expect(await screen.findByText('O plano anual não está disponível agora')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Completo.*R\$ 119,90/ })).toBeChecked()
    expect(screen.queryAllByRole('button', { name: /^Anual/ })).toHaveLength(0)
  })

  it('anual na aba do Pix: mudar para o mensal com o Pix fora do ar volta à escolha do mensal, sem o cartão do anual', async () => {
    const usuario = userEvent.setup({ delay: null })
    abacatePaySimulado()
    const disponivel = vi.fn(async (meio: string) => meio === 'cartao')
    const assinarComCartao = vi.fn<PortaDePagamento['assinarComCartao']>()
    abrir(
      {
        disponivel,
        assinarComCartao,
        prepararCartao: vi.fn(async () => ({
          tipo: 'pronto' as const,
          valorCentavos: 59_900,
          plano: 'crescimento' as const,
        })),
      },
      { anualDisponivel: true, cicloInicial: 'anual' },
    )
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Completo' }))
    await usuario.click((await screen.findAllByRole('button', { name: 'Pix Automático' }))[0]!)
    await usuario.click(screen.getByRole('button', { name: /^Mudar para o mensal · R\$ 119,90/ }))

    expect(
      await screen.findByText('O Pix Automático não está disponível agora'),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Completo.*R\$ 119,90/ })).toBeChecked()
    expect(screen.queryByTestId('cartao-seguro')).not.toBeInTheDocument()
    expect(assinarComCartao).not.toHaveBeenCalled()
  })

  it('assinatura vencida: a tela escura vem antes da escolha do plano', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir({}, { situacao: 'vencida_leitura' })
    expect(screen.getByRole('heading', { name: 'Sua assinatura venceu' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /^Completo/ })).not.toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Voltar a assinar' }))
    expect(screen.getByRole('radio', { name: /^Completo/ })).toBeChecked()
  })
})

describe('porta de pagamento com os planos', () => {
  function simularApi(rotas: Record<string, { corpo?: unknown; status?: number }>) {
    const api = vi.fn(async (...[caminho]: [string, RequestInit?]) => {
      const rota = rotas[caminho]
      if (!rota) return new Response('', { status: 404 })
      return Response.json(rota.corpo ?? {}, { status: rota.status ?? 200 })
    })
    vi.stubGlobal('fetch', api)
    return api
  }
  const PAGADOR = {
    cpf: '12345678909',
    endereco: { cep: '01310100', rua: 'R', numero: 's/n', bairro: 'B', cidade: 'C', uf: 'SP' },
  }
  const corpoDe = (api: ReturnType<typeof simularApi>, n: number) =>
    JSON.parse(String(api.mock.calls[n]?.[1]?.body)) as Record<string, unknown>

  it('medição do cartão (#676): a aba, o começo do preenchimento e a tentativa antes do token', async () => {
    const usuario = userEvent.setup({ delay: null })
    // O banco não confirma a compra: a tentativa fica registrada mesmo sem token.
    const tokenizar = vi.fn(async () => {
      throw Object.assign(new Error('3ds'), { code: 'THREE_DS_FAILED' })
    })
    window.AbacatePay = {
      create: () => ({ mount: async () => {}, tokenize: tokenizar, destroy: vi.fn() }),
    }
    const { porta, medir } = abrir({
      prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 11_990 })),
    })
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Completo' }))
    // A tela abre na aba do Pix; a pessoa toca na do cartão.
    await usuario.click((await screen.findAllByRole('button', { name: 'Cartão' }))[0]!)
    const botao = await screen.findByRole('button', { name: 'Assinar · R$ 119,90' })
    await waitFor(() => expect(botao).toBeEnabled())
    await usuario.type(screen.getByLabelText('CPF do titular'), '123.456.789-09')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    await usuario.click(botao)
    expect(await screen.findByText(/O seu banco não confirmou a compra/)).toBeInTheDocument()

    const passos = medir.passo.mock.calls.map(([passo]) => passo)
    const doCartao = passos.filter(
      (p) => p !== 'visitou' && !p.startsWith('pix') && p !== 'escolheu_pix',
    )
    expect(doCartao).toEqual([
      'cartao_aba',
      'escolheu_cartao',
      'cartao_formulario',
      'cartao_quadro_pronto',
      // Uma vez por formulário aberto, por mais campos que a pessoa toque.
      'cartao_digitou',
      'cartao_tentou',
      'cartao_token_falhou',
    ])
    // Nenhum dado do cartão nem de quem paga vai junto dos passos novos.
    for (const [passo, detalhe] of medir.passo.mock.calls) {
      if (passo === 'cartao_digitou' || passo === 'cartao_tentou') expect(detalhe).toBeUndefined()
    }
    expect(porta.assinarComCartao).not.toHaveBeenCalled()
  })

  it('medição do cartão (#676): trocar as parcelas não conta como começar a preencher', async () => {
    const usuario = userEvent.setup({ delay: null })
    abacatePaySimulado()
    const { medir } = abrir(
      {
        prepararCartao: vi.fn(async () => ({
          tipo: 'pronto' as const,
          valorCentavos: 59_900,
          plano: 'crescimento' as const,
        })),
      },
      { anualDisponivel: true, cicloInicial: 'anual' },
    )
    await usuario.click(screen.getByRole('button', { name: 'Continuar com o Completo' }))
    await usuario.click(await screen.findByRole('button', { name: '3x de R$ 205,07' }))
    expect(medir.passo).not.toHaveBeenCalledWith('cartao_digitou')
    await usuario.click(screen.getByLabelText('CPF do titular'))
    expect(medir.passo).toHaveBeenCalledWith('cartao_digitou')
  })

  it('o plano escolhido vai no corpo do Pix, do preparo e da cobrança do cartão', async () => {
    const api = simularApi({
      '/api/pagamento/pix/iniciar': {
        corpo: {
          situacao: 'aguardando_autorizacao',
          copiaECola: '0002',
          valorCentavos: 11_990,
          plano: 'crescimento',
        },
      },
      '/api/pagamento/cartao/preparar': {
        corpo: { resultado: 'reservada', valorCentavos: 11_990, plano: 'crescimento' },
      },
      '/api/pagamento/cartao': { corpo: { resultado: 'pago' } },
    })
    const porta = portaDasRotas('pk_teste')
    expect(await porta.iniciarPix(PAGADOR, 'crescimento')).toMatchObject({ plano: 'crescimento' })
    const escolha = { ciclo: 'mensal', parcelas: 1, plano: 'crescimento' } as const
    expect(await porta.prepararCartao(escolha)).toEqual({
      tipo: 'pronto',
      valorCentavos: 11_990,
      plano: 'crescimento',
    })
    await porta.assinarComCartao({
      token: 'ctok_teste',
      cpf: '1',
      celular: '2',
      valorCentavos: 11_990,
      escolha,
    })
    expect(corpoDe(api, 0).plano).toBe('crescimento')
    expect(corpoDe(api, 1)).toEqual(escolha)
    expect(corpoDe(api, 2).plano).toBe('crescimento')
  })

  it('chave desligada no meio (409) e plano não reconhecido (400): plano indisponível, nada cobrado', async () => {
    simularApi({
      '/api/pagamento/pix/iniciar': {
        status: 409,
        corpo: { situacao: 'plano_indisponivel', erro: 'O plano Completo não está disponível.' },
      },
      '/api/pagamento/cartao/preparar': {
        status: 400,
        corpo: { resultado: 'plano_invalido', erro: 'Escolha o plano Essencial ou o Completo.' },
      },
    })
    const porta = portaDasRotas('pk_teste')
    expect(await porta.iniciarPix(PAGADOR, 'crescimento')).toEqual({ tipo: 'plano_indisponivel' })
    expect(
      await porta.prepararCartao({ ciclo: 'mensal', parcelas: 1, plano: 'crescimento' }),
    ).toEqual({ tipo: 'plano_indisponivel', invalido: true })
  })
})

describe('o preço no bloco do plano', () => {
  it('desconto da conta: o preço cheio vai riscado; o anual não risca', () => {
    const base = { mensalCentavos: 4_700, anualCentavos: 34_200 }
    const desconto = { cheioCentavos: 6_799, validoAte: 1 }
    expect(precoNoBloco({ ...base, desconto }, 'mensal')).toEqual({
      preco: 'R$ 47',
      periodo: 'por mês',
      riscado: 'R$ 67,99',
    })
    expect(precoNoBloco({ ...base, desconto }, 'anual')).not.toHaveProperty('riscado')
    expect(precoNoBloco(base, 'mensal')).not.toHaveProperty('riscado')
  })
})
