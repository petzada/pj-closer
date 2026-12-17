// E-mails de progresso da primeira semana (decisão do fundador, 25/11/2026): até 2, no dia 3 e no
// dia 6 contados do primeiro pagamento, para quem não entra no PJ Closer há 48 h. Saem em nome do
// fundador, em primeira pessoa, com os números reais da conta (abordadas, responderam,
// interessados) e o próximo passo. Sem oferta e sem promessa de resultado. Regras em
// `shared/assinatura/ativacao.ts`; textos para o fundador ler em `docs/telas/ativacao/emails.md`.
//
// Tudo é conferido na hora do envio (`prepararEmailDeProgresso`): entre o e-mail entrar na fila e
// sair, a pessoa pode ter entrado no PJ Closer, pedido o reembolso ou cancelado.
import type { D1Database } from '@cloudflare/workers-types'
import { linhaDaEmpresa } from '../../src/content/legal/empresa'
import {
  DIAS_DOS_EMAILS_DE_PROGRESSO,
  emailDeProgressoDaVez,
  semAcessoPara,
} from '../assinatura/ativacao'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { repositorioDeConversas } from '../db/repos/conversas/conversas'
import { progressoLigado, repositorioDeProgresso } from '../db/repos/progresso/progresso'
import { DIAS_ATE_A_RETOMADA } from '../regras/retomadas'
import { linhaDeDescadastro, linkDeDescadastroDosLembretes } from './descadastro'
import { primeiroNome } from './recuperacao'
import { noModelo, type TextoDoEmail } from './textos'
import type { ModeloDoTexto } from './modelo-html'
import { vendedorPrincipalDa } from '../contratos/vendedor'

/** Onde a conta está na primeira semana, do que falta fazer ao que já aconteceu. */
export type MomentoDoProgresso =
  /** Pagou e não terminou o onboarding (o número ainda não foi conectado). */
  | 'sem_numero'
  /** Onboarding concluído, mas o número não está conectado agora (caiu ou foi banido). */
  | 'numero_caiu'
  /** Número conectado e nenhuma empresa abordada ainda. */
  | 'sem_abordagem'
  /** Já abordou, e nenhuma empresa respondeu ainda. */
  | 'sem_resposta'
  /** Ao menos uma empresa respondeu. */
  | 'com_resposta'

export interface ProgressoNoEmail {
  /** 1 (dia 3) ou 2 (dia 6). */
  numero: number
  momento: MomentoDoProgresso
  abordadas: number
  responderam: number
  interessados: number
  /** Primeiro nome do login; vazio se não der para usar. */
  primeiroNome: string
  /** Endereço do site, sem barra no fim. */
  site: string
  /** Link assinado de descadastro; `null` sem o segredo (o rodapé pede para responder). */
  linkDeDescadastro: string | null
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

function empresas(n: number): string {
  return n === 1 ? '1 empresa' : `${n} empresas`
}

/** Como a rampa faz as primeiras respostas demorarem. Explica, sem prometer prazo. */
export const COMO_A_RAMPA_FUNCIONA = [
  `Isso é normal no começo. Para proteger o seu número, o PJ Closer começa devagar de propósito: até 30 mensagens por dia no começo, com mais tempo entre uma mensagem e outra nos primeiros dias. O limite sobe até 40 enquanto o número segue saudável.`,
  '',
  `E muita empresa só responde depois da retomada, a mensagem que o PJ Closer manda ${DIAS_ATE_A_RETOMADA[0]} dias depois da primeira, para quem não respondeu. Por isso as primeiras respostas costumam aparecer só depois de algumas dezenas de empresas abordadas. Não dá para dizer o dia exato: depende do tipo de empresa, da cidade e de quantas empresas estão na campanha.`,
]

function corpoDoMomento(p: ProgressoNoEmail): {
  assunto: string
  corpo: string[]
  modelo: ModeloDoTexto
} {
  switch (p.momento) {
    case 'sem_numero':
      return {
        assunto: 'Falta conectar o número para o seu vendedor começar',
        corpo: [
          'O seu vendedor ainda não começou: falta conectar o número de WhatsApp que ele vai usar para conversar com as empresas. Leva uns 2 minutos, lendo um QR code pelo celular.',
          '',
          'Conecte e continue de onde parou:',
          `${p.site}/comecar`,
        ],
        modelo: { botao: { texto: 'Conectar o número', link: `${p.site}/comecar` } },
      }
    case 'numero_caiu':
      return {
        assunto: 'O número do seu vendedor não está conectado',
        corpo: [
          `O número que o PJ Closer usa para conversar com as empresas não está conectado agora. Até agora o seu vendedor abordou ${empresas(p.abordadas)}, mas enquanto o número estiver fora ele não manda mensagens nem responde ninguém.`,
          '',
          'Veja o que aconteceu e reconecte por aqui:',
          `${p.site}/numero`,
        ],
        modelo: {
          parou: 'Envios parados',
          botao: { texto: 'Conectar de novo', link: `${p.site}/numero` },
        },
      }
    case 'sem_abordagem':
      return {
        assunto: 'O seu vendedor ainda não abordou nenhuma empresa',
        corpo: [
          'O seu número está conectado, mas o vendedor ainda não abordou nenhuma empresa. Para ele começar, precisa de empresas numa campanha: é só buscar o tipo de empresa e a cidade, escolher as empresas e iniciar.',
          '',
          'Se você já fez isso há pouco, fique tranquilo: no começo ele espera um pouco antes da primeira mensagem, de propósito, para proteger o número.',
          '',
          'Busque empresas e monte a campanha:',
          `${p.site}/buscar`,
        ],
        modelo: { botao: { texto: 'Buscar empresas', link: `${p.site}/buscar` } },
      }
    case 'sem_resposta':
      return {
        assunto: `O seu vendedor já abordou ${empresas(p.abordadas)}`,
        corpo: [
          `Até agora o seu vendedor abordou ${empresas(p.abordadas)}. Nenhuma respondeu ainda.`,
          '',
          ...COMO_A_RAMPA_FUNCIONA,
          '',
          'Quando alguém responder, o PJ Closer continua a conversa e te chama quando a empresa demonstrar interesse. Dá para acompanhar tudo aqui:',
          `${p.site}/conversas`,
        ],
        modelo: { botao: { texto: 'Ver as conversas', link: `${p.site}/conversas` } },
      }
    case 'com_resposta': {
      const interesse =
        p.interessados === 0
          ? 'Nenhuma demonstrou interesse ainda: o PJ Closer segue conversando e te chama quando isso acontecer.'
          : p.interessados === 1
            ? '1 demonstrou interesse, e a conversa está esperando por você.'
            : `${p.interessados} demonstraram interesse, e as conversas estão esperando por você.`
      return {
        assunto:
          p.responderam === 1
            ? '1 empresa já respondeu ao seu vendedor'
            : `${p.responderam} empresas já responderam ao seu vendedor`,
        corpo: [
          `Até agora o seu vendedor abordou ${empresas(p.abordadas)}, e ${p.responderam === 1 ? '1 respondeu' : `${p.responderam} responderam`}. ${interesse}`,
          '',
          'Veja as conversas:',
          `${p.site}/conversas`,
        ],
        modelo: { botao: { texto: 'Ver as conversas', link: `${p.site}/conversas` } },
      }
    }
  }
}

/** O texto do e-mail. Função pura: tudo o que muda vem em `progresso`. */
export function montarEmailDeProgresso(progresso: ProgressoNoEmail): TextoDoEmail {
  const { assunto, corpo, modelo } = corpoDoMomento(progresso)
  const dia = DIAS_DOS_EMAILS_DE_PROGRESSO[progresso.numero === 2 ? 1 : 0]
  const saudacao = progresso.primeiroNome ? `Oi, ${progresso.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()
  return noModelo(
    {
      assunto,
      texto: [
        `${saudacao} Aqui é o Marcio, do PJ Closer.`,
        '',
        `Faz ${dia} dias que você assinou, e passei para contar como está o seu vendedor.`,
        '',
        ...corpo,
        '',
        'Se alguma coisa não estiver como você esperava, me responda este e-mail: eu leio todos.',
        '',
        'Marcio',
        'PJ Closer',
        '--',
        'Você recebe este e-mail porque assinou o PJ Closer (pjcloser.com). Mando no máximo dois destes, na primeira semana, e só quando você não entra há dois dias.',
        linhaDeDescadastro(progresso.linkDeDescadastro),
        ...(empresa ? [empresa] : []),
      ].join('\n'),
    },
    { ...modelo, pose: modelo.parou ? 'preocupada' : 'curiosa' },
  )
}

export type EmailDeProgressoPreparado = { descartar: string } | { texto: TextoDoEmail }

/** Confere se o e-mail de progresso ainda vale e monta com os números de agora. */
export async function prepararEmailDeProgresso(
  d1: D1Database,
  email: { contaId: IdConta; numero: number | null | undefined },
  contexto: {
    siteUrl: string | null | undefined
    agora: Instante
    nome: string | null
    /** Segredo do link de descadastro (`shared/email/descadastro.ts`). */
    segredo?: string | null
  },
): Promise<EmailDeProgressoPreparado> {
  const { contaId } = email
  const { agora } = contexto
  if (email.numero !== 1 && email.numero !== 2) return { descartar: 'e-mail sem número' }
  if (!(await progressoLigado(d1))) {
    return { descartar: 'os e-mails de progresso estão desligados no painel' }
  }
  const situacao = await repositorioDeProgresso(d1, contaId).situacao()
  if (!situacao) return { descartar: 'a conta não existe mais' }
  if (situacao.excluida) return { descartar: situacao.excluida }
  if (situacao.primeiroPagoEm === null) return { descartar: 'a conta nunca pagou' }
  if (situacao.reembolsou) return { descartar: 'o pagamento foi reembolsado' }
  if (!situacao.assinaturaAtiva) return { descartar: 'a assinatura não está ativa' }
  if (emailDeProgressoDaVez(situacao.primeiroPagoEm, agora) !== email.numero) {
    return { descartar: 'passou a vez deste e-mail na primeira semana' }
  }
  if (!semAcessoPara(situacao.ultimoAcessoEm, situacao.primeiroPagoEm, agora)) {
    return { descartar: 'a pessoa entrou no PJ Closer nas últimas 48 h' }
  }

  const [conta, conexao, marcos] = await Promise.all([
    repositorioDeContas(d1, contaId).obter(),
    repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    repositorioDeConversas(d1, contaId).contarMarcos(null),
  ])
  const momento: MomentoDoProgresso =
    marcos.responderam > 0
      ? 'com_resposta'
      : conta?.onboardingEtapa !== 'concluido' || !conexao
        ? 'sem_numero'
        : conexao.estado !== 'conectada'
          ? 'numero_caiu'
          : marcos.abordados === 0
            ? 'sem_abordagem'
            : 'sem_resposta'

  return {
    texto: montarEmailDeProgresso({
      numero: email.numero,
      momento,
      abordadas: marcos.abordados,
      responderam: marcos.responderam,
      interessados: marcos.interessados,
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
