import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { OfertaDeAssinatura } from '@/app/api/assinatura/_lib/tratadores'
import { ESPERA_ANTES_DE_SEGUIR_MS, TelaDeAssinar } from './assinar'
import { esquecerPaginasAbertas } from './pagina-do-provedor'
import { faltaNoCartao, mensagemDoErroDoCartao } from './cartao-seguro'
import {
  PAUSAS_DO_PIX_INSTAVEL_MS,
  cancelarAssinatura,
  portaDasRotas,
  type PortaDePagamento,
} from './pagamento'

const navegar = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => navegar }))

// next/script não carrega nada no jsdom: avisa que carregou, como se o abacatepay.js tivesse vindo.
vi.mock('next/script', () => ({
  default: function ScriptSimulado({ onReady }: { onReady?: () => void }) {
    useEffect(() => onReady?.(), [onReady])
    return null
  },
}))

/** abacatepay.js simulado: o cartão "digitado" no quadro vira um token de uso único. */
function abacatePaySimulado() {
  const montar = vi.fn<(seletor: string) => Promise<void>>(async () => {})
  const tokenizar = vi.fn<(pagador: unknown) => Promise<{ token: string }>>(async () => ({
    token: 'ctok_simulado',
  }))
  const destruir = vi.fn()
  const criar = vi.fn((opcoes: unknown) => {
    void opcoes
    return { mount: montar, tokenize: tokenizar, destroy: destruir }
  })
  window.AbacatePay = { create: criar }
  return { criar, montar, tokenizar, destruir }
}

/** Preço único, igual para todo mundo (29/11/2026). */
const UNICO: OfertaDeAssinatura = {
  vagaGarantida: false,
  precoCentavos: 9_700,
  precoCheioCentavos: 9_700,
}

function portaSimulada(extras: Partial<PortaDePagamento> = {}): PortaDePagamento {
  return {
    disponivel: vi.fn(async () => true),
    iniciarPix: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
    prepararCartao: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
    assinarComCartao: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
    jaConfirmou: vi.fn(async () => false),
    ...extras,
  }
}

function abrir(
  oferta = UNICO,
  porta = portaSimulada(),
  extras: Partial<Parameters<typeof TelaDeAssinar>[0]> = {},
) {
  render(
    <TelaDeAssinar
      oferta={oferta}
      situacao="sem_assinatura"
      email="ana@teste.invalid"
      nome="Ana Souza"
      porta={porta}
      {...extras}
    />,
  )
  return porta
}

/**
 * Clica em "Ativar meu vendedor com Pix Automático" e espera a etapa dos dados. O clique só troca
 * de etapa depois de `porta.disponivel()` responder (assíncrono); o `await` do clique não garante
 * que essa resposta já virou tela, e numa máquina carregada a leitura síncrona logo depois via a
 * escolha do meio ainda com o botão carregando (#181).
 */
async function irParaOsDadosDoPix(usuario: ReturnType<typeof userEvent.setup>) {
  await usuario.click(
    screen.getByRole('button', { name: 'Ativar meu vendedor com Pix Automático' }),
  )
  await screen.findByRole('heading', { name: 'Dados para o Pix Automático' })
}

async function preencherPix(usuario: ReturnType<typeof userEvent.setup>) {
  await usuario.type(screen.getByLabelText('CPF'), '123.456.789-09')
  await usuario.type(screen.getByLabelText('CEP'), '01310-100')
  await usuario.type(screen.getByLabelText('Rua'), 'Av. Paulista')
  await usuario.type(screen.getByLabelText('Bairro'), 'Bela Vista')
  await usuario.type(screen.getByLabelText('Cidade'), 'São Paulo')
  await usuario.type(screen.getByLabelText('Estado'), 'sp')
  await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  navegar.replace.mockClear()
  delete window.AbacatePay
})

describe('página de assinatura', () => {
  it('preço único: R$ 97, sem preço de fundador, com o bloco de garantia e sem aviso de banimento', () => {
    abrir()
    expect(screen.getByRole('heading', { name: 'Assine o PJ Closer' })).toBeInTheDocument()
    expect(screen.getByText('R$ 97')).toBeInTheDocument()
    expect(screen.getByText('Preço único, igual para todo mundo.')).toBeInTheDocument()
    expect(screen.queryByText('Preço de fundador')).not.toBeInTheDocument()
    expect(screen.queryByText(/vagas de fundador/)).not.toBeInTheDocument()
    const confianca = screen.getByRole('region', { name: 'Garantia e cancelamento' })
    expect(confianca).toHaveTextContent('Garantia de 7 dias')
    expect(confianca).toHaveTextContent('Preço travado enquanto mantiver a assinatura')
    expect(confianca).toHaveTextContent('Cancele quando quiser, pela tela da Conta')
    const incluido = screen.getByRole('list', { name: 'O que está incluído' })
    // Serve a qualquer oferta para empresa local, não só a quem vende sites.
    expect(incluido).toHaveTextContent(
      'Conversas com donos de empresa, abertas pelo PJ Closer em seu nome',
    )
    expect(incluido).toHaveTextContent('Busca de empresas da sua cidade no Google Maps')
    expect(incluido).not.toHaveTextContent(/site/i)
    expect(screen.queryByText(/banir/)).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Pix Automático/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Cartão de crédito/ })).not.toBeChecked()
  })

  it('com a chave receita_ligada desligada (o padrão), não fala da Receita', () => {
    abrir()
    const incluido = screen.getByRole('list', { name: 'O que está incluído' })
    expect(incluido).not.toHaveTextContent(/Receita|empresas novas/)
  })

  it('com a chave receita_ligada ligada: 100 buscas de empresas novas na Receita, além das do Google', () => {
    abrir(UNICO, portaSimulada(), { receitaLigada: true })
    const incluido = screen.getByRole('list', { name: 'O que está incluído' })
    const itens = within(incluido)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
    const google = itens.indexOf(
      'Cerca de 100 buscas por mês de empresas da sua cidade no Google Maps',
    )
    expect(google).toBeGreaterThan(-1)
    expect(itens[google + 1]).toBe('100 buscas de empresas novas na Receita por mês')
    expect(incluido).not.toHaveTextContent(/linkedin|site/i)
  })

  it('meio ainda não disponível: avisa com honestidade e não abre formulário', async () => {
    const usuario = userEvent.setup({ delay: null })
    const porta = abrir(UNICO, portaSimulada({ disponivel: vi.fn(async () => false) }))
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )

    expect(
      await screen.findByText('O pagamento por cartão de crédito ainda não está disponível'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Nada foi cobrado/)).toBeInTheDocument()
    expect(porta.disponivel).toHaveBeenCalledWith('cartao')
    expect(porta.assinarComCartao).not.toHaveBeenCalled()
  })

  it('Pix: manda os dados do pagador, abre a página do provedor, mostra o código e confirma sozinho', async () => {
    const usuario = userEvent.setup({ delay: null })
    esquecerPaginasAbertas()
    const abrirAba = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as Window)
    const jaConfirmou = vi.fn(async () => true)
    const porta = abrir(
      UNICO,
      portaSimulada({
        jaConfirmou,
        iniciarPix: vi.fn(async () => ({
          tipo: 'aguardando' as const,
          copiaECola: '00020126CODIGO-DE-TESTE',
          linkDoQrCode: 'https://provedor.teste/qr/1',
          valorCentavos: 9_700,
          validoAte: null,
        })),
      }),
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)

    expect(await screen.findByLabelText('Código Pix copia e cola')).toHaveValue(
      '00020126CODIGO-DE-TESTE',
    )
    expect(porta.iniciarPix).toHaveBeenCalledWith({
      cpf: '12345678909',
      endereco: {
        cep: '01310100',
        rua: 'Av. Paulista',
        numero: 's/n',
        bairro: 'Bela Vista',
        cidade: 'São Paulo',
        uf: 'SP',
      },
    })
    // A página do provedor abre sozinha em outra aba; o botão fica para abrir de novo.
    expect(abrirAba).toHaveBeenCalledWith('https://provedor.teste/qr/1', '_blank')
    expect(screen.getByRole('link', { name: 'Abrir a página de novo' })).toHaveAttribute(
      'href',
      'https://provedor.teste/qr/1',
    )

    await usuario.click(screen.getByRole('button', { name: 'Já autorizei, conferir agora' }))
    expect(await screen.findByRole('heading', { name: /Pagamento confirmado/ })).toBeInTheDocument()
    expect(jaConfirmou).toHaveBeenCalled()
  })

  it('Pix: se o navegador barrar a aba, o botão da página de pagamento fica em destaque', async () => {
    const usuario = userEvent.setup({ delay: null })
    esquecerPaginasAbertas()
    vi.spyOn(window, 'open').mockReturnValue(null)
    abrir(
      UNICO,
      portaSimulada({
        iniciarPix: vi.fn(async () => ({
          tipo: 'aguardando' as const,
          copiaECola: '00020126CODIGO-DE-TESTE',
          linkDoQrCode: 'https://provedor.teste/qr/2',
          valorCentavos: 9_700,
          validoAte: null,
        })),
      }),
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    expect(
      await screen.findByRole('link', { name: 'Abrir a página de pagamento' }),
    ).toHaveAttribute('href', 'https://provedor.teste/qr/2')
  })

  it('medição: registra cada passo do Pix, inclusive os campos barrados e a saída', async () => {
    const usuario = userEvent.setup({ delay: null })
    const medir = { passo: vi.fn(), erro: vi.fn() }
    abrir(
      UNICO,
      portaSimulada({
        iniciarPix: vi.fn(async () => ({
          tipo: 'aguardando' as const,
          copiaECola: '00020126CODIGO-DE-TESTE',
          linkDoQrCode: null,
          valorCentavos: 9_700,
          validoAte: null,
        })),
      }),
      { medir },
    )
    await irParaOsDadosDoPix(usuario)
    // Envio com o formulário vazio: barrado na tela, com os campos que faltaram.
    await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
    await waitFor(() =>
      expect(medir.passo).toHaveBeenCalledWith(
        'pix_campos_invalidos',
        expect.stringContaining('cpf'),
      ),
    )
    await preencherPix(usuario)
    await screen.findByLabelText('Código Pix copia e cola')
    // O passo da etapa sai de um efeito, que pode rodar depois de o código aparecer.
    await waitFor(() => expect(medir.passo).toHaveBeenCalledWith('pix_codigo'))
    await usuario.click(screen.getByRole('button', { name: 'Copiar código' }))
    window.dispatchEvent(new Event('pagehide'))

    const passos = medir.passo.mock.calls.map(([passo]) => passo)
    expect(passos).toEqual([
      'visitou',
      'escolheu_pix',
      'pix_formulario',
      'pix_campos_invalidos',
      'pix_enviou',
      'pix_codigo',
      'pix_copiou',
      'saiu',
    ])
    expect(medir.passo).toHaveBeenLastCalledWith('saiu', 'pix')
    expect(medir.erro).not.toHaveBeenCalled()
  })

  it('medição: formulário seguro do cartão que não monta vira passo e erro', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    abacate.montar.mockRejectedValueOnce(new Error('chave inválida'))
    const medir = { passo: vi.fn(), erro: vi.fn() }
    abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
      }),
      { chavePublicaDoCartao: 'pk_teste', medir },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    expect(
      await screen.findByText(/Não foi possível carregar o formulário do cartão/),
    ).toBeInTheDocument()
    expect(medir.passo).toHaveBeenCalledWith('cartao_quadro_falhou', 'montagem')
    expect(medir.erro).toHaveBeenCalledWith(expect.any(Error), {
      etapa: 'dados_cartao',
      motivo: 'montagem',
    })
  })

  it('Pix: o CEP preenche rua, bairro, cidade e estado e só falta o número', async () => {
    const usuario = userEvent.setup({ delay: null })
    const buscarEndereco = vi.fn(async () => ({
      rua: 'Avenida Paulista',
      bairro: 'Bela Vista',
      cidade: 'São Paulo',
      uf: 'SP',
    }))
    const iniciarPix = vi.fn(async () => ({ tipo: 'indisponivel' as const }))
    // O formulário longo (com celular e número) não é mais o padrão; a tela ainda o aceita.
    abrir(UNICO, portaSimulada({ buscarEndereco, iniciarPix }), { pixCurto: false })
    await irParaOsDadosDoPix(usuario)

    await usuario.type(screen.getByLabelText('CPF'), '123.456.789-09')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    await usuario.type(screen.getByLabelText('CEP'), '01310-100')

    // O endereço aparece numa linha, sem campos para preencher: só falta o número.
    expect(await screen.findByTestId('endereco-do-cep')).toHaveTextContent(
      'Avenida Paulista, Bela Vista, São Paulo, SP',
    )
    expect(buscarEndereco).toHaveBeenCalledTimes(1)
    expect(buscarEndereco).toHaveBeenCalledWith('01310100')
    expect(screen.queryByLabelText('Rua')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Número')).toHaveFocus()

    await usuario.type(screen.getByLabelText('Número'), '1000')
    await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
    await waitFor(() =>
      expect(iniciarPix).toHaveBeenCalledWith({
        cpf: '12345678909',
        telefone: '11912345678',
        endereco: {
          cep: '01310100',
          rua: 'Avenida Paulista',
          numero: '1000',
          bairro: 'Bela Vista',
          cidade: 'São Paulo',
          uf: 'SP',
        },
      }),
    )
  })

  it('Pix: CEP que a busca não acha avisa e deixa o endereço à mão', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir(UNICO, portaSimulada({ buscarEndereco: vi.fn(async () => null) }))
    await irParaOsDadosDoPix(usuario)
    await usuario.type(screen.getByLabelText('CEP'), '99999-999')
    expect(
      await screen.findByText('Não achamos este CEP. Preencha o endereço abaixo.'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Rua')).toHaveValue('')
  })

  it('Pix: erro de campo vindo do servidor aparece no campo', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir(
      UNICO,
      portaSimulada({
        iniciarPix: vi.fn(async () => ({
          tipo: 'recusado' as const,
          mensagem: 'CPF inválido.',
          campos: { cpf: 'CPF inválido.', 'endereco.cep': 'CEP não encontrado.' },
        })),
      }),
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    expect(await screen.findByText('CPF inválido.')).toBeInTheDocument()
    expect(screen.getByText('CEP não encontrado.')).toBeInTheDocument()
  })

  it('garantia em uma linha antes da escolha do meio e por extenso depois do botão, sem WhatsApp, e-mail nem aviso de banimento', () => {
    abrir()
    const resumida = screen.getByTestId('garantia-resumida')
    expect(resumida).toHaveTextContent('Garantia de 7 dias')
    const confianca = screen.getByRole('region', { name: 'Garantia e cancelamento' })
    const incluido = screen.getByRole('list', { name: 'O que está incluído' })
    const escolha = screen.getByRole('group', { name: 'Como você quer pagar?' })
    const botao = screen.getByRole('button', { name: 'Ativar meu vendedor com Pix Automático' })
    const vemDepois = (antes: Element, depois: Element) =>
      Boolean(antes.compareDocumentPosition(depois) & Node.DOCUMENT_POSITION_FOLLOWING)
    // Preço e garantia curta, a escolha do meio e o botão; os detalhes ficam depois dele.
    expect(vemDepois(resumida, escolha)).toBe(true)
    expect(vemDepois(escolha, botao)).toBe(true)
    expect(vemDepois(botao, incluido)).toBe(true)
    expect(vemDepois(botao, confianca)).toBe(true)
    // O rodapé de confiança não cita os provedores de pagamento.
    expect(screen.getByText('Pagamento seguro')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/Woovi|AbacatePay/)
    expect(screen.getByText(/CNPJ 63\.940\.273\/0001-36/)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('99999-0000')
    expect(document.body).not.toHaveTextContent(/@pjcloser\.com/)
    expect(document.body).not.toHaveTextContent(/banir|banido|banimento/)
  })

  it('com a campanha montada: falta 1 passo para falar com as empresas, com 3 nomes e +N', () => {
    const previa = {
      nicho: 'Clínicas de estética',
      cidade: 'Santo André, SP',
      empresas: ['Bella Pele', 'Renova', 'Lumi', 'Vita', 'Derma', 'Face'].map((nome) => ({
        nome,
        categoria: 'Clínica de estética',
        site: 'sem_site' as const,
        avaliacoes: 10,
      })),
      reservadaAte: null,
    }
    abrir(undefined, undefined, { previa })
    expect(
      screen.getByRole('heading', {
        name: 'Falta 1 passo para o PJ Closer falar com as 6 empresas de clínicas de estética de Santo André',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('Bella Pele · Renova · Lumi +3')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Garantia e cancelamento' })).toBeInTheDocument()
  })

  it('quem já assinou antes vê que pode cancelar quando quiser', () => {
    abrir(UNICO, portaSimulada(), { situacao: 'encerrada', primeiraAssinatura: false })
    expect(screen.getByRole('heading', { name: 'Volte a assinar o PJ Closer' })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/garantia|dinheiro de volta|reembolso/i)
    expect(screen.getByRole('button', { name: 'Continuar com Pix Automático' })).toBeInTheDocument()
    expect(screen.getAllByText('Sem fidelidade')).toHaveLength(2)
    expect(screen.getByText(/Cancele quando quiser, pela tela da Conta/)).toBeInTheDocument()
  })

  it('reserva encerrada que nunca foi paga não é volta: tela de primeira assinatura, com garantia', () => {
    abrir(UNICO, portaSimulada(), { situacao: 'encerrada', primeiraAssinatura: true })
    expect(screen.queryByText('Sua assinatura terminou')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Ativar meu vendedor com Pix Automático' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Garantia e cancelamento' })).toBeInTheDocument()
  })

  it('anual: as 3 parcelas com os totais, só cartão, e o preparo e a cobrança levam o ciclo e as parcelas', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    const porta = abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 39_357 })),
        assinarComCartao: vi.fn(async () => ({ tipo: 'pago' as const })),
      }),
      { chavePublicaDoCartao: 'pk_teste', anualDisponivel: true, cicloInicial: 'anual' },
    )
    // Chegou com `?plano=anual`: o selo é sobre o mensal de R$ 97 e o riscado, 12 mensalidades.
    expect(screen.getByRole('tab', { name: 'Anual, 67% de desconto' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const bloco = screen.getByTestId('bloco-do-anual')
    expect(bloco).toHaveTextContent('R$ 383,20')
    expect(bloco).toHaveTextContent('R$ 1.164')
    expect(bloco).toHaveTextContent('Equivale a R$ 31,93 por mês.')
    // Só o cartão; o Pix Automático é do mensal.
    expect(screen.queryByRole('radio', { name: /^Pix Automático/ })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^1x de R\$ 383,20\s*Sem acréscimo$/ })).toBeChecked()
    expect(
      screen.getByRole('radio', {
        name: /^2x de R\$ 194,69\s*Total R\$ 389,38, com a taxa do parcelado$/,
      }),
    ).toBeInTheDocument()
    await usuario.click(
      screen.getByRole('radio', {
        name: /^3x de R\$ 131,19\s*Total R\$ 393,57, com a taxa do parcelado$/,
      }),
    )
    await usuario.click(screen.getByRole('button', { name: 'Continuar: 3x de R$ 131,19' }))

    await waitFor(() => expect(abacate.montar).toHaveBeenCalled())
    expect(porta.prepararCartao).toHaveBeenCalledWith({ ciclo: 'anual', parcelas: 3 })
    // O token leva o total das parcelas, que é o que o servidor cobra.
    expect(abacate.criar).toHaveBeenCalledWith(expect.objectContaining({ amount: 39_357 }))
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    // A autorização do ano vai em texto junto do botão, sem caixa para marcar.
    expect(screen.getByTestId('aceite-ao-pagar')).toHaveTextContent(
      /^Ao pagar, você autoriza a cobrança de 3x de R\$\s?131,19 neste cartão e a renovação de R\$\s?383,20 em \d{2}\/\d{2}\/\d{4}, à vista, se não cancelar, e aceita os Termos de Uso/,
    )
    const assinar = screen.getByRole('button', { name: /^Pagar 3x de R\$\s?131,19$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    expect(
      await screen.findByRole('heading', { name: 'Assinatura anual confirmada' }),
    ).toBeInTheDocument()
    expect(porta.assinarComCartao).toHaveBeenCalledWith(
      expect.objectContaining({
        valorCentavos: 39_357,
        escolha: { ciclo: 'anual', parcelas: 3 },
      }),
    )
  })

  it('anual fora do ar no meio da compra: nada cobrado, e a saída é assinar no mensal', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'anual_indisponivel' as const })),
      }),
      { chavePublicaDoCartao: 'pk_teste', anualDisponivel: true, cicloInicial: 'anual' },
    )
    await usuario.click(screen.getByRole('button', { name: 'Continuar: R$ 383,20 no cartão' }))
    expect(await screen.findByText('O plano anual não está disponível agora')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Assinar no mensal' }))
    // De volta ao mensal de sempre, sem o seletor.
    expect(screen.queryByRole('tab', { name: /Anual/ })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Pix Automático/ })).toBeChecked()
  })

  it('cartão: reserva com o valor do servidor, tokeniza no quadro da AbacatePay e cobra só com o token', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    const porta = abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
        assinarComCartao: vi.fn(async () => ({ tipo: 'pago' as const })),
      }),
      { chavePublicaDoCartao: 'pk_teste', destinoDepois: '/comecar' },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )

    await waitFor(() => expect(abacate.montar).toHaveBeenCalledWith('#abacatepay-cartao'))
    expect(abacate.criar).toHaveBeenCalledWith(
      expect.objectContaining({ publicKey: 'pk_teste', amount: 9_700, locale: 'pt' }),
    )
    // Uma tela só: as bandeiras antes do cartão e a autorização em texto junto do botão.
    expect(screen.getByTestId('bandeiras')).toHaveTextContent(/Aceitamos\s*Visa\s*Mastercard/)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('aceite-ao-pagar')).toHaveTextContent(
      /^Ao assinar, você autoriza a cobrança de R\$ 97 todo mês neste cartão, até cancelar, e aceita os Termos de Uso/,
    )
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    const assinar = screen.getByRole('button', { name: /^Assinar: R\$ 97 por mês$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    expect(await screen.findByRole('heading', { name: /Pagamento confirmado/ })).toBeInTheDocument()
    expect(abacate.tokenizar).toHaveBeenCalledWith({
      name: 'Ana Souza',
      email: 'ana@teste.invalid',
      taxId: '52998224725',
      cellphone: '11912345678',
    })
    expect(porta.assinarComCartao).toHaveBeenCalledWith({
      token: 'ctok_simulado',
      cpf: '52998224725',
      celular: '11912345678',
      valorCentavos: 9_700,
    })
    // Onboarding pela metade: o próximo passo é terminar a configuração.
    expect(screen.getByRole('link', { name: 'Continuar a configuração' })).toHaveAttribute(
      'href',
      '/comecar',
    )
    expect(screen.getByText(/Os detalhes da cobrança ficam na tela Conta/)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/garantia|dinheiro de volta|reembolso/i)
  })

  it('cartão: celular com +55 na frente passa e vai sem o 55, como o servidor aceita', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    const porta = abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
        assinarComCartao: vi.fn(async () => ({ tipo: 'pago' as const })),
      }),
      { chavePublicaDoCartao: 'pk_teste' },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    await waitFor(() => expect(abacate.montar).toHaveBeenCalled())
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '+55 (11) 91234-5678')
    const assinar = screen.getByRole('button', { name: /^Assinar: R\$ 97 por mês$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    expect(await screen.findByRole('heading', { name: /Pagamento confirmado/ })).toBeInTheDocument()
    expect(abacate.tokenizar).toHaveBeenCalledWith(
      expect.objectContaining({ cellphone: '11912345678' }),
    )
    expect(porta.assinarComCartao).toHaveBeenCalledWith(
      expect.objectContaining({ celular: '11912345678' }),
    )
  })

  it('Pix fora do ar: a tela sugere o cartão já na primeira falha', async () => {
    const usuario = userEvent.setup({ delay: null })
    const porta = abrir(
      UNICO,
      portaSimulada({
        iniciarPix: vi.fn(async () => ({
          tipo: 'recusado' as const,
          mensagem: 'Não conseguimos falar com o Pix agora. Tente de novo em instantes.',
          campos: {},
          foraDoAr: true,
        })),
      }),
      { chavePublicaDoCartao: 'pk_teste' },
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    await waitFor(() => expect(porta.iniciarPix).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('O Pix não está passando agora')).toBeInTheDocument()
  })

  it('Pix: depois de 2 falhas seguidas na Woovi, a tela sugere o cartão e leva até ele', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    const porta = abrir(
      UNICO,
      portaSimulada({
        iniciarPix: vi.fn(async () => ({
          tipo: 'recusado' as const,
          mensagem: 'Não conseguimos falar com o Pix agora. Tente de novo em instantes.',
          campos: {},
        })),
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
      }),
      { chavePublicaDoCartao: 'pk_teste' },
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    await waitFor(() => expect(porta.iniciarPix).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('O Pix não está passando agora')).not.toBeInTheDocument()

    await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
    expect(await screen.findByText('O Pix não está passando agora')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Assinar com o cartão de crédito' }))

    expect(await screen.findByRole('heading', { name: 'Seus dados' })).toBeInTheDocument()
    expect(porta.prepararCartao).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(abacate.montar).toHaveBeenCalled())
  })

  it('Pix: recusa com erro de campo não conta como falha da Woovi', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir(
      UNICO,
      portaSimulada({
        iniciarPix: vi.fn(async () => ({
          tipo: 'recusado' as const,
          mensagem: 'Confira os dados do pagador.',
          campos: { cpf: 'Confira o CPF.' },
        })),
      }),
      { chavePublicaDoCartao: 'pk_teste' },
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    expect(await screen.findByText('Confira o CPF.')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
    await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
    expect(screen.queryByText('O Pix não está passando agora')).not.toBeInTheDocument()
  })

  it('cartão: o quadro diz o que falta (onCardChange) e nada vai à AbacatePay', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    const medir = { passo: vi.fn(), erro: vi.fn() }
    abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
        assinarComCartao: vi.fn(async () => ({ tipo: 'pago' as const })),
      }),
      { chavePublicaDoCartao: 'pk_teste', medir },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    await waitFor(() => expect(abacate.montar).toHaveBeenCalled())
    const { onCardChange } = abacate.criar.mock.calls[0][0] as {
      onCardChange: (estado: unknown) => void
    }
    act(() =>
      onCardChange({ isComplete: false, isValid: false, errors: { name: 'vazio', cvc: 'vazio' } }),
    )
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
    expect(medir.passo).toHaveBeenCalledWith('cartao_digitou')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    const assinar = screen.getByRole('button', { name: /^Assinar: R\$ 97 por mês$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    expect(await screen.findByTestId('falta-no-cartao')).toHaveTextContent(
      'Confira no cartão: o nome impresso e o código de segurança.',
    )
    expect(abacate.tokenizar).not.toHaveBeenCalled()
    expect(medir.passo).toHaveBeenCalledWith('cartao_campos_invalidos', 'cartao: name, cvc')

    // Completou o cartão: o aviso some e o pagamento segue.
    act(() => onCardChange({ isComplete: true, isValid: true, errors: {} }))
    expect(screen.queryByTestId('falta-no-cartao')).not.toBeInTheDocument()
    await usuario.click(assinar)
    expect(await screen.findByRole('heading', { name: /Pagamento confirmado/ })).toBeInTheDocument()
    expect(abacate.tokenizar).toHaveBeenCalledTimes(1)
  })

  it('cartão recusado: recado fixo com "Tentar de novo" e a saída pelo Pix Automático', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
        assinarComCartao: vi.fn(async () => ({
          tipo: 'recusado' as const,
          mensagem: 'Pagamento recusado pelo cartão. Confira os dados ou use outro cartão.',
          campos: {},
          doCartao: true,
        })),
      }),
      { chavePublicaDoCartao: 'pk_teste' },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    await waitFor(() => expect(abacate.montar).toHaveBeenCalled())
    // CPF com dígito verificador errado: avisado no campo ao sair dele.
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-24')
    await usuario.tab()
    expect(await screen.findByText('Este CPF não existe. Confira os números.')).toBeInTheDocument()
    await usuario.clear(screen.getByLabelText('CPF do titular'))
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    const assinar = screen.getByRole('button', { name: /^Assinar: R\$ 97 por mês$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    const recado = await screen.findByTestId('problema-no-cartao')
    expect(recado).toHaveTextContent('O cartão recusou o pagamento')
    expect(recado).toHaveTextContent(
      /pagamentoNada foi cobrado\. Confira os dados, use outro cartão ou pague com o Pix Automático\./,
    )
    expect(screen.getByRole('button', { name: /^Tentar de novo: R\$ 97$/ })).toBeEnabled()
    await usuario.click(screen.getByRole('button', { name: 'Pagar com Pix Automático' }))
    expect(
      await screen.findByRole('heading', { name: 'Dados para o Pix Automático' }),
    ).toBeInTheDocument()
  })

  it('Pix (#548): só CPF e CEP; vai sem celular e com o número "s/n"', async () => {
    const usuario = userEvent.setup({ delay: null })
    const porta = abrir(
      UNICO,
      portaSimulada({
        buscarEndereco: vi.fn(async () => ({
          rua: 'Av. Paulista',
          bairro: 'Bela Vista',
          cidade: 'São Paulo',
          uf: 'SP',
        })),
        iniciarPix: vi.fn(async () => ({ tipo: 'indisponivel' as const })),
      }),
    )
    await irParaOsDadosDoPix(usuario)
    expect(screen.queryByLabelText('Celular com DDD')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Número')).not.toBeInTheDocument()
    await usuario.type(screen.getByLabelText('CPF'), '123.456.789-09')
    await usuario.type(screen.getByLabelText('CEP'), '01310-100')
    expect(await screen.findByTestId('endereco-do-cep')).toHaveTextContent('Av. Paulista')
    await usuario.click(screen.getByRole('button', { name: 'Gerar o Pix para autorizar' }))
    await waitFor(() =>
      expect(porta.iniciarPix).toHaveBeenCalledWith({
        cpf: '12345678909',
        endereco: {
          cep: '01310100',
          rua: 'Av. Paulista',
          numero: 's/n',
          bairro: 'Bela Vista',
          cidade: 'São Paulo',
          uf: 'SP',
        },
      }),
    )
  })

  it('cartão: preço mudou com o formulário aberto, o quadro é montado de novo no valor novo', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    const assinarComCartao = vi
      .fn()
      .mockResolvedValueOnce({
        tipo: 'valor_mudou',
        valorCentavos: 7_760,
        mensagem: 'Nada foi cobrado.',
      })
      .mockResolvedValueOnce({ tipo: 'pago' })
    const porta = abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
        assinarComCartao,
      }),
      { chavePublicaDoCartao: 'pk_teste', destinoDepois: '/comecar' },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    await waitFor(() => expect(abacate.montar).toHaveBeenCalled())
    await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
    const assinar = screen.getByRole('button', { name: /^Assinar: R\$ 97 por mês$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    await waitFor(() =>
      expect(abacate.criar).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 7_760 })),
    )
    const deNovo = screen.getByRole('button', { name: /^Assinar: R\$\s?77,60 por mês$/ })
    await waitFor(() => expect(deNovo).toBeEnabled())
    await usuario.click(deNovo)
    expect(await screen.findByRole('heading', { name: /Pagamento confirmado/ })).toBeInTheDocument()
    expect(porta.assinarComCartao).toHaveBeenLastCalledWith(
      expect.objectContaining({ valorCentavos: 7_760 }),
    )
  })

  it('cartão recusado pelo abacatepay.js: mensagem clara e nada é cobrado', async () => {
    const usuario = userEvent.setup({ delay: null })
    const abacate = abacatePaySimulado()
    abacate.tokenizar.mockRejectedValueOnce(
      Object.assign(new Error('3ds'), { code: 'THREE_DS_FAILED' }),
    )
    const porta = abrir(
      UNICO,
      portaSimulada({
        prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
      }),
      { chavePublicaDoCartao: 'pk_teste' },
    )
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    await usuario.type(await screen.findByLabelText('CPF do titular'), '52998224725')
    await usuario.type(screen.getByLabelText('Celular com DDD'), '11912345678')
    const assinar = screen.getByRole('button', { name: /^Assinar: R\$ 97 por mês$/ })
    await waitFor(() => expect(assinar).toBeEnabled())
    await usuario.click(assinar)

    await waitFor(() => expect(abacate.tokenizar).toHaveBeenCalled())
    expect(porta.assinarComCartao).not.toHaveBeenCalled()
    // Falha na verificação do banco: recado fixo, dizendo o que fazer no aplicativo.
    expect(await screen.findByTestId('problema-no-cartao')).toHaveTextContent(
      'O seu banco não confirmou a compra',
    )
    expect(screen.queryByRole('heading', { name: /Pagamento confirmado/ })).not.toBeInTheDocument()
  })

  it('pagamento confirmado segue sozinho para o destino (PJ Closer pronto: /inicio)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    abrir(
      UNICO,
      portaSimulada({
        jaConfirmou: vi.fn(async () => true),
        iniciarPix: vi.fn(async () => ({
          tipo: 'aguardando' as const,
          copiaECola: '00020126CODIGO',
          linkDoQrCode: null,
          valorCentavos: 9_700,
          validoAte: null,
        })),
      }),
      { destinoDepois: '/inicio' },
    )
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    await usuario.click(await screen.findByRole('button', { name: 'Já autorizei, conferir agora' }))
    expect(await screen.findByRole('link', { name: 'Ir para o PJ Closer' })).toHaveAttribute(
      'href',
      '/inicio',
    )
    expect(navegar.replace).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(ESPERA_ANTES_DE_SEGUIR_MS)
    })
    expect(navegar.replace).toHaveBeenCalledWith('/inicio')
  })
})

describe('trocar de meio sem sair de /assinar', () => {
  /** O voltar do navegador: consome a entrada do histórico e dispara o `popstate`. */
  async function voltarNoNavegador() {
    await act(async () => {
      window.history.back()
      await new Promise((resolver) => setTimeout(resolver, 20))
    })
  }

  const PIX_GERADO = {
    iniciarPix: vi.fn(async () => ({
      tipo: 'aguardando' as const,
      copiaECola: '00020126CODIGO-DE-TESTE',
      linkDoQrCode: null,
      valorCentavos: 9_700,
      validoAte: null,
    })),
    prepararCartao: vi.fn(async () => ({ tipo: 'pronto' as const, valorCentavos: 9_700 })),
  }

  it('voltar do navegador nos dados do Pix: volta à escolha do meio, na mesma página', async () => {
    const usuario = userEvent.setup({ delay: null })
    abacatePaySimulado()
    const porta = abrir(UNICO, portaSimulada(PIX_GERADO), { chavePublicaDoCartao: 'pk_teste' })
    const antes = window.history.length
    await irParaOsDadosDoPix(usuario)
    // A etapa ganhou uma entrada própria: o voltar do navegador não sai de /assinar. O `pushState`
    // sai de um efeito, que pode rodar depois de a etapa aparecer.
    await waitFor(() => expect(window.history.length).toBe(antes + 1))

    await voltarNoNavegador()
    expect(await screen.findByRole('heading', { name: 'Assine o PJ Closer' })).toBeInTheDocument()

    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    expect(await screen.findByRole('heading', { name: 'Seus dados' })).toBeInTheDocument()
    expect(porta.prepararCartao).toHaveBeenCalledTimes(1)
    expect(navegar.replace).not.toHaveBeenCalled()
    expect(navegar.push).not.toHaveBeenCalled()
  })

  it('voltar do navegador com o Pix gerado: volta à escolha e dá para pagar no cartão', async () => {
    const usuario = userEvent.setup({ delay: null })
    abacatePaySimulado()
    const porta = abrir(UNICO, portaSimulada(PIX_GERADO), { chavePublicaDoCartao: 'pk_teste' })
    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    expect(await screen.findByLabelText('Código Pix copia e cola')).toBeInTheDocument()

    await voltarNoNavegador()
    expect(await screen.findByRole('heading', { name: 'Assine o PJ Closer' })).toBeInTheDocument()
    await usuario.click(screen.getByRole('radio', { name: /Cartão de crédito/ }))
    await usuario.click(
      screen.getByRole('button', { name: 'Ativar meu vendedor com cartão de crédito' }),
    )
    expect(await screen.findByRole('heading', { name: 'Seus dados' })).toBeInTheDocument()
    expect(porta.prepararCartao).toHaveBeenCalledTimes(1)
  })

  it('"Voltar" da tela e "Pagar de outro jeito": voltam à escolha sem deixar entrada sobrando', async () => {
    const usuario = userEvent.setup({ delay: null })
    abrir(UNICO, portaSimulada(PIX_GERADO))
    const antes = window.history.length
    await irParaOsDadosDoPix(usuario)
    await usuario.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('heading', { name: 'Assine o PJ Closer' })).toBeInTheDocument()

    await irParaOsDadosDoPix(usuario)
    await preencherPix(usuario)
    await usuario.click(await screen.findByRole('button', { name: 'Pagar de outro jeito' }))
    expect(await screen.findByRole('heading', { name: 'Assine o PJ Closer' })).toBeInTheDocument()
    // Cada volta devolveu a entrada que a etapa gravou: o histórico não cresce a cada troca.
    await waitFor(() => expect(window.history.length).toBeLessThanOrEqual(antes + 1))
  })
})

describe('peças do cartão', () => {
  it('traduz os erros do abacatepay.js', () => {
    expect(mensagemDoErroDoCartao({ code: 'THREE_DS_FAILED' })).toMatch(/verificação de segurança/)
    expect(mensagemDoErroDoCartao({ code: 'CARD_INCOMPLETE' })).toMatch(/Preencha/)
    expect(mensagemDoErroDoCartao(new Error('x'))).toMatch(/Não foi possível validar/)
  })

  it('só barra o cartão que a biblioteca diz incompleto; o resto o tokenize decide', () => {
    expect(faltaNoCartao(null)).toBeNull()
    expect(faltaNoCartao({ isComplete: true, isValid: false, errors: { number: 'x' } })).toBeNull()
    expect(faltaNoCartao({ isComplete: true } as never)).toBeNull()
    expect(faltaNoCartao({ isComplete: false, isValid: false })?.mensagem).toMatch(/Preencha/)
    expect(
      faltaNoCartao({ isComplete: false, isValid: false, errors: { expiry: 'x' } })?.campos,
    ).toEqual(['expiry'])
  })
})

describe('porta de pagamento sobre as rotas', () => {
  function simularApi(rotas: Record<string, { corpo?: unknown; status?: number }>) {
    const api = vi.fn(async (...[caminho]: [string, RequestInit?]) => {
      const rota = rotas[caminho]
      if (!rota) return new Response('<html>não encontrada</html>', { status: 404 })
      return Response.json(rota.corpo ?? {}, { status: rota.status ?? 200 })
    })
    vi.stubGlobal('fetch', api)
    return api
  }
  const PAGADOR = {
    cpf: '12345678909',
    telefone: '11912345678',
    endereco: { cep: '01310100', rua: 'R', numero: '1', bairro: 'B', cidade: 'C', uf: 'SP' },
  }

  it('rotas que ainda não existem: nada disponível e nenhum pagamento inventado', async () => {
    simularApi({})
    const porta = portaDasRotas('pk_teste')
    expect(await porta.disponivel('pix_automatico')).toBe(false)
    expect(await porta.disponivel('cartao')).toBe(false)
    expect(await porta.iniciarPix(PAGADOR)).toEqual({ tipo: 'indisponivel' })
    expect(await porta.prepararCartao()).toEqual({ tipo: 'indisponivel' })
  })

  it('sem a chave pública do cartão: cartão indisponível sem chamar rota, Pix segue', async () => {
    const api = simularApi({
      '/api/pagamento/cartao': { status: 405 },
      '/api/pagamento/pix/iniciar': { status: 405 },
    })
    const porta = portaDasRotas(null)
    expect(await porta.disponivel('cartao')).toBe(false)
    expect(await porta.disponivel('pix_automatico')).toBe(true)
    expect(await porta.prepararCartao()).toEqual({ tipo: 'indisponivel' })
    expect(
      await porta.assinarComCartao({
        token: 'ctok_x',
        cpf: '1',
        celular: '2',
        valorCentavos: 9_700,
      }),
    ).toEqual({
      tipo: 'indisponivel',
    })
    expect(api.mock.calls.map(([caminho]) => caminho)).toEqual(['/api/pagamento/pix/iniciar'])
  })

  it('Pix: lê o formato da rota e os casos sem pagamento', async () => {
    const api = simularApi({
      '/api/pagamento/pix/iniciar': {
        corpo: {
          situacao: 'aguardando_autorizacao',
          copiaECola: 'EMV',
          linkDePagamento: null,
          valorCentavos: 14_700,
          validoAte: 123,
        },
      },
    })
    expect(await portaDasRotas().iniciarPix(PAGADOR)).toEqual({
      tipo: 'aguardando',
      copiaECola: 'EMV',
      linkDoQrCode: null,
      valorCentavos: 14_700,
      validoAte: 123,
    })
    expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({
      ...PAGADOR,
      aceitouOsTermos: true,
    })

    simularApi({ '/api/pagamento/pix/iniciar': { corpo: { situacao: 'isenta' } } })
    expect(await portaDasRotas().iniciarPix(PAGADOR)).toEqual({ tipo: 'isenta' })

    simularApi({
      '/api/pagamento/pix/iniciar': {
        status: 409,
        corpo: { situacao: 'ja_assinante', erro: 'Você já assina.' },
      },
    })
    expect(await portaDasRotas().iniciarPix(PAGADOR)).toEqual({ tipo: 'ja_assinante' })

    simularApi({ '/api/pagamento/pix/iniciar': { status: 503, corpo: { erro: 'sem chave' } } })
    expect(await portaDasRotas().iniciarPix(PAGADOR)).toEqual({ tipo: 'indisponivel' })
  })

  it('Pix instável: a porta repete sozinha quando a rota pede e devolve o Pix que passou', async () => {
    const respostas = [
      { status: 502, corpo: { erro: 'Pix fora', motivo: 'fora_do_ar', repetir: true } },
      { status: 502, corpo: { erro: 'Pix fora', motivo: 'fora_do_ar', repetir: true } },
      {
        status: 200,
        corpo: { situacao: 'aguardando_autorizacao', copiaECola: 'EMV', valorCentavos: 9_700 },
      },
    ]
    const api = vi.fn(async () => {
      const r = respostas.shift()!
      return Response.json(r.corpo, { status: r.status })
    })
    vi.stubGlobal('fetch', api)
    const pausas: number[] = []
    const porta = portaDasRotas(null, async (ms) => {
      pausas.push(ms)
    })
    expect(await porta.iniciarPix(PAGADOR)).toMatchObject({ tipo: 'aguardando', copiaECola: 'EMV' })
    expect(api).toHaveBeenCalledTimes(3)
    expect(pausas).toEqual(PAUSAS_DO_PIX_INSTAVEL_MS.slice(0, 2))
  })

  it('Pix instável que não volta: para de repetir e diz que o Pix está fora do ar', async () => {
    const api = simularApi({
      '/api/pagamento/pix/iniciar': {
        status: 502,
        corpo: { erro: 'Pix fora', motivo: 'fora_do_ar', repetir: true },
      },
    })
    const porta = portaDasRotas(null, async () => {})
    expect(await porta.iniciarPix(PAGADOR)).toEqual({
      tipo: 'recusado',
      mensagem: 'Pix fora',
      campos: {},
      foraDoAr: true,
    })
    expect(api).toHaveBeenCalledTimes(PAUSAS_DO_PIX_INSTAVEL_MS.length + 1)
  })

  it('Pix fora do ar sem pedido de repetição (5xx da Woovi, resposta incerta): uma tentativa só', async () => {
    const api = simularApi({
      '/api/pagamento/pix/iniciar': {
        status: 502,
        corpo: { erro: 'Pix fora', motivo: 'fora_do_ar' },
      },
    })
    const porta = portaDasRotas(null, async () => {})
    expect(await porta.iniciarPix(PAGADOR)).toMatchObject({ tipo: 'recusado', foraDoAr: true })
    expect(api).toHaveBeenCalledTimes(1)
  })

  it('cartão: o valor vem do servidor e só o token (nunca o número do cartão) vai para a rota', async () => {
    const api = simularApi({
      '/api/pagamento/cartao/preparar': { corpo: { resultado: 'reservada', valorCentavos: 9_700 } },
      '/api/pagamento/cartao': { corpo: { resultado: 'pago' } },
    })
    const porta = portaDasRotas('pk_teste')
    expect(await porta.prepararCartao()).toEqual({ tipo: 'pronto', valorCentavos: 9_700 })
    expect(
      await porta.assinarComCartao({
        token: 'ctok_teste',
        cpf: '12345678909',
        celular: '11912345678',
        valorCentavos: 9_700,
      }),
    ).toEqual({ tipo: 'pago' })
    // Sem escolha de plano, o mensal em 1x (as rotas de antes do anual ignoram os dois campos).
    expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({ ciclo: 'mensal', parcelas: 1 })
    expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({
      token: 'ctok_teste',
      cpf: '12345678909',
      celular: '11912345678',
      consentimento: true,
      aceitouOsTermos: true,
      valorCentavos: 9_700,
      ciclo: 'mensal',
      parcelas: 1,
    })
  })

  it('anual: manda o ciclo e as parcelas; chave desligada vira "anual indisponível", sem cobrar', async () => {
    const api = simularApi({
      '/api/pagamento/cartao/preparar': {
        corpo: { resultado: 'reservada', valorCentavos: 35_125, ciclo: 'anual', parcelas: 3 },
      },
    })
    const porta = portaDasRotas('pk_teste')
    expect(await porta.prepararCartao({ ciclo: 'anual', parcelas: 3 })).toEqual({
      tipo: 'pronto',
      valorCentavos: 35_125,
    })
    expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({ ciclo: 'anual', parcelas: 3 })

    simularApi({
      '/api/pagamento/cartao/preparar': {
        status: 409,
        corpo: { erro: 'O plano anual não está disponível.', codigo: 'anual_indisponivel' },
      },
    })
    expect(await porta.prepararCartao({ ciclo: 'anual', parcelas: 3 })).toEqual({
      tipo: 'anual_indisponivel',
    })
  })

  it('cartão com valor mudado depois do preparo: devolve o valor novo para gerar outro token', async () => {
    simularApi({
      '/api/pagamento/cartao': {
        status: 409,
        corpo: { resultado: 'valor_mudou', erro: 'O valor mudou.', valorCentavos: 7_760 },
      },
    })
    expect(
      await portaDasRotas('pk_teste').assinarComCartao({
        token: 'ctok_teste',
        cpf: '1',
        celular: '2',
        valorCentavos: 9_700,
      }),
    ).toEqual({ tipo: 'valor_mudou', valorCentavos: 7_760, mensagem: 'O valor mudou.' })
  })

  it('cartão com Pix autorizado em andamento: a mensagem da rota chega à tela', async () => {
    simularApi({
      '/api/pagamento/cartao/preparar': {
        status: 409,
        corpo: { resultado: 'pix_em_andamento', erro: 'Seu Pix Automático já foi autorizado.' },
      },
    })
    expect(await portaDasRotas('pk_teste').prepararCartao()).toEqual({
      tipo: 'recusado',
      mensagem: 'Seu Pix Automático já foi autorizado.',
      campos: {},
    })
  })

  it('cartão recusado: devolve a mensagem da rota', async () => {
    simularApi({
      '/api/pagamento/cartao': {
        status: 402,
        corpo: { resultado: 'recusado', erro: 'O banco recusou. Tente outro cartão.' },
      },
    })
    const porta = portaDasRotas('pk_teste')
    expect(
      await porta.assinarComCartao({
        token: 'ctok_teste',
        cpf: '1',
        celular: '2',
        valorCentavos: 9_700,
      }),
    ).toEqual({
      tipo: 'recusado',
      mensagem: 'O banco recusou. Tente outro cartão.',
      campos: {},
      // 402: a operadora recusou e nada foi cobrado (é o que vira recado fixo na tela).
      doCartao: true,
    })
  })

  it('cancelar no Pix: cancela primeiro no provedor; se ele falhar, nada é cancelado aqui', async () => {
    const api = simularApi({
      '/api/pagamento/pix/cancelar': { status: 502, corpo: { erro: 'O banco não respondeu.' } },
      '/api/assinatura/cancelamento': { corpo: { situacao: 'ativa' } },
    })
    await expect(cancelarAssinatura('pix_automatico')).rejects.toThrow('O banco não respondeu.')
    expect(api.mock.calls.map(([caminho]) => caminho)).toEqual(['/api/pagamento/pix/cancelar'])
  })

  it('cancelar no Pix com a Woovi barrando (429): repete sozinha e conclui o cancelamento', async () => {
    const respostas = [
      { status: 502, corpo: { erro: 'Pix fora', motivo: 'fora_do_ar', repetir: true } },
      { status: 200, corpo: { ok: true } },
      { status: 200, corpo: { situacao: 'cancelada' } },
    ]
    const api = vi.fn(async (...[]: [string, RequestInit?]) => {
      const r = respostas.shift()!
      return Response.json(r.corpo, { status: r.status })
    })
    vi.stubGlobal('fetch', api)
    const pausas: number[] = []
    expect(
      await cancelarAssinatura('pix_automatico', {}, async (ms) => {
        pausas.push(ms)
      }),
    ).toEqual({ situacao: 'cancelada' })
    expect(api.mock.calls.map(([caminho]) => caminho)).toEqual([
      '/api/pagamento/pix/cancelar',
      '/api/pagamento/pix/cancelar',
      '/api/assinatura/cancelamento',
    ])
    expect(pausas).toEqual(PAUSAS_DO_PIX_INSTAVEL_MS.slice(0, 1))
  })

  it('cancelar no cartão: só a rota da assinatura, com a confirmação', async () => {
    const api = simularApi({ '/api/assinatura/cancelamento': { corpo: { situacao: 'ativa' } } })
    await waitFor(async () =>
      expect(await cancelarAssinatura('cartao')).toEqual({ situacao: 'ativa' }),
    )
    expect(api.mock.calls[0][0]).toBe('/api/assinatura/cancelamento')
    expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({ confirmar: true })
  })
})
