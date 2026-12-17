// /api/admin/novidade-da-receita/previa?publico=nao_assinou|saiu: o e-mail da novidade como vai
// sair (HTML), com o nome do fundador e um link de descadastro de exemplo. Só o fundador; não envia
// nada.
import { montarEmailDaNovidade } from '@shared/email/novidade-da-receita'
import { comFundador } from '@/lib/sessao'

export const GET = comFundador(async (requisicao, { ambiente }) => {
  const publico =
    new URL(requisicao.url).searchParams.get('publico') === 'saiu' ? 'saiu' : 'nao_assinou'
  const site = (ambiente.SITE_URL ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
  const { html } = montarEmailDaNovidade(publico, {
    primeiroNome: 'Marcio',
    site,
    linkDeDescadastro: `${site}/api/email/descadastro?t=exemplo`,
  })
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
})
