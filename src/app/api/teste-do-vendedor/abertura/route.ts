// POST /api/teste-do-vendedor/abertura: a abordagem que o vendedor mandaria à empresa de exemplo
// (escolhida no corpo ou a padrão), pela mesma função do envio. Gasta uma mensagem do teto do dia
// e IA da conta; não envia WhatsApp e não grava conversa.
import { comAssinante } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { gerarAbertura } from '../_lib/tratadores'

export const POST = comAssinante((requisicao, sessao) =>
  gerarAbertura(requisicao, dependenciasDaSessao(sessao)),
)
