// Sinal de vida da interface, usado pelo teste de fumaça, pelo deploy e por um monitor externo.
// 200 com o agendador do motor em dia; 503 com o motivo se ele parou (mais de 5 minutos sem rodar a
// campanha) ou se o banco não respondeu. Sem sessão. Com o agendador parado, avisa o fundador por
// e-mail uma vez por parada (T47).
import { respostaDeSaude } from '@shared/db/repos/rotinas/agendador'
import { provedorDeEmailDoAmbiente } from '@shared/email'
import { alertarAgendadorParado } from '@shared/email/alertas'
import { ambiente } from '@/lib/ambiente'

export const dynamic = 'force-dynamic'

export async function GET() {
  const env = ambiente()
  const agora = Date.now()
  const resposta = await respostaDeSaude(env.DB, agora, env.COMMIT)
  if (resposta.status === 503) {
    await alertarAgendadorParado({
      d1: env.DB,
      provedor: () => provedorDeEmailDoAmbiente(env),
      siteUrl: env.SITE_URL,
      agora,
    })
  }
  return resposta
}
