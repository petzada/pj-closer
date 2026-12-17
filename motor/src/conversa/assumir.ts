// Assumir a conversa com um toque (RF70, E5.4). O gestor ou o responsável responde "assumo" ao aviso
// de passagem ou à ficha no WhatsApp, ou toca em "Assumir conversa" na plataforma: o agente para
// naquela conversa até ela ser devolvida.
//
// - `assumirConversa` (o "assumo"): cala o agente na conversa (`falando = 'usuario'`, sem a pausa
//   de 24 horas) e chama `aoAssumir`. Aguenta repetição.
// - `aoAssumir` (`conversa.assumida`) e `aoDevolver` (`conversa.devolvida`, reserva: a devolução
//   de hoje é `passagem.devolvida`): só acertam a passagem e a aprovação (e a resposta pendente, na
//   devolução). Quem fala na conversa é decidido por quem publica; assim, uma reentrega atrasada não
//   desfaz a decisão mais nova.
// - `tratarPedidoDeAssumir`: o "assumo" pelo WhatsApp (`motor/src/avisos/processar.ts` chama antes
//   dos filtros de contato). Vale do gestor (os mesmos WhatsApps dos avisos de aprovação, mais a
//   conversa "Você" do número do agente) e do responsável ativo, este só nas conversas dele (RF2).
//   Sem código, vale a única conversa esperando a pessoa; com mais de uma, a resposta lista os
//   códigos.
import type { D1Database } from '@cloudflare/workers-types'
import {
  agenteAindaFalaNela,
  lerPedidoDeAssumir,
  textoDaRespostaDoAssumir,
  type RespostaDoAssumir,
} from '../../../shared/agente/assumir'
import {
  codigoCurtoDaConversa,
  linkDaConversa,
} from '../../../shared/aviso-de-interessado/aviso-de-interessado'
import type { IdConta } from '../../../shared/contratos/conta'
import type { OrigemDoAssumir } from '../../../shared/contratos/conversa'
import type { IdUsuarioDaConta } from '../../../shared/contratos/usuarios-da-conta'
import { repositorioDeAprovacao } from '../../../shared/db/repos/aprovacao/aprovacao'
import { repositorioDeUsuariosDaConta } from '../../../shared/db/repos/conta/usuarios'
import type { Conexao } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeConversas, type Conversa } from '../../../shared/db/repos/conversas/conversas'
import { nomeDaEmpresa, repositorioDePassagens } from '../../../shared/db/repos/passagens/passagens'
import { ehOMesmoCelular } from '../../../shared/numero-pessoal'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import type { EventoDoTipo } from '../../../shared/contratos/eventos'
import type { DependenciasDosAvisos } from '../avisos/dependencias'
import { responderAposDevolucao } from '../avisos/responder'
import type { ContextoDoMotor } from '../modulo'
import { destinosDoGestor, type DependenciasDaAprovacao } from './aprovacao'

export type ResultadoDoAssumir =
  /** O agente parou agora. */
  | 'assumida'
  /** Já estava com a pessoa (ou o agente nunca fala nela): nada mudou. */
  | 'ja_com_voces'
  | 'encerrada'
  | 'inexistente'

/**
 * O "assumo" pelo WhatsApp: cala o agente na conversa (`falando = 'usuario'`, sem a pausa de 24
 * horas) e acerta a passagem e a aprovação (`aoAssumir`). Aguenta repetição.
 */
export async function assumirConversa(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
  agora: number,
): Promise<{ resultado: ResultadoDoAssumir; conversa: Conversa | null }> {
  const conversas = repositorioDeConversas(d1, contaId)
  const conversa = await conversas.obter(conversaId)
  if (!conversa) return { resultado: 'inexistente', conversa: null }
  if (conversa.encerradaEm !== null) return { resultado: 'encerrada', conversa }
  const calou = agenteAindaFalaNela(conversa)
  if (calou) await conversas.assumir(conversaId, agora)
  await aoAssumir(d1, contaId, conversaId, agora)
  return { resultado: calou ? 'assumida' : 'ja_com_voces', conversa }
}

/**
 * `conversa.assumida`: quem publicou já calou o agente (a rota do painel ou o "assumo"). Aqui só a
 * passagem aberta vira assumida e a resposta esperando aprovação (RF29) não sai mais. Não mexe em
 * quem fala: uma reentrega atrasada, depois da devolução, não cala o agente de novo (com o agente
 * falando, não faz nada). Também não age com a conversa esperando a pessoa (`precisaDoUsuario`):
 * quem assumiu zerou esse sinal, então ele ligado é uma passagem nova, aberta depois do toque, que o
 * evento antigo não pode dar como assumida.
 */
export async function aoAssumir(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
  agora: number,
): Promise<void> {
  const conversa = await repositorioDeConversas(d1, contaId).obter(conversaId)
  if (!conversa || conversa.falando !== 'usuario' || conversa.precisaDoUsuario) return
  await repositorioDePassagens(d1, contaId).assumir(conversaId, agora)
  const aprovacoes = repositorioDeAprovacao(d1, contaId)
  const pendente = await aprovacoes.pendenteDaConversa(conversaId)
  if (pendente) await aprovacoes.expirar(pendente.id, agora)
}

/**
 * Reserva: hoje ninguém publica `conversa.devolvida`. O botão "Devolver" segue publicando
 * `passagem.devolvida` (o módulo de passagem acerta a passagem e responde o lead), e os dois eventos
 * nunca saem juntos. Fica pronto para quem quiser devolver pelo evento do E5.
 *
 * `conversa.devolvida`: quem publicou já pôs o agente de volta. Aqui a passagem com a pessoa vira
 * devolvida e o agente responde a mensagem do lead que ficou sem resposta
 * (`responderAposDevolucao`). Reentrega atrasada, com a conversa assumida de novo, não faz nada.
 */
export async function aoDevolver(
  evento: EventoDoTipo<'conversa.devolvida'>,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<void> {
  const d1 = contexto.ambiente.DB
  const conversa = await repositorioDeConversas(d1, evento.contaId).obter(evento.conversaId)
  if (!conversa || conversa.falando !== 'bot') return
  await repositorioDePassagens(d1, evento.contaId).devolver(evento.conversaId, contexto.agora)
  await responderAposDevolucao(evento, contexto, deps)
}

/** Quem pediu para assumir: o gestor (vê todas) ou um responsável (só as dele). */
type QuemAssume =
  | { papel: 'gestor'; telefone: string; usuarioId: IdUsuarioDaConta | null }
  | { papel: 'responsavel'; telefone: string; usuarioId: IdUsuarioDaConta }

async function quemAssume(
  d1: D1Database,
  conexao: Conexao,
  remetente: string,
): Promise<QuemAssume | null> {
  const { contaId } = conexao
  const destinos = await destinosDoGestor(d1, contaId, conexao)
  const gestor =
    destinos.find((d) => ehOMesmoCelular(d.telefone, remetente)) ??
    (conexao.numero && ehOMesmoCelular(remetente, conexao.numero)
      ? { telefone: paraEnvio(conexao.numero), usuarioId: null }
      : null)
  if (gestor) return { papel: 'gestor', ...gestor }
  const usuarios = await repositorioDeUsuariosDaConta(d1, contaId).listar()
  const responsavel = usuarios.find(
    (u) =>
      u.papel === 'responsavel' &&
      u.estado === 'ativo' &&
      !!u.whatsapp?.trim() &&
      ehOMesmoCelular(u.whatsapp.trim(), remetente),
  )
  return responsavel
    ? {
        papel: 'responsavel',
        telefone: paraEnvio(responsavel.whatsapp!.trim()),
        usuarioId: responsavel.id,
      }
    : null
}

const podeVer = (quem: QuemAssume, conversa: Pick<Conversa, 'responsavelId'>) =>
  quem.papel === 'gestor' || conversa.responsavelId === quem.usuarioId

/** A conversa do pedido, ou a resposta de quando não dá para saber qual é. */
async function conversaDoPedido(
  d1: D1Database,
  contaId: IdConta,
  quem: QuemAssume,
  codigo: string | null,
  agora: number,
): Promise<{ conversaId: string; origem: OrigemDoAssumir } | RespostaDoAssumir> {
  const conversas = repositorioDeConversas(d1, contaId)
  const passagens = repositorioDePassagens(d1, contaId)
  if (codigo) {
    const id = await conversas.porCodigoCurto(codigo)
    const conversa = id ? await conversas.obter(id) : null
    if (!conversa || !podeVer(quem, conversa)) return { tipo: 'nao_achada' }
    // Com passagem aberta, o pedido responde ao aviso; sem ela, à ficha do desfecho.
    const aberta = (await passagens.daConversa(conversa.id))?.estado === 'aberta'
    return { conversaId: conversa.id, origem: aberta ? 'aviso' : 'ficha' }
  }
  // O responsável só vê as dele: o filtro vem antes do limite da lista.
  const esperando = await passagens.listarPendentes(
    agora,
    50,
    quem.papel === 'responsavel' ? quem.usuarioId : undefined,
  )
  if (!esperando.length) return { tipo: 'nenhuma_esperando' }
  if (esperando.length > 1)
    return {
      tipo: 'varias',
      conversas: esperando.map((p) => ({
        empresa: p.empresa,
        codigo: codigoCurtoDaConversa(p.conversaId),
      })),
    }
  return { conversaId: esperando[0].conversaId, origem: 'aviso' }
}

/**
 * O "assumo" do gestor ou do responsável pelo WhatsApp. `true`: era o pedido e foi tratado (a
 * resposta foi a quem pediu); `false`: não é pedido de assumir, segue o caminho de sempre.
 */
export async function tratarPedidoDeAssumir(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAprovacao,
  conexao: Conexao,
  remetente: string,
  texto: string | null,
): Promise<boolean> {
  if (!texto) return false
  const pedido = lerPedidoDeAssumir(texto)
  if (!pedido) return false
  const d1 = contexto.ambiente.DB
  const { contaId } = conexao
  const quem = await quemAssume(d1, conexao, remetente)
  if (!quem) return false

  const alvo = await conversaDoPedido(d1, contaId, quem, pedido.codigo, contexto.agora)
  let resposta: RespostaDoAssumir
  if ('tipo' in alvo) resposta = alvo
  else {
    const { resultado, conversa } = await assumirConversa(
      d1,
      contaId,
      alvo.conversaId,
      contexto.agora,
    )
    const lead = conversa?.leadId
      ? ((await repositorioDePassagens(d1, contaId).conversaELead(conversa.id))?.lead ?? null)
      : null
    const empresa = nomeDaEmpresa(conversa, lead)
    const link = linkDaConversa(contexto.ambiente.SITE_URL, alvo.conversaId)
    resposta =
      resultado === 'assumida'
        ? { tipo: 'assumida', empresa, link }
        : resultado === 'encerrada'
          ? { tipo: 'encerrada', empresa }
          : resultado === 'inexistente'
            ? { tipo: 'nao_achada' }
            : { tipo: 'ja_com_voces', empresa, link }
    // Os outros módulos ficam sabendo. O WhatsApp pessoal da conta não é de um usuário: sem
    // `usuarioId`, o evento não sai (o trabalho já está feito aqui).
    if (resultado === 'assumida' && quem.usuarioId) {
      try {
        await contexto.ambiente.FILA_AVISOS.send({
          tipo: 'conversa.assumida',
          contaId,
          conversaId: alvo.conversaId,
          usuarioId: quem.usuarioId,
          origem: alvo.origem,
        })
      } catch (erro) {
        console.error('assumir: evento conversa.assumida não saiu', {
          contaId,
          erro: erro instanceof Error ? erro.message : String(erro),
        })
      }
    }
  }

  try {
    await deps.provedor(contexto.ambiente).enviarTexto(conexao.instancia, {
      para: { telefone: quem.telefone },
      texto: textoDaRespostaDoAssumir(resposta),
    })
  } catch (erro) {
    // A conversa já foi assumida: a confirmação que não saiu não volta a fila.
    console.error('assumir: resposta a quem pediu não saiu', {
      contaId,
      erro: erro instanceof Error ? erro.message : String(erro),
    })
  }
  return true
}
