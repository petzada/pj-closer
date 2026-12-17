// DELETE /api/admin/contas/<id>/vendedores/<adicionalId>: tira a vaga liberada pelo fundador; o
// vendedor é encerrado e o número dele sai na hora. Grava a auditoria. Só o fundador; a conta-alvo
// e a vaga vêm da URL (a vaga é conferida contra a conta) e o autor, da sessão.
import { provedorDoAmbiente } from '@shared/whatsapp'
import { comFundador } from '@/lib/sessao'
import { removerVaga } from '../../../../tratadores'

type Rota = { params: Promise<{ id: string; adicionalId: string }> }

export const DELETE = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) => {
  const { id, adicionalId } = await params
  return removerVaga(
    requisicao,
    {
      d1: ambiente.DB,
      agora: Date.now(),
      autor: contaId,
      whatsapp: () => provedorDoAmbiente(ambiente),
    },
    id,
    adicionalId,
  )
})
