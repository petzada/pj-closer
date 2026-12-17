import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { JanelaDeCancelamento } from '@/app/api/assinatura/_lib/permanencia'
import type { AssinaturaNaTela, PagamentoNaTela } from '@/app/api/assinatura/_lib/visao'
import { faixaDaAssinatura } from '@/app/api/assinatura/_lib/visao'
import { Assinatura, situacaoCurta } from './assinatura'
import { Faixa } from './faixa'

const DIA = 24 * 60 * 60 * 1000
const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)

const ATIVA: AssinaturaNaTela = {
  situacao: 'ativa',
  rotulo: 'Ativa',
  tom: 'sucesso',
  explicacao: 'Sua assinatura está em dia e o PJ Closer está funcionando normalmente.',
  precoCentavos: 9_700,
  ciclo: 'mensal',
  parcelasDoUltimoPagamento: 1,
  meio: 'cartao',
  cancelada: false,
  proximoVencimentoEm: Date.UTC(2026, 11, 11, 15, 0, 0),
  acessoAte: null,
  novaTentativaEm: null,
  leituraAte: null,
  diasDeLeitura: null,
  desconexaoEm: null,
  reservaAte: null,
  garantiaAte: AGORA + 5 * DIA,
  podeCancelar: true,
  podeAssinar: false,
}

const PAGAMENTOS: PagamentoNaTela[] = [
  {
    id: 'p2',
    em: AGORA,
    valorCentavos: 9_700,
    estado: 'pago',
    rotulo: 'Pago',
    tom: 'sucesso',
    meio: 'cartao',
    ciclo: 'mensal',
    parcelas: 1,
  },
  {
    id: 'p1',
    em: AGORA - DIA,
    valorCentavos: 9_700,
    estado: 'falhou',
    rotulo: 'Não aprovado',
    tom: 'perigo',
    meio: 'cartao',
    ciclo: 'mensal',
    parcelas: 1,
  },
]

const JANELA: JanelaDeCancelamento = {
  perda: {
    abordadas: 214,
    conversas: 47,
    interessados: 11,
    fechados: 3,
    valorFechadoCentavos: 540_000,
    esperando: 86,
    campanhasAtivas: ['c1', 'c2'],
    campanhas: 2,
  },
  funcionaAte: Date.UTC(2026, 11, 11, 15, 0, 0),
  apagarEm: Date.UTC(2027, 0, 10, 15, 0, 0),
  oferta: {
    meio: 'cartao',
    precoCentavos: 9_700,
    descontoCentavos: 2_910,
    precoComDescontoCentavos: 6_790,
    parcelas: [Date.UTC(2026, 11, 11, 15, 0, 0), Date.UTC(2027, 0, 11, 15, 0, 0)],
    voltaAoPrecoEm: Date.UTC(2027, 1, 11, 15, 0, 0),
    diasUteisParaDevolver: 2,
  },
}

describe('conta: assinatura', () => {
  it('histórico: a subida para o Completo que valeu e a que será devolvida', () => {
    const subida: PagamentoNaTela = {
      ...PAGAMENTOS[0]!,
      tipo: 'subida_de_plano',
      valorCentavos: 2_600,
    }
    render(
      <Assinatura
        inicial={ATIVA}
        historico={[
          { ...subida, id: 's2', subidaValeu: false },
          { ...subida, id: 's1', subidaValeu: true },
          { ...PAGAMENTOS[0]!, tipo: 'mensalidade' },
        ]}
      />,
    )

    const [devolvida, valeu, mensalidade] = within(
      screen.getByRole('list', { name: 'Histórico de pagamentos' }),
    ).getAllByRole('listitem')
    expect(devolvida).toHaveTextContent('Subida para o Completo · Cartão de crédito')
    expect(within(devolvida!).getByText('Será devolvido')).toBeInTheDocument()
    expect(within(devolvida!).queryByText('Pago')).not.toBeInTheDocument()
    expect(valeu).toHaveTextContent('Subida para o Completo · Cartão de crédito')
    expect(within(valeu!).getByText('Pago')).toBeInTheDocument()
    expect(mensalidade).not.toHaveTextContent('Subida para o Completo')
    expect(within(mensalidade!).getByText('Pago')).toBeInTheDocument()
  })

  it('ativa: situação, preço único, vencimento, meio e histórico, sem garantia nem preço de fundador', () => {
    render(<Assinatura inicial={ATIVA} historico={PAGAMENTOS} />)

    expect(screen.getByText('Ativa')).toBeInTheDocument()
    expect(screen.getByText('R$ 97 por mês')).toBeInTheDocument()
    expect(screen.queryByText('Preço de fundador')).not.toBeInTheDocument()
    expect(screen.getByText('11 de dezembro de 2026')).toBeInTheDocument()
    expect(screen.getByText('Cartão de crédito', { selector: 'dd' })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/garantia|dinheiro de volta|reembolso/i)

    const historico = screen.getByRole('list', { name: 'Histórico de pagamentos' })
    expect(within(historico).getAllByRole('listitem')).toHaveLength(2)
    expect(within(historico).getByText('Pago')).toBeInTheDocument()
    expect(within(historico).getByText('Não aprovado')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /assinar/i })).not.toBeInTheDocument()
  })

  it('cancelar pede confirmação explicando o que acontece e mostra a situação nova', async () => {
    const usuario = userEvent.setup({ delay: null })
    const cancelada: AssinaturaNaTela = {
      ...ATIVA,
      rotulo: 'Cancelada',
      tom: 'atencao',
      explicacao: 'Você cancelou. Tudo continua funcionando até 11 de dezembro de 2026.',
      cancelada: true,
      proximoVencimentoEm: null,
      acessoAte: ATIVA.proximoVencimentoEm,
      podeCancelar: false,
    }
    const cancelar = vi.fn(async () => cancelada)
    render(<Assinatura inicial={ATIVA} historico={[]} cancelar={cancelar} />)

    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    expect(within(janela).queryByText(/preço de fundador/)).not.toBeInTheDocument()
    expect(within(janela).getByText(/nesse dia os envios param/)).toBeInTheDocument()
    expect(within(janela).getByText(/3 dias para ler e responder/)).toBeInTheDocument()
    // O cancelamento só sai no segundo passo.
    expect(within(janela).queryByRole('button', { name: 'Sim, cancelar assinatura' })).toBeNull()
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    expect(cancelar).not.toHaveBeenCalled()

    await usuario.click(within(janela).getByRole('button', { name: 'Sim, cancelar assinatura' }))
    expect(await screen.findByText('Cancelada')).toBeInTheDocument()
    // Pulou a pergunta do motivo: o cancelamento sai do mesmo jeito.
    expect(cancelar).toHaveBeenCalledWith('cartao', { motivo: undefined, comentario: undefined })
    expect(screen.getByText('R$ 97 por mês')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancelar assinatura' })).not.toBeInTheDocument()
  })

  it('manda o motivo escolhido antes da confirmação e o comentário junto com o cancelamento', async () => {
    const usuario = userEvent.setup({ delay: null })
    const cancelar = vi.fn(async () => ({ ...ATIVA, podeCancelar: false }))
    render(<Assinatura inicial={ATIVA} historico={[]} cancelar={cancelar} />)

    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('radio', { name: 'Vou usar outra ferramenta' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    expect(within(janela).getByText('Vou usar outra ferramenta')).toBeInTheDocument()
    const comentario = within(janela).getByLabelText('O que faria você ficar? (opcional)')
    expect(comentario).toHaveAttribute('maxLength', '500')
    await usuario.type(comentario, '  Vou voltar no ano que vem  ')
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, cancelar assinatura' }))

    await waitFor(() =>
      expect(cancelar).toHaveBeenCalledWith('cartao', {
        motivo: 'outra_ferramenta',
        comentario: 'Vou voltar no ano que vem',
      }),
    )
  })

  it('o comentário fica desabilitado enquanto o cancelamento é enviado', async () => {
    const usuario = userEvent.setup({ delay: null })
    let terminar: (tela: AssinaturaNaTela) => void = () => {}
    const cancelar = vi.fn(() => new Promise<AssinaturaNaTela>((resolver) => (terminar = resolver)))
    render(<Assinatura inicial={ATIVA} historico={[]} cancelar={cancelar} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, cancelar assinatura' }))
    expect(within(janela).getByLabelText('O que faria você ficar? (opcional)')).toBeDisabled()
    terminar({ ...ATIVA, podeCancelar: false })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('desistir do cancelamento não cancela nada', async () => {
    const usuario = userEvent.setup({ delay: null })
    const cancelar = vi.fn()
    render(<Assinatura inicial={ATIVA} historico={[]} cancelar={cancelar} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    await usuario.click(await screen.findByRole('button', { name: 'Manter assinatura' }))
    expect(cancelar).not.toHaveBeenCalled()
  })

  it('mostra os números reais da conta e a data do apagamento; número zero não aparece', async () => {
    const usuario = userEvent.setup({ delay: null })
    render(<Assinatura inicial={ATIVA} historico={[]} janela={JANELA} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    const numeros = within(janela).getByRole('list', { name: 'O que o PJ Closer já fez por você' })
    expect(numeros).toHaveTextContent('47conversas com empresas')
    expect(numeros).toHaveTextContent('11empresas interessadas')
    expect(numeros).toHaveTextContent('3vendas fechadas')
    expect(numeros).toHaveTextContent('R$ 5.400 em vendas')
    expect(numeros).toHaveTextContent('86empresas esperando nas suas 2 campanhas')
    expect(
      within(janela).getByText('Em 10 de janeiro de 2027 tudo isso é apagado'),
    ).toBeInTheDocument()
    expect(within(numeros).getAllByRole('listitem')).toHaveLength(4)
  })

  it('sem números na conta, a janela mostra só o apagamento', async () => {
    const usuario = userEvent.setup({ delay: null })
    const vazia: JanelaDeCancelamento = {
      ...JANELA,
      perda: {
        ...JANELA.perda,
        conversas: 0,
        interessados: 0,
        fechados: 0,
        valorFechadoCentavos: 0,
        esperando: 0,
      },
    }
    render(<Assinatura inicial={ATIVA} historico={[]} janela={vazia} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    expect(
      within(janela).queryByRole('list', { name: 'O que o PJ Closer já fez por você' }),
    ).toBeNull()
    expect(
      within(janela).getByText('Em 10 de janeiro de 2027 os dados da conta são apagados'),
    ).toBeInTheDocument()
  })

  it('"ficou caro" no cartão: oferece os 30%, e aceitar não cancela', async () => {
    const usuario = userEvent.setup({ delay: null })
    const cancelar = vi.fn()
    const aceitarOferta = vi.fn(async () => ({
      ...ATIVA,
      desconto: {
        meio: 'cartao' as const,
        descontoCentavos: 2_910,
        precoComDescontoCentavos: 6_790,
        restantes: 2,
        aDevolver: 0,
        devolvidos: 0,
        diasUteisParaDevolver: 2,
      },
    }))
    render(
      <Assinatura
        inicial={ATIVA}
        historico={[]}
        janela={JANELA}
        cancelar={cancelar}
        aceitarOferta={aceitarOferta}
      />,
    )
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('radio', { name: 'Ficou caro para mim' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))

    expect(
      within(janela).getByText(/Fique pagando R\$ 67,90 nas próximas 2 mensalidades/),
    ).toBeInTheDocument()
    expect(within(janela).getByText(/aplicado sozinho no seu cartão/)).toBeInTheDocument()
    await usuario.click(within(janela).getByRole('button', { name: 'Quero os 30% e fico' }))

    await waitFor(() => expect(aceitarOferta).toHaveBeenCalled())
    expect(cancelar).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByText('30% nas próximas 2 mensalidades')).toBeInTheDocument()
    expect(screen.getByText(/R\$ 67,90 cada\. Depois, volta a R\$ 97/)).toBeInTheDocument()
  })

  it('cancelar depois de ver a oferta avisa o servidor para gastá-la', async () => {
    const usuario = userEvent.setup({ delay: null })
    const cancelar = vi.fn(async () => ({ ...ATIVA, podeCancelar: false }))
    render(<Assinatura inicial={ATIVA} historico={[]} janela={JANELA} cancelar={cancelar} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('radio', { name: 'Ficou caro para mim' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, cancelar assinatura' }))
    await waitFor(() =>
      expect(cancelar).toHaveBeenCalledWith('cartao', {
        motivo: 'preco',
        comentario: undefined,
        viuOferta: true,
      }),
    )
  })

  it('"ficou caro" sem a oferta (garantia, preço com desconto): só a pergunta aberta', async () => {
    const usuario = userEvent.setup({ delay: null })
    render(<Assinatura inicial={ATIVA} historico={[]} janela={{ ...JANELA, oferta: null }} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('radio', { name: 'Ficou caro para mim' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    expect(
      within(janela).getByRole('heading', { name: 'Confirmar o cancelamento?' }),
    ).toBeInTheDocument()
    expect(within(janela).queryByText(/30%/)).toBeNull()
    expect(within(janela).getByLabelText('O que faria você ficar? (opcional)')).toBeInTheDocument()
  })

  it('anual: a folha mostra o plano e a renovação, e cancelar pula a permanência e avisa das parcelas', async () => {
    const usuario = userEvent.setup()
    const renova = Date.UTC(2027, 11, 7, 15, 0, 0)
    const anual: AssinaturaNaTela = {
      ...ATIVA,
      ciclo: 'anual',
      precoCentavos: 34_200,
      parcelasDoUltimoPagamento: 3,
      proximoVencimentoEm: renova,
    }
    const cancelar = vi.fn(async () => ({ ...anual, podeCancelar: false }))
    render(
      <Assinatura
        inicial={anual}
        historico={[
          {
            ...PAGAMENTOS[0],
            em: Date.UTC(2026, 11, 7, 15, 0, 0),
            valorCentavos: 35_125,
            ciclo: 'anual',
            parcelas: 3,
          },
        ]}
        // Mesmo que a janela trouxesse a oferta, o anual não a mostra.
        janela={JANELA}
        adicionaisEmVigor={1}
        cancelar={cancelar}
      />,
    )
    expect(situacaoCurta(anual)).toBe('Anual · renova em 07/12/2027')
    expect(screen.getByText('Anual, R$ 342')).toBeInTheDocument()
    expect(screen.getByText('07/12/2026, 3x de R$ 117,09')).toBeInTheDocument()
    expect(screen.getByText('07/12/2027, R$ 342 à vista')).toBeInTheDocument()

    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('radio', { name: 'Ficou caro para mim' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    expect(
      within(janela).getByRole('heading', { name: 'Cancelar a assinatura anual?' }),
    ).toBeInTheDocument()
    expect(within(janela).queryByText(/30%/)).not.toBeInTheDocument()
    expect(within(janela).getByText(/Você pagou em 3x: as parcelas que faltam/)).toBeInTheDocument()
    expect(
      within(janela).getByText('Seu vendedor adicional para junto com a assinatura.'),
    ).toBeInTheDocument()
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, cancelar' }))
    await waitFor(() => expect(cancelar).toHaveBeenCalledWith('cartao', { motivo: 'preco' }))
  })

  it('no Pix, a oferta explica que a parcela continua cheia e o fundador devolve 30%', async () => {
    const usuario = userEvent.setup({ delay: null })
    const pix: AssinaturaNaTela = { ...ATIVA, meio: 'pix_automatico' }
    const janelaPix = {
      ...JANELA,
      oferta: { ...JANELA.oferta!, meio: 'pix_automatico' as const },
    }
    render(<Assinatura inicial={pix} historico={[]} janela={janelaPix} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(within(janela).getByRole('radio', { name: 'Ficou caro para mim' }))
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    expect(within(janela).getByText('Como funciona no Pix Automático')).toBeInTheDocument()
    expect(within(janela).getByText(/a cobrança continua de R\$ 97/)).toBeInTheDocument()
    expect(
      within(janela).getByText(
        /devolve R\$ 29,10 por Pix para a mesma conta que pagou, em até 2 dias úteis/,
      ),
    ).toBeInTheDocument()
    expect(within(janela).getAllByText('R$ 29,10 de volta')).toHaveLength(2)
  })

  it('"não tenho tempo": pausa as campanhas que estão rodando, sem cancelar', async () => {
    const usuario = userEvent.setup({ delay: null })
    const cancelar = vi.fn()
    const pausar = vi.fn(async () => {})
    render(
      <Assinatura
        inicial={ATIVA}
        historico={[]}
        janela={JANELA}
        cancelar={cancelar}
        pausar={pausar}
      />,
    )
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    await usuario.click(
      within(janela).getByRole('radio', { name: 'Não tenho tempo para atender agora' }),
    )
    await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    expect(
      within(janela).getByText(/A assinatura continua e é cobrada normalmente/),
    ).toBeInTheDocument()
    await usuario.click(within(janela).getByRole('button', { name: 'Pausar as 2 campanhas' }))
    await waitFor(() => expect(pausar).toHaveBeenCalledWith(['c1', 'c2']))
    expect(cancelar).not.toHaveBeenCalled()
  })

  it('as outras alternativas levam ao suporte, aos guias e à troca de número', async () => {
    const usuario = userEvent.setup({ delay: null })
    render(<Assinatura inicial={ATIVA} historico={[]} janela={JANELA} />)
    await usuario.click(screen.getByRole('button', { name: 'Cancelar assinatura' }))
    const janela = await screen.findByRole('alertdialog')
    const escolher = async (motivo: string) => {
      await usuario.click(within(janela).getByRole('radio', { name: motivo }))
      await usuario.click(within(janela).getByRole('button', { name: 'Continuar o cancelamento' }))
    }

    await escolher('Poucos clientes responderam')
    const fundador = within(janela).getByRole('link', { name: 'Falar com o fundador no WhatsApp' })
    expect(fundador.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5511999990000\?text=/)
    expect(
      within(janela).getByText(/Das 214 empresas abordadas, 47 responderam/),
    ).toBeInTheDocument()
    await usuario.click(within(janela).getByRole('button', { name: 'trocar' }))

    await escolher('Achei difícil de usar')
    expect(
      within(janela).getByRole('link', { name: 'Falar com o suporte no WhatsApp' }),
    ).toHaveAttribute('href', expect.stringMatching(/^https:\/\/wa\.me\/5511999990000\?text=/))
    await usuario.click(within(janela).getByRole('button', { name: 'trocar' }))

    await escolher('Problema com o meu WhatsApp')
    expect(within(janela).getByRole('link', { name: 'Trocar de número' })).toHaveAttribute(
      'href',
      '/numero',
    )
  })

  it('com o desconto do Pix em curso, a seção mostra a devolução prevista', () => {
    render(
      <Assinatura
        inicial={{
          ...ATIVA,
          meio: 'pix_automatico',
          desconto: {
            meio: 'pix_automatico',
            descontoCentavos: 2_910,
            precoComDescontoCentavos: 6_790,
            restantes: 1,
            aDevolver: 1,
            devolvidos: 0,
            diasUteisParaDevolver: 2,
          },
        }}
        historico={[]}
      />,
    )
    expect(screen.getByText('30% de volta na próxima parcela')).toBeInTheDocument()
    expect(
      screen.getByText(
        /devolve R\$ 29,10 por Pix em até 2 dias úteis\. Uma devolução está a caminho/,
      ),
    ).toBeInTheDocument()
  })

  it('vencida: mostra os prazos, convida a voltar e não oferece cancelar', () => {
    const vencida: AssinaturaNaTela = {
      ...ATIVA,
      situacao: 'vencida_leitura',
      rotulo: 'Vencida',
      tom: 'perigo',
      explicacao: 'Os envios estão parados.',
      proximoVencimentoEm: null,
      leituraAte: AGORA + 2 * DIA,
      diasDeLeitura: 2,
      desconexaoEm: AGORA + 6 * DIA,
      garantiaAte: null,
      podeCancelar: false,
      podeAssinar: true,
    }
    render(<Assinatura inicial={vencida} historico={PAGAMENTOS} />)
    expect(screen.getByText('Vencida')).toBeInTheDocument()
    expect(screen.getByText('13 de novembro de 2026')).toBeInTheDocument()
    expect(screen.getByText('17 de novembro de 2026')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Voltar a assinar' })).toHaveAttribute(
      'href',
      '/assinar',
    )
    expect(screen.queryByRole('button', { name: 'Cancelar assinatura' })).not.toBeInTheDocument()

    render(<Faixa faixa={faixaDaAssinatura(vencida)!} />)
    expect(screen.getByText('Sua assinatura venceu e os envios estão parados.')).toBeInTheDocument()
  })

  it('conta isenta: só o recado, nada de cobrança', () => {
    const isenta: AssinaturaNaTela = {
      ...ATIVA,
      situacao: 'isenta',
      rotulo: 'Conta isenta',
      tom: 'ouro',
      explicacao: 'Esta conta usa o PJ Closer sem cobrança. Não há pagamento nem vencimento.',
      precoCentavos: null,
      meio: null,
      proximoVencimentoEm: null,
      garantiaAte: null,
      podeCancelar: false,
    }
    render(<Assinatura inicial={isenta} historico={[]} />)
    expect(screen.getByText('Conta isenta')).toBeInTheDocument()
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument()
    expect(screen.queryByText('Pagamentos')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('sem assinatura: convida a assinar', () => {
    const sem: AssinaturaNaTela = {
      ...ATIVA,
      situacao: 'sem_assinatura',
      rotulo: 'Sem assinatura',
      tom: 'neutro',
      explicacao: 'Você ainda não assina o PJ Closer.',
      precoCentavos: null,
      meio: null,
      proximoVencimentoEm: null,
      garantiaAte: null,
      podeCancelar: false,
      podeAssinar: true,
    }
    render(<Assinatura inicial={sem} historico={[]} />)
    expect(screen.getByRole('link', { name: 'Assinar o PJ Closer' })).toHaveAttribute(
      'href',
      '/assinar',
    )
    expect(screen.queryByText('Pagamentos')).not.toBeInTheDocument()
  })
})
