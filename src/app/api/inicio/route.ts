// GET /api/inicio?periodo=hoje|7d|30d|tudo
// Devolve de uma vez tudo o que a tela inicial mostra. A conta sai da sessão. Só lê o banco: vale
// também para quem ainda não assina (a tela inicial fica aberta depois do onboarding).
import { lerPeriodo } from '@/app/(app)/inicio/regras'
import { comContaPronta } from '@/lib/sessao'
import { vendedorDoPedido } from '@/lib/vendedor-atual'
import { carregarInicioDoVendedor } from './por-vendedor'

export const dynamic = 'force-dynamic'

export const GET = comContaPronta(async (requisicao, { contaId, ambiente }) => {
  const periodo = lerPeriodo(new URL(requisicao.url).searchParams.get('periodo'))
  if (!periodo) {
    return Response.json(
      { erro: 'Período desconhecido. Use hoje, 7d, 30d ou tudo.' },
      { status: 400 },
    )
  }
  try {
    // O vendedor vem da URL ou do cookie e é conferido contra a conta da sessão.
    const vendedor = await vendedorDoPedido(requisicao, ambiente.DB, contaId)
    const { dados } = await carregarInicioDoVendedor(ambiente.DB, contaId, vendedor, periodo)
    return Response.json(dados, { headers: { 'Cache-Control': 'no-store' } })
  } catch (erro) {
    console.error('Falha ao montar a tela inicial', erro)
    return Response.json(
      { erro: 'Não conseguimos carregar o seu painel. Tente de novo em instantes.' },
      { status: 500 },
    )
  }
})
