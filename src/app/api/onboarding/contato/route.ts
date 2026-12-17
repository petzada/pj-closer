// PUT /api/onboarding/contato: grava o WhatsApp pessoal (avisos) e a janela de envio.
import { comConta } from '@/lib/sessao'
import { dependenciasDaSessao } from '../_lib/dependencias'
import { salvarContato } from '../_lib/tratadores'

export const PUT = comConta((requisicao, sessao) =>
  salvarContato(requisicao, dependenciasDaSessao(sessao)),
)
