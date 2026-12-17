// POST /api/empresas/excluir: exclui a empresa na conta (oculta para sempre, tira da fila e encerra
// a conversa, tema 1). Corpo `{ leadId }` ou `{ conversaId }`; contrato em `../servico.ts`. Vale
// também nos 3 dias depois do vencimento da assinatura, como "Perdi".
import { comLeitura } from '@/lib/sessao'
import { excluirEmpresaDaConta } from '../servico'

async function corpoDoPedido(requisicao: Request): Promise<unknown> {
  try {
    return await requisicao.json()
  } catch {
    return undefined
  }
}

export const POST = comLeitura(async (requisicao, { contaId, ambiente }) => {
  try {
    const { status, corpo } = await excluirEmpresaDaConta(
      { d1: ambiente.DB, contaId, agora: Date.now() },
      await corpoDoPedido(requisicao),
    )
    return Response.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
  } catch (falha) {
    console.error('Erro ao excluir empresa', falha)
    return Response.json(
      { erro: 'Algo deu errado do nosso lado. Tente de novo em instantes.' },
      { status: 500 },
    )
  }
})
