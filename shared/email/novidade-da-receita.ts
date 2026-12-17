// E-mail da novidade das empresas novas da Receita (decisão do fundador, 30/11/2026). Sem desconto.
// Dois textos, de "Marcio do PJ Closer", com o modelo HTML da marca (`./modelo-html.ts`) e o mesmo
// conteúdo em texto simples:
// - `nao_assinou`: convite direto para o `/assinar`;
// - `saiu` (já pagou e não assina mais): pede o motivo da saída e convida a voltar pelo WhatsApp de
//   suporte do fundador.
// Público e regras: `shared/db/repos/novidade-da-receita`. Tudo é conferido na hora do envio.
import type { D1Database } from '@cloudflare/workers-types'
import { linhaDaEmpresa, WHATSAPP_DE_SUPORTE } from '../../src/content/legal/empresa'
import type { IdConta } from '../contratos/conta'
import type { DadosDoEmail } from '../contratos/email'
import type { Instante } from '../contratos/tempo'
import {
  novidadeLigada,
  publicoDaNovidade,
  type PublicoDaNovidade,
} from '../db/repos/novidade-da-receita/novidade-da-receita'
import { linhaDeDescadastro, linkDeDescadastroDosLembretes } from './descadastro'
import { htmlDoModelo, type BlocoDoEmail } from './modelo-html'
import { primeiroNome } from './recuperacao'
import type { TextoDoEmail } from './textos'

export interface DadosDaNovidade {
  primeiroNome: string
  /** Endereço do site, sem barra no fim. */
  site: string
  linkDeDescadastro: string | null
}

/** Link do WhatsApp de suporte com a primeira mensagem já escrita. */
export function linkDoWhatsapp(): string {
  const texto =
    'Oi, Marcio! Vi o e-mail das empresas novas da Receita e quero voltar para o PJ Closer.'
  return `https://wa.me/${WHATSAPP_DE_SUPORTE.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}`
}

/** "(11) 99999-0000". */
function whatsappFormatado(): string {
  const local = WHATSAPP_DE_SUPORTE.replace(/\D/g, '').replace(/^55/, '')
  const numero = local.slice(2)
  return `(${local.slice(0, 2)}) ${numero.slice(0, -4)}-${numero.slice(-4)}`
}

interface Conteudo {
  assunto: string
  previa: string
  titulo: string
  /** Parágrafos antes dos números. */
  abertura: string[]
  destaque: { titulo: string; itens: string[] }
  /** Parágrafos depois do destaque, antes do botão. */
  meio: string[]
  botao: { texto: string; link: string }
  /** Parágrafos depois do botão. */
  fecho: string[]
  porQueRecebe: string
}

const NUMEROS = [
  { valor: '+4 milhões', rotulo: 'empresas abertas nos últimos 12 meses' },
  { valor: '100', rotulo: 'buscas por mês na Receita, além das do Google' },
  { valor: 'R$ 0', rotulo: 'a mais na assinatura' },
]

function conteudo(publico: PublicoDaNovidade, d: DadosDaNovidade): Conteudo {
  const oi = d.primeiroNome ? `Oi, ${d.primeiroNome}.` : 'Oi.'
  if (publico === 'nao_assinou') {
    return {
      assunto: 'Agora o PJ Closer acha as empresas que acabaram de abrir',
      previa:
        'Mais de 4 milhões de empresas recém-abertas, do tipo que você procura e na sua cidade.',
      titulo: 'Empresas que acabaram de abrir, do tipo que você procura',
      abertura: [
        `${oi} Aqui é o Marcio, do PJ Closer.`,
        'Você criou sua conta no PJ Closer e ainda não assinou. Por isso quero te contar o que mudou: agora, além do Google Maps, o PJ Closer busca no cadastro público de CNPJ da Receita Federal as empresas do tipo que você procura que abriram nos últimos 12 meses, na cidade que você escolher.',
      ],
      destaque: {
        titulo: 'Por que empresa nova é um cliente melhor',
        itens: [
          'Ainda não tem fornecedor: precisa de site, contador, marketing, tudo ao mesmo tempo.',
          'O dono está montando o negócio agora e escuta quem chega com uma solução.',
          'Muitas nem aparecem no Google ainda. Quem chega primeiro leva.',
        ],
      },
      meio: [
        'O resto continua igual: o PJ Closer chama cada empresa no WhatsApp com uma mensagem de gente, responde as dúvidas e só te chama quando alguém pede orçamento.',
      ],
      botao: { texto: 'Assinar e buscar empresas novas', link: `${d.site}/assinar` },
      fecho: [
        'Garantia de 7 dias na primeira assinatura e sem fidelidade: se não gostar, é só pedir o dinheiro de volta na tela da Conta.',
      ],
      porQueRecebe: 'Você recebe este e-mail porque criou uma conta no PJ Closer (pjcloser.com).',
    }
  }
  return {
    assunto: 'O PJ Closer mudou desde que você saiu',
    previa: 'Agora ele também acha as empresas que acabaram de abrir. E eu queria te ouvir.',
    titulo: 'O PJ Closer mudou desde que você saiu',
    abertura: [
      `${oi} Aqui é o Marcio, do PJ Closer.`,
      'Você já usou o PJ Closer e decidiu sair. Respeito isso, e queria te pedir duas coisas.',
      'A primeira: me contar o que faltou. Pode responder este e-mail em uma linha mesmo. Eu leio tudo, e muita coisa que mudou nas últimas semanas veio de respostas assim.',
      'A segunda: ver o que tem de novo. Agora, além do Google Maps, o PJ Closer busca no cadastro público de CNPJ da Receita Federal as empresas do tipo que você procura que abriram nos últimos 12 meses.',
    ],
    destaque: {
      titulo: 'O que mudou',
      itens: [
        'Empresas recém-abertas da Receita: quem ainda não tem fornecedor e está montando o negócio agora.',
        'O vendedor ficou melhor de conversa: percebe quando do outro lado é uma resposta automática e conduz a conversa até o pedido de orçamento.',
        'A primeira mensagem pode ser escrita por você, do seu jeito.',
      ],
    },
    meio: [
      'Se quiser dar outra chance, me chama no WhatsApp. Eu mesmo te respondo, te ajudo a configurar e vejo com você se faz sentido para o tipo de empresa que você atende.',
    ],
    botao: { texto: 'Falar com o Marcio no WhatsApp', link: linkDoWhatsapp() },
    fecho: [`Se preferir, o número é ${whatsappFormatado()}.`],
    porQueRecebe: 'Você recebe este e-mail porque já teve uma conta no PJ Closer (pjcloser.com).',
  }
}

function rodape(c: Conteudo, d: DadosDaNovidade): string[] {
  const empresa = linhaDaEmpresa()
  return [c.porQueRecebe, linhaDeDescadastro(d.linkDeDescadastro), ...(empresa ? [empresa] : [])]
}

/** Texto e HTML do e-mail. Função pura. */
export function montarEmailDaNovidade(
  publico: PublicoDaNovidade,
  dados: DadosDaNovidade,
): TextoDoEmail {
  const c = conteudo(publico, dados)
  const texto = [
    ...c.abertura.flatMap((p) => [p, '']),
    'Os números:',
    ...NUMEROS.map((n) => `- ${n.valor} ${n.rotulo}`),
    '',
    `${c.destaque.titulo}:`,
    ...c.destaque.itens.map((item) => `- ${item}`),
    '',
    ...c.meio.flatMap((p) => [p, '']),
    `${c.botao.texto}:`,
    c.botao.link,
    '',
    ...c.fecho.flatMap((p) => [p, '']),
    'Marcio',
    'Fundador do PJ Closer',
    '--',
    ...rodape(c, dados),
  ].join('\n')

  const blocos: BlocoDoEmail[] = [
    ...c.abertura.map((p): BlocoDoEmail => ({ tipo: 'paragrafo', texto: p })),
    { tipo: 'numeros', itens: NUMEROS },
    { tipo: 'destaque', ...c.destaque },
    ...c.meio.map((p): BlocoDoEmail => ({ tipo: 'paragrafo', texto: p })),
    { tipo: 'botao', ...c.botao },
    ...c.fecho.map((p): BlocoDoEmail => ({ tipo: 'paragrafo', texto: p })),
  ]
  const html = htmlDoModelo({
    previa: c.previa,
    pose: 'curiosa',
    titulo: c.titulo,
    blocos,
    rodape: rodape(c, dados),
  })
  return { assunto: c.assunto, texto, html }
}

export type EmailDaNovidadePreparado = { descartar: string } | { texto: TextoDoEmail }

/** Confere se a conta ainda está no público (e a campanha ligada) e monta o e-mail. */
export async function prepararEmailDaNovidade(
  d1: D1Database,
  email: { contaId: IdConta; dados: DadosDoEmail | null },
  contexto: {
    siteUrl: string | null | undefined
    agora: Instante
    nome: string | null
    segredo?: string | null
  },
): Promise<EmailDaNovidadePreparado> {
  if (!(await novidadeLigada(d1))) return { descartar: 'a campanha da novidade está desligada' }
  const publico = await publicoDaNovidade(d1, email.contaId, contexto.agora)
  if (!publico)
    return { descartar: 'a conta saiu do público (assina, pediu para parar ou foi apagada)' }
  const site = (contexto.siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
  return {
    texto: montarEmailDaNovidade(publico, {
      primeiroNome: primeiroNome(contexto.nome),
      site,
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        email.contaId,
      ),
    }),
  }
}
