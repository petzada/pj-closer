// POST /api/admin/devolucoes-de-pix, com `{ id, justificativa? }`: "Já devolvi". O fundador devolveu
// pelo painel da Woovi um desconto do Pix Automático (fila única `devolucoes_de_pix`: permanência,
// presente do amigo indicado, mês grátis de quem indicou). A pendência sai dos alertas e a ação vai
// para a auditoria. Só o fundador; para qualquer outra conta a rota não existe (404).
import { z } from 'zod'
import { marcarDevolvida } from '@shared/db/repos/devolucoes/devolucoes'
import { TAMANHO_MAXIMO_DA_JUSTIFICATIVA } from '@shared/contratos/admin'
import { comFundador } from '@/lib/sessao'
import { erro, lerCorpo } from '../../onboarding/_lib/http'

const esquema = z.object({
  id: z.string().min(1).max(64),
  justificativa: z.string().max(TAMANHO_MAXIMO_DA_JUSTIFICATIVA).optional(),
})

export const POST = comFundador(async (requisicao, { ambiente, contaId }) => {
  const corpo = await lerCorpo(requisicao, esquema)
  if (!corpo.ok) return corpo.resposta
  const resultado = await marcarDevolvida(ambiente.DB, {
    id: corpo.dados.id,
    autor: contaId,
    agora: Date.now(),
    justificativa: corpo.dados.justificativa?.trim() || undefined,
  })
  if (resultado === 'nao_encontrada') return erro(404, 'Devolução não encontrada.')
  if (resultado === 'ainda_nao_caiu') {
    return erro(409, 'O Pix ainda não caiu. Espere a parcela entrar para devolver.')
  }
  if (resultado === 'ja_devolvida') {
    return erro(409, 'Esta devolução já estava registrada. Atualize a página.')
  }
  return Response.json({ resultado })
})
