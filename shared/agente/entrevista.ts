// Entrevista do onboarding: perguntas fixas numa tela só (as obrigatórias primeiro, as opcionais
// recolhidas). A IA só entra no fim, para redigir o perfil de oferta a partir das respostas; o
// usuário revisa o texto antes de salvar.
//
// Trilhas (G2, decisões, seção 13): cada trilha tem pergunta, ajuda e exemplo próprios
// (`perguntasDaTrilha`), com os mesmos ids e as mesmas obrigatórias. `PERGUNTAS_DA_ENTREVISTA` fica
// como era (genérica), para quem ainda chama sem trilha.
import type { ModeloDeIA, UsoDoModelo } from '../contratos/ia'
import { TRILHA_PADRAO, type TrilhaDeOferta } from '../contratos/oferta'
import { contemLink, extrairLinks, formatarReais, lerPrecoEmCentavos } from './regras'

export const IDS_DAS_PERGUNTAS = [
  'apresentacao',
  'oferta',
  'publico',
  'preco',
  'prazo',
  'portfolio',
  'diferenciais',
] as const
export type IdDaPergunta = (typeof IDS_DAS_PERGUNTAS)[number]

export interface PerguntaDaEntrevista {
  id: IdDaPergunta
  pergunta: string
  /** Texto de ajuda abaixo do campo. */
  ajuda: string
  exemplo: string
  obrigatoria: boolean
}

export const PERGUNTAS_DA_ENTREVISTA: readonly PerguntaDaEntrevista[] = [
  {
    id: 'apresentacao',
    pergunta: 'Como você se apresenta para as empresas?',
    ajuda:
      'Seu nome e, se quiser, o da sua empresa. O PJ Closer escreve como você, em primeira pessoa: "Aqui é Ana, da Exemplo Web". Sem links.',
    exemplo: 'Ana, da Exemplo Web',
    obrigatoria: true,
  },
  {
    id: 'oferta',
    pergunta: 'O que você vende?',
    ajuda:
      'O serviço ou produto que você quer oferecer às empresas (sites, tráfego pago, sistemas, equipamentos, insumos...). Diga o que entrega, com as suas palavras.',
    exemplo: 'Gestão de anúncios no Google e no Instagram para negócios locais',
    obrigatoria: true,
  },
  {
    id: 'publico',
    pergunta: 'Para quem você vende?',
    ajuda: 'Que tipo de empresa você quer atender (restaurantes, clínicas, lojas, oficinas...).',
    exemplo: 'Salões de beleza, barbearias, clínicas e oficinas',
    // Opcional: a prévia do onboarding já pergunta o tipo de empresa e a cidade.
    obrigatoria: false,
  },
  {
    id: 'preco',
    pergunta: 'Qual o seu preço "a partir de"?',
    ajuda:
      'O menor valor que você cobra. O PJ Closer informa esse valor e não negocia: desconto e valor final ficam com você. Em branco, o PJ Closer não fala em valores e passa a conversa para você quando perguntarem.',
    exemplo: 'R$ 800',
    // Opcional desde o começo em conversa (#593): sem preço, o agente não cita valores e passa a
    // conversa quando perguntam (`decisao.ts`, `instrucoes.ts`).
    obrigatoria: false,
  },
  {
    id: 'prazo',
    pergunta: 'Em quanto tempo você entrega?',
    ajuda: 'Um prazo típico, para o PJ Closer responder quando perguntarem.',
    exemplo: 'De 5 a 10 dias úteis',
    obrigatoria: false,
  },
  {
    id: 'portfolio',
    pergunta: 'Tem portfólio, catálogo ou exemplos de trabalhos?',
    ajuda:
      'Cole o link principal. O PJ Closer só manda link depois que a empresa responder, nunca na primeira mensagem.',
    exemplo: 'https://meuportfolio.com.br',
    obrigatoria: false,
  },
  {
    id: 'diferenciais',
    pergunta: 'O que diferencia o seu trabalho?',
    ajuda:
      'Suporte, garantia, entrega, forma de pagamento, atendimento... O que você realmente cumpre.',
    exemplo: 'Relatório mensal em linguagem simples e suporte pelo WhatsApp',
    obrigatoria: false,
  },
]

/** Como cada trilha aparece na escolha do onboarding (mockup 01). */
export interface TrilhaNaEntrevista {
  id: TrilhaDeOferta
  nome: string
  exemplos: string
}

export const TRILHAS_NA_ENTREVISTA: readonly TrilhaNaEntrevista[] = [
  {
    id: 'sites',
    nome: 'Sites e sistemas',
    exemplos: 'Ex.: sites, páginas de agendamento, sistemas simples',
  },
  {
    id: 'marketing',
    nome: 'Marketing digital',
    exemplos: 'Ex.: tráfego pago, social media, gestão de Instagram',
  },
  {
    id: 'outra',
    nome: 'Outra oferta',
    exemplos: 'Ex.: produtos para empresas, equipamentos, contabilidade, software',
  },
]

/** Aviso fixo abaixo da escolha da trilha: o PJ Closer só aborda empresas. */
export const AVISO_DE_VENDA_PARA_EMPRESAS =
  'O PJ Closer aborda empresas. Venda para pessoa física não é atendida.'

type TextosDaPergunta = Pick<PerguntaDaEntrevista, 'pergunta' | 'ajuda' | 'exemplo'>

/** O que muda em cada trilha; o resto vem de `PERGUNTAS_DA_ENTREVISTA`. */
const TEXTOS_POR_TRILHA: Record<
  TrilhaDeOferta,
  Partial<Record<IdDaPergunta, Partial<TextosDaPergunta>>>
> = {
  sites: {
    oferta: {
      ajuda:
        'Os sites, páginas ou sistemas que você faz para empresas (site institucional, loja virtual, agendamento online...). Diga o que entrega, com as suas palavras.',
      exemplo: 'Sites para negócios locais, com botão de WhatsApp e agendamento online',
    },
    preco: { exemplo: 'R$ 900' },
    prazo: { exemplo: 'De 7 a 10 dias úteis' },
    portfolio: { pergunta: 'Tem portfólio ou sites que você já fez?' },
    diferenciais: {
      ajuda: 'Hospedagem, suporte, manutenção, forma de pagamento... O que você realmente cumpre.',
      exemplo: 'Hospedagem do primeiro ano incluída e suporte pelo WhatsApp',
    },
  },
  marketing: {
    oferta: {
      ajuda: 'Descreva o serviço em uma frase, para quem vai ler no WhatsApp.',
      exemplo: 'Gestão de tráfego pago no Google e no Instagram para negócios locais',
    },
    publico: { exemplo: 'Clínicas, restaurantes, academias e lojas de bairro' },
    preco: {
      ajuda:
        'O menor valor mensal que você cobra, sem contar o investimento em anúncios. O PJ Closer informa esse valor e não negocia: desconto e valor final ficam com você. Em branco, o PJ Closer não fala em valores e passa a conversa para você quando perguntarem.',
      exemplo: 'R$ 900 por mês',
    },
    prazo: {
      pergunta: 'Em quanto tempo você começa?',
      ajuda: 'Quanto tempo leva para as campanhas ou publicações começarem a rodar.',
      exemplo: 'Campanhas no ar em até 5 dias úteis',
    },
    portfolio: {
      pergunta: 'Tem portfólio, cases ou perfis que você cuida?',
      exemplo: 'https://instagram.com/minhaagencia',
    },
    diferenciais: {
      ajuda: 'Relatório, atendimento, contrato, forma de pagamento... O que você realmente cumpre.',
      exemplo: 'Relatório mensal em linguagem simples e sem fidelidade',
    },
  },
  outra: {
    apresentacao: { exemplo: 'Marcio, da Embalagens Campinas' },
    oferta: {
      ajuda: 'Diga o que é o produto ou serviço e para que tipo de empresa.',
      exemplo: 'Embalagens e descartáveis para restaurantes e lanchonetes',
    },
    publico: { exemplo: 'Padarias, lanchonetes, restaurantes e confeitarias' },
    preco: {
      ajuda:
        'O menor valor que você cobra (por pedido, por mês ou por serviço). O PJ Closer informa esse valor e não negocia: desconto e valor final ficam com você. Em branco, o PJ Closer não fala em valores e passa a conversa para você quando perguntarem.',
      exemplo: 'R$ 350 por pedido',
    },
    prazo: {
      ajuda: 'Prazo típico de entrega ou de início, para o PJ Closer responder quando perguntarem.',
      exemplo: 'Entrega em até 48 horas em Campinas e região',
    },
    portfolio: {
      pergunta: 'Tem catálogo, site ou exemplos do que você vende?',
      exemplo: 'https://meucatalogo.com.br',
    },
    diferenciais: {
      ajuda: 'Entrega, garantia, pedido mínimo, forma de pagamento... O que você realmente cumpre.',
      exemplo: 'Entrega própria e pagamento por boleto ou Pix',
    },
  },
}

function comTextosDaTrilha(trilha: TrilhaDeOferta): readonly PerguntaDaEntrevista[] {
  return PERGUNTAS_DA_ENTREVISTA.map((pergunta) => ({
    ...pergunta,
    ...TEXTOS_POR_TRILHA[trilha][pergunta.id],
  }))
}

const PERGUNTAS_POR_TRILHA: Record<TrilhaDeOferta, readonly PerguntaDaEntrevista[]> = {
  sites: comTextosDaTrilha('sites'),
  marketing: comTextosDaTrilha('marketing'),
  outra: comTextosDaTrilha('outra'),
}

/**
 * Perguntas da entrevista na trilha escolhida: mesmos ids, mesma ordem e mesmas obrigatórias de
 * `PERGUNTAS_DA_ENTREVISTA`, com pergunta, ajuda e exemplo da trilha. Sem trilha: `sites`.
 */
export function perguntasDaTrilha(
  trilha: TrilhaDeOferta | null | undefined,
): readonly PerguntaDaEntrevista[] {
  return PERGUNTAS_POR_TRILHA[trilha ?? TRILHA_PADRAO]
}

export type RespostasDaEntrevista = Partial<Record<IdDaPergunta, string>>

export interface ProblemaNaResposta {
  pergunta: IdDaPergunta
  mensagem: string
}

/** Confere as respostas antes de redigir. Lista vazia: pode redigir. */
export function validarRespostas(respostas: RespostasDaEntrevista): ProblemaNaResposta[] {
  const problemas: ProblemaNaResposta[] = []
  for (const pergunta of PERGUNTAS_DA_ENTREVISTA) {
    const valor = (respostas[pergunta.id] ?? '').trim()
    if (pergunta.obrigatoria && !valor) {
      problemas.push({ pergunta: pergunta.id, mensagem: 'Responda esta pergunta para continuar.' })
    }
    if (valor.length > 600) {
      problemas.push({ pergunta: pergunta.id, mensagem: 'Resuma em até 600 caracteres.' })
    }
  }
  const apresentacao = (respostas.apresentacao ?? '').trim()
  if (apresentacao && contemLink(apresentacao)) {
    problemas.push({ pergunta: 'apresentacao', mensagem: 'Use só o nome, sem link nem site.' })
  }
  if (apresentacao.length > 80) {
    problemas.push({
      pergunta: 'apresentacao',
      mensagem: 'Use um nome curto, de até 80 caracteres.',
    })
  }
  const preco = (respostas.preco ?? '').trim()
  if (preco && lerPrecoEmCentavos(preco) === null) {
    problemas.push({
      pergunta: 'preco',
      mensagem: 'Informe um valor em reais, por exemplo R$ 800.',
    })
  }
  const portfolio = (respostas.portfolio ?? '').trim()
  if (portfolio && !contemLink(portfolio)) {
    problemas.push({ pergunta: 'portfolio', mensagem: 'Cole um link, ou deixe em branco.' })
  }
  return problemas
}

/** Campos do perfil que saem direto das respostas, sem IA. */
export interface CamposDoPerfil {
  nomeDeApresentacao: string
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
}

export function camposDasRespostas(respostas: RespostasDaEntrevista): CamposDoPerfil {
  const [link] = extrairLinks(respostas.portfolio ?? '')
  return {
    nomeDeApresentacao: (respostas.apresentacao ?? '').trim(),
    precoAPartirDeCentavos: lerPrecoEmCentavos(respostas.preco ?? ''),
    portfolioUrl: link ? (/^https?:\/\//i.test(link) ? link : `https://${link}`) : null,
  }
}

const INSTRUCOES_DE_REDACAO = `Você redige o perfil de oferta de um vendedor que vende serviços ou produtos para empresas locais (sites, sistemas, tráfego pago, social media, automação, equipamentos, insumos, distribuição ou qualquer outra oferta).
O perfil é a fonte de verdade de um assistente que conversa com donos de empresa pelo WhatsApp em nome do vendedor.

Regras da redação:
- Use só o que está nas respostas. Não invente serviço, preço, prazo, garantia, desconto nem resultado.
- Nada de promessa de venda ou de resultado, nada de concorrentes.
- Português do Brasil, em primeira pessoa, como o próprio vendedor falaria ("Eu faço…", "Atendo…"), texto corrido e claro, em até 900 caracteres.
- Diga o que ele vende com as palavras do próprio vendedor, nos verbos e nomes que ele usou ("crio sites", "faço gestão de tráfego pago", "distribuo embalagens"). Não troque por termos genéricos como "soluções digitais" ou "serviços de presença online". Cite site, sistema ou qualquer item só se o vendedor disse que vende; não acrescente nenhum.
- Organize em parágrafos curtos: quem é, o que oferece (liste os serviços ou produtos que ele citou), para quem, preço a partir de, prazo, diferenciais. Omita o que não foi respondido.
- Não inclua links (o portfólio é guardado à parte).
- Devolva só o texto do perfil, sem título e sem comentários.`

/** O que a redação sabe da trilha (vai para o modelo depois das regras comuns). */
const REDACAO_POR_TRILHA: Record<TrilhaDeOferta, string> = {
  sites:
    'Trilha escolhida pelo vendedor: "Sites e sistemas". Ele vende sites, páginas ou sistemas; cite só os que ele mencionou.',
  marketing:
    'Trilha escolhida pelo vendedor: "Marketing digital" (tráfego pago, social media, gestão de redes). Não diga que ele cria sites, landing pages ou sistemas, a não ser que ele tenha dito isso nas respostas. Se ele citar o site do cliente (por exemplo, para onde os anúncios levam), deixe claro que é o site do cliente.',
  outra:
    'Trilha escolhida pelo vendedor: "Outra oferta" (produto físico, equipamento, insumo ou outro serviço para empresas). Não diga que ele cria sites, faz marketing ou cuida de presença online, a não ser que ele tenha dito isso nas respostas.',
}

/** Instruções da redação do perfil. Sem trilha: exatamente as de antes das trilhas. */
export function instrucoesDaRedacao(trilha?: TrilhaDeOferta): string {
  return trilha
    ? `${INSTRUCOES_DE_REDACAO}\n\n${REDACAO_POR_TRILHA[trilha]}`
    : INSTRUCOES_DE_REDACAO
}

export interface PerfilRedigido extends CamposDoPerfil {
  texto: string
  uso: UsoDoModelo
  modeloExato: string
}

export interface OpcoesDaRedacao {
  /** Trilha escolhida. Sem ela, a redação é a de antes das trilhas, com as perguntas genéricas. */
  trilha?: TrilhaDeOferta
  sinal?: AbortSignal
}

/**
 * Redige o perfil de oferta. Lança erro se as respostas não passam em `validarRespostas` ou se o
 * modelo não devolver texto. O terceiro argumento aceita o `AbortSignal` direto (como antes) ou as
 * opções com a trilha.
 */
export async function redigirPerfil(
  modelo: ModeloDeIA,
  respostas: RespostasDaEntrevista,
  sinalOuOpcoes?: AbortSignal | OpcoesDaRedacao,
): Promise<PerfilRedigido> {
  const { trilha, sinal }: OpcoesDaRedacao = ehSinal(sinalOuOpcoes)
    ? { sinal: sinalOuOpcoes }
    : (sinalOuOpcoes ?? {})
  const problemas = validarRespostas(respostas)
  if (problemas.length) {
    throw new Error(`Respostas incompletas: ${problemas.map((p) => p.pergunta).join(', ')}.`)
  }
  const campos = camposDasRespostas(respostas)
  const perguntas = trilha ? perguntasDaTrilha(trilha) : PERGUNTAS_DA_ENTREVISTA
  const linhas = perguntas.map((pergunta) => {
    let valor = (respostas[pergunta.id] ?? '').trim()
    if (pergunta.id === 'preco' && campos.precoAPartirDeCentavos !== null) {
      valor = `a partir de ${formatarReais(campos.precoAPartirDeCentavos)}`
    }
    if (pergunta.id === 'portfolio') valor = valor ? 'tem portfólio (link guardado à parte)' : ''
    return `${pergunta.pergunta}\n${valor || '(sem resposta)'}`
  })

  const resposta = await modelo.gerar({
    sistema: instrucoesDaRedacao(trilha),
    mensagens: [{ papel: 'usuario', texto: `Respostas do vendedor:\n\n${linhas.join('\n\n')}` }],
    maxTokens: 700,
    temperatura: 0.4,
    sinal,
  })
  const texto = resposta.texto.trim()
  if (!texto || resposta.motivoDeParada === 'recusa') {
    throw new Error('O modelo não redigiu o perfil. Tente de novo.')
  }
  return {
    ...campos,
    texto: removerLinks(texto),
    uso: resposta.uso,
    modeloExato: resposta.modeloExato,
  }
}

function ehSinal(valor: unknown): valor is AbortSignal {
  return (
    valor instanceof AbortSignal ||
    (typeof valor === 'object' &&
      valor !== null &&
      'aborted' in valor &&
      typeof (valor as AbortSignal).addEventListener === 'function')
  )
}

function removerLinks(texto: string): string {
  let limpo = texto
  for (const link of extrairLinks(texto)) limpo = limpo.replace(link, '').replace(/[ \t]{2,}/g, ' ')
  return limpo.trim()
}
