// Contagem ao vivo das etapas: só leitura, não gasta cota nem verifica WhatsApp.
import { comConta } from '@/lib/sessao'
import { contar } from '../tratadores'

export const POST = comConta((requisicao, { contaId, ambiente }) =>
  contar(requisicao, { d1: ambiente.DB, receita: ambiente.RECEITA, contaId }),
)
