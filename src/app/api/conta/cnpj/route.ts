// GET /api/conta/cnpj: o CNPJ da conta. PUT /api/conta/cnpj `{ cnpj }`: confere (dígitos e Receita,
// empresa ativa) e grava (RF1, E1.1). Só o gestor, sem exigir o onboarding (`comGestor`, nível
// `login`): o CNPJ é o quadro 01 dele. Contrato em `_lib/tratadores.ts`.
import { comGestor } from '@/lib/sessao'
import { gravarCnpjDaConta, lerCnpjDaConta } from './_lib/tratadores'

export const GET = comGestor(
  (_requisicao, sessao) => lerCnpjDaConta({ d1: sessao.ambiente.DB, contaId: sessao.contaId }),
  'login',
)

export const PUT = comGestor(
  (requisicao, sessao) =>
    gravarCnpjDaConta(requisicao, {
      d1: sessao.ambiente.DB,
      contaId: sessao.contaId,
      agora: Date.now(),
      receita: sessao.ambiente.RECEITA,
    }),
  'login',
)
