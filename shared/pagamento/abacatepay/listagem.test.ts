// Busca de cobranças do PJ Closer na listagem paginada da AbacatePay (conta compartilhada com outros
// sistemas) e o cliente real montando a paginação. Nenhuma API real é chamada.
import { describe, expect, it } from 'vitest'
import { DIA_MS, MINUTO_MS } from '../../contratos/tempo'
import { CAMPO_DA_CHAVE, PAGINAS_NA_BUSCA, buscarCobrancasPorChave, diaDoFiltro } from './cartao'
import { ApiRealDaAbacatePay, ErroDaAbacatePay, type CobrancaNoCartao } from './cliente'
import { AbacatePaySimulada } from './testes/simulada'

const AGORA = Date.UTC(2026, 10, 24, 12, 0, 0)
const HORA_MS = 60 * MINUTO_MS

/** Cobrança do PJ Closer criada direto na simulação (como se a resposta da criação tivesse se perdido). */
function cobrancaDoPjCloser(
  api: AbacatePaySimulada,
  chave: string,
  criadaEm = AGORA,
): CobrancaNoCartao {
  const id = `card_pj_closer_${crypto.randomUUID().slice(0, 8)}`
  const cobranca: CobrancaNoCartao = {
    id,
    amount: 14_700,
    status: 'APPROVED',
    devMode: true,
    metadata: { [CAMPO_DA_CHAVE]: chave },
    createdAt: new Date(criadaEm).toISOString(),
  }
  api.cobrancas.set(id, cobranca)
  return cobranca
}

const procurada = (chave: string, criadoEm = AGORA) => ({ chave, criadoEm })

describe('busca de cobranças do PJ Closer na listagem paginada', () => {
  it('mais de 100 cobranças na conta: acha a do PJ Closer fora da primeira página', async () => {
    const api = new AbacatePaySimulada()
    const cobranca = cobrancaDoPjCloser(api, 'cartao:a:adesao:1')
    // Depois dela, 150 cobranças de outros sistemas: a do PJ Closer cai na segunda página.
    api.criarCobrancasDeOutrosSistemas(150, AGORA + MINUTO_MS)

    const busca = await buscarCobrancasPorChave(api, [procurada('cartao:a:adesao:1')])

    expect(busca.completa).toBe(true)
    expect(busca.encontradas.get('cartao:a:adesao:1')?.id).toBe(cobranca.id)
    expect(busca.naoSaiu('cartao:a:adesao:1')).toBe(false)
    expect(api.listagens).toHaveLength(2)
    expect(api.listagens[1]!.apos).toBeTruthy()
  })

  it('cobranças de outros sistemas não entram no resultado, mesmo usando o mesmo campo', async () => {
    const api = new AbacatePaySimulada()
    api.criarCobrancasDeOutrosSistemas(30, AGORA)
    // Outro sistema que usasse o mesmo campo sem o prefixo do PJ Closer também é ignorado.
    api.cobrancas.set('card_outro', {
      id: 'card_outro',
      amount: 100,
      status: 'PAID',
      devMode: true,
      metadata: { [CAMPO_DA_CHAVE]: 'pedido:123' },
    })

    const busca = await buscarCobrancasPorChave(api, [
      procurada('pedido:123'),
      procurada('cartao:x:adesao:y'),
    ])

    expect(busca.encontradas.size).toBe(0)
    expect(busca.completa).toBe(true)
    expect(busca.naoSaiu('cartao:x:adesao:y')).toBe(true)
  })

  it('para na primeira página quando já achou todas as chaves', async () => {
    const api = new AbacatePaySimulada()
    api.criarCobrancasDeOutrosSistemas(250, AGORA - HORA_MS)
    cobrancaDoPjCloser(api, 'cartao:b:adesao:1')

    const busca = await buscarCobrancasPorChave(api, [procurada('cartao:b:adesao:1')])

    expect(busca.completa).toBe(true)
    expect(api.listagens).toHaveLength(1)
  })

  it('sem chaves para procurar: nem chama o provedor', async () => {
    const api = new AbacatePaySimulada()
    const busca = await buscarCobrancasPorChave(api, [])
    expect(busca.completa).toBe(true)
    expect(api.listagens).toHaveLength(0)
  })

  it('teto de páginas: para sem laço infinito e não dá por não enviada a cobrança procurada', async () => {
    const api = new AbacatePaySimulada()
    api.tamanhoDaPagina = 10
    cobrancaDoPjCloser(api, 'cartao:c:adesao:1')
    api.criarCobrancasDeOutrosSistemas(10 * (PAGINAS_NA_BUSCA + 5), AGORA + MINUTO_MS)

    const busca = await buscarCobrancasPorChave(api, [procurada('cartao:c:adesao:1')])

    expect(busca.completa).toBe(false)
    expect(busca.encontradas.size).toBe(0)
    expect(busca.naoSaiu('cartao:c:adesao:1')).toBe(false)
    expect(api.listagens).toHaveLength(PAGINAS_NA_BUSCA)
  })

  it('pendente antiga presa não impede provar a ausência das novas', async () => {
    const api = new AbacatePaySimulada()
    api.tamanhoDaPagina = 10
    // Muitas cobranças de outros sistemas, todas de 2 horas antes da pendente nova.
    api.criarCobrancasDeOutrosSistemas(10 * (PAGINAS_NA_BUSCA + 5), AGORA - 2 * HORA_MS)

    const busca = await buscarCobrancasPorChave(api, [
      procurada('cartao:h:adesao:antiga', AGORA - 10 * DIA_MS),
      procurada('cartao:h:adesao:nova', AGORA),
    ])

    expect(busca.completa).toBe(false)
    // A listagem já passou de cobranças mais antigas que a nova: ela não saiu.
    expect(busca.naoSaiu('cartao:h:adesao:nova')).toBe(true)
    // Da antiga não dá para saber (o teto parou antes de chegar à data dela).
    expect(busca.naoSaiu('cartao:h:adesao:antiga')).toBe(false)
  })

  it('para cedo quando a listagem já passou da data de todas as procuradas', async () => {
    const api = new AbacatePaySimulada()
    api.tamanhoDaPagina = 10
    api.criarCobrancasDeOutrosSistemas(100, AGORA - 3 * HORA_MS)

    const busca = await buscarCobrancasPorChave(api, [procurada('cartao:i:adesao:1')])

    expect(busca.completa).toBe(true)
    expect(busca.naoSaiu('cartao:i:adesao:1')).toBe(true)
    expect(api.listagens).toHaveLength(1)
  })

  it('cobrança até 1 hora mais antiga que a linha (relógios diferentes) ainda não prova ausência', async () => {
    const api = new AbacatePaySimulada()
    api.tamanhoDaPagina = 10
    api.criarCobrancasDeOutrosSistemas(10 * (PAGINAS_NA_BUSCA + 5), AGORA - 30 * MINUTO_MS)

    const busca = await buscarCobrancasPorChave(api, [procurada('cartao:j:adesao:1')])

    expect(busca.naoSaiu('cartao:j:adesao:1')).toBe(false)
  })

  it('item fora de ordem ou data sem fuso: desliga a prova por data', async () => {
    for (const estranha of [new Date(AGORA - 20 * HORA_MS).toISOString(), '2026-11-23T20:00:00']) {
      const api = new AbacatePaySimulada()
      api.tamanhoDaPagina = 10
      api.criarCobrancasDeOutrosSistemas(10 * (PAGINAS_NA_BUSCA + 5), AGORA - 2 * HORA_MS)
      // Um item antigo (ou sem fuso) no topo da primeira página.
      api.cobrancas.set('card_estranha', {
        id: 'card_estranha',
        amount: 1,
        status: 'PAID',
        devMode: true,
        metadata: {},
        createdAt: estranha,
      })

      const busca = await buscarCobrancasPorChave(api, [procurada('cartao:k:adesao:1')])

      expect(busca.naoSaiu('cartao:k:adesao:1')).toBe(false)
      expect(busca.completa).toBe(false)
    }
  })

  it('rate limit no meio: devolve o que achou e marca a busca como incompleta', async () => {
    const api = new AbacatePaySimulada()
    api.tamanhoDaPagina = 10
    cobrancaDoPjCloser(api, 'cartao:d:adesao:antiga')
    api.criarCobrancasDeOutrosSistemas(30, AGORA + MINUTO_MS)
    cobrancaDoPjCloser(api, 'cartao:d:adesao:nova', AGORA + 2 * MINUTO_MS)
    api.falharListagemNaPagina = 1

    const busca = await buscarCobrancasPorChave(api, [
      procurada('cartao:d:adesao:nova'),
      procurada('cartao:d:adesao:antiga'),
    ])

    expect(busca.completa).toBe(false)
    expect([...busca.encontradas.keys()]).toEqual(['cartao:d:adesao:nova'])
    expect(busca.naoSaiu('cartao:d:adesao:antiga')).toBe(false)
  })

  it('erro na primeira página sobe para quem chamou (nada foi lido)', async () => {
    const api = new AbacatePaySimulada()
    api.falharListagemNaPagina = 0
    await expect(
      buscarCobrancasPorChave(api, [procurada('cartao:e:adesao:1')]),
    ).rejects.toBeInstanceOf(ErroDaAbacatePay)
  })

  it('cursor repetido ou ausente sem confirmação de fim: incompleta, sem repetir a página', async () => {
    let chamadas = 0
    const api = {
      listarCobrancas: async () => {
        chamadas += 1
        return { cobrancas: [], proxima: 'card_mesmo_cursor', ultima: false }
      },
    }
    const repetido = await buscarCobrancasPorChave(api, [procurada('cartao:f:adesao:1')])
    expect(repetido.completa).toBe(false)
    expect(repetido.naoSaiu('cartao:f:adesao:1')).toBe(false)
    expect(chamadas).toBe(2)

    const semCursor = await buscarCobrancasPorChave(
      { listarCobrancas: async () => ({ cobrancas: [], proxima: null, ultima: false }) },
      [procurada('cartao:f:adesao:1')],
    )
    expect(semCursor.completa).toBe(false)
  })

  it('filtra pela data da procurada mais antiga, com um dia de folga', async () => {
    const api = new AbacatePaySimulada()
    await buscarCobrancasPorChave(api, [
      procurada('cartao:g:adesao:1'),
      procurada('cartao:g:adesao:2', AGORA - 3 * DIA_MS),
    ])
    expect(api.listagens[0]).toEqual({ desde: '2026-11-20' })
    expect(diaDoFiltro(AGORA)).toBe('2026-11-23')
    expect(diaDoFiltro(Date.UTC(2026, 10, 24, 2, 30))).toBe('2026-11-23')
    expect(diaDoFiltro(Date.UTC(2020, 0, 1))).toBe('2024-01-01')
  })
})

describe('listagem no cliente real', () => {
  function clienteCom(respostas: unknown[]) {
    const urls: URL[] = []
    const buscar = (async (url: URL) => {
      urls.push(new URL(url))
      return new Response(JSON.stringify(respostas.shift()), { status: 200 })
    }) as unknown as typeof fetch
    return { api: new ApiRealDaAbacatePay('abc_dev_teste', 'https://api.teste/v2', buscar), urls }
  }

  it('manda cartão, 100 por página, cursor e data; lê a paginação do envelope', async () => {
    const { api, urls } = clienteCom([
      {
        data: [{ id: 'card_1', amount: 1, status: 'PAID', devMode: true }],
        error: null,
        pagination: { hasMore: true, next: 'card_1', before: null },
      },
      { data: [], error: null, pagination: { hasMore: false, next: null, before: 'card_1' } },
    ])

    const primeira = await api.listarCobrancas({ desde: '2026-11-23' })
    expect(primeira).toMatchObject({ proxima: 'card_1', ultima: false })
    expect(urls[0]!.pathname).toBe('/v2/transparents/list')
    expect(Object.fromEntries(urls[0]!.searchParams)).toEqual({
      method: 'CARD',
      limit: '100',
      startDate: '2026-11-23',
    })

    const segunda = await api.listarCobrancas({ apos: 'card_1', desde: '2026-11-23' })
    expect(segunda).toEqual({ cobrancas: [], proxima: null, ultima: true })
    expect(urls[1]!.searchParams.get('after')).toBe('card_1')
  })

  it('resposta sem paginação não prova o fim da listagem', async () => {
    const { api } = clienteCom([{ data: [], error: null }])
    expect(await api.listarCobrancas()).toEqual({ cobrancas: [], proxima: null, ultima: false })
  })

  it('resposta fora do formato falha fechado (não vira lista vazia)', async () => {
    const { api } = clienteCom([
      { data: { items: [] }, error: null, pagination: { hasMore: false } },
    ])
    await expect(api.listarCobrancas()).rejects.toBeInstanceOf(ErroDaAbacatePay)
  })
})
