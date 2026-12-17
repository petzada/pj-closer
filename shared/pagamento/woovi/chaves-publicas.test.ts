// Troca da chave pública dos avisos da Woovi: a chave do ambiente vale primeiro e a lista que a
// Woovi publica só entra quando ela não valida. A Woovi é simulada (`buscar`): nenhum teste chama a
// API de verdade.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { repositorioDeAvisos } from '../../db/repos/avisos/avisos'
import { bancoDeTeste } from '../../db/testes/isolamento'
import {
  ESPERA_APOS_FALHA_MS,
  VALIDADE_DAS_CHAVES_MS,
  chavesPublicasDaWoovi,
  conferirAssinaturaDoAviso,
  esquecerChavesDaWoovi,
  lerListaDeChaves,
} from './chaves-publicas'
import { receberAvisoDaWoovi } from './entrada'
import { chavesDeTeste, filaDeTeste } from './testes/woovi-simulada'

type Chaves = Awaited<ReturnType<typeof chavesDeTeste>>
let antiga: Chaves
let nova: Chaves
let estranha: Chaves

beforeAll(async () => {
  ;[antiga, nova, estranha] = await Promise.all([chavesDeTeste(), chavesDeTeste(), chavesDeTeste()])
})
beforeEach(() => esquecerChavesDaWoovi())
afterEach(() => vi.restoreAllMocks())

const AGORA = Date.UTC(2032, 5, 1)
const CORPO = JSON.stringify({ event: 'PIX_AUTOMATIC_APPROVED', globalID: 'rec-1' })

/** A resposta da Woovi como a documentação mostra: `key` em PEM. */
function respostaDaWoovi(chaves: Chaves[]) {
  return {
    public_keys: chaves.map((c, i) => ({
      key_identifier: `id-${i}`,
      is_current: i === chaves.length - 1,
      key: c.pem,
    })),
  }
}

/** `fetch` simulado: conta as chamadas e guarda o que foi pedido. */
function woovi(responder: () => Response | Promise<Response>) {
  const pedidos: { url: string; opcoes: RequestInit | undefined }[] = []
  const buscar = (async (url: RequestInfo | URL, opcoes?: RequestInit) => {
    pedidos.push({ url: String(url), opcoes })
    return responder()
  }) as typeof fetch
  return { pedidos, lista: { urlBase: 'https://api.woovi.teste/', buscar } }
}

const comALista = (chaves: Chaves[]) => woovi(() => Response.json(respostaDaWoovi(chaves)))

describe('conferência da assinatura com a lista de chaves da Woovi', () => {
  it('a chave do ambiente valida: a lista nem é consultada', async () => {
    const w = comALista([antiga, nova])
    const assinatura = await antiga.assinar(CORPO)
    expect(await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA)).toBe(
      'ambiente',
    )
    expect(w.pedidos).toHaveLength(0)
  })

  it('a Woovi trocou a chave: vale a chave nova da lista, buscada uma vez por hora', async () => {
    const w = comALista([antiga, nova])
    const assinatura = await nova.assinar(CORPO)

    expect(await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA)).toBe(
      'lista',
    )
    expect(w.pedidos).toHaveLength(1)
    // O pedido é o da documentação: GET, sem credencial e sem seguir redirecionamento.
    const [pedido] = w.pedidos
    expect(pedido.url).toBe('https://api.woovi.teste/api/v1/webhook/public-keys')
    expect(pedido.opcoes?.method).toBe('GET')
    expect(pedido.opcoes?.redirect).toBe('manual')
    expect(JSON.stringify(pedido.opcoes?.headers ?? {}).toLowerCase()).not.toContain(
      'authorization',
    )
    expect(pedido.opcoes?.signal).toBeInstanceOf(AbortSignal)

    // Dentro de uma hora, os avisos seguintes usam a lista guardada.
    const depois = AGORA + VALIDADE_DAS_CHAVES_MS - 1
    expect(await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, depois)).toBe(
      'lista',
    )
    expect(w.pedidos).toHaveLength(1)
    // Passada a hora, busca de novo.
    await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, depois + 1)
    expect(w.pedidos).toHaveLength(2)
  })

  it('assinatura de quem não é a Woovi é recusada, com ou sem lista', async () => {
    const w = comALista([antiga, nova])
    const forjada = await estranha.assinar(CORPO)
    expect(await conferirAssinaturaDoAviso(CORPO, forjada, antiga.pem, w.lista, AGORA)).toBeNull()
    // Assinatura boa de outro corpo.
    const deOutroCorpo = await nova.assinar(`${CORPO} `)
    expect(
      await conferirAssinaturaDoAviso(CORPO, deOutroCorpo, antiga.pem, w.lista, AGORA),
    ).toBeNull()
    // Uma busca só para os dois pedidos.
    expect(w.pedidos).toHaveLength(1)
  })

  it('sem assinatura, com assinatura sem formato ou sem chave do ambiente: recusa sem chamar a Woovi', async () => {
    const w = comALista([antiga, nova])
    const boa = await nova.assinar(CORPO)
    expect(await conferirAssinaturaDoAviso(CORPO, null, antiga.pem, w.lista, AGORA)).toBeNull()
    expect(await conferirAssinaturaDoAviso(CORPO, '', antiga.pem, w.lista, AGORA)).toBeNull()
    expect(
      await conferirAssinaturaDoAviso(CORPO, 'não é base64!', antiga.pem, w.lista, AGORA),
    ).toBeNull()
    expect(
      await conferirAssinaturaDoAviso(CORPO, 'bm90IGEgc2lnbmF0dXJl', antiga.pem, w.lista, AGORA),
    ).toBeNull()
    // Falha fechada: sem a chave do ambiente nada vale, nem a lista.
    expect(await conferirAssinaturaDoAviso(CORPO, boa, undefined, w.lista, AGORA)).toBeNull()
    expect(await conferirAssinaturaDoAviso(CORPO, boa, '  ', w.lista, AGORA)).toBeNull()
    expect(w.pedidos).toHaveLength(0)
    // Sem a lista configurada, vale só a chave do ambiente.
    expect(await conferirAssinaturaDoAviso(CORPO, boa, antiga.pem, undefined, AGORA)).toBeNull()
  })

  it('a busca da lista falha: vale só a chave do ambiente, e não se busca a cada aviso', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const assinatura = await nova.assinar(CORPO)
    const falhas: (() => Response | Promise<Response>)[] = [
      () => Promise.reject(new Error('rede indisponível')),
      () => new Response('erro', { status: 500 }),
      // Redirecionamento não é seguido: a lista só vale vinda do endereço da Woovi.
      () =>
        new Response(null, { status: 302, headers: { location: 'https://outro.teste/chaves' } }),
      () => new Response('<html>manutenção</html>', { status: 200 }),
      () => Response.json({ public_keys: [] }),
      () => Response.json({ public_keys: [{ key: 'isto não é uma chave' }, { key: 42 }] }),
      () => new Response('x'.repeat(70_000), { status: 200 }),
    ]
    for (const falha of falhas) {
      esquecerChavesDaWoovi()
      const w = woovi(falha)
      expect(
        await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA),
      ).toBeNull()
      // Avisos seguintes dentro de um minuto não chamam a Woovi de novo.
      await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA + 1_000)
      await conferirAssinaturaDoAviso(
        CORPO,
        assinatura,
        antiga.pem,
        w.lista,
        AGORA + ESPERA_APOS_FALHA_MS - 1,
      )
      expect(w.pedidos).toHaveLength(1)
      // Depois do minuto, tenta de novo.
      await conferirAssinaturaDoAviso(
        CORPO,
        assinatura,
        antiga.pem,
        w.lista,
        AGORA + ESPERA_APOS_FALHA_MS,
      )
      expect(w.pedidos).toHaveLength(2)
      // A chave do ambiente continua valendo com a Woovi fora do ar.
      expect(
        await conferirAssinaturaDoAviso(
          CORPO,
          await antiga.assinar(CORPO),
          antiga.pem,
          w.lista,
          AGORA,
        ),
      ).toBe('ambiente')
    }
  })

  it('a atualização da lista falha: a lista antiga não é reaproveitada, vale só a do ambiente', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fora = false
    const w = woovi(() =>
      fora ? new Response('erro', { status: 503 }) : Response.json(respostaDaWoovi([antiga, nova])),
    )
    const assinatura = await nova.assinar(CORPO)
    expect(await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA)).toBe(
      'lista',
    )

    // Uma hora depois a lista venceu e a Woovi não responde.
    fora = true
    const umaHoraDepois = AGORA + VALIDADE_DAS_CHAVES_MS
    expect(await chavesPublicasDaWoovi(w.lista, umaHoraDepois)).toEqual([])
    expect(
      await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, umaHoraDepois + 1),
    ).toBeNull()
    expect(w.pedidos).toHaveLength(2)

    // A Woovi voltou: passado o minuto de espera, a lista vale de novo.
    fora = false
    expect(
      await conferirAssinaturaDoAviso(
        CORPO,
        assinatura,
        antiga.pem,
        w.lista,
        umaHoraDepois + ESPERA_APOS_FALHA_MS,
      ),
    ).toBe('lista')
  })

  it('avisos simultâneos com a memória vazia: cada um busca a lista e todos entram', async () => {
    const w = comALista([nova])
    const assinatura = await nova.assinar(CORPO)
    const pedidos = [1, 2, 3].map(() =>
      conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA),
    )
    expect(await Promise.all(pedidos)).toEqual(['lista', 'lista', 'lista'])
    // Nenhum espera a busca do outro (nos Workers isso travaria se o primeiro pedido caísse).
    expect(w.pedidos.length).toBeGreaterThanOrEqual(1)
    // Com a lista guardada, o seguinte não busca.
    const antes = w.pedidos.length
    await conferirAssinaturaDoAviso(CORPO, assinatura, antiga.pem, w.lista, AGORA + 1_000)
    expect(w.pedidos).toHaveLength(antes)
  })

  it('lê a lista da documentação e ignora o que não é chave', () => {
    expect(lerListaDeChaves(respostaDaWoovi([antiga, nova]))).toEqual([antiga.pem, nova.pem])
    expect(lerListaDeChaves({ public_keys: [{ key: nova.pem }, { key: nova.pem }] })).toEqual([
      nova.pem,
    ])
    expect(lerListaDeChaves({ public_keys: [{ key: 'lixo!' }, {}, null, 'texto'] })).toEqual([])
    expect(lerListaDeChaves({ publicKeys: [{ key: nova.pem }] })).toEqual([])
    expect(lerListaDeChaves(null)).toEqual([])
    expect(lerListaDeChaves([nova.pem])).toEqual([])
  })
})

describe('entrada dos avisos na troca de chave', () => {
  const pedido = async (chaves: Chaves, corpo: string) =>
    new Request('https://pj-closer.teste/api/pagamento/pix/aviso', {
      method: 'POST',
      headers: { 'x-webhook-signature': await chaves.assinar(corpo) },
      body: corpo,
    })

  it('aviso assinado com a chave nova entra, e o log pede para atualizar a chave do ambiente', async () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const w = comALista([antiga, nova])
    const fila = filaDeTeste()
    const d1 = bancoDeTeste()
    const corpo = JSON.stringify({
      event: 'PIX_AUTOMATIC_COBR_COMPLETED',
      globalID: `parcela-${crypto.randomUUID()}`,
      paymentSubscriptionGlobalID: 'rec-1',
      value: 14_700,
    })

    const resposta = await receberAvisoDaWoovi(await pedido(nova, corpo), {
      d1,
      fila,
      chavePublica: antiga.pemEmBase64,
      listaDeChaves: w.lista,
      agora: AGORA,
    })
    expect(resposta.status).toBe(200)
    expect(fila.enviados).toHaveLength(1)
    expect((await repositorioDeAvisos(d1).obter(fila.enviados[0].avisoId))?.provedor).toBe('woovi')
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('WOOVI_WEBHOOK_PUBLIC_KEY'))

    // Com a chave do ambiente valendo, nenhum aviso de troca.
    aviso.mockClear()
    const normal = await receberAvisoDaWoovi(await pedido(antiga, corpo), {
      d1,
      fila,
      chavePublica: antiga.pemEmBase64,
      listaDeChaves: w.lista,
      agora: AGORA,
    })
    expect(normal.status).toBe(200)
    expect(aviso).not.toHaveBeenCalled()
  })

  it('assinatura forjada com a lista no ar: 401 e nada gravado', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const w = comALista([antiga, nova])
    const fila = filaDeTeste()
    const corpo = JSON.stringify({
      event: 'PIX_AUTOMATIC_COBR_COMPLETED',
      globalID: `parcela-${crypto.randomUUID()}`,
      paymentSubscriptionGlobalID: 'rec-1',
      value: 14_700,
    })
    const resposta = await receberAvisoDaWoovi(await pedido(estranha, corpo), {
      d1: bancoDeTeste(),
      fila,
      chavePublica: antiga.pemEmBase64,
      listaDeChaves: w.lista,
      agora: AGORA,
    })
    expect(resposta.status).toBe(401)
    expect(fila.enviados).toHaveLength(0)
  })

  it('sem a chave do ambiente continua 503, mesmo com a lista validando', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = comALista([nova])
    const fila = filaDeTeste()
    const resposta = await receberAvisoDaWoovi(await pedido(nova, CORPO), {
      d1: bancoDeTeste(),
      fila,
      chavePublica: undefined,
      listaDeChaves: w.lista,
      agora: AGORA,
    })
    expect(resposta.status).toBe(503)
    expect(w.pedidos).toHaveLength(0)
  })
})
