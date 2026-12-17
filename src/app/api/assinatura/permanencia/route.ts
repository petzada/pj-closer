// POST /api/assinatura/permanencia: quem ia cancelar por preço aceita os 30% nas 2 próximas
// mensalidades e fica. Não cancela nada. A elegibilidade e o valor saem do servidor.
import { comConta } from '@/lib/sessao'
import { aceitarPermanencia } from '../_lib/permanencia'
import { dependenciasDaAssinatura } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  aceitarPermanencia(requisicao, dependenciasDaAssinatura(sessao)),
)
