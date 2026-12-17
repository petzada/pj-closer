import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { IdConta } from '@shared/contratos/conta'
import type { AcaoNoHistorico } from '@shared/db/repos/admin/acoes'
import type { DetalheDaConta } from '@shared/db/repos/admin/admin'

const navegacao = vi.hoisted(() => ({ refresh: vi.fn() }))
const avisos = vi.hoisted(() => ({ sucesso: vi.fn(), erro: vi.fn(), atencao: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => navegacao }))
vi.mock('@/components/base/aviso', () => ({ avisar: avisos }))
// As ações de servidor não rodam no jsdom; a linha da fila usa a rota nestes testes.
vi.mock('../acoes-da-fila', () => ({ marcarNaFila: vi.fn() }))
vi.mock('../sites/acoes', () => ({ decidirDenuncia: vi.fn() }))

import {
  AcoesDeEnvio,
  AcoesDeReembolso,
  DURACAO_DO_AVISO_DA_RECORRENCIA,
  RemoverBloqueio,
  type AlvoDoReembolso,
} from './acoes'
import { TelaDaConta } from './conta'
import { TelaDeContas } from './contas'
import { ListaDoHistorico } from './historico'
import { LinhaDaFila } from './linha-da-fila'
import { TelaDeBloqueio } from './telas'

const AGORA = Date.UTC(2026, 10, 11, 15, 0)
const CONTA = 'conta-alvo' as IdConta

const ACAO: AcaoNoHistorico = {
  id: 'acao-1',
  tipo: 'pausar_envios',
  contaAlvo: CONTA,
  telefone: null,
  detalhe: { justificativa: 'Suspeita de abuso', pausaAnterior: null },
  autor: 'fundador',
  criadoEm: AGORA,
  nomeDoAutor: 'Marcio',
  nomeDaContaAlvo: 'Barbearia do Zé',
}

function detalhe(pausa: DetalheDaConta['conta']['pausa']): DetalheDaConta {
  return {
    conta: {
      contaId: CONTA,
      nome: 'Barbearia do Zé',
      email: 'ze@teste.invalid',
      papel: 'cliente',
      teste: false,
      trialAte: null,
      etapaDoOnboarding: 'concluido',
      estadoDoNumero: 'conectada',
      fase: 1,
      limiteDeHoje: 10,
      pausa,
      ultimaAtividadeEm: AGORA,
      chamadasAoMapsNoMes: 0,
      buscasNoMes: 0,
      canceladaEm: null,
      criadoEm: AGORA,
      origem: null,
      assinatura: 'sem_assinatura',
      plano: null,
    },
    cobranca: {
      situacao: 'sem_assinatura',
      meio: null,
      precoCentavos: null,
      plano: null,
      fundador: false,
      iniciadaEm: null,
      periodoAte: null,
      novaTentativaEm: null,
      garantia: null,
      trialAte: null,
      pedidoQueVoltaSemAIsencao: null,
      pagamentos: [],
    },
    numero: null,
    envio: { iniciadasHoje: 0, proximoEnvioEm: null, ultimoEnvioEm: null },
    saude: {
      pausa: null,
      saudavel: true,
      limiteAtual: 10,
      emRecuperacao: false,
      semana: { abordagens: 0, respostas: 0, recusas: 0 },
      taxaDeResposta: null,
      taxaDeRecusa: null,
    } as unknown as DetalheDaConta['saude'],
    campanhas: [],
    conversas: {
      porEstagio: {} as DetalheDaConta['conversas']['porEstagio'],
      externas: 0,
      total: 0,
    },
    vendedores: [
      {
        id: CONTA,
        nome: 'Sites e sistemas',
        papel: 'principal',
        estado: 'ativo',
        apagadoEm: null,
        numero: null,
        adicional: null,
      },
    ],
    vagas: { ocupadas: 0, teto: 2, pagos: 0, liberados: 0, mensalCentavos: 0, naCotaDoMes: 0 },
    pagamentosDeAdicionais: [],
  }
}

type Vaga = NonNullable<DetalheDaConta['vendedores'][number]['adicional']>

function adicional(nome: string, vaga: Partial<Vaga>): DetalheDaConta['vendedores'][number] {
  return {
    id: `vendedor-${nome}`,
    nome,
    papel: 'adicional',
    estado: 'ativo',
    apagadoEm: null,
    numero: { estado: 'conectada', numero: '5519998765432' },
    adicional: {
      id: `adicional-${nome}`,
      origem: 'paga',
      estado: 'ativo',
      canceladoEm: null,
      precoCentavos: 3_700,
      meio: 'cartao',
      periodoAte: AGORA + 86_400_000,
      proximaCobrancaEm: AGORA + 86_400_000,
      novaTentativaEm: null,
      criadoEm: AGORA,
      ocupaVaga: true,
      ultimoPagamento: { valorCentavos: 3_700, meio: 'cartao', pagoEm: AGORA },
      ...vaga,
    },
  }
}

function simularApi(status = 200, corpo: unknown = { ok: true }) {
  const api = vi.fn<(caminho: string, pedido?: RequestInit) => Promise<Response>>(async () =>
    Response.json(corpo, { status }),
  )
  vi.stubGlobal('fetch', api)
  return api
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function TelaDeContasDeTeste(contas: DetalheDaConta['conta'][]) {
  return (
    <TelaDeContas
      contas={{ itens: contas, total: contas.length, pagina: 1, paginas: 1, limite: 25 }}
      filtro="todas"
      busca=""
      totais={{ pagantes: 1, aguardando_pagamento: 0, sairam: 0, todas: contas.length }}
      agora={AGORA}
    />
  )
}

/** Abre o menu "Ações" da conta e devolve os itens dele. */
async function abrirAcoes(usuario: ReturnType<typeof userEvent.setup>) {
  await usuario.click(screen.getByRole('button', { name: 'Ações' }))
  const menu = await screen.findByRole('menu')
  return within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent)
}

describe('contas e a conta', () => {
  const daBio: DetalheDaConta['conta'] = {
    ...detalhe(null).conta,
    origem: {
      fonte: 'ig',
      meio: 'social',
      campanha: null,
      conteudo: 'link_in_bio',
      termo: null,
      referencia: 'https://l.instagram.com/',
      paginaDeEntrada: '/black-friday',
      visitaEm: AGORA,
    },
    assinatura: 'ativa',
  }
  const antiga: DetalheDaConta['conta'] = {
    ...detalhe(null).conta,
    contaId: 'conta-antiga' as IdConta,
    nome: 'Padaria Antiga',
  }

  it('a lista mostra a assinatura e a origem; conta antiga sem origem sai como "Sem origem"', () => {
    render(TelaDeContasDeTeste([daBio, antiga]))
    const tabela = screen.getByRole('table', { name: 'Contas' })
    const linhaDaBio = within(tabela).getByText('Barbearia do Zé').closest('[role="row"]')!
    expect(within(linhaDaBio as HTMLElement).getByText('ig · link_in_bio')).toBeInTheDocument()
    expect(within(linhaDaBio as HTMLElement).getByText('Ativa')).toBeInTheDocument()
    const linhaAntiga = within(tabela).getByText('Padaria Antiga').closest('[role="row"]')!
    expect(within(linhaAntiga as HTMLElement).getByText('Sem origem')).toBeInTheDocument()
    expect(within(linhaAntiga as HTMLElement).getByText('Sem assinatura')).toBeInTheDocument()
    expect(within(linhaAntiga as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/admin/contas/conta-antiga',
    )
  })

  it('a aba Origem traz cada campo; conta antiga diz que não há origem', () => {
    const base = detalhe(null)
    const { unmount } = render(
      <TelaDaConta detalhe={{ ...base, conta: daBio }} acoes={[]} aba="origem" agora={AGORA} />,
    )
    for (const valor of [
      'ig',
      'social',
      'link_in_bio',
      'https://l.instagram.com/',
      '/black-friday',
    ])
      expect(screen.getByText(valor)).toBeInTheDocument()
    expect(screen.getByText('Página de entrada')).toBeInTheDocument()
    unmount()
    render(<TelaDaConta detalhe={base} acoes={[]} aba="origem" agora={AGORA} />)
    expect(screen.getByRole('heading', { name: 'Sem origem gravada' })).toBeInTheDocument()
  })

  it('assinatura paga: a cobrança lista os pagamentos e "Ações" oferece o reembolso', async () => {
    const usuario = userEvent.setup()
    const base = detalhe(null)
    render(
      <TelaDaConta
        detalhe={{
          ...base,
          conta: daBio,
          cobranca: {
            ...base.cobranca,
            situacao: 'ativa',
            meio: 'pix_automatico',
            precoCentavos: 9_700,
            fundador: true,
            iniciadaEm: AGORA,
            pagamentos: [
              {
                id: 'p1',
                estado: 'pago',
                meio: 'pix_automatico',
                valorCentavos: 9_700,
                ciclo: 'mensal',
                parcelas: 1,
                criadoEm: AGORA,
                pagoEm: AGORA,
                reembolsadoEm: null,
              },
            ],
          },
        }}
        acoes={[]}
        aba="cobranca"
        agora={AGORA}
      />,
    )
    const pagamentos = screen.getByRole('table', { name: 'Pagamentos da conta' })
    expect(within(pagamentos).getByText(/97,00/)).toBeInTheDocument()
    expect(screen.getAllByText(/Pix Automático/).length).toBeGreaterThan(0)
    const itens = await abrirAcoes(usuario)
    expect(itens).toContain('Marcar como teste')
    expect(itens).toContain('Reembolsar')
    expect(itens).toContain('Liberar vaga sem cobrança')
    // Assinatura paga em andamento: não oferece isentar nem trial (deixaria a cobrança rodando).
    expect(itens).not.toContain('Isentar da cobrança')
    expect(itens).not.toContain('Dar trial')
  })

  it('no teto, a aba Vendedores mostra a cobrança de cada um e só a vaga liberada sai', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    const base = detalhe(null)
    render(
      <TelaDaConta
        detalhe={{
          ...base,
          vendedores: [
            ...base.vendedores,
            adicional('Tráfego pago', { estado: 'em_tentativa', novaTentativaEm: AGORA }),
            adicional('Consultoria', {
              origem: 'liberada',
              precoCentavos: 0,
              meio: null,
              periodoAte: null,
              proximaCobrancaEm: null,
              ultimoPagamento: null,
            }),
          ],
          vagas: {
            ocupadas: 2,
            teto: 2,
            pagos: 1,
            liberados: 1,
            mensalCentavos: 3_700,
            naCotaDoMes: 2,
          },
        }}
        acoes={[]}
        aba="vendedores"
        agora={AGORA}
      />,
    )
    expect(screen.getByText(/3 de 3 vendedores em vigor/)).toBeInTheDocument()
    const paga = screen.getByText('Tráfego pago').closest('li')!
    expect(within(paga).getByText('Cobrança recusada')).toBeInTheDocument()

    const itens = await abrirAcoes(usuario)
    expect(itens).not.toContain('Liberar vaga sem cobrança')
    await usuario.click(screen.getByRole('menuitem', { name: 'Remover vaga' }))
    await usuario.click(await screen.findByRole('button', { name: 'Sim, remover a vaga' }))
    await waitFor(() => expect(api).toHaveBeenCalled())
    expect(api.mock.calls[0]![0]).toBe(
      '/api/admin/contas/conta-alvo/vendedores/adicional-Consultoria',
    )
    expect(api.mock.calls[0]![1]!.method).toBe('DELETE')
  })

  it('liberar vaga exige o motivo', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(<TelaDaConta detalhe={detalhe(null)} acoes={[]} aba="cobranca" agora={AGORA} />)
    await abrirAcoes(usuario)
    await usuario.click(screen.getByRole('menuitem', { name: 'Liberar vaga sem cobrança' }))
    const confirmar = await screen.findByRole('button', { name: 'Sim, liberar a vaga' })
    expect(confirmar).toBeDisabled()
    await usuario.type(screen.getByLabelText('Motivo'), 'Caso de suporte')
    await usuario.click(confirmar)
    await waitFor(() => expect(api).toHaveBeenCalled())
    expect(api.mock.calls[0]![0]).toBe('/api/admin/contas/conta-alvo/vendedores')
    expect(JSON.parse(api.mock.calls[0]![1]!.body as string)).toEqual({
      justificativa: 'Caso de suporte',
    })
  })

  it('conta sem assinatura pode ser isentada ou ganhar trial, e não tem o que reembolsar', async () => {
    const usuario = userEvent.setup()
    render(<TelaDaConta detalhe={detalhe(null)} acoes={[]} aba="cobranca" agora={AGORA} />)
    expect(screen.getByText('Esta conta nunca pagou.')).toBeInTheDocument()
    const itens = await abrirAcoes(usuario)
    expect(itens).toContain('Isentar da cobrança')
    expect(itens).toContain('Dar trial')
    expect(itens).not.toContain('Reembolsar')
  })

  it('dar trial pede os dias e manda o pedido', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(<TelaDaConta detalhe={detalhe(null)} acoes={[]} aba="cobranca" agora={AGORA} />)
    await abrirAcoes(usuario)
    await usuario.click(screen.getByRole('menuitem', { name: 'Dar trial' }))
    const campo = await screen.findByLabelText('Dias de trial (1 a 30)')
    await usuario.clear(campo)
    await usuario.type(campo, '3')
    await usuario.click(screen.getByRole('button', { name: 'Dar trial' }))
    await waitFor(() => expect(api).toHaveBeenCalled())
    const [caminho, pedido] = api.mock.calls[0]
    expect(caminho).toBe(`/api/admin/contas/${CONTA}/trial`)
    expect(JSON.parse(String(pedido?.body))).toMatchObject({
      acao: 'conceder',
      dias: 3,
      repetir: false,
    })
  })

  it('com trial em curso, "Ações" oferece encerrar', async () => {
    const usuario = userEvent.setup()
    const base = detalhe(null)
    render(
      <TelaDaConta
        detalhe={{ ...base, cobranca: { ...base.cobranca, trialAte: AGORA + 86_400_000 } }}
        acoes={[]}
        aba="cobranca"
        agora={AGORA}
      />,
    )
    expect(await abrirAcoes(usuario)).toContain('Encerrar trial')
  })
})

describe('linha da fila "Para fazer"', () => {
  const linha = {
    chave: 'pix-1',
    selo: { rotulo: 'Pix não confirmado', tom: 'atencao' as const },
    tempo: 'há 2 h',
    nome: 'Barbearia do Zé',
    contexto: 'R$ 67,99 · a Woovi não confirmou',
    acoes: [
      {
        tipo: 'executar' as const,
        rotulo: 'Já devolvi',
        verbo: 'Marcando…',
        execucao: {
          tipo: 'rota' as const,
          caminho: '/api/admin/devolucoes-de-pix',
          corpo: { id: 'd1' },
        },
      },
    ],
  }

  it.each([
    ['deu certo', 200],
    ['alguém já resolveu por fora', 409],
  ])('%s: a linha vira "Já resolvido"', async (_, status) => {
    const usuario = userEvent.setup()
    const api = simularApi(status, status === 200 ? { ok: true } : { erro: 'Já devolvido.' })
    render(<LinhaDaFila linha={linha} />)
    await usuario.click(screen.getByRole('button', { name: 'Já devolvi' }))
    expect(await screen.findByText('Já resolvido')).toBeInTheDocument()
    expect(api.mock.calls[0]![0]).toBe('/api/admin/devolucoes-de-pix')
    expect(JSON.parse(String(api.mock.calls[0]![1]?.body))).toEqual({ id: 'd1' })
  })

  it('erro de verdade aparece no lugar do contexto, com "Tentar de novo"', async () => {
    const usuario = userEvent.setup()
    simularApi(502, { erro: 'A Woovi não respondeu.' })
    render(<LinhaDaFila linha={linha} />)
    await usuario.click(screen.getByRole('button', { name: 'Já devolvi' }))
    expect(await screen.findByText(/A Woovi não respondeu\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument()
  })
})

describe('histórico de ações', () => {
  it('mostra quem fez, o quê, o alvo, como estava antes e a justificativa', () => {
    const remocao: AcaoNoHistorico = {
      ...ACAO,
      id: 'acao-2',
      tipo: 'remover_bloqueio',
      contaAlvo: null,
      nomeDaContaAlvo: null,
      telefone: '5511912345678',
      detalhe: { motivoDoBloqueio: 'pedido' },
    }
    // Ação que não guarda o estado de antes (aqui, uma chave): sem "Antes:", nem "Envios rodando".
    const chave: AcaoNoHistorico = {
      ...ACAO,
      id: 'acao-4',
      tipo: 'ligar_planos',
      contaAlvo: null,
      nomeDaContaAlvo: null,
      detalhe: {},
    }
    render(<ListaDoHistorico acoes={[ACAO, remocao, chave]} vazio="Nada." />)
    const [pausa, removido, ligou] = screen.getAllByRole('listitem')
    expect(pausa).toHaveTextContent('Pausou os envios')
    expect(pausa).toHaveTextContent('Barbearia do Zé')
    expect(pausa).toHaveTextContent('Envios rodando')
    expect(pausa).toHaveTextContent('Suspeita de abuso')
    expect(pausa).toHaveTextContent('Marcio')
    expect(removido).toHaveTextContent('Removeu um bloqueio')
    expect(removido).toHaveTextContent('+55 11 91234-5678')
    expect(removido).toHaveTextContent('Bloqueado: pediu para parar')
    expect(removido).not.toHaveTextContent('“')
    expect(ligou).not.toHaveTextContent('Antes:')
    expect(ligou).toHaveTextContent('Marcio')
  })

  it('tipo que a tela não conhece sai com o nome cru, sem derrubar a tela', () => {
    const nova = {
      ...ACAO,
      id: 'acao-3',
      tipo: 'acao_de_versao_nova',
    } as unknown as AcaoNoHistorico
    render(<ListaDoHistorico acoes={[nova]} vazio="Nada." />)
    expect(screen.getByRole('listitem')).toHaveTextContent('acao de versao nova')
  })

  it('sem ações, diz isso', () => {
    render(<ListaDoHistorico acoes={[]} vazio="Nenhuma ação feita no painel ainda." />)
    expect(screen.getByText('Nenhuma ação feita no painel ainda.')).toBeInTheDocument()
  })
})

describe('reembolso com a recorrência do Pix não confirmada', () => {
  const SELO = 'Recorrência do Pix não confirmada'
  const TEXTO = 'A Woovi não confirmou o cancelamento da recorrência: cancele no painel da Woovi.'

  function reembolso(id: string, recorrenciaCancelada?: boolean): AcaoNoHistorico {
    return {
      ...ACAO,
      id,
      tipo: 'reembolsar_conta',
      detalhe: {
        provedor: 'woovi',
        valorCentavos: 9_700,
        devolvidoNoProvedor: true,
        ...(recorrenciaCancelada === undefined ? {} : { recorrenciaCancelada }),
      },
    }
  }

  const ALVOS: AlvoDoReembolso[] = [
    { adicionalId: null, titulo: 'Assinatura', descricao: 'R$ 97,00 pagos', valor: 'R$ 97,00' },
    {
      adicionalId: 'adicional-1',
      titulo: 'Vendedor "Tráfego pago"',
      descricao: 'R$ 37,00 pagos',
      valor: 'R$ 37,00',
    },
    {
      adicionalId: 'adicional-2',
      titulo: 'Vendedor "Consultoria"',
      descricao: 'Vaga liberada: não tem pagamento para devolver',
      valor: null,
    },
  ]
  const SO_REGISTRAR = 'Já devolvi pelo painel do provedor: só registrar'

  /** Reembolsa a assinatura (o único alvo), devolvendo no provedor ou só registrando. */
  async function reembolsar(soRegistrar: boolean, corpo: unknown) {
    const usuario = userEvent.setup()
    const api = simularApi(200, corpo)
    render(<AcoesDeReembolso contaId={CONTA} alvos={[ALVOS[0]!]} />)
    await usuario.click(screen.getByRole('button', { name: 'Reembolsar' }))
    if (soRegistrar)
      await usuario.click(await screen.findByRole('checkbox', { name: SO_REGISTRAR }))
    await usuario.click(
      await screen.findByRole('button', {
        name: soRegistrar ? 'Sim, registrar o reembolso' : 'Sim, reembolsar R$ 97,00',
      }),
    )
    await waitFor(() => expect(navegacao.refresh).toHaveBeenCalled())
    return api
  }

  it.each([
    ['devolvendo no provedor', false],
    ['só registrando', true],
  ])('%s: sem a confirmação da Woovi, o aviso é de atenção e fica mais tempo', async (_, so) => {
    const api = await reembolsar(so, {
      ok: true,
      registro: { id: 'acao-9' },
      resultado: { ok: true, provedor: 'woovi', recorrenciaCancelada: false },
    })
    expect(api.mock.calls[0]![0]).toBe('/api/admin/contas/conta-alvo/reembolso')
    expect(avisos.atencao).toHaveBeenCalledTimes(1)
    expect(avisos.atencao).toHaveBeenCalledWith(
      'Reembolso feito, mas a recorrência do Pix pode continuar ativa',
      'A Woovi não confirmou o cancelamento. Cancele no painel da Woovi para o cliente não ser cobrado de novo.',
      DURACAO_DO_AVISO_DA_RECORRENCIA,
    )
    expect(DURACAO_DO_AVISO_DA_RECORRENCIA).toBeGreaterThan(8000)
    expect(avisos.sucesso).not.toHaveBeenCalled()
    expect(avisos.erro).not.toHaveBeenCalled()
  })

  it('pede o alvo: a assinatura leva o motivo do cliente, o vendedor leva o id do adicional', async () => {
    const usuario = userEvent.setup()
    const api = simularApi(200, { ok: true, registro: { id: 'acao-9' }, resultado: { ok: true } })
    render(<AcoesDeReembolso contaId={CONTA} alvos={ALVOS} />)
    await usuario.click(screen.getByRole('button', { name: 'Reembolsar' }))
    // Com mais de um alvo, nada vem escolhido, e a vaga liberada não dá para escolher.
    expect(await screen.findByRole('button', { name: 'Escolha o alvo' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /Consultoria/ })).toBeDisabled()
    await usuario.click(screen.getByRole('radio', { name: /Assinatura/ }))
    await usuario.selectOptions(
      screen.getByLabelText('Por que o cliente pediu? (opcional)'),
      'Achei difícil de usar',
    )
    await usuario.click(screen.getByRole('button', { name: 'Sim, reembolsar R$ 97,00' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(JSON.parse(api.mock.calls[0]![1]!.body as string)).toEqual({
      devolverNoProvedor: true,
      motivoDoCliente: 'dificil_de_usar',
    })

    await usuario.click(screen.getByRole('button', { name: 'Reembolsar' }))
    await usuario.click(await screen.findByRole('radio', { name: /Tráfego pago/ }))
    expect(screen.getByRole('status')).toHaveTextContent(
      'Este vendedor é encerrado e o número dele sai na hora.',
    )
    expect(screen.queryByLabelText('Por que o cliente pediu? (opcional)')).toBeNull()
    await usuario.click(screen.getByRole('button', { name: 'Sim, reembolsar R$ 37,00' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
    expect(JSON.parse(api.mock.calls[1]![1]!.body as string)).toEqual({
      devolverNoProvedor: true,
      adicionalId: 'adicional-1',
    })
  })

  it('com a recorrência cancelada, o aviso continua sendo o de sucesso', async () => {
    await reembolsar(false, {
      ok: true,
      registro: { id: 'acao-9' },
      resultado: { ok: true, provedor: 'woovi', recorrenciaCancelada: true },
    })
    expect(avisos.sucesso).toHaveBeenCalledWith(
      'Reembolso feito.',
      'Ficou registrado no histórico de ações.',
    )
    expect(avisos.atencao).not.toHaveBeenCalled()
  })

  it('resposta sem corpo legível mantém o aviso de sucesso', async () => {
    const usuario = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('ok', { status: 200 })),
    )
    render(<AcoesDeReembolso contaId={CONTA} alvos={[ALVOS[0]!]} />)
    await usuario.click(screen.getByRole('button', { name: 'Reembolsar' }))
    await usuario.click(await screen.findByRole('checkbox', { name: SO_REGISTRAR }))
    await usuario.click(screen.getByRole('button', { name: 'Sim, registrar o reembolso' }))
    await waitFor(() =>
      expect(avisos.sucesso).toHaveBeenCalledWith('Reembolso registrado.', expect.any(String)),
    )
    expect(avisos.atencao).not.toHaveBeenCalled()
    expect(avisos.erro).not.toHaveBeenCalled()
  })

  it('o histórico mostra o selo e o texto só quando o detalhe traz `false`', () => {
    render(
      <ListaDoHistorico
        acoes={[reembolso('r-falso', false), reembolso('r-ok', true), reembolso('r-antigo'), ACAO]}
        vazio="Nada."
      />,
    )
    const [semConfirmacao, confirmada, antiga, pausa] = screen.getAllByRole('listitem')
    expect(semConfirmacao).toHaveTextContent('Fez o reembolso')
    expect(semConfirmacao).toHaveTextContent(SELO)
    expect(semConfirmacao).toHaveTextContent(TEXTO)
    for (const linha of [confirmada, antiga, pausa]) {
      expect(linha).not.toHaveTextContent(SELO)
      expect(linha).not.toHaveTextContent(TEXTO)
    }
    expect(confirmada).toHaveTextContent('Fez o reembolso')
    expect(screen.getAllByText(SELO)).toHaveLength(1)
  })

  it('o histórico da página da conta também mostra o selo', () => {
    render(
      <TelaDaConta
        detalhe={detalhe(null)}
        acoes={[reembolso('r-falso', false)]}
        aba="historico"
        agora={AGORA}
      />,
    )
    expect(screen.getByText(SELO)).toBeInTheDocument()
    expect(screen.getByText(TEXTO)).toBeInTheDocument()
  })
})

describe('devolver o presente de indicação pela Woovi', () => {
  const linha = {
    chave: 'dev-1',
    selo: { rotulo: 'Devolução de Pix', tom: 'perigo' as const },
    tempo: 'há 1 dia',
    nome: 'Ana',
    contexto: 'Presente de indicação',
    acoes: [
      {
        tipo: 'executar' as const,
        rotulo: 'Devolver R$ 48,50',
        verbo: 'Devolvendo…',
        execucao: {
          tipo: 'rota' as const,
          caminho: '/api/admin/devolucoes-de-pix/woovi',
          corpo: { id: 'dev-1' },
        },
        confirmar: {
          titulo: 'Devolver o Pix?',
          conta: 'Ana',
          valor: 'R$ 48,50',
          detalhe: 'presente de indicação',
          botao: 'Sim, devolver R$ 48,50',
        },
      },
    ],
  }

  it('confirma o valor e quem recebe e só então chama a rota da Woovi', async () => {
    const usuario = userEvent.setup()
    const api = simularApi(200, { ok: true, valorCentavos: 4_850 })
    render(<LinhaDaFila linha={linha} />)
    await usuario.click(screen.getByRole('button', { name: 'Devolver R$ 48,50' }))
    expect(await screen.findByRole('heading', { name: 'Devolver o Pix?' })).toBeInTheDocument()
    expect(screen.getByText('Não dá para desfazer.')).toBeInTheDocument()
    expect(api).not.toHaveBeenCalled()
    await usuario.click(screen.getByRole('button', { name: 'Sim, devolver R$ 48,50' }))
    expect(await screen.findByText('Já resolvido')).toBeInTheDocument()
    expect(api.mock.calls[0]![0]).toBe('/api/admin/devolucoes-de-pix/woovi')
    expect(JSON.parse(String(api.mock.calls[0]![1]?.body))).toMatchObject({ id: 'dev-1' })
  })

  it('"Agora não" não manda nada', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(<LinhaDaFila linha={linha} />)
    await usuario.click(screen.getByRole('button', { name: 'Devolver R$ 48,50' }))
    await usuario.click(await screen.findByRole('button', { name: 'Agora não' }))
    expect(api).not.toHaveBeenCalled()
  })
})

describe('pausar e retomar envios', () => {
  it('a tela da conta oferece pausar e mostra o histórico da conta', async () => {
    const usuario = userEvent.setup()
    render(<TelaDaConta detalhe={detalhe(null)} acoes={[ACAO]} aba="historico" agora={AGORA} />)
    expect(screen.getByText(/Suspeita de abuso/)).toBeInTheDocument()
    expect(await abrirAcoes(usuario)).toContain('Pausar envios')
  })

  it('pausar pede confirmação e só então manda o pedido, com a justificativa', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(<AcoesDeEnvio contaId={CONTA} nome="Barbearia do Zé" pausa={null} />)

    await usuario.click(screen.getByRole('button', { name: 'Pausar envios' }))
    expect(api).not.toHaveBeenCalled()
    const janela = await screen.findByRole('alertdialog')
    expect(within(janela).getByText('Pausar os envios de Barbearia do Zé?')).toBeInTheDocument()
    await usuario.type(within(janela).getByLabelText('Justificativa (opcional)'), 'Abuso')
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, pausar' }))

    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    const [caminho, pedido] = api.mock.calls[0]!
    expect(caminho).toBe('/api/admin/contas/conta-alvo/envios')
    expect(pedido?.method).toBe('POST')
    expect(JSON.parse(String(pedido?.body))).toEqual({ acao: 'pausar', justificativa: 'Abuso' })
    await waitFor(() => expect(navegacao.refresh).toHaveBeenCalled())
    expect(avisos.sucesso).toHaveBeenCalledWith('Envios pausados.', expect.any(String))
  })

  it('desistir na confirmação não manda nada', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(<AcoesDeEnvio contaId={CONTA} nome="Barbearia do Zé" pausa={null} />)
    await usuario.click(screen.getByRole('button', { name: 'Pausar envios' }))
    await usuario.click(await screen.findByRole('button', { name: 'Voltar' }))
    expect(api).not.toHaveBeenCalled()
  })

  it('com a pausa da administração oferece retomar', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(
      <AcoesDeEnvio contaId={CONTA} nome="Barbearia do Zé" pausa={{ motivo: 'administracao' }} />,
    )
    expect(screen.queryByRole('button', { name: 'Pausar envios' })).not.toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Retomar envios' }))
    await usuario.click(await screen.findByRole('button', { name: 'Sim, retomar' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(JSON.parse(String(api.mock.calls[0]![1]?.body))).toEqual({ acao: 'retomar' })
  })

  it.each(['recusas', 'usuario'] as const)(
    'com pausa "%s" oferece pausar por cima dela, sem oferecer retomar',
    async (motivo) => {
      const usuario = userEvent.setup()
      const api = simularApi()
      render(<AcoesDeEnvio contaId={CONTA} nome="Barbearia do Zé" pausa={{ motivo }} />)
      expect(screen.queryByRole('button', { name: 'Retomar envios' })).not.toBeInTheDocument()
      expect(screen.getByText(/entra por cima desta/)).toBeInTheDocument()
      await usuario.click(screen.getByRole('button', { name: 'Pausar pela administração' }))
      await usuario.click(await screen.findByRole('button', { name: 'Sim, pausar' }))
      await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
      expect(JSON.parse(String(api.mock.calls[0]![1]?.body))).toEqual({ acao: 'pausar' })
    },
  )

  it('quando a rota recusa, mostra o motivo que ela devolveu', async () => {
    const usuario = userEvent.setup()
    simularApi(409, { erro: 'Os envios desta conta já estão pausados.' })
    render(<AcoesDeEnvio contaId={CONTA} nome="Barbearia do Zé" pausa={null} />)
    await usuario.click(screen.getByRole('button', { name: 'Pausar envios' }))
    await usuario.click(await screen.findByRole('button', { name: 'Sim, pausar' }))
    await waitFor(() =>
      expect(avisos.erro).toHaveBeenCalledWith(
        'A ação não foi feita.',
        'Os envios desta conta já estão pausados.',
      ),
    )
    expect(avisos.sucesso).not.toHaveBeenCalled()
  })
})

describe('remover da lista de bloqueio', () => {
  const bloqueio = { telefone: '5511912345678', motivo: 'pedido' as const, criadoEm: AGORA }

  it('cada número da lista tem o botão de remover', () => {
    render(
      <TelaDeBloqueio
        bloqueios={{ itens: [bloqueio], total: 1, pagina: 1, limite: 25, paginas: 1 }}
        consulta={{ telefone: '11912345678', bloqueio }}
        acoes={[]}
      />,
    )
    // Um no resultado da consulta e um na linha da tabela.
    expect(screen.getAllByRole('button', { name: 'Remover da lista' })).toHaveLength(2)
    expect(screen.getByText('Nenhum bloqueio foi removido pelo painel.')).toBeInTheDocument()
  })

  it('remover pede confirmação antes de mandar o pedido', async () => {
    const usuario = userEvent.setup()
    const api = simularApi()
    render(<RemoverBloqueio telefone="5511912345678" />)

    await usuario.click(screen.getByRole('button', { name: 'Remover da lista' }))
    expect(api).not.toHaveBeenCalled()
    const janela = await screen.findByRole('alertdialog')
    expect(
      within(janela).getByText('Remover +55 11 91234-5678 da lista de bloqueio?'),
    ).toBeInTheDocument()
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, remover' }))

    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    const [caminho, pedido] = api.mock.calls[0]!
    expect(caminho).toBe('/api/admin/bloqueios')
    expect(pedido?.method).toBe('DELETE')
    expect(JSON.parse(String(pedido?.body))).toEqual({ telefone: '5511912345678' })
  })
})
