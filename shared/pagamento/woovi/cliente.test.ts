// Cliente HTTP da Woovi com `fetch` simulado: o erro leva o motivo da Woovi, sem dado pessoal.
import { describe, expect, it } from 'vitest'
import {
  AGENTE_DO_PJ_CLOSER,
  ErroDaWoovi,
  PAGINAS_DE_PARCELAS,
  PAUSAS_DO_DESAFIO_MS,
  clienteWoovi,
  motivoSeguro,
} from './cliente'

const recorrencia = {
  valorCentavos: 14_700,
  identificador: 'pj-closer-c1-x',
  comentario: 'Assinatura mensal PJ Closer',
  diaDaCobranca: 24,
  pagador: {
    nome: 'Fulana',
    email: 'fulana@exemplo.com',
    documento: '52998224725',
    telefone: '5511999990000',
    endereco: {
      cep: '01001000',
      rua: 'Praça da Sé',
      numero: '1',
      bairro: 'Sé',
      cidade: 'São Paulo',
      uf: 'SP',
    },
  },
}

function respondendo(status: number, corpo: string): typeof fetch {
  return (async () => new Response(corpo, { status })) as typeof fetch
}

describe('motivo do erro da Woovi', () => {
  it('lê `error`, `message` ou `errors[].message` e mascara e-mail e dígitos', () => {
    expect(motivoSeguro('{"error":"appID inválido"}')).toBe('appID inválido')
    expect(motivoSeguro('{"errors":[{"message":"dayDue é obrigatório"}]}')).toBe(
      'dayDue é obrigatório',
    )
    expect(
      motivoSeguro(
        '{"error":"CPF 529.982.247-25 e fulana@exemplo.com já usados, fone 5511999990000"}',
      ),
    ).toBe('CPF *** e *** já usados, fone ***')
    expect(motivoSeguro('{"error":"dia 24 inválido"}')).toBe('dia 24 inválido')
    expect(motivoSeguro('{"error":{"message":"sem permissão"}}')).toBe('sem permissão')
    expect(motivoSeguro('{"cpf":"52998224725","ok":false}')).toBe('sem mensagem; chaves: cpf, ok')
    expect(motivoSeguro('<html><title>Acesso negado</title><body>IP 1.2.3.4</body></html>')).toBe(
      'não é JSON: Acesso negado IP ***',
    )
    expect(motivoSeguro('')).toBeNull()
  })

  it('o erro de criar a recorrência carrega status e motivo', async () => {
    const woovi = clienteWoovi({
      appId: 'x',
      buscar: respondendo(400, '{"error":"Telefone inválido: 5511999990000"}'),
    })
    const erro = await woovi.criarRecorrencia(recorrencia).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDaWoovi)
    expect(erro).toMatchObject({ status: 400, incerto: false, motivo: 'Telefone inválido: ***' })
  })

  it('sem resposta: o motivo diz rede', async () => {
    const woovi = clienteWoovi({
      appId: 'x',
      buscar: (async () => {
        throw new TypeError('falhou')
      }) as typeof fetch,
    })
    await expect(woovi.criarRecorrencia(recorrencia)).rejects.toMatchObject({
      status: null,
      incerto: true,
      motivo: 'rede',
    })
  })

  it('toda chamada se identifica com o agente do PJ Closer', async () => {
    let cabecalhos: Record<string, string> = {}
    const woovi = clienteWoovi({
      appId: 'x',
      buscar: (async (_url: unknown, init?: RequestInit) => {
        cabecalhos = init?.headers as Record<string, string>
        return new Response('{}', { status: 404 })
      }) as typeof fetch,
    })
    expect(await woovi.obterRecorrencia('r1')).toBeNull()
    expect(cabecalhos).toMatchObject({
      Authorization: 'x',
      Accept: 'application/json',
      'User-Agent': AGENTE_DO_PJ_CLOSER,
    })
  })
})

// Em 24, 25 e 26/11/2026 a proteção Cloudflare da Woovi respondeu às chamadas com a página de
// desafio de navegador, e o Pix parou no checkout por mais de uma hora em cada noite.
describe('desafio do Cloudflare na borda da Woovi', () => {
  const DESAFIO =
    '<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title></head></html>'
  const RECORRENCIA = JSON.stringify({
    subscription: {
      globalID: 'rec-1',
      correlationID: 'pj-closer-c1-x',
      value: 14_700,
      status: 'ACTIVE',
      pixRecurring: { status: 'CREATED', emv: '000201' },
    },
  })

  function cliente(respostas: Response[]) {
    const pausas: number[] = []
    let chamadas = 0
    const woovi = clienteWoovi({
      appId: 'x',
      buscar: (async () => {
        chamadas += 1
        return respostas.shift() ?? new Response('{}', { status: 500 })
      }) as typeof fetch,
      esperar: async (ms) => {
        pausas.push(ms)
      },
    })
    return { woovi, pausas, chamadas: () => chamadas }
  }

  const desafio = (cabecalho = true) =>
    new Response(DESAFIO, {
      status: 403,
      headers: cabecalho ? { 'cf-mitigated': 'challenge', 'cf-ray': 'a6054cf34c62f19f-GRU' } : {},
    })

  it('repete o pedido e cria a recorrência quando o desafio passa', async () => {
    const c = cliente([desafio(), new Response(RECORRENCIA, { status: 200 })])
    const criada = await c.woovi.criarRecorrencia(recorrencia)
    expect(criada).toMatchObject({ id: 'rec-1', copiaECola: '000201' })
    expect(c.chamadas()).toBe(2)
    expect(c.pausas).toEqual([PAUSAS_DO_DESAFIO_MS[0]])
  })

  it('desafio que não passa: erro marcado como desafio, com o cf-ray e sem o HTML', async () => {
    const c = cliente([desafio(), desafio(), desafio(), desafio()])
    const erro = await c.woovi.criarRecorrencia(recorrencia).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDaWoovi)
    expect(erro).toMatchObject({ status: 403, incerto: false, desafio: true })
    expect((erro as ErroDaWoovi).motivo).toContain('cf-ray a6054cf34c62f19f-GRU')
    expect((erro as ErroDaWoovi).motivo).not.toContain('<')
    expect(c.chamadas()).toBe(PAUSAS_DO_DESAFIO_MS.length + 1)
    expect(c.pausas).toEqual([...PAUSAS_DO_DESAFIO_MS])
  })

  it('reconhece a página de desafio também sem o cabeçalho', async () => {
    const c = cliente([desafio(false), new Response(RECORRENCIA, { status: 200 })])
    await expect(c.woovi.criarRecorrencia(recorrencia)).resolves.toMatchObject({ id: 'rec-1' })
  })

  it('403 da própria API (JSON) não é desafio: não repete', async () => {
    const c = cliente([new Response('{"error":"sem permissão"}', { status: 403 })])
    const erro = await c.woovi.criarRecorrencia(recorrencia).catch((e: unknown) => e)
    expect(erro).toMatchObject({ status: 403, desafio: false, motivo: 'sem permissão' })
    expect(c.chamadas()).toBe(1)
  })

  it('recusa da API (400) não se repete', async () => {
    const c = cliente([new Response('{"error":"taxID inválido"}', { status: 400 })])
    await expect(c.woovi.criarRecorrencia(recorrencia)).rejects.toMatchObject({ status: 400 })
    expect(c.chamadas()).toBe(1)
  })
})

describe('listagem das parcelas de uma recorrência', () => {
  it('pede página a página e lê só o que tem globalID, com a recorrência preenchida', async () => {
    const pedidos: string[] = []
    const paginas = [
      {
        installments: [
          { globalID: 'p1', value: 9_700, status: 'COMPLETED', cobr: { status: 'CONCLUDED' } },
          { value: 1 },
        ],
        pageInfo: { skip: 0, limit: 100, hasNextPage: true },
      },
      {
        installments: [
          { globalID: 'p2', paymentSubscriptionGlobalID: 'outra', status: 'SCHEDULED' },
        ],
        pageInfo: { skip: 100, limit: 100, hasNextPage: false },
      },
    ]
    const cliente = clienteWoovi({
      appId: 'app',
      buscar: (async (url: string) => {
        pedidos.push(String(url))
        return new Response(JSON.stringify(paginas[pedidos.length - 1]), { status: 200 })
      }) as unknown as typeof fetch,
    })
    const parcelas = await cliente.listarParcelas('rec/1')
    expect(pedidos).toEqual([
      'https://api.woovi.com/api/v1/subscriptions/rec%2F1/installments?skip=0&limit=100',
      'https://api.woovi.com/api/v1/subscriptions/rec%2F1/installments?skip=100&limit=100',
    ])
    expect(parcelas).toMatchObject([
      { id: 'p1', idDaRecorrencia: 'rec/1', valorCentavos: 9_700, statusDaCobranca: 'CONCLUDED' },
      { id: 'p2', idDaRecorrencia: 'outra' },
    ])
  })

  it('recorrência desconhecida (404) devolve lista vazia; para no teto de páginas', async () => {
    const desconhecida = clienteWoovi({ appId: 'a', buscar: respondendo(404, '') })
    expect(await desconhecida.listarParcelas('x')).toEqual([])
    let pedidos = 0
    const semFim = clienteWoovi({
      appId: 'a',
      buscar: (async () => {
        pedidos += 1
        const corpo = {
          installments: [{ globalID: `p${pedidos}` }],
          pageInfo: { hasNextPage: true },
        }
        return new Response(JSON.stringify(corpo), { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(await semFim.listarParcelas('x')).toHaveLength(PAGINAS_DE_PARCELAS)
    expect(pedidos).toBe(PAGINAS_DE_PARCELAS)
  })
})
