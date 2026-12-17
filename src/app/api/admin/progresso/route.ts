// /api/admin/progresso: chave liga/desliga dos e-mails de progresso da primeira semana (POST). Só o
// fundador; para qualquer outra conta a rota não existe (404). Sem deploy: fica em `configuracoes`.
import { z } from 'zod'
import { ligarProgresso } from '@shared/db/repos/progresso/progresso'
import { comFundador } from '@/lib/sessao'
import { lerCorpo } from '../../onboarding/_lib/http'

const esquema = z.object({
  ligada: z.boolean({ error: 'Informe se os e-mails de progresso ficam ligados.' }),
})

export const POST = comFundador(async (requisicao, { ambiente }) => {
  const corpo = await lerCorpo(requisicao, esquema)
  if (!corpo.ok) return corpo.resposta
  await ligarProgresso(ambiente.DB, corpo.dados.ligada, Date.now())
  return Response.json({ ok: true, ligada: corpo.dados.ligada })
})
