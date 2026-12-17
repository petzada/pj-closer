// Busca de empresas. A chave do Google Maps e a do provedor de WhatsApp ficam só aqui, no servidor.
import { criarModelo } from '@shared/agente/modelos'
import { modeloMedido } from '@shared/db/repos/uso/uso'
import { modeloMaisBarato } from '@shared/receita/busca/sugestao'
import { provedorDoAmbiente } from '@shared/whatsapp'
import { comAssinante } from '@/lib/sessao'
import { fazerBusca, listarBuscasAnteriores } from './tratadores'

export const POST = comAssinante((requisicao, { contaId, ambiente }) =>
  fazerBusca(
    requisicao,
    { d1: ambiente.DB, contaId },
    {
      provedor: provedorDoAmbiente(ambiente),
      receita: ambiente.RECEITA,
      chaveDoMaps: ambiente.GOOGLE_MAPS_API_KEY,
      // Triagem de nicho e nome para conversa: o modelo mais barato configurado, com o uso gravado
      // no custo da conta.
      modeloDaTriagem: () => {
        const id = modeloMaisBarato(ambiente)
        return id ? modeloMedido(criarModelo(ambiente, id), ambiente.DB, contaId) : null
      },
    },
  ),
)

export const GET = comAssinante((_requisicao, { contaId, ambiente }) =>
  listarBuscasAnteriores({ d1: ambiente.DB, contaId }),
)
