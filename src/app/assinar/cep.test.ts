// Busca do endereço pelo CEP com `fetch` simulado (nunca a ViaCEP ou a BrasilAPI de verdade).
import { describe, expect, it, vi } from 'vitest'
import { buscarEnderecoPeloCep } from './cep'

const viaCep = {
  cep: '01310-100',
  logradouro: 'Avenida Paulista',
  bairro: 'Bela Vista',
  localidade: 'São Paulo',
  uf: 'SP',
}

function respostas(...lista: (Response | Error)[]) {
  return vi.fn<typeof fetch>(async () => {
    const proxima = lista.shift()
    if (!proxima || proxima instanceof Error) throw proxima ?? new Error('sem resposta')
    return proxima
  })
}
const json = (corpo: unknown, status = 200) => Response.json(corpo, { status })

describe('endereço pelo CEP', () => {
  it('lê a ViaCEP e só manda os dígitos do CEP', async () => {
    const buscar = respostas(json(viaCep))
    expect(await buscarEnderecoPeloCep('01310-100', buscar)).toEqual({
      rua: 'Avenida Paulista',
      bairro: 'Bela Vista',
      cidade: 'São Paulo',
      uf: 'SP',
    })
    expect(buscar).toHaveBeenCalledTimes(1)
    expect(String(buscar.mock.calls[0][0])).toBe('https://viacep.com.br/ws/01310100/json/')
  })

  it('ViaCEP fora do ar: usa a BrasilAPI', async () => {
    const buscar = respostas(
      new TypeError('rede'),
      json({
        street: 'Avenida Paulista',
        neighborhood: 'Bela Vista',
        city: 'São Paulo',
        state: 'SP',
      }),
    )
    expect(await buscarEnderecoPeloCep('01310100', buscar)).toMatchObject({
      rua: 'Avenida Paulista',
      uf: 'SP',
    })
    expect(String(buscar.mock.calls[1][0])).toBe('https://brasilapi.com.br/api/cep/v1/01310100')
  })

  it('CEP inexistente ou incompleto: null, sem insistir', async () => {
    const buscar = respostas(json({ erro: 'true' }))
    expect(await buscarEnderecoPeloCep('99999999', buscar)).toBeNull()
    expect(buscar).toHaveBeenCalledTimes(1)
    const nada = respostas()
    expect(await buscarEnderecoPeloCep('0131', nada)).toBeNull()
    expect(nada).not.toHaveBeenCalled()
  })

  it('as duas fora do ar: null, e a pessoa preenche à mão', async () => {
    const buscar = respostas(json({}, 500), new TypeError('rede'))
    expect(await buscarEnderecoPeloCep('01310100', buscar)).toBeNull()
  })
})
