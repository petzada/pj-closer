// PUT /api/conta/contato: troca o WhatsApp pessoal (avisos) e a janela de envio. Mesma regra do
// onboarding, inclusive a recusa do número que já está conectado ao bot.
import { comGestor } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../onboarding/_lib/dependencias'
import { salvarContato } from '../../onboarding/_lib/tratadores'

export const PUT = comGestor((requisicao, sessao) =>
  salvarContato(requisicao, dependenciasDaSessao(sessao)),
)
