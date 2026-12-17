// Textos dos dois e-mails do vendedor (issue #675). Funções puras: tudo o que muda vem nos dados.
//
// - Vendedor parado (dia 4): em nome do Marcio, no modelo único com o selo "Envios parados", o que
//   está parado e um botão para a tela que resolve.
// - Resumo semanal: do PJ Closer, com os números da semana no bloco de ouro, o estado da fila e o
//   próximo passo quando há algo a fazer.
//
// Fora dos dois, por decisão do fundador: médias ou números de outros clientes, promessa de
// resultado, preço, desconto, cancelamento, garantia, reembolso e pergunta de venda.
import { linhaDaEmpresa } from '../../../src/content/legal/empresa'
import { DIA_MS } from '../../contratos/tempo'
import { diaEmBrasilia } from '../../regras/brasilia'
import { linhaDeDescadastro } from '../descadastro'
import { htmlDoModelo, type BlocoDoEmail } from '../modelo-html'
import { noModelo, type TextoDoEmail } from '../textos'
import {
  porGravidade,
  type MotivoDoVendedorParado,
  type NumerosDaSemana,
  type ProximoPasso,
  type SemanaDoResumo,
  type SituacaoDoVendedor,
} from './regras'

export function enderecoDoSite(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

/** Link de uma tela, com o vendedor quando a conta tem mais de um. */
function tela(site: string, caminho: string, vendedorId: string | null): string {
  return vendedorId
    ? `${site}${caminho}?vendedor=${encodeURIComponent(vendedorId)}`
    : `${site}${caminho}`
}

function empresas(n: number): string {
  return n === 1 ? '1 empresa' : `${n.toLocaleString('pt-BR')} empresas`
}

function conversasTexto(n: number): string {
  return n === 1 ? '1 conversa' : `${n.toLocaleString('pt-BR')} conversas`
}

// ---------------------------------------------------------------------------------------------
// Vendedor parado (dia 4)
// ---------------------------------------------------------------------------------------------

export interface VendedorParadoNoEmail {
  vendedorId: string
  nome: string
  motivo: MotivoDoVendedorParado
}

export interface DadosDoVendedorParado {
  /** Os vendedores parados (pelo menos um). */
  parados: VendedorParadoNoEmail[]
  /** A conta tem mais de um vendedor ativo: o texto diz o nome de cada um. */
  variosVendedores: boolean
  primeiroNome: string
  site: string
  linkDeDescadastro: string | null
}

/** Frase curta do motivo, para a lista de quando há mais de um vendedor parado. */
const MOTIVO_CURTO: Record<MotivoDoVendedorParado, string> = {
  desconectado: 'o WhatsApp não está conectado',
  bloqueado: 'o número foi bloqueado pelo WhatsApp',
  fila_vazia: 'acabaram as empresas da fila',
  pausado: 'os envios estão pausados',
  sem_envio: 'nada saiu nos últimos 2 dias',
}

interface ExplicacaoDoMotivo {
  assunto: string
  titulo: string
  linhas: string[]
  botao: { texto: string; caminho: string }
}

function explicacao(motivo: MotivoDoVendedorParado, de: string): ExplicacaoDoMotivo {
  switch (motivo) {
    case 'desconectado':
      return {
        assunto: 'Seu vendedor está parado: o WhatsApp não está conectado',
        titulo: 'O WhatsApp não está conectado',
        linhas: [
          `O WhatsApp ${de} não está conectado. Enquanto for assim, nenhuma empresa recebe mensagem.`,
          '',
          'Para voltar, conecte o número lendo o QR code com o celular. Leva uns 2 minutos.',
        ],
        botao: { texto: 'Conectar o número', caminho: '/numero' },
      }
    case 'bloqueado':
      return {
        assunto: 'Seu vendedor está parado: o número foi bloqueado',
        titulo: 'O número foi bloqueado',
        linhas: [
          `O WhatsApp bloqueou o número ${de}. Com ele bloqueado, nenhuma mensagem sai.`,
          '',
          'Para voltar a abordar empresas, conecte outro número.',
        ],
        botao: { texto: 'Conectar outro número', caminho: '/numero' },
      }
    case 'fila_vazia':
      return {
        assunto: 'Seu vendedor está parado: acabaram as empresas',
        titulo: 'Acabaram as empresas da fila',
        linhas: [
          `A fila ${de} acabou: não há empresas esperando a primeira mensagem.`,
          '',
          'Busque o tipo de empresa e a cidade e ponha as empresas na campanha. Ele volta a abordar sozinho.',
        ],
        botao: { texto: 'Buscar empresas', caminho: '/buscar' },
      }
    case 'pausado':
      return {
        assunto: 'Seu vendedor está parado: os envios estão pausados',
        titulo: 'Os envios estão pausados',
        linhas: [
          `Os envios ${de} estão pausados, e nenhuma empresa recebeu mensagem nos últimos 2 dias.`,
          '',
          'Veja o motivo da pausa e retome quando quiser.',
        ],
        botao: { texto: 'Ver e retomar', caminho: '/numero' },
      }
    case 'sem_envio':
      return {
        assunto: 'Seu vendedor não manda mensagens há 2 dias',
        titulo: 'Nada saiu nos últimos 2 dias',
        linhas: [
          `O número ${de} está conectado e há empresas na fila, mas nada saiu nos últimos 2 dias.`,
          '',
          'Confira no PJ Closer se há algum aviso e quais são os dias e o horário de envio.',
        ],
        botao: { texto: 'Abrir o PJ Closer', caminho: '/inicio' },
      }
  }
}

/** O texto do e-mail do vendedor parado. Função pura. */
export function montarEmailDoVendedorParado(d: DadosDoVendedorParado): TextoDoEmail {
  const parados = porGravidade(d.parados)
  const principal = parados[0]
  const de = d.variosVendedores ? `do vendedor “${principal.nome}”` : 'do seu vendedor'
  const motivo = explicacao(principal.motivo, de)
  const link = tela(d.site, motivo.botao.caminho, d.variosVendedores ? principal.vendedorId : null)
  const saudacao = d.primeiroNome ? `Oi, ${d.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()

  const lista =
    parados.length > 1
      ? [
          `${parados.length === 2 ? 'Dois' : 'Três'} vendedores seus estão parados:`,
          ...parados.map((p) => `- ${p.nome}: ${MOTIVO_CURTO[p.motivo]}.`),
          '',
        ]
      : []

  return noModelo(
    {
      assunto: parados.length > 1 ? 'Seus vendedores estão parados' : motivo.assunto,
      texto: [
        `${saudacao} Aqui é o Marcio, do PJ Closer.`,
        '',
        ...lista,
        ...motivo.linhas,
        `${motivo.botao.texto}:`,
        link,
        '',
        'Se travar em algum ponto, me responda este e-mail: eu leio todos.',
        '',
        'Marcio',
        'PJ Closer',
        '--',
        'Você recebe este e-mail porque assinou o PJ Closer (pjcloser.com) e o seu vendedor parou nos primeiros dias. Ele sai uma vez só.',
        linhaDeDescadastro(d.linkDeDescadastro),
        ...(empresa ? [empresa] : []),
      ].join('\n'),
    },
    {
      titulo: parados.length > 1 ? 'Seus vendedores estão parados' : motivo.titulo,
      parou: 'Envios parados',
      botao: { texto: motivo.botao.texto, link },
    },
  )
}

// ---------------------------------------------------------------------------------------------
// Resumo semanal
// ---------------------------------------------------------------------------------------------

const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

/** "8 a 14 de dezembro" ou "29 de dezembro a 4 de janeiro". */
export function periodoDaSemana(semana: Pick<SemanaDoResumo, 'de' | 'ate'>): string {
  const [, m1, d1] = diaEmBrasilia(semana.de).split('-').map(Number)
  const [, m2, d2] = diaEmBrasilia(semana.ate - DIA_MS)
    .split('-')
    .map(Number)
  return m1 === m2
    ? `${d1} a ${d2} de ${MESES[m2 - 1]}`
    : `${d1} de ${MESES[m1 - 1]} a ${d2} de ${MESES[m2 - 1]}`
}

export interface VendedorNoResumo {
  situacao: SituacaoDoVendedor
  numeros: NumerosDaSemana
}

export interface DadosDoResumo {
  semana: Pick<SemanaDoResumo, 'de' | 'ate'>
  /** Os vendedores ativos, o principal primeiro. */
  vendedores: VendedorNoResumo[]
  /** Os números da conta inteira (a soma dos vendedores). */
  total: NumerosDaSemana
  passo: ProximoPasso
  primeiroNome: string
  site: string
  linkDeDescadastro: string | null
}

function rotulo(n: number, um: string, varios: string): string {
  return n === 1 ? um : varios
}

/** "30 abordadas, 4 responderam, 1 interessada". */
function numerosEmFrase(n: NumerosDaSemana): string {
  return [
    `${n.abordadas} ${rotulo(n.abordadas, 'abordada', 'abordadas')}`,
    `${n.responderam} ${rotulo(n.responderam, 'respondeu', 'responderam')}`,
    `${n.interessadas} ${rotulo(n.interessadas, 'interessada', 'interessadas')}`,
  ].join(', ')
}

/** "Suas campanhas estão pausadas, com 1 empresa esperando. Retome quando quiser." */
function campanhasPausadasEmFrase(naFilaPausada: number, de: string | null): string {
  const quem = de ? `As campanhas ${de} estão pausadas` : 'Suas campanhas estão pausadas'
  return `${quem}, com ${empresas(naFilaPausada)} esperando. Retome quando quiser.`
}

function filaEmFrase(s: SituacaoDoVendedor): string {
  if (s.naFila === 0 && s.naFilaPausada > 0) return campanhasPausadasEmFrase(s.naFilaPausada, null)
  return s.naFila === 0
    ? 'A fila está vazia: nenhuma empresa esperando a primeira mensagem.'
    : `Na fila agora: ${empresas(s.naFila)} esperando a primeira mensagem.`
}

/** O estado da fila no quadro "Por vendedor". */
function filaCurta(s: SituacaoDoVendedor): string {
  if (s.naFila > 0) return `${empresas(s.naFila)} na fila.`
  return s.naFilaPausada > 0
    ? `Campanhas pausadas, ${empresas(s.naFilaPausada)} esperando.`
    : 'Fila vazia.'
}

interface PassoNoTexto {
  frase: string | null
  botao: { texto: string; link: string }
  parou?: string
}

function passoNoTexto(d: DadosDoResumo): PassoNoTexto {
  const varios = d.vendedores.length > 1
  const p = d.passo
  const conversas = { texto: 'Ver as conversas', link: `${d.site}/conversas` }
  switch (p.tipo) {
    case 'desconectado':
    case 'bloqueado':
    case 'pausado':
    case 'fila_vazia':
    case 'campanhas_pausadas': {
      const de = varios ? `do vendedor “${p.vendedor.nome}”` : 'do seu vendedor'
      const vendedorId = varios ? p.vendedor.vendedorId : null
      if (p.tipo === 'desconectado') {
        return {
          frase: `O WhatsApp ${de} não está conectado. Enquanto for assim, nenhuma mensagem sai.`,
          botao: { texto: 'Conectar o número', link: tela(d.site, '/numero', vendedorId) },
          parou: 'Envios parados',
        }
      }
      if (p.tipo === 'bloqueado') {
        return {
          frase: `O WhatsApp bloqueou o número ${de}. Conecte outro número para voltar a abordar empresas.`,
          botao: { texto: 'Conectar outro número', link: tela(d.site, '/numero', vendedorId) },
          parou: 'Envios parados',
        }
      }
      if (p.tipo === 'pausado') {
        return {
          frase: `Os envios ${de} estão pausados. Veja o motivo e retome quando quiser.`,
          botao: { texto: 'Ver e retomar', link: tela(d.site, '/numero', vendedorId) },
          parou: 'Envios parados',
        }
      }
      if (p.tipo === 'campanhas_pausadas') {
        return {
          // Com um vendedor só, a frase já vem no lugar da fila: aqui fica só o botão.
          frase: varios
            ? campanhasPausadasEmFrase(p.vendedor.naFilaPausada, `do vendedor “${p.vendedor.nome}”`)
            : null,
          botao: { texto: 'Ver as campanhas', link: tela(d.site, '/campanhas', vendedorId) },
        }
      }
      return {
        frase: varios
          ? `Busque mais empresas para o vendedor “${p.vendedor.nome}” continuar abordando.`
          : 'Busque mais empresas para o seu vendedor continuar abordando.',
        botao: { texto: 'Buscar empresas', link: tela(d.site, '/buscar', vendedorId) },
      }
    }
    case 'esperando_resposta':
      return {
        frase: `${conversasTexto(p.conversas)} ${p.conversas === 1 ? 'está' : 'estão'} esperando a sua resposta.`,
        botao: conversas,
      }
    case 'nada':
      return { frase: null, botao: conversas }
  }
}

/** O texto e o HTML do resumo semanal. Função pura. */
export function montarResumoSemanal(d: DadosDoResumo): TextoDoEmail {
  const periodo = periodoDaSemana(d.semana)
  const varios = d.vendedores.length > 1
  const semMovimento = d.total.abordadas + d.total.responderam + d.total.interessadas === 0
  const passo = passoNoTexto(d)
  const saudacao = d.primeiroNome ? `Oi, ${d.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()

  const assunto =
    d.total.abordadas > 0
      ? `Sua semana no PJ Closer: ${empresas(d.total.abordadas)} ${d.total.abordadas === 1 ? 'abordada' : 'abordadas'}`
      : 'Sua semana no PJ Closer'
  const titulo = `Sua semana: ${periodo}`
  const abertura = semMovimento
    ? `${saudacao} Na semana passada, ${varios ? 'os seus vendedores não abordaram' : 'o seu vendedor não abordou'} empresas.`
    : `${saudacao} Veja como foi a semana ${varios ? 'dos seus vendedores' : 'do seu vendedor'}.`

  const numerosEmTexto = semMovimento
    ? []
    : [
        `Empresas abordadas: ${d.total.abordadas}`,
        `Responderam: ${d.total.responderam}`,
        `Interessadas: ${d.total.interessadas}`,
        '',
      ]
  const porVendedor = varios
    ? d.vendedores.map(
        (v) => `${v.situacao.nome}: ${numerosEmFrase(v.numeros)}. ${filaCurta(v.situacao)}`,
      )
    : []
  const filaFrase = varios || !d.vendedores[0] ? null : filaEmFrase(d.vendedores[0].situacao)

  const rodape = [
    'Você recebe este resumo às segundas-feiras porque assina o PJ Closer (pjcloser.com).',
    linhaDeDescadastro(d.linkDeDescadastro),
    ...(empresa ? [empresa] : []),
  ]

  const texto = [
    abertura,
    '',
    ...numerosEmTexto,
    ...(porVendedor.length ? ['Por vendedor:', ...porVendedor.map((l) => `- ${l}`), ''] : []),
    ...(filaFrase ? [filaFrase, ''] : []),
    ...(passo.frase ? [passo.frase, ''] : []),
    `${passo.botao.texto}:`,
    passo.botao.link,
    '',
    'Dúvidas? Responda este e-mail.',
    '--',
    ...rodape,
  ].join('\n')

  const blocos: BlocoDoEmail[] = [{ tipo: 'paragrafo', texto: abertura }]
  if (!semMovimento) {
    blocos.push({
      tipo: 'numeros',
      itens: [
        {
          valor: String(d.total.abordadas),
          rotulo: rotulo(d.total.abordadas, 'abordada', 'abordadas'),
        },
        {
          valor: String(d.total.responderam),
          rotulo: rotulo(d.total.responderam, 'respondeu', 'responderam'),
        },
        {
          valor: String(d.total.interessadas),
          rotulo: rotulo(d.total.interessadas, 'interessada', 'interessadas'),
        },
      ],
    })
  }
  if (porVendedor.length)
    blocos.push({ tipo: 'destaque', titulo: 'Por vendedor', itens: porVendedor })
  if (filaFrase) blocos.push({ tipo: 'paragrafo', texto: filaFrase })
  if (passo.frase) blocos.push({ tipo: 'paragrafo', texto: passo.frase })
  blocos.push({ tipo: 'botao', ...passo.botao })

  return {
    assunto,
    texto,
    html: htmlDoModelo({
      previa: semMovimento
        ? abertura
        : `${numerosEmFrase(d.total).replace(/^./, (c) => c.toUpperCase())}.`,
      parou: passo.parou,
      titulo,
      blocos,
      rodape,
    }),
  }
}
