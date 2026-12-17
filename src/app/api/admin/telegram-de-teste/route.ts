// POST /api/admin/telegram-de-teste: põe um aviso de teste na fila do Telegram. Quem envia é o
// módulo `alertas` do motor, no minuto seguinte (os segredos do bot ficam só lá). Só o fundador.
import { avisarFundador } from '@shared/db/repos/fundador/avisos'
import { comFundador } from '@/lib/sessao'

export const POST = comFundador(async (_requisicao, { ambiente }) => {
  const agora = Date.now()
  const gravado = await avisarFundador(
    ambiente.DB,
    {
      chave: `teste:${agora}`,
      texto:
        '✅ Aviso de teste do PJ Closer. Se chegou, os avisos pelo Telegram estão funcionando.',
    },
    agora,
  )
  if (!gravado) {
    return Response.json({ erro: 'Não foi possível gravar o aviso de teste.' }, { status: 502 })
  }
  return Response.json({ ok: true })
})
