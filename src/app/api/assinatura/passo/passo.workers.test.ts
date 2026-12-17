import { describe, expect, it } from 'vitest'
import { repositorioDePassos } from '@shared/db/repos/passos/passos'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { marcarPasso } from './tratador'

const post = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/assinatura/passo', {
    method: 'POST',
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })

describe('POST /api/assinatura/passo', () => {
  it('grava o passo conhecido com o detalhe limpo e responde 204', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'rota-passo')
    const deps = { d1, contaId, agora: 1_000 }
    expect(
      (await marcarPasso(post({ passo: 'pix_recusado', detalhe: 'CPF de ana@x.com' }), deps))
        .status,
    ).toBe(204)
    expect((await marcarPasso(post({ passo: 'inventado' }), deps)).status).toBe(204)
    expect((await marcarPasso(post('não é json'), deps)).status).toBe(204)
    expect(
      (await marcarPasso(post({ passo: 'visitou', detalhe: 'x'.repeat(5_000) }), deps)).status,
    ).toBe(204)

    const passos = await repositorioDePassos(d1, contaId).listar()
    expect(passos.map((p) => [p.passo, p.detalhe])).toEqual([['pix_recusado', 'CPF de [email]']])
  })
})
