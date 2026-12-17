import { afterEach, describe, expect, it, vi } from 'vitest'
import { medidorDasRotas } from './medicao'

afterEach(() => vi.unstubAllGlobals())

function simularRede() {
  const buscar = vi.fn(async () => new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', buscar)
  const farol = vi.fn(() => true)
  vi.stubGlobal('navigator', { ...navigator, sendBeacon: farol })
  return { buscar, farol }
}

describe('medidor da tela de assinatura', () => {
  it('manda o passo à rota e, na saída, pelo sendBeacon', async () => {
    const { buscar, farol } = simularRede()
    const medidor = medidorDasRotas()
    medidor.passo('pix_campos_invalidos', 'cpf, cep')
    medidor.passo('saiu', 'pix')
    const [caminho, pedido] = buscar.mock.calls[0] as unknown as [string, RequestInit]
    expect(caminho).toBe('/api/assinatura/passo')
    expect(JSON.parse(String(pedido.body))).toEqual({
      passo: 'pix_campos_invalidos',
      detalhe: 'cpf, cep',
    })
    expect(pedido.keepalive).toBe(true)
    expect(farol).toHaveBeenCalledWith('/api/assinatura/passo', expect.any(Blob))
    expect(buscar).toHaveBeenCalledTimes(1)
  })

  it('manda cada erro uma vez e ignora o das extensões e do navegador embutido, o do servidor e o cancelamento', () => {
    const { buscar } = simularRede()
    const medidor = medidorDasRotas()
    medidor.erro(new TypeError('x is undefined'), { etapa: 'dados' })
    medidor.erro(new TypeError('x is undefined'), { etapa: 'dados' })
    const extensao = new Error('da extensão')
    extensao.stack = 'Error\n    at f (chrome-extension://abc/x.js:1:2)'
    medidor.erro(extensao)
    const embutido = new Error('Error invoking postMessage: Java object is gone')
    embutido.stack =
      'Error\n    at sendDataToNative (iabjs://navigation_performance_logger_android:1:11722)'
    medidor.erro(embutido)
    // Erro do servidor (com `digest`): o servidor já relatou.
    medidor.erro(Object.assign(new Error('An error occurred'), { digest: '123' }))
    // Pedido cancelado na troca de página.
    medidor.erro(new DOMException('The user aborted a request.', 'AbortError'))
    expect(buscar).toHaveBeenCalledTimes(1)
    const [caminho, pedido] = buscar.mock.calls[0] as unknown as [string, RequestInit]
    expect(caminho).toBe('/api/erros')
    expect(JSON.parse(String(pedido.body))).toMatchObject({
      tipo: 'TypeError',
      mensagem: 'x is undefined',
      etiquetas: { etapa: 'dados' },
    })
  })

  it('ignora a queda da internet do navegador, mas não outro TypeError', () => {
    const { buscar } = simularRede()
    const medidor = medidorDasRotas()
    medidor.erro(new TypeError('Load failed'), { tipo_de_falha: 'tela' })
    medidor.erro(new TypeError('Failed to fetch'))
    medidor.erro(new TypeError('NetworkError when attempting to fetch resource.'))
    medidor.erro(new TypeError('network error'))
    medidor.erro(new TypeError('Error in input stream'))
    medidor.erro(new Error('Load failed'))
    medidor.erro(new TypeError('Load failed: x is undefined'))
    expect(buscar).toHaveBeenCalledTimes(2)
    const mensagens = buscar.mock.calls.map(
      (chamada) =>
        JSON.parse(String((chamada as unknown as [string, RequestInit])[1].body)).mensagem,
    )
    expect(mensagens).toEqual(['Load failed', 'Load failed: x is undefined'])
  })

  it('falha da rede nunca chega a quem está pagando', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('sem rede'))),
    )
    expect(() => medidorDasRotas().passo('visitou')).not.toThrow()
  })
})
