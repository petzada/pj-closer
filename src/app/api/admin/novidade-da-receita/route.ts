// /api/admin/novidade-da-receita: chave liga/desliga do e-mail da novidade das empresas novas da
// Receita (POST). Só o fundador; para qualquer outra conta a rota não existe (404). Sem deploy: fica
// em `configuracoes`.
import { z } from 'zod'
import { ligarNovidade } from '@shared/db/repos/novidade-da-receita/novidade-da-receita'
import { comFundador } from '@/lib/sessao'
import { lerCorpo } from '../../onboarding/_lib/http'

const esquema = z.object({
  ligada: z.boolean({ error: 'Informe se o e-mail da novidade fica ligado.' }),
})

export const POST = comFundador(async (requisicao, { ambiente }) => {
  const corpo = await lerCorpo(requisicao, esquema)
  if (!corpo.ok) return corpo.resposta
  await ligarNovidade(ambiente.DB, corpo.dados.ligada, Date.now())
  return Response.json({ ok: true, ligada: corpo.dados.ligada })
})
