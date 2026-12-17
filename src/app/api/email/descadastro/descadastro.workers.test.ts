// Link de descadastro dos lembretes, com o banco em memória e o token de verdade.
import { describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { daConta } from '@shared/db/dono'
import { contas } from '@shared/db/esquema'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { tokenDeDescadastro } from '@shared/email/descadastro'

vi.mock('@/lib/ambiente', async () => {
  const { env: ambienteDeTeste } = await import('cloudflare:workers')
  return { ambiente: () => ambienteDeTeste }
})

import { GET, POST } from './route'

const pedido = (token: string, metodo = 'GET') =>
  new Request(`https://pj-closer.test/api/email/descadastro?t=${encodeURIComponent(token)}`, {
    method: metodo,
  })

const recusou = async (contaId: Parameters<typeof daConta>[1]) =>
  (await daConta(bancoDeTeste(), contaId).primeiro(contas))?.ofertasRecusadasEm ?? null

describe('/api/email/descadastro', () => {
  it('GET só mostra a confirmação; POST grava uma vez e repetir não muda a data', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste(), 'descadastro')
    const token = await tokenDeDescadastro(env.EMAIL_WEBHOOK_SECRET, contaId)

    const confirmacao = await GET(pedido(token))
    expect(confirmacao.status).toBe(200)
    expect(await confirmacao.text()).toContain('Não quero mais receber estes e-mails')
    expect(await recusou(contaId)).toBeNull()

    const feito = await POST(pedido(token, 'POST'))
    expect(feito.status).toBe(200)
    expect(await feito.text()).toContain('Pronto')
    const primeira = await recusou(contaId)
    expect(primeira).not.toBeNull()

    expect((await POST(pedido(token, 'POST'))).status).toBe(200)
    expect(await recusou(contaId)).toBe(primeira)
  })

  it('token inválido, de outro segredo ou de conta que não existe: página de link inválido', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste(), 'descadastro')
    const deOutroSegredo = await tokenDeDescadastro(env.WHATSMIAU_WEBHOOK_SECRET, contaId)
    for (const token of ['', 'abc', deOutroSegredo]) {
      expect((await GET(pedido(token))).status).toBe(400)
      expect((await POST(pedido(token, 'POST'))).status).toBe(400)
    }
    expect(await recusou(contaId)).toBeNull()

    const semConta = await tokenDeDescadastro(
      env.EMAIL_WEBHOOK_SECRET,
      contaId.replace(/.$/, 'x') as never,
    )
    expect((await POST(pedido(semConta, 'POST'))).status).toBe(400)
  })
})
