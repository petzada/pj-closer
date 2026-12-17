// "Testar meu vendedor" (melhorias do feedback, tema 3, item 4).
// - GET: o vendedor em teste (`?vendedor=` ou o cookie do seletor, conferido contra a conta da
//   sessão; sem ele, o principal) e quantas mensagens restam hoje.
// - POST: a mensagem do usuário no papel do lead; devolve o que o vendedor faria
//   (`RespostaDoTeste`). Gasta uma mensagem do teto do dia e IA da conta; não envia WhatsApp e não
//   grava conversa.
import { comAssinante, comContaPronta } from '@/lib/sessao'
import { dependenciasDaSessao, dependenciasDoVendedor } from '../onboarding/_lib/dependencias'
import { lerSituacao, responderTeste } from './_lib/tratadores'

export const GET = comContaPronta(async (requisicao, sessao) =>
  lerSituacao(await dependenciasDoVendedor(requisicao, sessao)),
)

export const POST = comAssinante((requisicao, sessao) =>
  responderTeste(requisicao, dependenciasDaSessao(sessao)),
)
