// /api/admin/cambio: grava o câmbio (reais por dólar) que converte o custo medido em reais no
// painel (`/admin/grupos`), sem deploy. Só o fundador; para qualquer outra conta a rota não existe.
import { z } from 'zod'
import { CAMBIO_MAXIMO, CAMBIO_MINIMO } from '@shared/custo/precos'
import { gravarCambio } from '@shared/db/repos/admin/grupos'
import { comFundador } from '@/lib/sessao'
import { erro, lerCorpo } from '../../onboarding/_lib/http'

const FORA_DA_FAIXA = `Use um câmbio entre ${CAMBIO_MINIMO} e ${CAMBIO_MAXIMO} reais por dólar.`

const esquema = z.object({
  valor: z
    .number({ error: 'Informe o câmbio em reais por dólar.' })
    .min(CAMBIO_MINIMO, FORA_DA_FAIXA)
    .max(CAMBIO_MAXIMO, FORA_DA_FAIXA),
})

export const POST = comFundador(async (requisicao, { ambiente }) => {
  const corpo = await lerCorpo(requisicao, esquema)
  if (!corpo.ok) return corpo.resposta
  const valor = Math.round(corpo.dados.valor * 10_000) / 10_000
  if (!(await gravarCambio(ambiente.DB, valor, Date.now()))) return erro(400, FORA_DA_FAIXA)
  return Response.json({ ok: true, valor })
})
