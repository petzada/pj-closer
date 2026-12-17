// Guarda de sessão no servidor. Toda página, rota de API e ação de servidor da área logada começa
// por uma destas funções: é delas que sai a conta (`contaId`) que a camada de dados exige. A regra
// de quem pode o quê (onboarding, termos, assinatura) fica em `src/lib/acesso.ts`.
//
// Páginas e layouts (redirecionam):
// - `exigirConta()`: só login. Onboarding (`/comecar`) e assinatura (`/assinar`).
// - `exigirContaPronta()`: onboarding concluído, termos em vigor aceitos e assinatura ativa. Sem
//   assinatura ativa manda para `/assinar`. É o padrão da área logada.
// - `exigirContaPronta({ assinatura: 'leitura' })`: aceita também os 3 dias depois do vencimento
//   (tela de Conversas: ler, responder, marcar "fechado" ou "perdido" e anotar).
// - `exigirContaPronta({ assinatura: 'qualquer' })`: não olha a assinatura (layout da área logada,
//   Conta, Ajuda e a faixa de aviso).
// - `exigirFundador()`: painel administrativo.
// - `exigirGestor(opcoes)`: como `exigirContaPronta(opcoes)`, só para o gestor (404 para o
//   responsável).
// - `exigirResponsavel(opcoes)`: como `exigirContaPronta(opcoes)`, só para o responsável (404 para o
//   gestor).
//
// Papel na conta (RF2): a sessão descobre a conta de quem entrou pelo `usuarios_da_conta` (linha
// ativa do login), com o dono da conta (`contas.id = user.id`) como reserva. Expõe `contaId`,
// `usuarioId` (o `usuarios_da_conta.id`) e `papel` (`gestor` ou `responsavel`). O gestor vê tudo; o
// responsável só o que é dele: os repositórios com duas visões recebem `visaoDaSessao(sessao)`.
// Login removido de uma conta não entra nela e não ganha conta própria.
//
// Rotas de API (`route.ts`; respondem JSON, nunca redirecionam): 401 sem login; 403 com
// `{ erro, destino: '/comecar' }` se falta onboarding ou aceite; 402 com
// `{ erro, destino: '/assinar' }` se falta assinatura.
// - `comConta`: só login (`api/onboarding`, `api/assinatura`, `api/pagamento`).
// - `comContaPronta`: onboarding concluído e termos aceitos (`api/conta`).
// - `comPagante`: assinatura paga ou conta isenta, sem exigir onboarding concluído (`api/numero`).
// - `comLeitura`: pronta, com assinatura ativa ou vencida há menos de 3 dias (ler e responder
//   conversas, marcar "fechado" ou "perdido" e escrever anotações).
// - `comAssinante`: pronta e com assinatura ativa (busca, campanhas, início, funil).
// - `comFundador`: como `comContaPronta`, só para a conta do fundador (404 para as demais).
// - `comGestor` e `comResponsavel`: como `comContaPronta` (ou o nível pedido), só para o papel
//   (403 para o outro).
//
// Todas as guardas de rota de API recusam com 403 o pedido que muda estado (POST, PUT, PATCH,
// DELETE) vindo de outra origem, contra CSRF (`src/lib/mesma-origem.ts`). GET nunca é afetado.
//
// Ações de servidor: `exigirConta()` na primeira linha (o layout NÃO protege ações nem rotas).
import 'server-only'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { idConta, type IdConta } from '@shared/contratos/conta'
import {
  gestorPrincipalDa,
  type IdUsuarioDaConta,
  type PapelNaConta,
} from '@shared/contratos/usuarios-da-conta'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import {
  repositorioDeAssinaturas,
  type ResumoDaAssinatura,
} from '@shared/db/repos/assinaturas/assinaturas'
import {
  INTERVALO_DO_ULTIMO_ACESSO_MS,
  garantirConta,
  repositorioDeContas,
  type Conta,
} from '@shared/db/repos/contas/contas'
import {
  removidoDeAlgumaConta,
  repositorioDeUsuariosDaConta,
  vinculoAtivoDoLogin,
} from '@shared/db/repos/conta/usuarios'
import { EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'
import {
  ROTA_DE_ASSINATURA,
  ROTA_DO_ONBOARDING,
  acessoPelaAssinatura,
  conferirAcesso,
  destinoDaRecusa,
  exigeAssinatura,
  exigeTermos,
  type AcessoPelaAssinatura,
  type NivelDeAcesso,
  type RecusaDeAcesso,
} from './acesso'
import { ambiente, type Ambiente } from './ambiente'
import { relatarErro, relatarResposta } from './erros'
import { recusaDeOutraOrigem } from './mesma-origem'
import { obterAuth } from './auth'

export const ROTA_DE_LOGIN = '/entrar'
export const ROTA_INICIAL = '/inicio'
export { ROTA_DE_ASSINATURA, ROTA_DO_ONBOARDING }
export type { AcessoPelaAssinatura, NivelDeAcesso, RecusaDeAcesso }

export interface Sessao {
  /** O login (`user.id` do Better Auth). */
  usuario: { id: string; nome: string; email: string; imagem: string | null }
  conta: Conta
  /** A conta de quem entrou. Sai sempre daqui, nunca do pedido. */
  contaId: IdConta
  /** O usuário da conta (`usuarios_da_conta.id`). O gestor que criou a conta tem o id dela. */
  usuarioId: IdUsuarioDaConta
  /** `gestor` configura e vê tudo; `responsavel` vê e conduz só o que é dele (RF2). */
  papel: PapelNaConta
  ambiente: Ambiente
}

/** Visão dos repositórios com duas visões (desfechos, agendas): o gestor vê tudo. */
export type VisaoDaSessao = { gestor: true } | { responsavelId: IdUsuarioDaConta }

/** O que o gestor vê (tudo) ou o que é do responsável logado. */
export function visaoDaSessao(sessao: Sessao): VisaoDaSessao {
  return sessao.papel === 'gestor' ? { gestor: true } : { responsavelId: sessao.usuarioId }
}

/**
 * A conta do fundador, vista pelo próprio fundador: o login dono da conta. Um usuário convidado
 * para a conta do fundador não opera o painel administrativo.
 */
function doFundador(sessao: Sessao): boolean {
  return sessao.conta.papel === 'fundador' && sessao.usuario.id === sessao.contaId
}

/**
 * Grava o último acesso da conta (e-mails de progresso da primeira semana), no máximo a cada
 * `INTERVALO_DO_ULTIMO_ACESSO_MS`: a conferência sai da conta já lida, sem ida extra ao D1 na
 * maioria dos pedidos. Falhar aqui nunca derruba a página nem a rota.
 */
async function registrarAcesso(d1: Ambiente['DB'], conta: Conta, agora: number): Promise<void> {
  if (
    conta.ultimoAcessoEm !== null &&
    agora - conta.ultimoAcessoEm < INTERVALO_DO_ULTIMO_ACESSO_MS
  ) {
    return
  }
  try {
    await repositorioDeContas(d1, idConta(conta.contaId)).registrarAcesso(agora)
  } catch (erro) {
    console.error('último acesso não gravado', {
      evento: 'ultimo_acesso_falhou',
      erro: erro instanceof Error ? erro.message.slice(0, 200) : String(erro).slice(0, 200),
    })
  }
}

interface Vinculo {
  conta: Conta
  usuarioId: IdUsuarioDaConta
  papel: PapelNaConta
}

/** O dono da conta, que entra como o gestor que a criou. */
function comoDono(conta: Conta): Vinculo {
  return { conta, usuarioId: gestorPrincipalDa(idConta(conta.contaId)), papel: 'gestor' }
}

/**
 * A conta e o papel de um login, ou `null` se ele não pode entrar em conta nenhuma:
 * 1. a linha ativa do login em `usuarios_da_conta` (gestor ou responsável; no máximo uma);
 * 2. senão, o dono: a conta com o id do login, como o gestor que a criou. A linha dele é criada se
 *    faltar (contas novas: `garantirConta` ainda não a cria); se foi removida, não entra;
 * 3. login sem conta própria que foi removido de outra conta não ganha conta: não entra;
 * 4. login novo, sem linha nenhuma: cria a conta própria (`garantirConta`), como gestor.
 */
async function vinculoDoLogin(
  d1: Ambiente['DB'],
  login: { id: string; nome: string; email: string },
  agora: number,
): Promise<Vinculo | null> {
  const ativa = await vinculoAtivoDoLogin(d1, login.id)
  if (ativa) {
    const conta = await repositorioDeContas(d1, idConta(ativa.contaId)).obter()
    return conta ? { conta, usuarioId: ativa.id, papel: ativa.papel } : null
  }
  const propria = await repositorioDeContas(d1, idConta(login.id)).obter()
  if (!propria && (await removidoDeAlgumaConta(d1, login.id))) return null
  const conta = propria ?? (await garantirConta(d1, login.id, agora))
  const gestor = await repositorioDeUsuariosDaConta(
    d1,
    idConta(conta.contaId),
  ).garantirGestorPrincipal({ nome: login.nome || null, email: login.email }, agora)
  if (gestor?.estado === 'removido') return null
  return comoDono(conta)
}

/** O login e a conta dele, sem olhar a marca de exclusão. Lidos uma vez por pedido. */
const loginEConta = cache(async () => {
  const cabecalhos = await headers()
  const sessao = await obterAuth().api.getSession({ headers: cabecalhos })
  if (!sessao) return null

  const env = ambiente()
  const agora = Date.now()
  const vinculo = await vinculoDoLogin(
    env.DB,
    { id: sessao.user.id, nome: sessao.user.name, email: sessao.user.email },
    agora,
  )
  return { sessao, vinculo, env, agora }
})

/** Sessão do pedido atual, ou `null` sem login. Lida uma vez por pedido. */
export const sessaoAtual = cache(async (): Promise<Sessao | null> => {
  const lido = await loginEConta()
  if (!lido?.vinculo) return null
  const { sessao, vinculo, env, agora } = lido
  const { conta } = vinculo
  // Conta com exclusão pedida (tema 11 das melhorias do feedback): até o expurgo apagá-la, quem
  // entrar de novo fica como sem login em páginas e rotas. Só o `/entrar` a enxerga
  // (`contaEmExclusao`), para oferecer manter a conta.
  if (conta.exclusaoPedidaEm !== null) return null
  await registrarAcesso(env.DB, conta, agora)
  return {
    usuario: {
      id: sessao.user.id,
      nome: sessao.user.name,
      email: sessao.user.email,
      imagem: sessao.user.image ?? null,
    },
    conta,
    contaId: idConta(conta.contaId),
    usuarioId: vinculo.usuarioId,
    papel: vinculo.papel,
    ambiente: env,
  }
})

/** O login de volta de uma conta com exclusão pedida, ainda não apagada. */
export interface ContaEmExclusao {
  contaId: IdConta
  email: string
  ambiente: Ambiente
  exclusaoPedidaEm: number
}

/**
 * A conta logada com exclusão pedida, ou `null` (sem login ou sem pedido). Só o `/entrar` e a ação
 * de manter a conta usam: as guardas continuam tratando essa conta como sem login. Só o dono da
 * conta a enxerga (e pode mantê-la); o responsável fica como sem login.
 */
export async function contaEmExclusao(): Promise<ContaEmExclusao | null> {
  const lido = await loginEConta()
  const conta = lido?.vinculo?.conta
  if (!lido || !conta || conta.exclusaoPedidaEm === null) return null
  if (conta.contaId !== lido.sessao.user.id) return null
  return {
    contaId: idConta(conta.contaId),
    email: lido.sessao.user.email,
    ambiente: lido.env,
    exclusaoPedidaEm: conta.exclusaoPedidaEm,
  }
}

/** Exige login. Sem sessão, manda para a tela de login. */
export async function exigirConta(): Promise<Sessao> {
  const sessao = await sessaoAtual()
  if (!sessao) redirect(ROTA_DE_LOGIN)
  return sessao
}

/**
 * A conta ainda não aceitou a versão em vigor dos termos ou da política. Lida uma vez por pedido
 * (layout e página chamam `exigirContaPronta`).
 */
const termosPendentes = cache(async (d1: Ambiente['DB'], contaId: IdConta): Promise<boolean> => {
  const pendentes = await repositorioDeAceites(d1, contaId).pendentes(EXIGENCIAS_DOS_TERMOS)
  return pendentes.length > 0
})

/**
 * Para onde mandar a conta logada que quer ir a `destino` (um caminho do app, com a query): com a
 * versão nova dos termos para aceitar na tela do `/comecar`, para lá, levando `destino` em `voltar`
 * (a tela devolve a pessoa a ele depois do aceite); senão, o próprio `destino`. As guardas dos
 * layouts não conhecem o caminho pedido: quem sabe para onde vai (o link curto do aviso de
 * interessado) chama esta função antes de redirecionar.
 */
export async function destinoComONovoAceite(sessao: Sessao, destino: string): Promise<string> {
  const { DB } = sessao.ambiente
  const concluido = sessao.conta.onboardingEtapa === 'concluido'
  if (!concluido || !(await termosPendentes(DB, sessao.contaId))) return destino
  return `/comecar?voltar=${encodeURIComponent(destino)}`
}

const resumoDaAssinatura = cache(
  (d1: Ambiente['DB'], contaId: IdConta): Promise<ResumoDaAssinatura> =>
    repositorioDeAssinaturas(d1, contaId).resumo(Date.now()),
)

/**
 * Situação, permissões e prazos da assinatura da conta logada. Lida uma vez por pedido: layout,
 * página, faixa de aviso e guarda dividem a mesma leitura.
 */
export function assinaturaDaSessao(sessao: Sessao): Promise<ResumoDaAssinatura> {
  return resumoDaAssinatura(sessao.ambiente.DB, sessao.contaId)
}

/**
 * O que a assinatura libera para a conta logada agora (`completo`, `leitura` ou `nenhum`). A conta
 * do fundador é isenta e nem consulta a assinatura.
 */
export async function acessoDaSessao(sessao: Sessao): Promise<AcessoPelaAssinatura> {
  if (sessao.conta.papel === 'fundador') return 'completo'
  const resumo = await assinaturaDaSessao(sessao)
  return acessoPelaAssinatura(resumo.permissoes, sessao.conta.papel)
}

/** Confere o nível de acesso da conta logada, lendo só o que o nível exige. */
async function recusaDaSessao(
  sessao: Sessao,
  nivel: NivelDeAcesso,
): Promise<RecusaDeAcesso | null> {
  const onboardingConcluido = sessao.conta.onboardingEtapa === 'concluido'
  // Sem o que ler: a recusa por onboarding sai antes de qualquer consulta.
  const previa = conferirAcesso(nivel, {
    onboardingConcluido,
    termosPendentes: false,
    assinatura: 'completo',
  })
  if (previa) return previa
  const semTermos =
    exigeTermos(nivel) && (await termosPendentes(sessao.ambiente.DB, sessao.contaId))
  if (semTermos) {
    return conferirAcesso(nivel, {
      onboardingConcluido,
      termosPendentes: true,
      assinatura: 'completo',
    })
  }
  return conferirAcesso(nivel, {
    onboardingConcluido,
    termosPendentes: false,
    assinatura: exigeAssinatura(nivel) ? await acessoDaSessao(sessao) : 'completo',
  })
}

export interface OpcoesDaContaPronta {
  /**
   * O que a página exige da assinatura:
   * - `ativa` (padrão): assinatura ativa ou conta isenta; senão manda para `/assinar`.
   * - `leitura`: aceita também os 3 dias depois do vencimento (ler e responder conversas, marcar
   *   "fechado" ou "perdido" e anotar).
   * - `qualquer`: não olha a assinatura (layout da área logada, Conta, Ajuda, faixa de aviso).
   */
  assinatura?: 'ativa' | 'leitura' | 'qualquer'
  /**
   * O caminho da própria página (com a query, quando ela importa). Com a versão nova dos termos
   * para aceitar, a pessoa vai a `/comecar?voltar=<caminho>` e volta para cá depois do aceite.
   * Passe na primeira chamada da página, antes de qualquer leitura no banco (ver
   * `voltaDoPedido`).
   */
  voltar?: string
}

/**
 * O `voltar` que a página deste pedido informou. O layout da área logada e a página rodam em
 * paralelo no Next (a página não é filha do layout na árvore que o servidor monta), e o primeiro
 * `redirect` vence: sem isto, o layout, que não conhece o caminho, mandaria a `/comecar` sem o
 * `voltar` conforme a corrida. A página anota o caminho aqui assim que começa: na primeira linha
 * quando o caminho é fixo, ou logo depois de ler os parâmetros da rota e a query (promessas já
 * resolvidas, sem entrada nem saída). O layout só decide depois de ler a sessão e os aceites no
 * banco, e então encontra o valor: os dois redirecionam para o mesmo endereço. É uma garantia por
 * tempo (a anotação custa microtarefas; a decisão do layout, idas ao banco), não por construção:
 * se um dia o layout decidir antes, ou se a página não informar `voltar`, a pessoa vai a
 * `/comecar` sem ele e cai no Início depois do aceite, como antes.
 */
const voltaDoPedido = cache((): { voltar: string | null } => ({ voltar: null }))

const NIVEL_DA_PAGINA: Record<NonNullable<OpcoesDaContaPronta['assinatura']>, NivelDeAcesso> = {
  ativa: 'assinante',
  leitura: 'leitura',
  qualquer: 'pronta',
}

/**
 * Exige login, onboarding concluído, a versão em vigor dos termos e da política aceita e, por
 * padrão, assinatura ativa. Com o onboarding pela metade, ou com termos novos para aceitar, manda
 * para `/comecar`, que mostra o passo que falta (ou só o novo aceite, para quem já tinha
 * concluído). Sem assinatura ativa, manda para `/assinar`. A conta do fundador é isenta. Com
 * `voltar`, o novo aceite dos termos devolve a pessoa à página que ela abriu.
 */
export async function exigirContaPronta(opcoes: OpcoesDaContaPronta = {}): Promise<Sessao> {
  // Antes do primeiro `await`: o layout precisa achar o caminho anotado quando for decidir.
  const volta = voltaDoPedido()
  if (opcoes.voltar) volta.voltar = opcoes.voltar
  const sessao = await exigirConta()
  const recusa = await recusaDaSessao(sessao, NIVEL_DA_PAGINA[opcoes.assinatura ?? 'ativa'])
  if (recusa) redirect(destinoDaRecusa(recusa, opcoes.voltar ?? volta.voltar))
  return sessao
}

/** Exige a conta do fundador. Para qualquer outra conta a página não existe (404). */
export async function exigirFundador(): Promise<Sessao> {
  const sessao = await exigirConta()
  if (!doFundador(sessao)) notFound()
  return sessao
}

/**
 * Como `exigirContaPronta(opcoes)`, só para o gestor da conta (RF2). Para o responsável a página
 * não existe (404).
 */
export async function exigirGestor(opcoes: OpcoesDaContaPronta = {}): Promise<Sessao> {
  const sessao = await exigirContaPronta(opcoes)
  if (sessao.papel !== 'gestor') notFound()
  return sessao
}

/**
 * Como `exigirContaPronta(opcoes)`, só para o responsável (a área dele). Para o gestor a página não
 * existe (404). Páginas que os dois abrem usam `exigirContaPronta` e `visaoDaSessao`.
 */
export async function exigirResponsavel(opcoes: OpcoesDaContaPronta = {}): Promise<Sessao> {
  const sessao = await exigirContaPronta(opcoes)
  if (sessao.papel !== 'responsavel') notFound()
  return sessao
}

type Tratador<Contexto> = (
  requisicao: Request,
  sessao: Sessao,
  contexto: Contexto,
) => Promise<Response> | Response

function respostaDaRecusa(recusa: RecusaDeAcesso): Response {
  return Response.json(
    { erro: recusa.erro, destino: recusa.destino },
    { status: recusa.status, headers: { 'Cache-Control': 'no-store' } },
  )
}

/**
 * Envolve uma rota de API num nível de acesso (`src/lib/acesso.ts`). Sem sessão responde 401; sem
 * o nível, 403 ou 402 com `{ erro, destino }`. Nunca redireciona: quem chama é a tela, por `fetch`.
 */
function comNivel<Contexto>(
  nivel: NivelDeAcesso,
  tratar: Tratador<Contexto>,
  papel?: PapelNaConta,
) {
  return async (requisicao: Request, contexto: Contexto): Promise<Response> => {
    const sessao = await sessaoAtual()
    if (!sessao) return Response.json({ erro: 'Faça login para continuar.' }, { status: 401 })
    const outraOrigem = recusaDeOutraOrigem(requisicao, sessao.ambiente.SITE_URL)
    if (outraOrigem) return outraOrigem
    if (papel && sessao.papel !== papel) {
      return Response.json(
        { erro: RECUSA_DO_PAPEL[papel] },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const recusa = await recusaDaSessao(sessao, nivel)
    if (recusa) return respostaDaRecusa(recusa)
    return observada(requisicao, () => tratar(requisicao, sessao, contexto))
  }
}

const RECUSA_DO_PAPEL: Record<PapelNaConta, string> = {
  gestor: 'Só o gestor da conta pode fazer isso.',
  responsavel: 'Esta área é do responsável.',
}

/**
 * Roda a rota e manda ao Sentry o que deu errado: exceção (que segue lançada, como antes) e
 * resposta 5xx (provedor fora, configuração faltando). Sem SENTRY_DSN não faz nada.
 */
async function observada(
  requisicao: Request,
  rodar: () => Promise<Response> | Response,
): Promise<Response> {
  let resposta: Response
  try {
    resposta = await rodar()
  } catch (erro) {
    await relatarErro(erro, { rota: new URL(requisicao.url).pathname })
    throw erro
  }
  await relatarResposta(requisicao, resposta)
  return resposta
}

/**
 * Envolve uma rota de API que exige só login (onboarding, assinatura e pagamento). Sem sessão
 * responde 401 em JSON.
 * Uso: `export const GET = comConta(async (requisicao, { contaId, ambiente }) => ...)`.
 */
export function comConta<Contexto = unknown>(tratar: Tratador<Contexto>) {
  return comNivel<Contexto>('login', tratar)
}

/** Rota que exige onboarding concluído e os termos em vigor aceitos (rotas da Conta). */
export function comContaPronta<Contexto = unknown>(tratar: Tratador<Contexto>) {
  return comNivel<Contexto>('pronta', tratar)
}

/**
 * Rota que exige assinatura paga (ou conta isenta) e os termos em vigor aceitos, sem exigir o
 * onboarding concluído. É o que garante que a conexão do número só existe para quem pagou.
 */
export function comPagante<Contexto = unknown>(tratar: Tratador<Contexto>) {
  return comNivel<Contexto>('pagante', tratar)
}

/**
 * Rota de ler e responder conversas, marcar "fechado" ou "perdido" e escrever anotações: conta
 * pronta, com assinatura ativa ou vencida há menos de 3 dias.
 */
export function comLeitura<Contexto = unknown>(tratar: Tratador<Contexto>) {
  return comNivel<Contexto>('leitura', tratar)
}

/** Rota que exige conta pronta e assinatura ativa (busca, campanhas, início, funil). */
export function comAssinante<Contexto = unknown>(tratar: Tratador<Contexto>) {
  return comNivel<Contexto>('assinante', tratar)
}

/**
 * Rota só do gestor da conta (RF2): o responsável recebe 403. O nível de acesso padrão é o de
 * `comContaPronta`; passe outro (`'assinante'`, `'leitura'`...) quando a rota exigir.
 */
export function comGestor<Contexto = unknown>(
  tratar: Tratador<Contexto>,
  nivel: NivelDeAcesso = 'pronta',
) {
  return comNivel<Contexto>(nivel, tratar, 'gestor')
}

/**
 * Rota só do responsável (a área dele): o gestor recebe 403. Rotas que os dois usam ficam nas
 * guardas comuns, com `visaoDaSessao(sessao)` nos repositórios.
 */
export function comResponsavel<Contexto = unknown>(
  tratar: Tratador<Contexto>,
  nivel: NivelDeAcesso = 'pronta',
) {
  return comNivel<Contexto>(nivel, tratar, 'responsavel')
}

/**
 * Envolve uma rota de API do painel administrativo. Quem não é o fundador recebe 404, antes de
 * qualquer outra conferência; o fundador passa pelas mesmas exigências de `comContaPronta`.
 */
export function comFundador<Contexto = unknown>(tratar: Tratador<Contexto>) {
  return async (requisicao: Request, contexto: Contexto): Promise<Response> => {
    const sessao = await sessaoAtual()
    if (!sessao) return Response.json({ erro: 'Faça login para continuar.' }, { status: 401 })
    const outraOrigem = recusaDeOutraOrigem(requisicao, sessao.ambiente.SITE_URL)
    if (outraOrigem) return outraOrigem
    if (!doFundador(sessao)) return Response.json({ erro: 'Não encontrado.' }, { status: 404 })
    const recusa = await recusaDaSessao(sessao, 'pronta')
    if (recusa) return respostaDaRecusa(recusa)
    return observada(requisicao, () => tratar(requisicao, sessao, contexto))
  }
}
