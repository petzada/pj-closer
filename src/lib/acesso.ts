// Regra de acesso da área logada: quem pode o quê, dado o onboarding, os termos e a assinatura.
// Funções puras, sem sessão e sem banco: `src/lib/sessao.ts` lê os fatos e pergunta aqui.
//
// Níveis (do mais aberto ao mais fechado):
// - `login`: só estar logado. Onboarding, assinatura e pagamento (o caminho para virar assinante).
// - `pronta`: onboarding concluído e termos em vigor aceitos. Tela e rotas da Conta; Ajuda.
// - `pagante`: assinatura paga (ou conta isenta) e termos em vigor aceitos, sem exigir onboarding
//   concluído. Rotas do número: a conexão só é criada para quem pagou.
// - `leitura`: pronta, com assinatura ativa ou nos 3 dias depois do vencimento. Ler e responder
//   conversas, marcar "fechado" ou "perdido" e escrever anotações.
// - `assinante`: pronta, com assinatura ativa. Todo o resto da área logada.
//
// A conta do fundador é isenta: passa em tudo o que depende de assinatura.
import type { PermissoesDaAssinatura } from '@shared/contratos/assinatura'
import type { PapelDaConta } from '@shared/contratos/conta'

export const ROTA_DO_ONBOARDING = '/comecar'
export const ROTA_DE_ASSINATURA = '/assinar'

export const NIVEIS_DE_ACESSO = ['login', 'pronta', 'pagante', 'leitura', 'assinante'] as const
export type NivelDeAcesso = (typeof NIVEIS_DE_ACESSO)[number]

/**
 * O que a assinatura libera agora. `completo`: ativa, em nova tentativa ou isenta. `leitura`:
 * vencida há menos de 3 dias (ler e responder conversas, marcar "fechado" ou "perdido" e anotar;
 * devolver ao bot, colocar no fluxo e o quadro do funil ficam de fora). `nenhum`: sem assinatura, aguardando
 * o primeiro pagamento ou encerrada.
 */
export type AcessoPelaAssinatura = 'completo' | 'leitura' | 'nenhum'

export function acessoPelaAssinatura(
  permissoes: Pick<PermissoesDaAssinatura, 'podeIniciarEnvios' | 'podeLerEResponder'>,
  papel: PapelDaConta = 'cliente',
): AcessoPelaAssinatura {
  if (papel === 'fundador') return 'completo'
  if (permissoes.podeIniciarEnvios) return 'completo'
  if (permissoes.podeLerEResponder) return 'leitura'
  return 'nenhum'
}

/** Os fatos que a regra lê. Quem não é exigido pelo nível pode vir com qualquer valor. */
export interface FatosDeAcesso {
  onboardingConcluido: boolean
  /** Falta aceitar a versão em vigor dos termos ou da política. */
  termosPendentes: boolean
  assinatura: AcessoPelaAssinatura
}

/** Por que o acesso foi recusado e para onde a tela deve levar a pessoa. */
export interface RecusaDeAcesso {
  /** 403: falta terminar o onboarding ou aceitar os termos. 402: falta assinatura ativa. */
  status: 402 | 403
  motivo: 'onboarding' | 'termos' | 'assinatura'
  erro: string
  destino: string
}

const FALTA_ONBOARDING: RecusaDeAcesso = {
  status: 403,
  motivo: 'onboarding',
  erro: 'Termine a configuração da sua conta para continuar.',
  destino: ROTA_DO_ONBOARDING,
}
const FALTAM_TERMOS: RecusaDeAcesso = {
  status: 403,
  motivo: 'termos',
  erro: 'Os termos de uso mudaram. Aceite a versão nova para continuar.',
  destino: ROTA_DO_ONBOARDING,
}
const FALTA_ASSINATURA: RecusaDeAcesso = {
  status: 402,
  motivo: 'assinatura',
  erro: 'Para continuar, você precisa de uma assinatura ativa.',
  destino: ROTA_DE_ASSINATURA,
}

/**
 * Para onde a tela manda quem foi recusado. Só o novo aceite dos termos leva o caminho de onde a
 * pessoa veio (`voltar`): a tela do `/comecar` a devolve a ele depois do aceite (e confere se é
 * deste site). Onboarding pela metade e falta de assinatura seguem o próprio fluxo.
 */
export function destinoDaRecusa(recusa: RecusaDeAcesso, voltar?: string | null): string {
  if (recusa.motivo !== 'termos' || !voltar) return recusa.destino
  return `${recusa.destino}?voltar=${encodeURIComponent(voltar)}`
}

/** O caminho de uma página com a query que ela recebeu, para o `voltar` da guarda. */
export function caminhoComQuery(
  caminho: string,
  parametros: Record<string, string | string[] | undefined>,
): string {
  const query = new URLSearchParams()
  for (const [nome, valor] of Object.entries(parametros)) {
    for (const item of Array.isArray(valor) ? valor : [valor]) {
      if (item !== undefined) query.append(nome, item)
    }
  }
  const texto = query.toString()
  return texto ? `${caminho}?${texto}` : caminho
}

/** O nível exige onboarding concluído? */
export function exigeOnboarding(nivel: NivelDeAcesso): boolean {
  return nivel === 'pronta' || nivel === 'leitura' || nivel === 'assinante'
}

/** O nível exige os termos em vigor aceitos? */
export function exigeTermos(nivel: NivelDeAcesso): boolean {
  return nivel !== 'login'
}

/** O nível depende da assinatura? */
export function exigeAssinatura(nivel: NivelDeAcesso): boolean {
  return nivel === 'pagante' || nivel === 'leitura' || nivel === 'assinante'
}

/**
 * `null` se a conta pode usar o nível; senão, a recusa. A ordem importa: primeiro o que se resolve
 * no onboarding (`/comecar`), depois a assinatura (`/assinar`).
 */
export function conferirAcesso(nivel: NivelDeAcesso, fatos: FatosDeAcesso): RecusaDeAcesso | null {
  if (exigeOnboarding(nivel) && !fatos.onboardingConcluido) return FALTA_ONBOARDING
  if (exigeTermos(nivel) && fatos.termosPendentes) return FALTAM_TERMOS
  if (!exigeAssinatura(nivel)) return null
  if (fatos.assinatura === 'completo') return null
  if (nivel === 'leitura' && fatos.assinatura === 'leitura') return null
  return FALTA_ASSINATURA
}
