// POST /api/admin/contas/<id>/reembolso: devolve o último pagamento no provedor (ou só registra, se
// já foi devolvido lá), para a cobrança recorrente, encerra a assinatura e libera o WhatsApp. Grava
// a auditoria. Só o fundador; a conta-alvo vem da URL e o autor, da sessão.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { WooviNaoConfigurada } from '@shared/pagamento/woovi/dependencias'
import { clienteDoAmbiente } from '@shared/pagamento/woovi'
import { provedorDoAmbiente } from '@shared/whatsapp'
import { comFundador } from '@/lib/sessao'
import { reembolso } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const POST = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) =>
  reembolso(
    requisicao,
    {
      d1: ambiente.DB,
      agora: Date.now(),
      autor: contaId,
      abacatepay: () => apiDoAmbiente(ambiente),
      woovi: () => {
        const woovi = clienteDoAmbiente(ambiente)
        if (!woovi) throw new WooviNaoConfigurada()
        return woovi
      },
      whatsapp: () => provedorDoAmbiente(ambiente),
    },
    (await params).id,
  ),
)
