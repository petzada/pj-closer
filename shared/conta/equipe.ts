// Equipe da conta (RF2, RF3, E1.3): o gestor convida responsáveis por e-mail, reenvia o convite e vê
// quem está na equipe; o convidado aceita pelo link e informa o WhatsApp dele. A conexão da agenda é
// do E6 (aqui só se lê se ela existe). O e-mail sai na hora, melhor-esforço: o convite fica gravado
// mesmo se o e-mail não sair, e o gestor reenvia.
import type { D1Database } from '@cloudflare/workers-types'
import { idConta, type IdConta } from '../contratos/conta'
import type { EmailParaEnviar } from '../contratos/email'
import { DIA_MS, type Instante } from '../contratos/tempo'
import type { IdUsuarioDaConta, PapelNaConta } from '../contratos/usuarios-da-conta'
import { repositorioDeAgendas } from '../db/repos/agendas/agendas'
import { repositorioDeContas } from '../db/repos/contas/contas'
import {
  aceitarConviteNaConta,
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

export type RecusaDoConvite = 'email_invalido' | 'ja_na_conta' | 'nao_encontrado'

export const MENSAGEM_DO_CONVITE: Record<RecusaDoConvite, string> = {
  email_invalido: MENSAGEM_DO_EMAIL_INCOMPLETO,
  ja_na_conta: 'Esse e-mail já está na equipe.',
  nao_encontrado: 'Esse convite não está mais pendente.',
}

export type ResultadoDoConvite =
  | { ok: true; id: IdUsuarioDaConta; emailEnviado: boolean }
  | { ok: false; recusa: RecusaDoConvite; mensagem: string }

function recusar(recusa: RecusaDoConvite): ResultadoDoConvite {
  return { ok: false, recusa, mensagem: MENSAGEM_DO_CONVITE[recusa] }
}

/** Manda o e-mail do convite; `false` se não saiu (o motivo vai ao log, sem o endereço). */
async function enviarConvite(
  dependencias: DependenciasDoConvite,
  para: string,
  token: string,
): Promise<boolean> {
  const conta = await repositorioDeContas(dependencias.d1, dependencias.contaId).obter()
  try {
    await dependencias.enviarEmail(
      montarEmailDoConvite({
        para,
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
  const { token, hash } = await novoToken()
  const linha = await repositorioDeUsuariosDaConta(dependencias.d1, dependencias.contaId).convidar(
    { email, papel, conviteHash: hash },
    dependencias.agora,
  )
  if (!linha) return recusar('ja_na_conta')
  return { ok: true, id: linha.id, emailEnviado: await enviarConvite(dependencias, email, token) }
}

/** Reenvia o convite pendente (ou vencido): link novo e mais 7 dias. */
export async function reenviarConvite(
  dependencias: DependenciasDoConvite,
  id: IdUsuarioDaConta,
): Promise<ResultadoDoConvite> {
  const { token, hash } = await novoToken()
  const linha = await repositorioDeUsuariosDaConta(
    dependencias.d1,
    dependencias.contaId,
  ).renovarConvite(id, hash, dependencias.agora)
  if (!linha) return recusar('nao_encontrado')
  return {
    ok: true,
    id: linha.id,
    emailEnviado: await enviarConvite(dependencias, linha.email, token),
  }
}

/** `login_com_conta`: o login já criou uma conta própria (uma conta por login). */
export type ResultadoDoAceite = AceiteDoConvite | 'login_com_conta'

/**
 * O convidado aceita pelo link `/convite/<conta>/<token>`, já com o login feito. Roda antes de a
 * sessão criar conta própria para o login novo (`src/lib/sessao.ts`): quem chama lê o login direto
 * da biblioteca, sem `sessaoAtual()`.
 */
export async function aceitarConvite(
  dependencias: { d1: D1Database; agora: Instante },
  pedido: { contaId: string; token: string; login: string; emailDoLogin: string },
): Promise<ResultadoDoAceite> {
  if (!pedido.contaId || !pedido.token || !pedido.login) return 'invalido'
  const propria = await repositorioDeContas(dependencias.d1, idConta(pedido.login)).obter()
  if (propria && propria.contaId !== pedido.contaId) return 'login_com_conta'
  return aceitarConviteNaConta(
    dependencias.d1,
    idConta(pedido.contaId),
    {
      conviteHash: await hashDoToken(pedido.token),
      login: pedido.login,
      emailDoLogin: pedido.emailDoLogin,
      vencido: (convidadoEm) => conviteVencido(convidadoEm, dependencias.agora),
    },
    dependencias.agora,
  )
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
    return { ok: false, mensagem: 'Informe um celular com DDD, como (11) 90000-0000.' }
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
