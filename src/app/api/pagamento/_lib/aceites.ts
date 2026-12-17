// Aceites antes de pagar (achado 2 da revisão de segurança, #392). No /assinar, junto do botão de
// pagar, um texto passivo diz "Ao pagar, você aceita os Termos de Uso, a Política de Privacidade e
// o aviso de risco", com links. A tela manda `aceitouOsTermos: true` no pedido de pagamento; aqui
// o servidor grava em `aceites` o que ainda falta para a conta, na versão em vigor. Quem já aceitou
// (no onboarding ou num pagamento anterior) não grava de novo. Sem os aceites gravados e sem o
// campo, o pagamento é recusado antes de cobrar qualquer coisa.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeAceites, type Exigencia } from '@shared/db/repos/aceites/aceites'
import { EXIGENCIA_DO_AVISO_DE_RISCO } from '@/app/api/onboarding/_lib/aviso-de-risco'
import { EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'

/** O que a conta precisa ter aceito para pagar: termos, política e aviso de risco em vigor. */
export const EXIGENCIAS_DO_PAGAMENTO: readonly Exigencia[] = [
  ...EXIGENCIAS_DOS_TERMOS,
  EXIGENCIA_DO_AVISO_DE_RISCO,
]

/** Recusa de quem pede o pagamento sem os aceites (a tela mostra como recusa do pagamento). */
export const FALTAM_OS_ACEITES =
  'Para pagar, é preciso aceitar os Termos de Uso, a Política de Privacidade e o aviso de risco. Recarregue a página e tente de novo.'

/**
 * Confere os aceites do pagamento. Faltando algum: com `aceitouOsTermos === true` (o pedido veio do
 * /assinar, com o texto exibido), grava os que faltam e libera; sem ele, devolve `false` e a rota
 * recusa. Repetir não duplica (um aceite por tipo e versão em cada conta).
 */
export async function garantirAceitesDoPagamento(
  d1: D1Database,
  contaId: IdConta,
  aceitouOsTermos: unknown,
  agora: number,
): Promise<boolean> {
  const repositorio = repositorioDeAceites(d1, contaId)
  const pendentes = await repositorio.pendentes(EXIGENCIAS_DO_PAGAMENTO)
  if (pendentes.length === 0) return true
  if (aceitouOsTermos !== true) return false
  for (const exigencia of pendentes) {
    await repositorio.registrar(exigencia.tipo, exigencia.versao, agora)
  }
  return true
}
