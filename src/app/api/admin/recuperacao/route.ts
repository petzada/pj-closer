// /api/admin/recuperacao: números da campanha de recuperação (GET) e a chave liga/desliga (POST).
// Só o fundador; para qualquer outra conta a rota não existe (404).
import { z } from 'zod'
import { ligarCampanha, resumoDaRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { comFundador } from '@/lib/sessao'
import { lerCorpo } from '../../onboarding/_lib/http'

export const GET = comFundador(async (_requisicao, { ambiente }) =>
  Response.json(await resumoDaRecuperacao(ambiente.DB)),
)

const esquema = z.object({ ligada: z.boolean({ error: 'Informe se a campanha fica ligada.' }) })

export const POST = comFundador(async (requisicao, { ambiente }) => {
  const corpo = await lerCorpo(requisicao, esquema)
  if (!corpo.ok) return corpo.resposta
  await ligarCampanha(ambiente.DB, corpo.dados.ligada, Date.now())
  return Response.json({ ok: true, ligada: corpo.dados.ligada })
})
