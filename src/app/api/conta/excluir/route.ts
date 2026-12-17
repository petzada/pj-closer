// GET /api/conta/excluir: se a conta pode ser excluída e, se não, o que falta (tela da Conta).
// POST /api/conta/excluir `{ confirmacao: "EXCLUIR" }`: pede a exclusão (tema 11 das melhorias do
// feedback) e encerra as sessões. Só o gestor que criou a conta (E1.2: um gestor convidado não
// apaga a conta de quem o convidou), com login (`comGestor`, nível `login`): quem não terminou o
// onboarding ou não aceitou a versão nova dos termos também pode excluir. Contrato em
// `_lib/tratadores.ts`.
import { gestorPrincipalDa } from '@shared/contratos/usuarios-da-conta'
import { obterAuth } from '@/lib/auth'
import { comGestor, type Sessao } from '@/lib/sessao'
import { lerSituacaoDaExclusao, pedirExclusao } from './_lib/tratadores'

/** 403 para o gestor convidado: só quem criou a conta a exclui. */
function recusaDoConvidado(sessao: Sessao): Response | null {
  if (sessao.usuarioId === gestorPrincipalDa(sessao.contaId)) return null
  return Response.json(
    { erro: 'Só quem criou a conta pode excluí-la.' },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}

export const GET = comGestor(
  (_requisicao, sessao) =>
    lerSituacaoDaExclusao({ d1: sessao.ambiente.DB, contaId: sessao.contaId }),
  'login',
)

export const POST = comGestor(
  (requisicao, sessao) =>
    recusaDoConvidado(sessao) ??
    pedirExclusao(requisicao, {
      d1: sessao.ambiente.DB,
      contaId: sessao.contaId,
      agora: Date.now(),
      encerrarSessoes: async () => {
        await obterAuth().api.revokeSessions({ headers: requisicao.headers })
      },
    }),
  'login',
)
