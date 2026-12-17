import { describe, expect, it, vi } from 'vitest'
import { receberErroDoNavegador, TETO_SEM_LOGIN } from './tratador'

const post = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/erros', {
    method: 'POST',
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })

describe('POST /api/erros', () => {
  it('repassa o erro do navegador sem a conta e ignora o que não serve', async () => {
    const relatar = vi.fn(async () => {})
    const deps = { contaId: 'conta-erros', agora: 1_000, relatar }
    const resposta = await receberErroDoNavegador(
      post({
        tipo: 'TypeError',
        mensagem: 'x is undefined',
        pilha: 'at f (a.js:1:1)',
        pagina: '/assinar',
        etiquetas: { etapa: 'dados', numero: 3 },
      }),
      deps,
    )
    expect(resposta.status).toBe(204)
    expect(relatar).toHaveBeenCalledWith({
      tipo: 'TypeError',
      mensagem: 'x is undefined',
      pilha: 'at f (a.js:1:1)',
      origem: 'navegador',
      rota: '/assinar',
      etiquetas: { etapa: 'dados', login: 'sim' },
    })
    expect(JSON.stringify(relatar.mock.calls)).not.toContain('conta-erros')

    await receberErroDoNavegador(post({ tipo: 'E' }), deps)
    await receberErroDoNavegador(post('lixo'), deps)
    await receberErroDoNavegador(post({ mensagem: 'x'.repeat(20_000) }), deps)
    expect(relatar).toHaveBeenCalledTimes(1)
  })

  it('para de repassar depois do teto da conta', async () => {
    const relatar = vi.fn(async () => {})
    const deps = { contaId: 'conta-teto', agora: 1_000, relatar }
    for (let i = 0; i < 25; i++) await receberErroDoNavegador(post({ mensagem: `erro ${i}` }), deps)
    expect(relatar).toHaveBeenCalledTimes(20)
  })

  it('sem login: o IP não vai ao Sentry, e vale o teto por IP e o teto geral', async () => {
    const relatar = vi.fn(async () => {})
    const semLogin = (ip: string) => ({ contaId: null, ip, agora: 1_000, relatar })
    for (let i = 0; i < 25; i++) {
      await receberErroDoNavegador(post({ mensagem: `erro ${i}` }), semLogin('203.0.113.9'))
    }
    expect(relatar).toHaveBeenCalledTimes(20)
    expect(relatar).toHaveBeenLastCalledWith(
      expect.objectContaining({ etiquetas: { login: 'nao' } }),
    )
    expect(JSON.stringify(relatar.mock.calls)).not.toContain('203.0.113.9')

    // Trocando de IP a cada envio, o teto geral segura.
    for (let i = 0; i < TETO_SEM_LOGIN + 10; i++) {
      await receberErroDoNavegador(post({ mensagem: `outro ${i}` }), semLogin(`198.51.100.${i}`))
    }
    expect(relatar).toHaveBeenCalledTimes(TETO_SEM_LOGIN)
  })
})
