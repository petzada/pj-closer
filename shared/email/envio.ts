// Envio dos e-mails da fila (módulo `email` do motor, a cada minuto).
//
// Para cada e-mail pronto: reserva (ninguém mais pega), confere se o aviso ainda vale (o cliente
// pode ter pago, o número pode ter voltado, a passagem pode ter sido assumida), monta o texto e
// manda pela MillionSend com a chave de idempotência = id do e-mail. Falha passageira volta para a
// fila com espera crescente; recusa do provedor ou falta de configuração encerram o e-mail como
// `falhou`; destinatário na lista de supressão da MillionSend descarta o e-mail sem erro no
// resumo. Nada aqui lança por causa de um e-mail: o resumo devolve os erros para o motor
// registrar.
import type { D1Database } from '@cloudflare/workers-types'
import type { DadosDoEmail, ProvedorDeEmail, TipoDeEmail } from '../contratos/email'
import {
  ErroDoEmail,
  ehEmailDeOferta,
  ehEmailDescontinuado,
  ehEmailSuprimivel,
} from '../contratos/email'
import { MINUTO_MS, type Instante } from '../contratos/tempo'
import { avancarAdicional } from '../assinatura/adicional'
import { repositorioDeAdicionais } from '../db/repos/adicionais/adicionais'
import { repositorioDeAssinaturas } from '../db/repos/assinaturas/assinaturas'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { emailsParaEnviar, repositorioDeEmails, type Email } from '../db/repos/emails/emails'
import { repositorioDePassagens } from '../db/repos/passagens/passagens'
import { prepararEmailDeRecuperacao, REMETENTE_DAS_OFERTAS } from './recuperacao'
import { prepararLembreteDeOnboarding } from './onboarding'
import { prepararEmailDeProgresso } from './progresso'
import { prepararEmailDeAtivacao } from './ativacao-do-pagante'
import { prepararEmailDoCheckout } from './checkout'
import { prepararEmailDaNovidade } from './novidade-da-receita'
import { prepararEmailDoVendedorParado, prepararResumoSemanal } from './vendedor/preparar'
import { DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR, motivoDaSupressao } from './supressao'
import { montarEmail, RESPONDER_PARA, type TextoDoEmail } from './textos'
import { vendedorPrincipalDa } from '../contratos/vendedor'

/** Tentativas antes de desistir de um e-mail com falha passageira. */
export const TENTATIVAS_DO_EMAIL = 5

/** Espera antes da nova tentativa: 5 min, 15 min, 1 h, 3 h. */
export function esperaDaNovaTentativa(tentativas: number): number {
  const passos = [5, 15, 60, 180]
  return passos[Math.min(passos.length - 1, Math.max(0, tentativas - 1))] * MINUTO_MS
}

export interface ResumoDoEnvio {
  enviados: number
  descartados: number
  devolvidos: number
  falharam: number
  erros: string[]
  /** Mensagem da falta de configuração do provedor (chave ou remetente), se houve e-mail a enviar. */
  semConfiguracao: string | null
}

export interface DependenciasDoEnvio {
  d1: D1Database
  /** Criado só se houver o que enviar. Lança `ErroDoEmail` (`sem_configuracao`) sem a chave. */
  provedor: () => ProvedorDeEmail
  siteUrl: string | null | undefined
  agora: Instante
  /**
   * Segredo do link de descadastro dos lembretes (`shared/email/descadastro.ts`): o
   * `EMAIL_WEBHOOK_SECRET`. Sem ele, o rodapé pede para responder o e-mail.
   */
  segredoDoDescadastro?: string | null
}

/**
 * O aviso ainda vale? Devolve o motivo para descartar, ou `null` para enviar. Conferido na hora do
 * envio, porque entre o fato e o e-mail o cliente pode ter resolvido.
 */
export async function motivoParaDescartar(
  d1: D1Database,
  email: Pick<Email, 'contaId' | 'tipo' | 'dados' | 'criadoEm'>,
  agora: Instante,
): Promise<string | null> {
  const tipo: TipoDeEmail = email.tipo
  const dados: DadosDoEmail = email.dados ?? {}
  if (ehEmailDescontinuado(tipo)) return `e-mail descontinuado (${tipo})`
  if (tipo === 'cobranca_falhou' || tipo === 'assinatura_vencida') {
    const { situacao } = await repositorioDeAssinaturas(d1, email.contaId).resumo(agora)
    if (tipo === 'cobranca_falhou' && situacao !== 'em_tentativa') {
      return `a assinatura não está mais em nova tentativa (${situacao})`
    }
    if (tipo === 'assinatura_vencida' && situacao !== 'vencida_leitura') {
      return `a assinatura não está mais vencida em leitura (${situacao})`
    }
    return null
  }
  if (tipo === 'adicional_cobranca_falhou' || tipo === 'adicional_vencido') {
    if (!dados.adicionalId) return 'vendedor adicional sem identificador'
    const adicional = await repositorioDeAdicionais(d1, email.contaId).obter(dados.adicionalId)
    if (!adicional) return 'o vendedor adicional não existe mais'
    const atual = avancarAdicional(adicional, agora).adicional
    if (tipo === 'adicional_cobranca_falhou' && atual.estado !== 'em_tentativa') {
      return `o vendedor adicional não está mais em nova tentativa (${atual.estado})`
    }
    if (tipo === 'adicional_vencido' && atual.estado !== 'vencido') {
      return `o vendedor adicional não está mais vencido (${atual.estado})`
    }
    return null
  }
  if (tipo === 'renovacao_anual') {
    if (!dados.renovacaoEm || !dados.valorCentavos)
      return 'aviso de renovação sem a data ou o valor'
    if (dados.renovacaoEm <= agora) return 'a data da renovação já passou'
    const a = await repositorioDeAssinaturas(d1, email.contaId).obter()
    if (!a || a.id !== dados.assinaturaId) return 'a assinatura não é mais a mesma'
    if (a.ciclo !== 'anual') return 'a assinatura não é mais anual'
    if (a.estado !== 'ativa' || a.meio !== 'cartao')
      return `a assinatura não está ativa no cartão (${a.estado})`
    if (a.canceladaEm !== null) return 'a renovação foi cancelada'
    if (a.proximaCobrancaEm !== dados.renovacaoEm) return 'a data da renovação mudou'
    return null
  }
  if (tipo === 'acesso_encerrado') {
    const { permissoes } = await repositorioDeAssinaturas(d1, email.contaId).resumo(agora)
    return permissoes.manterConexao ? 'a pessoa voltou a assinar' : null
  }
  if (tipo === 'numero_caiu' || tipo === 'numero_banido') {
    const ativa = await repositorioDeConexoes(
      d1,
      email.contaId,
      vendedorPrincipalDa(email.contaId),
    ).obterAtiva()
    if (!ativa || ativa.id !== dados.conexaoId) return 'a conexão foi trocada ou removida'
    if (tipo === 'numero_caiu') {
      if (ativa.estado === 'conectada') return 'o número voltou'
      if (ativa.estado === 'banida') return 'o número foi banido (há um aviso próprio)'
    }
    return null
  }
  if (tipo === 'passagem') {
    if (!dados.passagemId) return 'passagem sem identificador'
    const passagem = await repositorioDePassagens(d1, email.contaId).obter(dados.passagemId)
    if (passagem?.estado !== 'aberta') return 'a passagem já foi assumida ou encerrada'
    return null
  }
  if (tipo === 'protecao_do_numero')
    return dados.protecao ? null : 'aviso de proteção sem a mudança'
  return null
}

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/** Envia os e-mails prontos. Nunca lança; os erros voltam no resumo. */
export async function enviarEmailsPendentes(deps: DependenciasDoEnvio): Promise<ResumoDoEnvio> {
  const { d1, agora } = deps
  const resumo: ResumoDoEnvio = {
    enviados: 0,
    descartados: 0,
    devolvidos: 0,
    falharam: 0,
    erros: [],
    semConfiguracao: null,
  }

  let prontos: Email[]
  try {
    prontos = await emailsParaEnviar(d1, agora)
  } catch (erro) {
    resumo.erros.push(`fila: ${texto(erro)}`)
    return resumo
  }
  if (prontos.length === 0) return resumo

  let provedor: ProvedorDeEmail | null = null
  let erroDoProvedor: ErroDoEmail | null = null
  try {
    provedor = deps.provedor()
  } catch (erro) {
    erroDoProvedor =
      erro instanceof ErroDoEmail ? erro : new ErroDoEmail('sem_configuracao', texto(erro))
    if (erroDoProvedor.codigo === 'sem_configuracao')
      resumo.semConfiguracao = erroDoProvedor.message
  }

  for (const pronto of prontos) {
    const repo = repositorioDeEmails(d1, pronto.contaId)
    try {
      const email = await repo.reservar(pronto.id, agora)
      if (!email) continue

      // Destinatário com devolução repetida (#165): marketing e lembretes não saem mais.
      if (ehEmailSuprimivel(email.tipo)) {
        const suprimido = motivoDaSupressao(
          await repo.ultimasEntregas(DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR),
          agora,
          await repo.reclamou(),
        )
        if (suprimido) {
          await repo.marcarDescartado(email.id, `destinatário suprimido: ${suprimido}`, agora)
          resumo.descartados += 1
          console.log('e-mail suprimido', {
            evento: 'email_suprimido',
            contaId: email.contaId,
            tipo: email.tipo,
            id: email.id,
            motivo: suprimido,
          })
          continue
        }
      }

      // E-mail de oferta, lembrete de onboarding ou progresso da primeira semana:
      // confere se ainda vale e monta com os dados de agora, de uma vez. Saem em nome do fundador.
      const deOferta = ehEmailDeOferta(email.tipo)
      const doFundador =
        deOferta ||
        email.tipo === 'onboarding_lembrete' ||
        email.tipo === 'progresso_da_ativacao' ||
        email.tipo === 'ativacao_do_pagante' ||
        email.tipo === 'recuperacao_do_checkout' ||
        email.tipo === 'novidade_da_receita' ||
        email.tipo === 'vendedor_parado'
      const oferta = deOferta
        ? await prepararEmailDeRecuperacao(
            d1,
            {
              contaId: email.contaId,
              numero: email.dados?.ofertaNumero,
              lembrete: email.tipo === 'recuperacao_lembrete',
            },
            { siteUrl: deps.siteUrl, agora, nome: await repo.nomeDoUsuario() },
          )
        : email.tipo === 'onboarding_lembrete'
          ? await prepararLembreteDeOnboarding(
              d1,
              { contaId: email.contaId, numero: email.dados?.lembreteNumero },
              {
                siteUrl: deps.siteUrl,
                nome: await repo.nomeDoUsuario(),
                segredo: deps.segredoDoDescadastro,
              },
            )
          : email.tipo === 'progresso_da_ativacao'
            ? await prepararEmailDeProgresso(
                d1,
                { contaId: email.contaId, numero: email.dados?.progressoNumero },
                {
                  siteUrl: deps.siteUrl,
                  agora,
                  nome: await repo.nomeDoUsuario(),
                  segredo: deps.segredoDoDescadastro,
                },
              )
            : email.tipo === 'ativacao_do_pagante'
              ? await prepararEmailDeAtivacao(
                  d1,
                  {
                    contaId: email.contaId,
                    ativacao: email.dados?.ativacao,
                    vendedorId: email.dados?.vendedorId,
                  },
                  {
                    siteUrl: deps.siteUrl,
                    agora,
                    nome: await repo.nomeDoUsuario(),
                    segredo: deps.segredoDoDescadastro,
                  },
                )
              : email.tipo === 'recuperacao_do_checkout'
                ? await prepararEmailDoCheckout(
                    d1,
                    { contaId: email.contaId },
                    {
                      siteUrl: deps.siteUrl,
                      agora,
                      nome: await repo.nomeDoUsuario(),
                      segredo: deps.segredoDoDescadastro,
                    },
                  )
                : email.tipo === 'novidade_da_receita'
                  ? await prepararEmailDaNovidade(
                      d1,
                      { contaId: email.contaId, dados: email.dados },
                      {
                        siteUrl: deps.siteUrl,
                        agora,
                        nome: await repo.nomeDoUsuario(),
                        segredo: deps.segredoDoDescadastro,
                      },
                    )
                  : email.tipo === 'vendedor_parado' || email.tipo === 'resumo_semanal'
                    ? await (
                        email.tipo === 'vendedor_parado'
                          ? prepararEmailDoVendedorParado
                          : prepararResumoSemanal
                      )(
                        d1,
                        { contaId: email.contaId, chave: email.chave },
                        {
                          siteUrl: deps.siteUrl,
                          agora,
                          nome: await repo.nomeDoUsuario(),
                          segredo: deps.segredoDoDescadastro,
                        },
                      )
                    : null
      const descartar =
        oferta && 'descartar' in oferta
          ? oferta.descartar
          : await motivoParaDescartar(d1, email, agora)
      if (descartar) {
        await repo.marcarDescartado(email.id, descartar, agora)
        resumo.descartados += 1
        continue
      }

      const tentativas = email.tentativas + 1
      const para = await repo.enderecoDoUsuario()
      if (!para) {
        await repo.marcarFalhou(email.id, tentativas, 'conta sem e-mail no login', agora)
        resumo.falharam += 1
        continue
      }
      if (!provedor) {
        const motivo = erroDoProvedor?.message ?? 'provedor de e-mail indisponível'
        await repo.marcarFalhou(email.id, tentativas, motivo, agora)
        resumo.falharam += 1
        resumo.erros.push(motivo)
        continue
      }

      const {
        assunto,
        texto: corpo,
        html,
      }: TextoDoEmail = oferta && 'texto' in oferta
        ? oferta.texto
        : montarEmail(email.tipo, email.dados, { siteUrl: deps.siteUrl, agora })
      try {
        const { idNoProvedor } = await provedor.enviar({
          para,
          assunto,
          texto: corpo,
          ...(html ? { html } : {}),
          responderPara: RESPONDER_PARA,
          ...(doFundador ? { nomeDoRemetente: REMETENTE_DAS_OFERTAS } : {}),
          chaveDeIdempotencia: `pj-closer-email-${email.id}`,
        })
        await repo.marcarEnviado(email.id, idNoProvedor, agora)
        resumo.enviados += 1
        console.log('e-mail enviado', {
          evento: 'email_enviado',
          contaId: email.contaId,
          tipo: email.tipo,
          id: email.id,
        })
      } catch (erro) {
        const mensagem = texto(erro)
        // Destinatário na lista de supressão da MillionSend: nada saiu e nunca vai sair. Descarta
        // sem virar erro da rotina (eram um aviso no Sentry por e-mail da Black Friday, #257).
        if (erro instanceof ErroDoEmail && erro.codigo === 'suprimido') {
          await repo.marcarDescartado(
            email.id,
            `destinatário suprimido na MillionSend: ${mensagem}`,
            agora,
          )
          resumo.descartados += 1
          console.log('e-mail suprimido', {
            evento: 'email_suprimido',
            contaId: email.contaId,
            tipo: email.tipo,
            id: email.id,
            motivo: 'suprimido na MillionSend',
          })
          continue
        }
        const passageira = erro instanceof ErroDoEmail ? erro.tentarDeNovo : true
        if (passageira && tentativas < TENTATIVAS_DO_EMAIL) {
          await repo.devolver(
            email.id,
            tentativas,
            mensagem,
            agora + esperaDaNovaTentativa(tentativas),
            agora,
          )
          resumo.devolvidos += 1
        } else {
          await repo.marcarFalhou(email.id, tentativas, mensagem, agora)
          resumo.falharam += 1
        }
        resumo.erros.push(`${email.tipo} ${email.id}: ${mensagem}`)
        console.error('e-mail não saiu', {
          evento: 'email_falhou',
          contaId: email.contaId,
          tipo: email.tipo,
          id: email.id,
          tentativas,
          erro: mensagem,
        })
      }
    } catch (erro) {
      resumo.erros.push(`${pronto.tipo} ${pronto.id}: ${texto(erro)}`)
    }
  }
  // A falta de configuração aparece uma vez só no resumo, não uma por e-mail.
  resumo.erros = [...new Set(resumo.erros)]
  return resumo
}
