import { describe, expect, it } from 'vitest'
import { buscarNoMaps, CAMPOS_PEDIDOS, ENDERECO_DO_TEXT_SEARCH, ErroDoMaps } from './places'
import { classificarSite, DOMINIOS_DE_REDE_SOCIAL } from './site'
import { fetchPaginado, fetchSimulado, respostaDoMaps, type LugarSimulado } from './testes/dubles'

function pagina(lugares: LugarSimulado[], proxima?: string): unknown {
  return { ...(respostaDoMaps(lugares) as object), ...(proxima ? { nextPageToken: proxima } : {}) }
}

function lugaresDe(de: number, ate: number): LugarSimulado[] {
  return Array.from({ length: ate - de }, (_, i) => ({ id: `p${de + i}` }))
}

describe('buscarNoMaps', () => {
  it('chama o Text Search com "nicho em cidade", só os campos necessários e 20 por página', async () => {
    const simulado = fetchSimulado(respostaDoMaps([]))
    await buscarNoMaps(
      { nicho: ' barbearia ', cidade: 'Campinas ' },
      { chave: 'chave', fetch: simulado.fetch },
    )

    expect(simulado.chamadas).toHaveLength(1)
    const [{ url, init }] = simulado.chamadas
    expect(url).toBe(ENDERECO_DO_TEXT_SEARCH)
    expect(init.method).toBe('POST')
    const cabecalhos = init.headers as Record<string, string>
    expect(cabecalhos['X-Goog-Api-Key']).toBe('chave')
    expect(cabecalhos['X-Goog-FieldMask']).toBe(CAMPOS_PEDIDOS.join(','))
    expect(cabecalhos['X-Goog-FieldMask']).toContain('nextPageToken')
    expect(cabecalhos['X-Goog-FieldMask']).not.toContain('*')
    expect(JSON.parse(String(init.body))).toEqual({
      textQuery: 'barbearia em Campinas',
      pageSize: 20,
      languageCode: 'pt-BR',
      regionCode: 'BR',
    })
  })

  it('normaliza os lugares, classifica o site e descarta os fechados e os sem identificador', async () => {
    const simulado = fetchSimulado({
      places: [
        {
          id: 'a',
          displayName: { text: ' Barbearia do Zé ' },
          primaryTypeDisplayName: { text: 'Barbearia' },
          businessStatus: 'OPERATIONAL',
          internationalPhoneNumber: '+55 19 98765-4321',
          userRatingCount: 42,
          googleMapsUri: 'https://maps.google.com/?cid=42',
        },
        { id: 'b', websiteUri: 'https://b.com.br' },
        { id: 'r', websiteUri: 'https://instagram.com/r' },
        { id: 'c', businessStatus: 'CLOSED_PERMANENTLY' },
        { id: 'd', businessStatus: 'CLOSED_TEMPORARILY' },
        { displayName: { text: 'sem id' } },
      ],
    })
    const { lugares, chamadas } = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: 'k', fetch: simulado.fetch },
    )
    expect(chamadas).toBe(1)
    expect(lugares).toEqual([
      {
        lugarId: 'a',
        nome: 'Barbearia do Zé',
        categoria: 'Barbearia',
        telefone: '+55 19 98765-4321',
        temSite: false,
        site: 'sem_site',
        avaliacoes: 42,
        nota: null,
        siteUrl: null,
        mapsUrl: 'https://maps.google.com/?cid=42',
      },
      {
        lugarId: 'b',
        nome: 'Sem nome',
        categoria: null,
        telefone: null,
        temSite: true,
        site: 'com_site',
        avaliacoes: 0,
        nota: null,
        siteUrl: 'https://b.com.br/',
        mapsUrl: null,
      },
      {
        lugarId: 'r',
        nome: 'Sem nome',
        categoria: null,
        telefone: null,
        temSite: true,
        site: 'so_rede_social',
        avaliacoes: 0,
        nota: null,
        siteUrl: 'https://instagram.com/r',
        mapsUrl: null,
      },
    ])
  })

  it('resposta sem lugares devolve lista vazia', async () => {
    const simulado = fetchSimulado({})
    expect(
      await buscarNoMaps({ nicho: 'x', cidade: 'y' }, { chave: 'k', fetch: simulado.fetch }),
    ).toEqual({ lugares: [], chamadas: 1, paginacaoInterrompida: false })
  })

  it('pagina pelo nextPageToken até 3 páginas e não conta duas vezes o mesmo lugar', async () => {
    const simulado = fetchPaginado([
      pagina(lugaresDe(0, 20), 'pagina-2'),
      // repete dois lugares da primeira página
      pagina([{ id: 'p0' }, { id: 'p1' }, ...lugaresDe(20, 38)], 'pagina-3'),
      pagina(lugaresDe(38, 58), 'pagina-4'),
      pagina(lugaresDe(58, 78)),
    ])
    const resultado = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: 'k', fetch: simulado.fetch },
    )
    expect(resultado.chamadas).toBe(3)
    expect(simulado.chamadas).toHaveLength(3)
    expect(resultado.lugares).toHaveLength(58)
    expect(new Set(resultado.lugares.map((l) => l.lugarId)).size).toBe(58)
    const corpos = simulado.chamadas.map((c) => JSON.parse(String(c.init.body)) as object)
    expect(corpos[0]).not.toHaveProperty('pageToken')
    expect(corpos[1]).toMatchObject({ textQuery: 'x em y', pageSize: 20, pageToken: 'pagina-2' })
    expect(corpos[2]).toMatchObject({ pageToken: 'pagina-3' })
  })

  it('para antes das 3 páginas quando não há próxima', async () => {
    const simulado = fetchPaginado([pagina([{ id: 'a' }], 'pagina-2'), pagina([{ id: 'b' }])])
    const resultado = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: 'k', fetch: simulado.fetch },
    )
    expect(resultado.chamadas).toBe(2)
    expect(simulado.chamadas).toHaveLength(2)
    expect(resultado.lugares.map((l) => l.lugarId)).toEqual(['a', 'b'])
  })

  it('falha numa página seguinte: fica com o que já veio e avisa', async () => {
    const simulado = fetchPaginado([
      pagina([{ id: 'a' }], 'pagina-2'),
      { status: 500, corpo: { error: { message: 'falhou' } } },
    ])
    const resultado = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: 'k', fetch: simulado.fetch },
    )
    expect(resultado).toMatchObject({ chamadas: 1, paginacaoInterrompida: true })
    expect(resultado.lugares.map((l) => l.lugarId)).toEqual(['a'])
  })

  it('sem chave falha com mensagem clara e não chama a API', async () => {
    const simulado = fetchSimulado(respostaDoMaps([]))
    const erro = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: '', fetch: simulado.fetch },
    ).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDoMaps)
    expect((erro as ErroDoMaps).codigo).toBe('sem_chave')
    expect((erro as ErroDoMaps).message).toContain('GOOGLE_MAPS_API_KEY')
    expect(simulado.chamadas).toHaveLength(0)
  })

  it.each([
    [403, 'recusado'],
    [400, 'recusado'],
    [429, 'limite'],
    [500, 'indisponivel'],
  ] as const)('erro %i vira %s', async (status, codigo) => {
    const simulado = fetchSimulado({ error: { message: 'API key not valid', status: 'X' } }, status)
    const erro = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: 'k', fetch: simulado.fetch },
    ).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDoMaps)
    expect((erro as ErroDoMaps).codigo).toBe(codigo)
    expect((erro as ErroDoMaps).status).toBe(status)
  })

  it('falha de rede vira indisponivel', async () => {
    const falhando = (async () => {
      throw new TypeError('rede caiu')
    }) as typeof fetch
    const erro = await buscarNoMaps(
      { nicho: 'x', cidade: 'y' },
      { chave: 'k', fetch: falhando },
    ).catch((e: unknown) => e)
    expect((erro as ErroDoMaps).codigo).toBe('indisponivel')
  })
})

describe('classificarSite', () => {
  it.each([
    [null, 'sem_site'],
    ['', 'sem_site'],
    ['   ', 'sem_site'],
    ['https://www.instagram.com/barbeariadoze', 'so_rede_social'],
    ['http://instagram.com/barbeariadoze/', 'so_rede_social'],
    ['instagram.com/barbeariadoze', 'so_rede_social'],
    ['https://m.facebook.com/barbeariadoze', 'so_rede_social'],
    ['https://linktr.ee/barbeariadoze', 'so_rede_social'],
    ['https://wa.me/5511987654321', 'so_rede_social'],
    ['https://api.whatsapp.com/send?phone=5511987654321', 'so_rede_social'],
    ['https://barbeariadoze.bio.site', 'so_rede_social'],
    ['https://beacons.ai/barbeariadoze', 'so_rede_social'],
    ['https://www.tiktok.com/@barbeariadoze', 'so_rede_social'],
    // delivery e cardápio digital contam como "só rede social"; Google Sites continua site
    ['https://www.ifood.com.br/delivery/santo-andre-sp/pizzaria-do-ze/abc', 'so_rede_social'],
    ['https://pizzariadoze.anota.ai', 'so_rede_social'],
    ['https://sites.google.com/view/pizzariadoze', 'com_site'],
    ['https://barbeariadoze.exemplo.com.br', 'com_site'],
    ['https://www.barbeariadoze.exemplo.com.br/agendar', 'com_site'],
    // domínio que só se parece com rede social não é rede social
    ['https://meuinstagram.com.br', 'com_site'],
    ['https://instagram.com.br.outro.net', 'com_site'],
    ['http://[endereço inválido', 'com_site'],
  ] as const)('%s vira %s', (site, esperado) => {
    expect(classificarSite(site)).toBe(esperado)
  })

  it('a lista de domínios não tem repetidos nem www', () => {
    expect(new Set(DOMINIOS_DE_REDE_SOCIAL).size).toBe(DOMINIOS_DE_REDE_SOCIAL.length)
    for (const d of DOMINIOS_DE_REDE_SOCIAL) expect(d.startsWith('www.')).toBe(false)
  })
})
