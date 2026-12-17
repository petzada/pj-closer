// POST /api/vendedores/atual: grava o vendedor escolhido no seletor do cabeçalho (seção 16). O id
// vem do corpo, então é conferido contra a conta da sessão antes de ir para o cookie.
import { z } from 'zod'
import { comConta } from '@/lib/sessao'
import { gravarVendedorEscolhido, vendedorDaConta } from '@/lib/vendedor-atual'
import { erro, lerCorpo } from '../../onboarding/_lib/http'
import { VENDEDOR_NAO_ENCONTRADO } from '../_lib/tratadores'

const esquema = z.object({ vendedorId: z.string({ error: 'Escolha um vendedor.' }) })

export const POST = comConta(async (requisicao, sessao) => {
  const corpo = await lerCorpo(requisicao, esquema)
  if (!corpo.ok) return corpo.resposta
  const vendedor = await vendedorDaConta(sessao.ambiente.DB, sessao.contaId, corpo.dados.vendedorId)
  if (!vendedor || vendedor.estado === 'encerrado') return erro(404, VENDEDOR_NAO_ENCONTRADO)
  await gravarVendedorEscolhido(vendedor)
  return Response.json({ vendedorId: vendedor.id })
})
