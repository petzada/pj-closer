// /c/<código>: o link curto dos avisos de interessado (WhatsApp e e-mail). Abre a conversa na caixa
// de entrada da conta logada. Sem sessão, vai ao login levando o próprio link como destino, para a
// pessoa cair na conversa depois de entrar; código que não é de uma conversa da conta abre a caixa
// de entrada.
import { redirect } from 'next/navigation'
import { repositorioDeConversas } from '@shared/db/repos/conversas/conversas'
import { loginComLinkCurto } from '@/app/(auth)/entrar/destino'
import { destinoComONovoAceite, ROTA_DE_LOGIN, sessaoAtual } from '@/lib/sessao'

export const dynamic = 'force-dynamic'

export default async function LinkCurtoDaConversa({
  params,
}: {
  params: Promise<{ codigo: string }>
}) {
  const { codigo } = await params
  const sessao = await sessaoAtual()
  if (!sessao) redirect(loginComLinkCurto(ROTA_DE_LOGIN, codigo))
  const { contaId, ambiente } = sessao
  const conversaId = await repositorioDeConversas(ambiente.DB, contaId).porCodigoCurto(codigo)
  const destino = conversaId ? `/conversas?c=${encodeURIComponent(conversaId)}` : '/conversas'
  // Com os termos novos para aceitar, o aceite vem antes e devolve a pessoa à conversa.
  redirect(await destinoComONovoAceite(sessao, destino))
}
