import { describe, expect, it } from 'vitest'
import { versaoDoReleaseAnterior } from './reverter.mjs'

// Como a Cloudflare lista as implantações: da mais antiga para a mais nova, e cada deploy do
// `deploy.yml` cria uma de código e, logo depois, uma de segredos.
const codigo = (versao) => ({
  annotations: { 'workers/triggered_by': 'version_upload' },
  versions: [{ version_id: versao, percentage: 100 }],
})
const segredos = (versao) => ({
  annotations: { 'workers/triggered_by': 'secret' },
  versions: [{ version_id: versao, percentage: 100 }],
})

describe('versaoDoReleaseAnterior', () => {
  it('volta para a versão de segredos do release anterior, e não para o mesmo código', () => {
    const lista = [codigo('a1'), segredos('a2'), codigo('b1'), segredos('b2')]
    expect(versaoDoReleaseAnterior(lista)).toBe('a2')
  })

  it('release atual ainda sem os segredos (deploy parado no meio)', () => {
    const lista = [codigo('a1'), segredos('a2'), codigo('b1')]
    expect(versaoDoReleaseAnterior(lista)).toBe('a2')
  })

  it('uma reversão anterior (sem anotação de segredo) conta como release', () => {
    const reversao = { versions: [{ version_id: 'a2', percentage: 100 }] }
    const lista = [codigo('a1'), segredos('a2'), codigo('b1'), segredos('b2'), reversao]
    expect(versaoDoReleaseAnterior(lista)).toBe('b2')
  })

  it('sem release anterior: erro claro', () => {
    expect(() => versaoDoReleaseAnterior([codigo('a1'), segredos('a2')])).toThrow(
      'Não há release anterior',
    )
  })

  it('implantação anterior dividida entre versões: pede a versão à mão', () => {
    const dividida = {
      versions: [
        { version_id: 'x', percentage: 50 },
        { version_id: 'y', percentage: 50 },
      ],
    }
    expect(() => versaoDoReleaseAnterior([dividida, codigo('b1')])).toThrow('informe a versão')
  })
})
