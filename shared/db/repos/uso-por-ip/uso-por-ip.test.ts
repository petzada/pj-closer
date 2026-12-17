import { expect, it } from 'vitest'
import { DIA_MS } from '../../../contratos/tempo'
import { bancoDeTeste } from '../../testes/isolamento'
import { hmacDoIp, repositorioDeUsoPorIp } from './uso-por-ip'

it('respeita o teto por IP, item e dia', async () => {
  const repo = repositorioDeUsoPorIp(bancoDeTeste(), 'chave-de-teste')
  const agora = 1_800_000_000_000
  expect(await repo.consumir('192.0.2.1', 'simulacao', 2, agora)).toBe(true)
  expect(await repo.consumir('192.0.2.1', 'simulacao', 2, agora)).toBe(true)
  expect(await repo.consumir('192.0.2.1', 'simulacao', 2, agora)).toBe(false)
  expect(await repo.usados('192.0.2.1', 'simulacao', agora)).toBe(2)
  // Outro item, outro IP e outro dia têm contagem própria.
  expect(await repo.consumir('192.0.2.1', 'redacao', 2, agora)).toBe(true)
  expect(await repo.consumir('192.0.2.2', 'simulacao', 2, agora)).toBe(true)
  expect(await repo.consumir('192.0.2.1', 'simulacao', 2, agora + DIA_MS)).toBe(true)
  expect(await repo.consumir('192.0.2.1', 'simulacao', 0, agora + DIA_MS)).toBe(false)
})

it('grava só o HMAC do IP, que muda com a chave', async () => {
  const d1 = bancoDeTeste()
  await repositorioDeUsoPorIp(d1, 'chave-de-teste').consumir('198.51.100.7', 'redacao', 5, 1)
  const { results } = await d1
    .prepare(`select ip_hmac from uso_por_ip where item = 'redacao' and dia = '1969-12-31'`)
    .all<{ ip_hmac: string }>()
  expect(results.map((r) => r.ip_hmac)).toEqual([await hmacDoIp('198.51.100.7', 'chave-de-teste')])
  expect(results[0].ip_hmac).not.toContain('198.51.100.7')
  expect(await hmacDoIp('198.51.100.7', 'outra-chave')).not.toBe(results[0].ip_hmac)
  await expect(hmacDoIp('198.51.100.7', '')).rejects.toThrow()
})
