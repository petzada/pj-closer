// Equipe da conta (RF2, RF3, E1.3): o gestor convida responsáveis por e-mail, reenvia o convite e vê
// quem está na equipe; o convidado aceita pelo link e informa o WhatsApp dele. A conexão da agenda é
// do E6 (aqui só se lê se ela existe). O e-mail sai na hora, melhor-esforço: o convite fica gravado
// mesmo se o e-mail não sair, e o gestor reenvia.
import type { D1Database } from '@cloudflare/workers-types'
import { idConta, type IdConta } from '../contratos/conta'
import type { EmailParaEnviar } from '../contratos/email'
import { DIA_MS, type Instante } from '../contratos/tempo'
import {
  gestorPrincipalDa,
  type IdUsuarioDaConta,
  type PapelNaConta,
} from '../contratos/usuarios-da-conta'
import { AVISO_DE_QUEDA_NAO_SAIU } from '../agenda/agenda-dos-responsaveis'
import { repositorioDeAgendas } from '../db/repos/agendas/agendas'
import { TETO_DE_CONVITES_POR_DIA } from '../contratos/uso'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { repositorioDeUsoPorDia } from '../db/repos/uso-por-dia/uso-por-dia'
import {
  aceitarConviteComPapel as aceitarConviteNaContaComPapel,
  conviteNaConta,
  repositorioDeUsuariosDaConta,
  type AceiteDoConvite,
  type VisaoDosUsuarios,
} from '../db/repos/conta/usuarios'
import {
  conviteVencido,
  hashDoToken,
  lerEmailDoConvite,
  lerWhatsappDoResponsavel,
  linkDoConvite,
  MENSAGEM_DO_EMAIL_INCOMPLETO,
  MENSAGEM_DO_WHATSAPP_INVALIDO,
  novoToken,
} from './convite'
import { montarEmailDoConvite } from './email-do-convite'

export interface DependenciasDoConvite {
  d1: D1Database
  /** Sempre da sessão, nunca do pedido. */
  contaId: IdConta
  agora: Instante
  /** `SITE_URL`, para o link. */
  siteUrl: string
  /** Nome do gestor logado, no e-mail. */
  quemConvidou: string
  /** Manda o e-mail. Lança quando não sai (sem configuração, provedor fora). */
  enviarEmail(email: EmailParaEnviar): Promise<void>
}

export type RecusaDoConvite = 'email_invalido' | 'ja_na_conta' | 'nao_encontrado' | 'limite_do_dia'

export const MENSAGEM_DO_CONVITE: Record<RecusaDoConvite, string> = {
  email_invalido: MENSAGEM_DO_EMAIL_INCOMPLETO,
  ja_na_conta: 'Esse e-mail já está na equipe.',
  nao_encontrado: 'Esse convite não está mais pendente.',
  limite_do_dia: `Você chegou ao limite de ${TETO_DE_CONVITES_POR_DIA} convites por hoje, contando os reenvios. Tente de novo amanhã.`,
}

export type ResultadoDoConvite =
  | { ok: true; id: IdUsuarioDaConta; emailEnviado: boolean }
  | { ok: false; recusa: RecusaDoConvite; mensagem: string }

function recusar(recusa: RecusaDoConvite): ResultadoDoConvite {
  return { ok: false, recusa, mensagem: MENSAGEM_DO_CONVITE[recusa] }
}

/**
 * Limite de convites por dia por conta (decisão na #14): cada convite e cada reenvio gasta uma
 * unidade de `convite_da_equipe` em `uso_por_dia` ANTES de gravar, no mesmo `insert ... on
 * conflict` que respeita o teto (sem corrida). A unidade volta quando nada foi enviado: e-mail já na
 * equipe, convite que não está mais pendente, e-mail que não saiu ou erro no meio. `quem` faz o
 * trabalho e diz se a unidade foi usada.
 */
async function comLimiteDoDia(
  dependencias: DependenciasDoConvite,
  quem: () => Promise<{ resultado: ResultadoDoConvite; usou: boolean }>,
): Promise<ResultadoDoConvite> {
  const uso = repositorioDeUsoPorDia(dependencias.d1, dependencias.contaId)
  const consumo = await uso.consumir('convite_da_equipe', dependencias.agora)
  if (!consumo.permitido) return recusar('limite_do_dia')
  let usou = false
  try {
    const feito = await quem()
    usou = feito.usou
    return feito.resultado
  } finally {
    if (!usou) await uso.devolver('convite_da_equipe', dependencias.agora)
  }
}

/** Manda o e-mail do convite; `false` se não saiu (o motivo vai ao log, sem o endereço). */
async function enviarConvite(
  dependencias: DependenciasDoConvite,
  para: string,
  token: string,
  papel: PapelNaConta,
): Promise<boolean> {
  const conta = await repositorioDeContas(dependencias.d1, dependencias.contaId).obter()
  try {
    await dependencias.enviarEmail(
      montarEmailDoConvite({
        para,
        papel,
        quemConvidou: dependencias.quemConvidou || 'O gestor da sua empresa',
        empresa: conta?.razaoSocial ?? null,
        link: linkDoConvite(dependencias.siteUrl, dependencias.contaId, token),
      }),
    )
    return true
  } catch (erro) {
    console.warn('convite: e-mail não saiu', {
      evento: 'convite_email_falhou',
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 200),
    })
    return false
  }
}

/**
 * O gestor convida pelo e-mail (RF3): um responsável (o padrão) ou outro gestor (decisão do
 * fundador, E1.3). O gestor convidado não exclui a conta nem remove o gestor principal.
 */
export async function convidarResponsavel(
  dependencias: DependenciasDoConvite,
  emailDigitado: string,
  papel: PapelNaConta = 'responsavel',
): Promise<ResultadoDoConvite> {
  const email = lerEmailDoConvite(emailDigitado)
  if (!email) return recusar('email_invalido')
  return comLimiteDoDia(dependencias, async () => {
    const { token, hash } = await novoToken()
    const linha = await repositorioDeUsuariosDaConta(
      dependencias.d1,
      dependencias.contaId,
    ).convidar({ email, papel, conviteHash: hash }, dependencias.agora)
    if (!linha) return { resultado: recusar('ja_na_conta'), usou: false }
    const emailEnviado = await enviarConvite(dependencias, email, token, papel)
    return { resultado: { ok: true, id: linha.id, emailEnviado }, usou: emailEnviado }
  })
}

/** Reenvia o convite pendente (ou vencido): link novo e mais 7 dias. */
export async function reenviarConvite(
  dependencias: DependenciasDoConvite,
  id: IdUsuarioDaConta,
): Promise<ResultadoDoConvite> {
  return comLimiteDoDia(dependencias, async () => {
    const { token, hash } = await novoToken()
    const linha = await repositorioDeUsuariosDaConta(
      dependencias.d1,
      dependencias.contaId,
    ).renovarConvite(id, hash, dependencias.agora)
    if (!linha) return { resultado: recusar('nao_encontrado'), usou: false }
    const emailEnviado = await enviarConvite(dependencias, linha.email, token, linha.papel)
    return { resultado: { ok: true, id: linha.id, emailEnviado }, usou: emailEnviado }
  })
}

/**
 * Além do que o repositório decide (`AceiteDoConvite`):
 * - `login_com_conta`: o login já criou uma conta própria (uma conta por login);
 * - `email_nao_verificado`: o provedor não confirmou o e-mail do login.
 */
export type ResultadoDoAceite = AceiteDoConvite | 'login_com_conta' | 'email_nao_verificado'

/** O link aberto pelo convidado, com o login já feito (lido direto da biblioteca de login). */
export interface PedidoDoConvite {
  contaId: string
  token: string
  login: string
  emailDoLogin: string
  /** `user.emailVerified`: só e-mail confirmado pelo provedor aceita convite. */
  emailVerificado: boolean
}

/** Recusas que não dependem do convite: pedido vazio, e-mail sem confirmação, conta própria. */
async function recusaDoLogin(
  d1: D1Database,
  pedido: PedidoDoConvite,
): Promise<ResultadoDoAceite | null> {
  if (!pedido.contaId || !pedido.token || !pedido.login) return 'invalido'
  if (!pedido.emailVerificado) return 'email_nao_verificado'
  const propria = await repositorioDeContas(d1, idConta(pedido.login)).obter()
  if (propria && propria.contaId !== pedido.contaId) return 'login_com_conta'
  return null
}

async function dadosDoLink(pedido: PedidoDoConvite, agora: Instante) {
  return {
    conviteHash: await hashDoToken(pedido.token),
    login: pedido.login,
    emailDoLogin: pedido.emailDoLogin,
    vencido: (convidadoEm: Instante | null) => conviteVencido(convidadoEm, agora),
  }
}

/** O que a tela de confirmação mostra (`equipe.html`, quadro 04): quem convidou e para quê. */
export type ConferenciaDoConvite =
  | {
      situacao: 'pendente' | 'aceito'
      papel: PapelNaConta
      /** Razão social da conta, se já tem. */
      empresa: string | null
      /**
       * Nome do gestor principal. O convite não guarda quem convidou (seria coluna nova): com mais
       * de um gestor, a tela mostra o principal.
       */
      quemConvidou: string | null
    }
  | { situacao: Exclude<ResultadoDoAceite, 'aceito'> }

/**
 * Lê o convite do link sem aceitar nada (abrir o link não aceita: o aceite é o POST do botão).
 * Roda antes de a sessão criar conta própria para o login novo: quem chama lê o login direto da
 * biblioteca, sem `sessaoAtual()`.
 */
export async function conferirConvite(
  dependencias: { d1: D1Database; agora?: Instante },
  pedido: PedidoDoConvite,
): Promise<ConferenciaDoConvite> {
  const agora = dependencias.agora ?? Date.now()
  const recusa = await recusaDoLogin(dependencias.d1, pedido)
  if (recusa && recusa !== 'aceito') return { situacao: recusa }
  const contaId = idConta(pedido.contaId)
  const lido = await conviteNaConta(dependencias.d1, contaId, await dadosDoLink(pedido, agora))
  if (lido.situacao !== 'pendente' && lido.situacao !== 'aceito') return { situacao: lido.situacao }
  const [conta, principal] = await Promise.all([
    repositorioDeContas(dependencias.d1, contaId).obter(),
    repositorioDeUsuariosDaConta(dependencias.d1, contaId).obter(gestorPrincipalDa(contaId)),
  ])
  return {
    situacao: lido.situacao,
    papel: lido.situacao === 'pendente' ? lido.convite.papel : lido.usuario.papel,
    empresa: conta?.razaoSocial ?? null,
    quemConvidou: principal?.nome ?? null,
  }
}

/**
 * O convidado aceita (o botão "Aceitar convite", por POST). Grava `usuario_id`, `estado` e
 * `aceito_em` numa escrita só e devolve o papel, para a tela saber para onde seguir.
 */
export async function aceitarConviteComPapel(
  dependencias: { d1: D1Database; agora: Instante },
  pedido: PedidoDoConvite,
): Promise<{ resultado: ResultadoDoAceite; papel: PapelNaConta | null }> {
  const recusa = await recusaDoLogin(dependencias.d1, pedido)
  if (recusa) return { resultado: recusa, papel: null }
  return aceitarConviteNaContaComPapel(
    dependencias.d1,
    idConta(pedido.contaId),
    await dadosDoLink(pedido, dependencias.agora),
    dependencias.agora,
  )
}

/** Como `aceitarConviteComPapel`, só com o resultado. */
export async function aceitarConvite(
  dependencias: { d1: D1Database; agora: Instante },
  pedido: PedidoDoConvite,
): Promise<ResultadoDoAceite> {
  return (await aceitarConviteComPapel(dependencias, pedido)).resultado
}

/** O usuário logado informa o WhatsApp dele (RF3). `false`: não é celular do Brasil. */
export async function informarWhatsapp(
  dependencias: {
    d1: D1Database
    contaId: IdConta
    usuarioId: IdUsuarioDaConta
    visao: VisaoDosUsuarios
    agora: Instante
  },
  digitado: string,
): Promise<{ ok: true; whatsapp: string } | { ok: false; mensagem: string }> {
  const whatsapp = lerWhatsappDoResponsavel(digitado)
  if (!whatsapp) {
    return { ok: false, mensagem: MENSAGEM_DO_WHATSAPP_INVALIDO }
  }
  const gravado = await repositorioDeUsuariosDaConta(
    dependencias.d1,
    dependencias.contaId,
    dependencias.visao,
  ).definirWhatsapp(dependencias.usuarioId, whatsapp, dependencias.agora)
  if (!gravado) return { ok: false, mensagem: 'Não achamos seu usuário na conta. Entre de novo.' }
  return { ok: true, whatsapp }
}

/** Como cada pessoa aparece na tela Equipe (`equipe.html`, quadro 01). */
export type SituacaoNaEquipe = 'ativo' | 'convite_pendente' | 'convite_vencido'

export interface MembroDaEquipe {
  id: IdUsuarioDaConta
  papel: PapelNaConta
  nome: string | null
  email: string
  whatsapp: string | null
  situacao: SituacaoNaEquipe
  /** Do responsável ativo: tem agenda conectada (E6). `null` para o gestor e o convite. */
  agendaConectada: boolean | null
  /**
   * A agenda do responsável caiu (`expirada`) e o aviso a ele não saiu (`AVISO_DE_QUEDA_NAO_SAIU`
   * no erro da agenda, E6): a tela diz ao gestor que o responsável não foi avisado.
   */
  responsavelNaoAvisado: boolean
  /** Dias inteiros desde o envio (ou o último reenvio) do convite. `null` fora do convite. */
  diasDoConvite: number | null
}

/** A equipe, na visão do gestor: gestores primeiro, depois os responsáveis, depois os convites. */
export async function lerEquipe(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante = Date.now(),
): Promise<MembroDaEquipe[]> {
  const [usuarios, agendas] = await Promise.all([
    repositorioDeUsuariosDaConta(d1, contaId, { gestor: true }).listar(),
    repositorioDeAgendas(d1, contaId, { gestor: true }).listar(),
  ])
  const comAgenda = new Set(
    agendas.filter((agenda) => agenda.estado === 'conectada').map((a) => a.responsavelId),
  )
  const naoAvisados = new Set(
    agendas
      .filter((a) => a.estado === 'expirada' && a.erro?.includes(AVISO_DE_QUEDA_NAO_SAIU))
      .map((a) => a.responsavelId),
  )
  const ordem: Record<SituacaoNaEquipe, number> = {
    ativo: 0,
    convite_pendente: 1,
    convite_vencido: 2,
  }
  return usuarios
    .map((usuario): MembroDaEquipe => {
      const situacao: SituacaoNaEquipe =
        usuario.estado === 'ativo'
          ? 'ativo'
          : conviteVencido(usuario.convidadoEm, agora)
            ? 'convite_vencido'
            : 'convite_pendente'
      return {
        id: usuario.id,
        papel: usuario.papel,
        nome: usuario.nome,
        email: usuario.email,
        whatsapp: usuario.whatsapp,
        situacao,
        agendaConectada:
          situacao === 'ativo' && usuario.papel === 'responsavel'
            ? comAgenda.has(usuario.id)
            : null,
        responsavelNaoAvisado:
          situacao === 'ativo' && usuario.papel === 'responsavel' && naoAvisados.has(usuario.id),
        diasDoConvite:
          situacao !== 'ativo' && usuario.convidadoEm !== null
            ? Math.max(0, Math.floor((agora - usuario.convidadoEm) / DIA_MS))
            : null,
      }
    })
    .sort(
      (a, b) =>
        ordem[a.situacao] - ordem[b.situacao] ||
        (a.papel === b.papel ? 0 : a.papel === 'gestor' ? -1 : 1),
    )
}
