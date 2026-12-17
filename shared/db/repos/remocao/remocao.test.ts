import { expect, it } from 'vitest'
import { bancoDeTeste } from '../../testes/isolamento'
import { repositorioDeRemocao } from './remocao'

it('o pedido exige WhatsApp ou CNPJ e confirma uma vez só', async () => {
  const repo = repositorioDeRemocao(bancoDeTeste())
  await expect(repo.registrar({ telefone: null, cnpj: null, email: null }, 1)).rejects.toThrow()
  const pedido = await repo.registrar(
    { telefone: '5500900000009', cnpj: null, email: 'pessoa@exemplo.invalid' },
    1,
  )
  expect(pedido.protocolo).toMatch(/^R-[0-9A-F]{20}$/)
  expect((await repo.doProtocolo(pedido.protocolo))?.id).toBe(pedido.id)
  expect(await repo.confirmar(pedido.id, 2)).toBe(true)
  expect(await repo.confirmar(pedido.id, 3)).toBe(false)
})
