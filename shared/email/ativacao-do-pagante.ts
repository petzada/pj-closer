// E-mails de ativação de quem pagou (entrega 4.5, 26/11/2026), em nome do fundador:
// - pagou e não conectou o número: depois de 2 h e depois de 24 h, com o passo que falta e o link
//   para `/numero`. Não há WhatsApp: ainda não existe número conectado para enviar;
// - conectou e ficou 24 h sem envio por pausa ou falta de campanha: o motivo e o link para resolver;
// - a fila do vendedor está acabando e o reabastecimento automático não resolve (#675, a qualquer
//   tempo da assinatura): `fila_acabando`, com o texto de `shared/aviso-de-fila`.
// Param quando o número conecta ou o envio começa: tudo é conferido de novo na hora do envio
// (`prepararEmailDeAtivacao`). Regras em `shared/assinatura/ativacao.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { linhaDaEmpresa } from '../../src/content/legal/empresa'
import {
  emailDeAtivacaoDaVez,
  motivoSemEnvio,
  type EmailDeAtivacao,
  type MotivoSemEnvio,
} from '../assinatura/ativacao'
import { partesDoAvisoDeFila, type DadosDoAvisoDeFila } from '../aviso-de-fila'
import type { IdConta } from '../contratos/conta'
import {
  dadosDoUltimoAvisoDeFila,
  temOutroEmailDoVendedorRecente,
} from '../db/repos/reabastecimento/reabastecimento'
import type { Instante } from '../contratos/tempo'
import type { IdVendedor } from '../contratos/vendedor'
import { situacaoDosPagantes } from '../db/repos/ativacao/ativacao'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { linhaDeDescadastro, linkDeDescadastroDosLembretes } from './descadastro'
import { primeiroNome } from './recuperacao'
import { noModelo, type TextoDoEmail } from './textos'
import type { ModeloDoTexto } from './modelo-html'

export const EMAILS_DE_ATIVACAO: readonly EmailDeAtivacao[] = [
  'sem_numero_2h',
  'sem_numero_24h',
  'sem_envio_24h',
]

export function ehEmailDeAtivacao(valor: unknown): valor is EmailDeAtivacao {
  return EMAILS_DE_ATIVACAO.some((email) => email === valor)
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

interface AtivacaoNoEmail {
  email: EmailDeAtivacao
  motivo: MotivoSemEnvio | null
  primeiroNome: string
  site: string
  linkDeDescadastro: string | null
}

function corpo(a: AtivacaoNoEmail): { assunto: string; corpo: string[]; modelo: ModeloDoTexto } {
  if (a.email !== 'sem_envio_24h') {
    const primeiro = a.email === 'sem_numero_2h'
    return {
      assunto: primeiro
        ? 'Falta 1 passo para o seu vendedor começar'
        : 'Seu vendedor ainda não começou: falta o número',
      corpo: [
        primeiro
          ? 'Vi que você assinou, e o número de WhatsApp ainda não foi conectado. É por ele que o PJ Closer fala com as empresas: sem ele, nenhuma mensagem sai.'
          : 'Já faz um dia que você assinou, e o número de WhatsApp ainda não foi conectado. Enquanto isso, o seu vendedor está parado.',
        '',
        'Leva uns 2 minutos: toque no botão abaixo, de preferência no computador, e leia o QR code com o celular, como no WhatsApp Web.',
        `${a.site}/numero`,
      ],
      modelo: { botao: { texto: 'Conectar o número', link: `${a.site}/numero` } },
    }
  }
  switch (a.motivo) {
    case 'pausado':
      return {
        assunto: 'Seus envios estão pausados',
        corpo: [
          'Os envios da sua conta estão pausados, então nenhuma empresa nova foi abordada nas últimas 24 horas.',
          '',
          'Veja o motivo da pausa e retome:',
          `${a.site}/numero`,
        ],
        modelo: {
          parou: 'Envios parados',
          botao: { texto: 'Ver o motivo e retomar', link: `${a.site}/numero` },
        },
      }
    case 'sem_campanha':
      return {
        assunto: 'Seu número está conectado, mas falta a campanha',
        corpo: [
          'O número está conectado, mas você ainda não tem uma campanha rodando. É a campanha que diz ao PJ Closer quais empresas abordar.',
          '',
          'Busque o tipo de empresa e a cidade que você quer e monte a primeira:',
          `${a.site}/buscar`,
        ],
        modelo: { botao: { texto: 'Buscar empresas', link: `${a.site}/buscar` } },
      }
    default:
      // Campanha sem empresas: desde o aviso de fila acabando (#675), não sai mais por aqui.
      return {
        assunto: 'Sua campanha ficou sem empresas na fila',
        corpo: [
          'O número está conectado, mas a sua campanha não tem mais empresas esperando a primeira mensagem. Por isso nada saiu nas últimas 24 horas.',
          '',
          'Busque mais empresas e ponha na campanha:',
          `${a.site}/buscar`,
        ],
        modelo: { botao: { texto: 'Buscar empresas', link: `${a.site}/buscar` } },
      }
  }
}

/** O e-mail do aviso de fila acabando (#675). Função pura. */
export function montarEmailDeFilaAcabando(a: {
  fila: DadosDoAvisoDeFila
  primeiroNome: string
  site: string
  linkDeDescadastro: string | null
}): TextoDoEmail {
  const partes = partesDoAvisoDeFila(a.fila)
  const link = `${a.site}${partes.acao.caminho}`
  const saudacao = a.primeiroNome ? `Oi, ${a.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()
  return noModelo(
    {
      assunto: partes.titulo,
      texto: [
        `${saudacao} Aqui é o Marcio, do PJ Closer.`,
        '',
        ...partes.paragrafos.flatMap((p) => [p, '']),
        link,
        '',
        'Se travar em algum ponto, me responda este e-mail: eu leio todos.',
        '',
        'Marcio',
        'PJ Closer',
        '--',
        'Você recebe este e-mail porque assina o PJ Closer (pjcloser.com) e a fila do seu vendedor está acabando.',
        linhaDeDescadastro(a.linkDeDescadastro),
        ...(empresa ? [empresa] : []),
      ].join('\n'),
    },
    { botao: { texto: partes.acao.texto, link }, pose: 'curiosa' },
  )
}

/** O texto do e-mail. Função pura. */
export function montarEmailDeAtivacao(a: AtivacaoNoEmail): TextoDoEmail {
  const { assunto, corpo: linhas, modelo } = corpo(a)
  const saudacao = a.primeiroNome ? `Oi, ${a.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()
  return noModelo(
    {
      assunto,
      texto: [
        `${saudacao} Aqui é o Marcio, do PJ Closer.`,
        '',
        ...linhas,
        '',
        'Se travar em algum ponto, me responda este e-mail: eu leio todos.',
        '',
        'Marcio',
        'PJ Closer',
        '--',
        'Você recebe este e-mail porque assinou o PJ Closer (pjcloser.com) e o seu vendedor ainda não começou a abordar empresas.',
        linhaDeDescadastro(a.linkDeDescadastro),
        ...(empresa ? [empresa] : []),
      ].join('\n'),
    },
    { ...modelo, pose: modelo.parou ? 'preocupada' : 'curiosa' },
  )
}

export type EmailDeAtivacaoPreparado = { descartar: string } | { texto: TextoDoEmail }

/** Confere se o e-mail de ativação ainda vale e monta com a situação de agora. */
export async function prepararEmailDeAtivacao(
  d1: D1Database,
  /** `vendedorId`: só no `fila_acabando`, o vendedor do aviso. */
  email: { contaId: IdConta; ativacao: unknown; vendedorId?: string },
  contexto: {
    siteUrl: string | null | undefined
    agora: Instante
    nome: string | null
    segredo?: string | null
  },
): Promise<EmailDeAtivacaoPreparado> {
  const { contaId } = email
  if (email.ativacao === 'fila_acabando') return prepararEmailDeFilaAcabando(d1, email, contexto)
  if (!ehEmailDeAtivacao(email.ativacao)) return { descartar: 'e-mail de ativação sem etapa' }
  const conta = await repositorioDeContas(d1, contaId).obter()
  if (!conta) return { descartar: 'a conta não existe mais' }
  if (conta.ofertasRecusadasEm !== null) {
    return { descartar: 'a pessoa pediu para não receber estes e-mails' }
  }
  const [pagante] = await situacaoDosPagantes(d1, { contaId })
  if (!pagante) return { descartar: 'a conta não é mais pagante' }
  if (emailDeAtivacaoDaVez(pagante.situacao, contexto.agora) !== email.ativacao) {
    return { descartar: 'a situação mudou: o e-mail não vale mais' }
  }
  return {
    texto: montarEmailDeAtivacao({
      email: email.ativacao,
      motivo: motivoSemEnvio(pagante.situacao, contexto.agora),
      primeiroNome: primeiroNome(contexto.nome),
      site: site(contexto.siteUrl),
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        contaId,
      ),
    }),
  }
}

/**
 * O aviso de fila acabando (#675). Monta com os dados de agora: o vendedor do último aviso
 * (`estados_de_envio_dos_vendedores.motivo_do_aviso_de_fila`), a fila dele e a campanha principal.
 * Descarta se a conta não é mais pagante, pediu para parar estes e-mails ou a fila já encheu.
 */
async function prepararEmailDeFilaAcabando(
  d1: D1Database,
  email: { contaId: IdConta; vendedorId?: string },
  contexto: {
    siteUrl: string | null | undefined
    agora: Instante
    nome: string | null
    segredo?: string | null
  },
): Promise<EmailDeAtivacaoPreparado> {
  const conta = await repositorioDeContas(d1, email.contaId).obter()
  if (!conta) return { descartar: 'a conta não existe mais' }
  if (conta.ofertasRecusadasEm !== null) {
    return { descartar: 'a pessoa pediu para não receber estes e-mails' }
  }
  const [pagante] = await situacaoDosPagantes(d1, { contaId: email.contaId })
  if (!pagante) return { descartar: 'a conta não é mais pagante' }
  if (await temOutroEmailDoVendedorRecente(d1, email.contaId, contexto.agora)) {
    return { descartar: 'já saiu outro e-mail sobre o vendedor nas últimas 24 h' }
  }
  const fila = await dadosDoUltimoAvisoDeFila(
    d1,
    email.contaId,
    contexto.agora,
    email.vendedorId as IdVendedor | undefined,
  )
  if (!fila) return { descartar: 'a fila não está mais acabando' }
  return {
    texto: montarEmailDeFilaAcabando({
      fila,
      primeiroNome: primeiroNome(contexto.nome),
      site: site(contexto.siteUrl),
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        email.contaId,
      ),
    }),
  }
}
