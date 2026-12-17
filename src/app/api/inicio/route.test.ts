import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIA_MS, HORA_MS, MINUTO_MS } from '@shared/contratos/tempo'
import type { MarcosDoFunil } from '@shared/db/repos/conversas/conversas'
import type { DadosDoInicio } from './dados'
import type { FontesDoInicio } from './fontes'

// Quarta-feira, 11/11/2026, 12h em Brasília.
const AGORA = Date.UTC(2026, 10, 11, 15, 0)

const simulado = vi.hoisted(() => ({
  sessao: null as { contaId: string; ambiente: { DB: unknown } } | null,
  fontes: null as unknown,
  fontesDaConta: vi.fn(),
}))

vi.mock('@/lib/sessao', () => ({
  comContaPronta:
    (tratar: (requisicao: Request, sessao: unknown, contexto: unknown) => Promise<Response>) =>
    async (requisicao: Request, contexto: unknown) =>
      simulado.sessao
        ? tratar(requisicao, simulado.sessao, contexto)
        : Response.json({ erro: 'Faça login para continuar.' }, { status: 401 }),
}))

vi.mock('./fontes', () => ({ fontesDaConta: simulado.fontesDaConta }))
// Conta de um vendedor só: o Início é o da conta inteira, como sempre.
vi.mock('@/lib/vendedor-atual', () => ({
  vendedorDoPedido: async () => ({ id: 'conta-1', nome: 'Meu vendedor' }),
}))
vi.mock('@/lib/vendedores-da-tela', () => ({
  vendedoresDaTela: async () => [],
  variosVendedores: () => false,
}))

import { GET } from './route'

const SEM_MARCOS: MarcosDoFunil = { abordados: 0, responderam: 0, interessados: 0, fechados: 0 }

function campanha(
  estado: string,
  andamento: { naFila: number; abordados: number; responderam: number },
) {
  return { id: `campanha-${estado}-${andamento.abordados}`, estado, andamento }
}

function estadoDeEnvio(dados: Record<string, unknown> = {}) {
  return {
    proximoEnvioEm: AGORA + 5 * MINUTO_MS,
    faseDaRampa: 2,
    limiteReduzido: null,
    iniciadasNoDia: 4,
    diaDaContagem: '2026-11-11',
    pausado: false,
    motivoDaPausa: null,
    ...dados,
  }
}

function fontes(partes: {
  /** O que `contarMarcos` devolve; função para variar conforme o `desde` pedido. */
  marcos?: MarcosDoFunil | ((desde: number | null) => MarcosDoFunil)
  pendentes?: unknown[]
  campanhas?: unknown[]
  estado?: unknown
  conexao?: unknown
  conta?: unknown
  /** Começo da conexão viva; padrão: uma conexão que já envia há semanas (só a rampa vale). */
}) {
  const simuladas = {
    conversas: {
      contarMarcos: vi.fn(async (desde: number | null) =>
        typeof partes.marcos === 'function' ? partes.marcos(desde) : (partes.marcos ?? SEM_MARCOS),
      ),
    },
    passagens: { listarPendentes: vi.fn(async () => partes.pendentes ?? []) },
    campanhas: { listar: vi.fn(async () => partes.campanhas ?? []) },
    envio: { obterEstado: vi.fn(async () => partes.estado ?? null) },
    conexoes: {
      obterAtiva: vi.fn(async () =>
        partes.conexao === undefined
          ? { estado: 'conectada', numero: '5511999990000' }
          : partes.conexao,
      ),
    },
    vendedores: {
      principal: vi.fn(async () =>
        partes.conta === undefined
          ? { janelaDias: [1, 2, 3, 4, 5], janelaInicioMinutos: 540, janelaFimMinutos: 1080 }
          : partes.conta,
      ),
    },
  }
  simulado.fontes = simuladas as unknown as FontesDoInicio
  return simuladas
}

async function pedir(
  consulta = '',
): Promise<{ status: number; corpo: DadosDoInicio & { erro?: string } }> {
  const resposta = await GET(
    new Request(`https://pj-closer.teste/api/inicio${consulta}`),
    undefined,
  )
  return {
    status: resposta.status,
    corpo: (await resposta.json()) as DadosDoInicio & { erro?: string },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AGORA)
  simulado.sessao = { contaId: 'conta-1', ambiente: { DB: { banco: 'simulado' } } }
  simulado.fontesDaConta.mockImplementation(() => simulado.fontes)
  fontes({})
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('GET /api/inicio', () => {
  it('sem login responde 401 e não lê nada', async () => {
    simulado.sessao = null
    const { status, corpo } = await pedir()
    expect(status).toBe(401)
    expect(corpo.erro).toBeTruthy()
    expect(simulado.fontesDaConta).not.toHaveBeenCalled()
  })

  it('recusa período desconhecido', async () => {
    const { status, corpo } = await pedir('?periodo=ano')
    expect(status).toBe(400)
    expect(corpo.erro).toMatch(/período/i)
  })

  it('lê os dados da conta da sessão, nunca do pedido', async () => {
    await pedir('?periodo=tudo&contaId=outra-conta')
    expect(simulado.fontesDaConta).toHaveBeenCalledWith({ banco: 'simulado' }, 'conta-1')
  })

  it('sem período, usa os últimos 7 dias', async () => {
    const { corpo } = await pedir()
    expect(corpo.periodo).toBe('7d')
  })

  it('"tudo": os números vêm dos marcos do funil, sem corte de data', async () => {
    const simuladas = fontes({
      campanhas: [campanha('ativa', { naFila: 12, abordados: 40, responderam: 9 })],
      marcos: { abordados: 50, responderam: 10, interessados: 6, fechados: 2 },
      estado: estadoDeEnvio(),
    })
    const { status, corpo } = await pedir('?periodo=tudo')

    expect(status).toBe(200)
    expect(simuladas.campanhas.listar).toHaveBeenCalledWith({ incluirArquivadas: true })
    expect(simuladas.conversas.contarMarcos).toHaveBeenCalledExactlyOnceWith(null)
    expect(corpo.numeros).toEqual({
      abordados: 50,
      responderam: 10,
      interessados: 6,
      fechados: 2,
      taxaDeResposta: 'De cada 10 empresas abordadas, 2 responderam.',
    })
    expect(corpo.numero).toMatchObject({
      situacao: 'conectado',
      telefone: '5511999990000',
      faseDaRampa: 2,
      feitasHoje: 4,
      limiteDeHoje: 30,
      proximoEnvio: 'nos próximos minutos',
      pausa: null,
    })
    expect(corpo.proximoPasso.tipo).toBe('nada_a_fazer')
  })

  it('por período: pede os marcos a partir do início do período, numa consulta só', async () => {
    const simuladas = fontes({
      marcos: (desde) =>
        desde !== null && desde > AGORA - DIA_MS
          ? { abordados: 0, responderam: 1, interessados: 2, fechados: 1 }
          : { abordados: 2, responderam: 2, interessados: 2, fechados: 1 },
    })
    const { corpo } = await pedir('?periodo=7d')

    expect(corpo.numeros).toMatchObject({
      abordados: 2,
      responderam: 2,
      interessados: 2,
      fechados: 1,
    })
    expect(simuladas.conversas.contarMarcos).toHaveBeenCalledTimes(1)
    const [desde] = simuladas.conversas.contarMarcos.mock.calls[0]
    expect(desde).toBeGreaterThan(AGORA - 8 * DIA_MS)
    expect(desde).toBeLessThanOrEqual(AGORA - 6 * DIA_MS)

    const hoje = await pedir('?periodo=hoje')
    expect(hoje.corpo.numeros).toMatchObject({
      abordados: 0,
      responderam: 1,
      interessados: 2,
      fechados: 1,
    })
    expect(hoje.corpo.numeros.taxaDeResposta).toMatch(/abordadas antes/)
  })

  it('venda fechada de conversa posta no fluxo aparece em "fechados" sem inflar "abordados"', async () => {
    // É o que `contarMarcos` devolve para um contato que chamou, entrou no fluxo e fechou.
    fontes({ marcos: { abordados: 0, responderam: 0, interessados: 1, fechados: 1 } })
    const { corpo } = await pedir('?periodo=30d')
    expect(corpo.numeros).toMatchObject({
      abordados: 0,
      responderam: 0,
      interessados: 1,
      fechados: 1,
    })
  })

  it('"precisa de você agora": empresa, motivo em linguagem simples, resumo, espera e ligação', async () => {
    fontes({
      pendentes: [
        {
          passagemId: 'psg_1',
          conversaId: 'conversa/1',
          empresa: 'Barbearia do Zé',
          motivo: 'interesse',
          resumo: 'Quer um orçamento de site com agendamento.',
          criadoEm: AGORA - 2 * HORA_MS,
          esperandoHaMs: 2 * HORA_MS,
          avisoEnviado: true,
        },
      ],
    })
    const { corpo } = await pedir()

    expect(corpo.precisaDeVoce).toEqual({
      total: 1,
      haMais: false,
      itens: [
        {
          passagemId: 'psg_1',
          conversaId: 'conversa/1',
          empresa: 'Barbearia do Zé',
          motivo: 'interesse',
          motivoEmTexto: 'Quer avançar',
          resumo: 'Quer um orçamento de site com agendamento.',
          espera: '2 h',
          href: '/conversas?conversa=conversa%2F1',
        },
      ],
    })
  })

  it('mostra no máximo 20 passagens e avisa que há mais', async () => {
    const simuladas = fontes({
      pendentes: Array.from({ length: 21 }, (_, i) => ({
        passagemId: `psg_${i}`,
        conversaId: `c${i}`,
        empresa: `Empresa ${i}`,
        motivo: 'imagem',
        resumo: 'Mandou uma foto.',
        criadoEm: AGORA,
        esperandoHaMs: 0,
        avisoEnviado: false,
      })),
    })
    const { corpo } = await pedir()

    expect(simuladas.passagens.listarPendentes).toHaveBeenCalledWith(AGORA, 21)
    expect(corpo.precisaDeVoce.itens).toHaveLength(20)
    expect(corpo.precisaDeVoce.haMais).toBe(true)
  })

  it('conta sem número: fase 1, nada enviado e o passo é conectar', async () => {
    fontes({ conexao: null })
    const { corpo } = await pedir()

    expect(corpo.numero).toMatchObject({
      situacao: 'sem_numero',
      telefone: null,
      faseDaRampa: 1,
      feitasHoje: 0,
      limiteDeHoje: 30,
      proximoEnvio: null,
      pausa: null,
    })
    expect(corpo.proximoPasso.tipo).toBe('conectar')
    expect(corpo.proximoPasso.acao?.href).toBe('/numero')
  })

  it('pausa por saúde: explica o motivo, aponta para /numero e sugere rever a abordagem', async () => {
    fontes({
      campanhas: [campanha('ativa', { naFila: 8, abordados: 40, responderam: 0 })],
      estado: estadoDeEnvio({
        pausado: true,
        motivoDaPausa: 'recusas',
        limiteReduzido: 5,
        diaDaContagem: '2026-11-10',
      }),
    })
    const { corpo } = await pedir()

    expect(corpo.numero.pausa).toMatchObject({ motivo: 'recusas', acao: { href: '/numero' } })
    expect(corpo.numero.pausa?.explicacao).toBeTruthy()
    expect(corpo.numero.pausa?.oQueFazer).toBeTruthy()
    expect(corpo.numero.proximoEnvio).toBeNull()
    // contagem de ontem não vale para hoje; o limite reduzido vale
    expect(corpo.numero.feitasHoje).toBe(0)
    expect(corpo.numero.limiteDeHoje).toBe(5)
    expect(corpo.proximoPasso.tipo).toBe('rever_abordagem')
  })

  it('começo do dia: o próximo envio diz quando a janela da conta abre', async () => {
    // Quarta, 7h em Brasília; o horário gravado já passou, mas a janela só abre às 9h.
    const cedo = Date.UTC(2026, 10, 11, 10, 0)
    vi.setSystemTime(cedo)
    fontes({
      campanhas: [campanha('ativa', { naFila: 8, abordados: 2, responderam: 0 })],
      estado: estadoDeEnvio({ proximoEnvioEm: cedo - HORA_MS }),
    })
    const { corpo } = await pedir()
    expect(corpo.numero.proximoEnvio).toBe('hoje a partir das 9h')
  })

  it('número recém-conectado: o limite de hoje é o por saúde, 30 no começo', async () => {
    fontes({
      campanhas: [campanha('ativa', { naFila: 8, abordados: 0, responderam: 0 })],
      estado: estadoDeEnvio({ faseDaRampa: 1, iniciadasNoDia: 0 }),
    })
    expect((await pedir()).corpo.numero.limiteDeHoje).toBe(30)
  })

  it('limite de hoje atingido: o próximo envio fica para amanhã, na abertura da janela', async () => {
    fontes({
      campanhas: [campanha('ativa', { naFila: 8, abordados: 15, responderam: 0 })],
      estado: estadoDeEnvio({ iniciadasNoDia: 30, proximoEnvioEm: AGORA }),
      conta: { janelaDias: [1, 2, 3, 4, 5, 6], janelaInicioMinutos: 480, janelaFimMinutos: 1200 },
    })
    const { corpo } = await pedir()
    expect(corpo.numero).toMatchObject({ feitasHoje: 30, limiteDeHoje: 30 })
    expect(corpo.numero.proximoEnvio).toBe('amanhã a partir das 8h')
  })

  it('fila vazia sugere buscar empresas', async () => {
    fontes({
      campanhas: [campanha('ativa', { naFila: 0, abordados: 12, responderam: 3 })],
      estado: estadoDeEnvio({ proximoEnvioEm: null }),
    })
    const { corpo } = await pedir()

    expect(corpo.numero.proximoEnvio).toBeNull()
    expect(corpo.proximoPasso.tipo).toBe('buscar')
  })

  it('falha de leitura vira 500 com mensagem simples', async () => {
    const simuladas = fontes({})
    simuladas.campanhas.listar.mockRejectedValueOnce(new Error('D1_ERROR: no such table'))
    const silencio = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, corpo } = await pedir()

    expect(status).toBe(500)
    expect(corpo.erro).not.toMatch(/D1|table/)
    silencio.mockRestore()
  })
})
