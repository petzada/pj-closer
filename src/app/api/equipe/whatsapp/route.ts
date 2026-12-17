// PUT /api/equipe/whatsapp `{ whatsapp }`: o usuário logado informa o WhatsApp dele (RF3, E1.3). O
// gestor e o responsável, cada um o próprio: o `usuarioId` sai da sessão e o repositório recebe a
// visão dela. Contrato em `../_lib/tratadores.ts`.
import { comConta, visaoDaSessao } from '@/lib/sessao'
import { salvarWhatsapp } from '../_lib/tratadores'

export const PUT = comConta(
  (requisicao, sessao) =>
    salvarWhatsapp(requisicao, {
      d1: sessao.ambiente.DB,
      contaId: sessao.contaId,
      usuarioId: sessao.usuarioId,
      visao: visaoDaSessao(sessao),
      agora: Date.now(),
    }),
  { papeis: ['gestor', 'responsavel'] },
)
