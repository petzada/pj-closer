import { expect, it } from 'vitest'
import { DIA_MS } from '../../../contratos/tempo'
import { bancoDeTeste } from '../../testes/isolamento'
import { repositorioDeUsoPorIp } from './uso-por-ip'

it('respeita o teto por IP, item e dia', async () => {
  const repo = repositorioDeUsoPorIp(bancoDeTeste())
  const agora = 1_800_000_000_000
  expect(await repo.consumir('ip-a', 'simulacao', 2, agora)).toBe(true)
  expect(await repo.consumir('ip-a', 'simulacao', 2, agora)).toBe(true)
  expect(await repo.consumir('ip-a', 'simulacao', 2, agora)).toBe(false)
  expect(await repo.usados('ip-a', 'simulacao', agora)).toBe(2)
  // Outro item, outro IP e outro dia têm contagem própria.
  expect(await repo.consumir('ip-a', 'redacao', 2, agora)).toBe(true)
  expect(await repo.consumir('ip-b', 'simulacao', 2, agora)).toBe(true)
  expect(await repo.consumir('ip-a', 'simulacao', 2, agora + DIA_MS)).toBe(true)
  expect(await repo.consumir('ip-a', 'simulacao', 0, agora + DIA_MS)).toBe(false)
})
