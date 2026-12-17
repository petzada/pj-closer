// A busca de empresas novas: gasta cota, verifica o WhatsApp e grava os leads. Exige assinatura
// ativa, como a busca do Google. A chave do provedor de WhatsApp fica só aqui, no servidor.
import { provedorDoAmbiente } from '@shared/whatsapp'
import { comAssinante } from '@/lib/sessao'
import { buscar } from '../tratadores'

export const POST = comAssinante((requisicao, { contaId, ambiente }) =>
  buscar(
    requisicao,
    { d1: ambiente.DB, receita: ambiente.RECEITA, contaId },
    { provedor: provedorDoAmbiente(ambiente) },
  ),
)
