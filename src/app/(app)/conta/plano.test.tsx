import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssinaturaNaTela, PlanosNaTela } from '@/app/api/assinatura/_lib/visao'
import { ErroDoPedido } from '@/app/(app)/numero/pedir'
import { Assinatura } from './assinatura'
import {
  INTERVALO_DA_CONFERENCIA_MS,
  SO_NO_CARTAO,
  type RotasDoPlano,
  type SubidaLida,
} from './plano'

const VENCE = Date.UTC(2026, 11, 21, 15, 0, 0)

const ESSENCIAL: PlanosNaTela = {
  plano: 'inicial',
  descidaEm: null,
  podeSubir: true,
  motivoParaNaoSubir: null,
}
const COMPLETO: PlanosNaTela = {
  plano: 'crescimento',
  descidaEm: null,
  podeSubir: false,
  motivoParaNaoSubir: 'ja_completo',
}

const ATIVA: AssinaturaNaTela = {
  situacao: 'ativa',
  rotulo: 'Ativa',
  tom: 'sucesso',
  explicacao: 'Sua assinatura está em dia.',
  precoCentavos: 4_850,
  ciclo: 'mensal',
  parcelasDoUltimoPagamento: 1,
  meio: 'cartao',
  cancelada: false,
  proximoVencimentoEm: VENCE,
  acessoAte: null,
  novaTentativaEm: null,
  leituraAte: null,
  diasDeLeitura: null,
  desconexaoEm: null,
  reservaAte: null,
  garantiaAte: null,
  podeCancelar: true,
  podeAssinar: false,
}

const SUBIDA: SubidaLida = {
  pode: true,
  ciclo: 'mensal',
  precoDeHojeCentavos: 4_850,
  acrescimoCentavos: 5_191,
  precoDepoisCentavos: 10_041,
  proximaCobrancaEm: VENCE,
  valorAgoraCentavos: 2_076,
  contados: { unidade: 'dias', quantidade: 12 },
  finalDoCartao: null,
}

function rotas(outras: Partial<RotasDoPlano> = {}): RotasDoPlano {
  return {
    lerSubida: vi.fn(async () => SUBIDA),
    subir: vi.fn(async () => ({ resultado: 'subiu' as const })),
    descer: vi.fn(async () => ({ descidaEm: VENCE })),
    desfazer: vi.fn(async () => ({ desfeita: true })),
    lerAssinatura: vi.fn(async () => ({ ...ATIVA, precoCentavos: 10_041, planos: COMPLETO })),
    ...outras,
  }
}

function recusa(status: number, corpo: Record<string, unknown>) {
  return new ErroDoPedido(String(corpo.erro ?? 'erro'), status, {}, corpo)
}

/** Abre a tela de subir, toca no botão do valor e confirma no diálogo. */
async function subirEConfirmar(usuario: ReturnType<typeof userEvent.setup>, botao: RegExp) {
  await usuario.click(await screen.findByRole('button', { name: botao }))
  const dialogo = await screen.findByRole('alertdialog')
  await usuario.click(within(dialogo).getByRole('button', { name: /Sim, pagar/ }))
}

describe('conta: plano na assinatura', () => {
  it('chave desligada e Essencial: a folha não mostra plano nem convite', () => {
    const r = rotas()
    render(<Assinatura inicial={ATIVA} historico={[]} rotasDoPlano={r} />)

    expect(screen.queryByText('Plano')).toBeNull()
    expect(screen.queryByText(/Completo/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Essencial/ })).toBeNull()
    expect(r.lerSubida).not.toHaveBeenCalled()
  })

  it('sobe: mostra a conta, só cobra depois da confirmação e manda o valor mostrado', async () => {
    const usuario = userEvent.setup()
    const r = rotas()
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    await usuario.click(await screen.findByRole('button', { name: 'Subir agora: R$ 20,76' }))
    expect(r.subir).not.toHaveBeenCalled()
    const dialogo = await screen.findByRole('alertdialog')
    await usuario.click(within(dialogo).getByRole('button', { name: /Sim, pagar/ }))

    expect(await screen.findByText('Você está no Completo')).toBeTruthy()
    expect(r.subir).toHaveBeenCalledTimes(1)
    expect(r.subir).toHaveBeenCalledWith(2_076)

    // De volta à folha, o plano é o novo e o convite sumiu.
    await usuario.click(screen.getByRole('button', { name: 'Voltar para a Assinatura' }))
    expect(screen.getByText('Completo')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver o Completo' })).toBeNull()
  })

  it('valor mudou: nada foi cobrado, o botão mostra o valor novo e pede outra confirmação', async () => {
    const usuario = userEvent.setup()
    const subir = vi
      .fn<RotasDoPlano['subir']>()
      .mockRejectedValueOnce(recusa(409, { resultado: 'valor_mudou', valorCentavos: 1_903 }))
      .mockResolvedValueOnce({ resultado: 'subiu' })
    const r = rotas({ subir })
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    // A conta relida depois da recusa já traz o valor novo.
    vi.mocked(r.lerSubida).mockResolvedValue({ ...SUBIDA, valorAgoraCentavos: 1_903 })
    await subirEConfirmar(usuario, /Subir agora: R\$ 20,76/)

    expect((await screen.findByRole('alert')).textContent).toContain('Nada foi cobrado')
    expect(screen.queryByText('Você está no Completo')).toBeNull()
    await subirEConfirmar(usuario, /Subir agora: R\$ 19,03/)
    await waitFor(() => expect(subir).toHaveBeenLastCalledWith(1_903))
  })

  it('cartão recusado: diz o motivo da rota, mantém o Essencial e deixa tentar de novo', async () => {
    const usuario = userEvent.setup()
    const erro = 'O cartão recusou o pagamento. Nada foi cobrado e o seu plano não mudou.'
    const r = rotas({
      subir: vi.fn(async () => {
        throw recusa(402, { resultado: 'recusado', erro })
      }),
    })
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    await subirEConfirmar(usuario, /Subir agora/)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Nada foi cobrado e você continua no Essencial',
    )
    expect(screen.getByRole('button', { name: 'Tentar de novo: R$ 20,76' })).toBeTruthy()
    expect(r.lerAssinatura).not.toHaveBeenCalled()
  })

  it('negada por Pix: diz que mudar de plano exige cartão e trava o botão', async () => {
    const usuario = userEvent.setup()
    const r = rotas({
      subir: vi.fn(async () => {
        throw recusa(409, {
          resultado: 'negada',
          motivo: 'pix_precisa_de_autorizacao_nova',
          erro: 'No Pix Automático a mudança de plano ainda não está disponível. Use o cartão.',
        })
      }),
    })
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    await subirEConfirmar(usuario, /Subir agora/)

    expect((await screen.findByRole('alert')).textContent).toContain(SO_NO_CARTAO)
    expect(screen.queryByRole('button', { name: /Subir agora|Tentar de novo/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Voltar para a Assinatura' })).toBeTruthy()
  })

  it('devolver: diz que o valor volta e não oferece pagar de novo', async () => {
    const usuario = userEvent.setup()
    const r = rotas({
      subir: vi.fn(async () => {
        throw recusa(409, { resultado: 'devolver', erro: 'O valor será devolvido.' })
      }),
    })
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    await subirEConfirmar(usuario, /Subir agora/)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'O plano não mudou e o valor volta para o seu cartão',
    )
    expect(screen.queryByRole('button', { name: /Subir agora|Tentar de novo/ })).toBeNull()
  })

  it('já é Completo numa nova tentativa: mostra o sucesso sem dizer que pagou agora', async () => {
    const usuario = userEvent.setup()
    const r = rotas({
      subir: vi.fn(async () => {
        throw recusa(409, { resultado: 'negada', motivo: 'ja_completo', erro: 'Já está.' })
      }),
    })
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    await subirEConfirmar(usuario, /Subir agora/)

    expect(await screen.findByText('Você está no Completo')).toBeTruthy()
    expect(screen.queryByText('Pago agora')).toBeNull()
    expect(screen.queryByText('Não dá para subir agora')).toBeNull()
  })

  it('falha de rede com a assinatura já no Completo: conclui em vez de dizer que nada mudou', async () => {
    const usuario = userEvent.setup()
    const r = rotas({
      subir: vi.fn(async () => {
        throw new ErroDoPedido('Sem internet.', 0)
      }),
    })
    render(<Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />)

    await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
    await subirEConfirmar(usuario, /Subir agora/)

    expect(await screen.findByText('Você está no Completo')).toBeTruthy()
    expect(screen.queryByText('Pago agora')).toBeNull()
  })

  describe('pagamento sem resposta (202)', () => {
    beforeEach(() => {
      // Só o relógio da consulta é falso: as esperas da biblioteca de testes seguem reais.
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    async function ateConfirmando(lerAssinatura: RotasDoPlano['lerAssinatura']) {
      const usuario = userEvent.setup()
      const r = rotas({
        subir: vi.fn(async () => ({ resultado: 'processando' as const })),
        lerAssinatura,
      })
      render(
        <Assinatura inicial={{ ...ATIVA, planos: ESSENCIAL }} historico={[]} rotasDoPlano={r} />,
      )
      await usuario.click(screen.getByRole('button', { name: 'Ver o Completo' }))
      await subirEConfirmar(usuario, /Subir agora/)
      await screen.findByText('Estamos confirmando o seu pagamento')
      return r
    }

    it('a consulta acha o Completo e conclui, sem "Pago agora"', async () => {
      const pendente = {
        ...ATIVA,
        planos: { ...ESSENCIAL, podeSubir: false, motivoParaNaoSubir: 'pagamento_pendente' },
      } satisfies AssinaturaNaTela
      const lerAssinatura = vi
        .fn<RotasDoPlano['lerAssinatura']>()
        .mockResolvedValueOnce(pendente)
        .mockResolvedValue({ ...ATIVA, precoCentavos: 10_041, planos: COMPLETO })
      await ateConfirmando(lerAssinatura)

      await act(() => vi.advanceTimersByTimeAsync(INTERVALO_DA_CONFERENCIA_MS))
      expect(screen.getByText('Estamos confirmando o seu pagamento')).toBeTruthy()
      await act(() => vi.advanceTimersByTimeAsync(INTERVALO_DA_CONFERENCIA_MS))

      expect(await screen.findByText('Você está no Completo')).toBeTruthy()
      expect(screen.queryByText('Pago agora')).toBeNull()
    })

    it('a cobrança deixa de estar aberta sem o Completo: para de consultar e não manda tentar de novo', async () => {
      // Voltou a poder subir: não prova que nada foi cobrado.
      const lerAssinatura = vi
        .fn<RotasDoPlano['lerAssinatura']>()
        .mockResolvedValue({ ...ATIVA, planos: ESSENCIAL })
      await ateConfirmando(lerAssinatura)

      await act(() => vi.advanceTimersByTimeAsync(INTERVALO_DA_CONFERENCIA_MS))
      expect((await screen.findByRole('alert')).textContent).toContain(
        'Não deu para saber se o pagamento passou',
      )
      await act(() => vi.advanceTimersByTimeAsync(4 * INTERVALO_DA_CONFERENCIA_MS))

      expect(lerAssinatura).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('button', { name: /Subir agora|Tentar de novo:/ })).toBeNull()
    })
  })

  it('Completo: marca a descida com a data real e desfaz com "Continuar no Completo"', async () => {
    const usuario = userEvent.setup()
    const r = rotas()
    // Sem `planos` na leitura nova seria a chave desligada: aqui a folha só usa o que já tem.
    render(
      <Assinatura
        inicial={{ ...ATIVA, precoCentavos: 10_041, planos: COMPLETO }}
        historico={[]}
        rotasDoPlano={r}
      />,
    )

    await usuario.click(screen.getByRole('button', { name: 'Mudar para o Essencial' }))
    const dialogo = await screen.findByRole('alertdialog')
    expect(r.descer).not.toHaveBeenCalled()
    await usuario.click(within(dialogo).getByRole('button', { name: 'Sim, mudar' }))

    const aviso = await screen.findByRole('alert')
    expect(aviso.textContent).toContain('Você muda para o Essencial em 21/12')
    expect(aviso.textContent).toContain('as buscas voltam ao normal')
    expect(screen.queryByRole('button', { name: 'Mudar para o Essencial' })).toBeNull()

    await usuario.click(within(aviso).getByRole('button', { name: 'Continuar no Completo' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(r.desfazer).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Mudar para o Essencial' })).toBeTruthy()
  })
})
