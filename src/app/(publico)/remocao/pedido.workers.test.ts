import { bancoDeTeste } from '@shared/db/testes/isolamento'
import { cnpjsSuprimidosEntre } from '@shared/db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios } from '@shared/db/repos/protecao/protecao'
import { repositorioDeRemocao } from '@shared/db/repos/remocao/remocao'
import { expect, it } from 'vitest'

import { lerContato, type Contato } from './entrada'
import { registrarPedidoDeRemocao } from './pedido'

function contato(texto: string): Contato {
  const lido = lerContato(texto)
  if (!lido.ok) throw new Error(lido.mensagem)
  return lido.valor
}

it('o pedido com WhatsApp bloqueia o número na hora e guarda o protocolo', async () => {
  const d1 = bancoDeTeste()
  const { protocolo } = await registrarPedidoDeRemocao(
    d1,
    { contato: contato('(11) 90000-0009'), email: 'pessoa@exemplo.invalid' },
    1_000,
  )
  expect(protocolo).toMatch(/^R-[0-9A-F]{20}$/)
  // Vale para o número escrito de qualquer jeito, em todas as contas (tabela global).
  expect(await repositorioDeBloqueios(d1).estaBloqueado('+55 (11) 90000-0009')).toBe(true)
  expect(await repositorioDeRemocao(d1).doProtocolo(protocolo)).toMatchObject({
    telefone: '5511900000009',
    cnpj: null,
    email: 'pessoa@exemplo.invalid',
    estado: 'recebido',
    recebidoEm: 1_000,
  })
})

it('o pedido com CNPJ suprime a empresa na busca de todas as contas', async () => {
  const d1 = bancoDeTeste()
  const { protocolo } = await registrarPedidoDeRemocao(
    d1,
    { contato: contato('11.222.333/0001-81'), email: null },
    2_000,
  )
  expect(await cnpjsSuprimidosEntre(d1, ['11222333000181'])).toEqual(new Set(['11222333000181']))
  expect(await repositorioDeRemocao(d1).doProtocolo(protocolo)).toMatchObject({
    telefone: null,
    cnpj: '11222333000181',
  })
})

it('quem já estava bloqueado recebe a mesma resposta: repetir não falha nem conta diferente', async () => {
  const d1 = bancoDeTeste()
  const pedido = { contato: contato('(11) 90000-0010'), email: null }
  const primeiro = await registrarPedidoDeRemocao(d1, pedido, 3_000)
  const segundo = await registrarPedidoDeRemocao(d1, pedido, 4_000)
  // Mesma forma de resposta nas duas vezes (só o protocolo), sem pista de que o número já existia.
  expect(Object.keys(segundo)).toEqual(Object.keys(primeiro))
  expect(segundo.protocolo).not.toBe(primeiro.protocolo)
  expect(await repositorioDeBloqueios(d1).estaBloqueado('5511900000010')).toBe(true)
})
