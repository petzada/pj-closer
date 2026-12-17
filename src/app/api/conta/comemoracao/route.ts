// POST /api/conta/comemoracao: a pessoa viu a comemoração da primeira resposta (fechou, "Agora
// não" ou abriu a conversa). A marca é do vendedor da comemoração (`{ vendedorId }` no corpo,
// conferido contra a conta da sessão; sem ele, ou de outra conta, o principal) e ela não aparece
// mais. Repetir não muda nada.
import { comGestor } from '@/lib/sessao'
import { vendedorAtual } from '@/lib/vendedor-atual'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'

export const POST = comGestor(async (requisicao, { ambiente, contaId }) => {
  let escolhido: string | null = null
  try {
    const corpo = (await requisicao.json()) as { vendedorId?: unknown }
    if (typeof corpo?.vendedorId === 'string') escolhido = corpo.vendedorId
  } catch {
    // corpo vazio (versão anterior da tela): o principal
  }
  const vendedor = await vendedorAtual(ambiente.DB, contaId, escolhido)
  // A do principal passa pela conta (que também grava a cópia em `contas` até o contract).
  if (vendedor.papel === 'principal')
    await repositorioDeContas(ambiente.DB, contaId).marcarComemoracaoVista(Date.now())
  else
    await repositorioDeVendedores(ambiente.DB, contaId).marcarComemoracaoVista(
      vendedor.id,
      Date.now(),
    )
  return new Response(null, { status: 204 })
}, 'login')
