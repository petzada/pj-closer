// GET /api/conta/excluir: se a conta pode ser excluída e, se não, o que falta (tela da Conta).
// POST /api/conta/excluir `{ confirmacao: "EXCLUIR" }`: pede a exclusão (tema 11 das melhorias do
// feedback) e encerra as sessões. Só login (`comConta`): quem não terminou o onboarding ou não
// aceitou a versão nova dos termos também pode excluir. Contrato em `_lib/tratadores.ts`.
import { obterAuth } from '@/lib/auth'
import { comConta } from '@/lib/sessao'
import { lerSituacaoDaExclusao, pedirExclusao } from './_lib/tratadores'

export const GET = comConta((_requisicao, sessao) =>
  lerSituacaoDaExclusao({ d1: sessao.ambiente.DB, contaId: sessao.contaId }),
)

export const POST = comConta((requisicao, sessao) =>
  pedirExclusao(requisicao, {
    d1: sessao.ambiente.DB,
    contaId: sessao.contaId,
    agora: Date.now(),
    encerrarSessoes: async () => {
      await obterAuth().api.revokeSessions({ headers: requisicao.headers })
    },
  }),
)
