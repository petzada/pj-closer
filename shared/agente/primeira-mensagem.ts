// Primeira mensagem para um lead, personalizada pela IA no estilo escolhido. Desde 08/12/2026 é
// escrita em primeira pessoa, como o próprio usuário ("aqui é Marcio"), e cita o nicho e a cidade
// da empresa, sem dizer que a viu no Google ou nas redes (decisões, seção 3);
// nunca tem link. O motivo do contato é a oferta do perfil (oferta livre, seção 13 das decisões).
// Só quando o perfil vende site ou presença online (`perfilVendeSite`) a classificação de site do
// lead escolhe o assunto: `sem_site` usa a falta de site como gancho no meio da mensagem (nunca na
// abertura); `so_rede_social` fala em site próprio sem citar as redes;
// `com_site` apresenta a oferta do perfil. Para qualquer outra oferta, a presença na internet é só
// contexto.
//
// Lead da Receita (RF6, `receita.ts`): abertura genérica que apresenta a oferta, sem citar a
// abertura recente, a Receita nem o site da empresa; a classificação de site é ignorada e o bot só
// chama pelo primeiro nome do titular (MEI ou empresário individual).
//
// Lead de planilha (tema 7 das melhorias do feedback): não sabemos nada do site da empresa, então a
// classificação de site (o padrão `sem_site` da coluna) é ignorada e o motivo do contato é só a
// oferta do perfil, com qualquer perfil.
import type { LeadParaOAgente, PerfilParaOAgente } from '../contratos/agente'
import type { ClassificacaoDeSite } from '../contratos/busca'
import type { IdDoModelo, ModeloDeIA, UsoDoModelo } from '../contratos/ia'
import { estiloPorId, type EstiloDeAbordagem } from './estilos'
import { blocoDeRegras, blocoDoPerfil, identidade } from './instrucoes'
import { somarUso, USO_ZERO } from './modelos/precos'
import { problemasDeTemaProibido, type ComTemasProibidos } from './temas-proibidos'
import { comPreposicao } from './nome-da-empresa'
import { classificacaoEfetiva, perfilVendeSite, problemasDeSite } from './oferta'
import {
  blocoDoLeadDaReceitaNaAbertura,
  categoriaComoContexto,
  generoDaEmpresa,
  leadDaPlanilha,
  leadDaReceita,
  nichoDoLead,
  MOTIVO_DO_CONTATO_DA_RECEITA,
  PRESENCA_DESCONHECIDA,
  siteDesconhecido,
  nomeEhDoTitular,
  nomeNaConversa,
  primeiroNomeDoTitular,
  problemasDoTextoParaLeadDaReceita,
  type LeadDoAgente,
} from './receita'
import {
  citaQueViuAEmpresa,
  contemLink,
  falaDeSiEmTerceiraPessoa,
  fingeConhecerOLead,
  mencionaFaltaDeSite,
  negaSerAutomatizado,
  seApresentaComoAutomatizado,
  ofereceSaida,
  prometeResultado,
} from './regras'

export const TAMANHO_MAXIMO_DA_PRIMEIRA_MENSAGEM = 600

export interface PedidoDePrimeiraMensagem {
  perfil: PerfilParaOAgente
  /** Com os dados da Receita quando o lead veio de lá (`origem: 'receita'`). */
  lead: LeadDoAgente
  /** Identificador do estilo (`IdDoEstilo`). Desconhecido cai no padrão. */
  estilo: string
  sinal?: AbortSignal
}

export interface PrimeiraMensagem {
  texto: string
  modelo: IdDoModelo
  uso: UsoDoModelo
  /** `modelo`: escrita pela IA. `modelo_padrao`: a IA falhou nas regras e entrou o texto de reserva. */
  origem: 'modelo' | 'modelo_padrao'
  /** Problemas encontrados nas tentativas da IA (vazio quando a primeira tentativa passou). */
  problemas: string[]
}

/** Motivo do contato para o perfil que vende site, conforme a classificação de site do lead. */
const MOTIVO_DO_CONTATO: Record<ClassificacaoDeSite, string> = {
  sem_site:
    'Não encontramos site dessa empresa no Google: use isso como gancho NO MEIO da mensagem, nunca na abertura. Primeiro cumprimente, apresente-se e diga em primeira pessoa que você cria sites para negócios desse nicho na cidade dela; depois diga com delicadeza, sem julgar e como fato, que a empresa ainda não tem um site próprio (por exemplo, "e a [empresa] ainda não tem um site próprio") e por que isso faz diferença para os clientes desse tipo de negócio. Nunca diga que procurou, viu, reparou ou não encontrou a empresa no Google ou em qualquer lugar: não escreva "vi que", "notei que", "reparei que", "percebi que", "encontrei" nem "pesquisei"; diga só o fato, sem contar como soube.',
  so_rede_social:
    'A empresa aparece só em rede social, mas isso é só para você escolher o assunto: nunca diga que viu as redes dela, que ela não tem site ou que não tem presença online. Diga em primeira pessoa que você cria sites próprios para negócios desse nicho na cidade dela, para somar ao que eles já fazem nas redes.',
  com_site:
    'O lead JÁ TEM SITE: não fale em falta de site, não comente o site dele e não ofereça "criar um site" como se ele não tivesse. Diga em primeira pessoa o que você faz para negócios desse nicho na cidade dela (por exemplo, sistemas, melhorias ou o serviço principal do perfil).',
}

/**
 * Motivo do contato para qualquer outra oferta (tráfego pago, distribuidor, equipamentos etc.): a
 * presença na internet é só contexto. Não afirma que o perfil não vende site, para não atrapalhar um
 * vendedor de sites que o sinal não reconheceu: só manda não citar a falta de site e apresentar o
 * que o perfil vende.
 */
const MOTIVO_DO_CONTATO_OUTRA_OFERTA: Record<ClassificacaoDeSite, string> = {
  sem_site:
    'O motivo do contato é a oferta descrita no perfil: diga com clareza, em primeira pessoa e em uma frase, o que você faz ou vende (o serviço ou produto do perfil, com o nome dele) para negócios desse nicho na cidade e por que isso pode ajudar. Pergunta sem dizer o que é oferecido não serve. Não encontramos site dessa empresa no Google, mas isso é só contexto e nunca o motivo do contato: não fale em site, em falta de site nem em presença na internet, e não ofereça nada que o perfil não inclua.',
  so_rede_social:
    'O motivo do contato é a oferta descrita no perfil: diga com clareza, em primeira pessoa e em uma frase, o que você faz ou vende (o serviço ou produto do perfil, com o nome dele) para negócios desse nicho na cidade e por que isso pode ajudar. Pergunta sem dizer o que é oferecido não serve. A empresa aparece só em rede social, mas isso é só contexto e nunca o motivo do contato: NÃO diga que ela "não tem site" nem que não tem presença online, não critique as redes dela e não ofereça nada que o perfil não inclua.',
  com_site:
    'O motivo do contato é a oferta descrita no perfil: diga com clareza, em primeira pessoa e em uma frase, o que você faz ou vende (o serviço ou produto do perfil, com o nome dele) para negócios desse nicho na cidade e por que isso pode ajudar. Pergunta sem dizer o que é oferecido não serve. O lead tem site, mas isso é só contexto: não comente nem critique o site dele e não ofereça nada que o perfil não inclua.',
}

/** Motivo do contato para o lead de planilha, com qualquer perfil: não sabemos nada do site dele. */
const MOTIVO_DO_CONTATO_SEM_SABER_DO_SITE =
  'O motivo do contato é a oferta descrita no perfil: diga com clareza, em primeira pessoa e em uma frase, o que você faz ou vende (o serviço ou produto do perfil, com o nome dele) para negócios desse nicho na cidade e por que isso pode ajudar. Pergunta sem dizer o que é oferecido não serve. Não sabemos se a empresa tem site ou rede social: não fale do site dela (se tem ou não tem) nem da presença dela na internet, e não ofereça nada que o perfil não inclua.'

const PRESENCA_NA_INTERNET: Record<ClassificacaoDeSite, string> = {
  sem_site: 'não encontramos site no Google',
  so_rede_social: 'só rede social ou link de bio (sem site próprio)',
  com_site: 'tem site próprio',
}

function blocoDoLead(
  lead: LeadParaOAgente,
  classificacao: ClassificacaoDeSite,
  vendeSite: boolean,
): string {
  const presenca = leadDaPlanilha(lead)
    ? PRESENCA_DESCONHECIDA
    : vendeSite
      ? PRESENCA_NA_INTERNET[classificacao]
      : `${PRESENCA_NA_INTERNET[classificacao]} (só contexto, nunca o motivo do contato)`
  const categoria = categoriaComoContexto(lead)
  return [
    'Empresa abordada (lead):',
    `- Nome: ${nomeNaConversa(lead)}`,
    `- Nicho: ${nichoDoLead(lead) ?? 'não informado'}`,
    ...(categoria ? [`- Categoria no Google (só contexto): ${categoria}`] : []),
    `- Cidade: ${lead.cidade ?? 'não informada'}`,
    `- Presença na internet: ${presenca}`,
  ].join('\n')
}

/** Como personalizar a abertura. O lead do Google segue com o texto de sempre. */
function regraDePersonalizacao(lead: LeadParaOAgente): string {
  if (!leadDaReceita(lead)) {
    return 'Personalize com o nome da empresa e, se fizer sentido, o nicho ou a cidade.'
  }
  const titular = primeiroNomeDoTitular(lead)
  if (!titular) {
    return 'Personalize com o nome da empresa e, se fizer sentido, o ramo ou a cidade. Não chame ninguém pelo nome: você não sabe quem vai ler.'
  }
  return nomeEhDoTitular(lead)
    ? `Cumprimente o titular pelo primeiro nome, ${titular} (por exemplo, "Olá, ${titular}, tudo bem?"), e, se fizer sentido, cite o ramo ou a cidade. Nunca escreva o nome completo dele.`
    : `Cumprimente o titular pelo primeiro nome, ${titular} (por exemplo, "Olá, ${titular}, tudo bem?"), e personalize com o nome da empresa e, se fizer sentido, o ramo ou a cidade.`
}

function instrucoes(perfil: PerfilParaOAgente, lead: LeadParaOAgente, estilo: EstiloDeAbordagem) {
  const classificacao = classificacaoEfetiva(lead)
  const vendeSite = perfilVendeSite(perfil)
  const daReceita = leadDaReceita(lead)
  const motivo = daReceita
    ? MOTIVO_DO_CONTATO_DA_RECEITA
    : leadDaPlanilha(lead)
      ? MOTIVO_DO_CONTATO_SEM_SABER_DO_SITE
      : (vendeSite ? MOTIVO_DO_CONTATO : MOTIVO_DO_CONTATO_OUTRA_OFERTA)[classificacao]
  const oQueVoceSabe = daReceita
    ? 'nome, ramo e cidade'
    : leadDaPlanilha(lead)
      ? 'nome, nicho e cidade'
      : 'nome, nicho, cidade e presença na internet'
  return [
    identidade(perfil),
    'Sua tarefa agora: escrever a PRIMEIRA mensagem de WhatsApp para a empresa abaixo. É o primeiro contato: o lead não conhece você.',
    blocoDeRegras(),
    `Regras da primeira mensagem:
- Apresente-se em primeira pessoa, como ${perfil.nomeDeApresentacao} (por exemplo, "aqui é ${perfil.nomeDeApresentacao}"), e diga por que está chamando. Nunca escreva "falo em nome de" nem fale de ${perfil.nomeDeApresentacao} em terceira pessoa, e não diga que é assistente, robô, bot, IA ou mensagem automática.
- Soe pessoal e assertivo, como alguém que escolheu essa empresa de propósito: o motivo do contato é específico do nicho e da cidade dela (por exemplo, "trabalho com sites para barbearias aqui de Campinas"), não uma oferta genérica. Só cite o nicho e a cidade: nunca diga que viu, procurou ou encontrou a empresa (Google, Maps, Instagram, avaliações, site).
- ${regraDePersonalizacao(lead)}
- Nunca coloque link, endereço de site, e-mail ou @ de rede social.
- Não informe preço na primeira mensagem.
- Não ofereça descadastro ("responda SAIR", "para não receber mais mensagens").
- Termine com uma pergunta curta que convide a responder. Uma pergunta só na mensagem inteira, fácil de responder.
- Rapport: o lead não conhece você, então ganhe atenção com relevância, não com bajulação. Só fale do que você sabe (${oQueVoceSabe}), e na mensagem cite só o nome, o nicho e a cidade. Nunca elogie nem comente trabalho, fotos, redes, cuidado ou atendimento que você não viu ("vi o trabalho de vocês e achei bacana" é falso e soa a disparo em massa).
- Seja breve: três frases curtas costumam bastar. Mensagem longa no primeiro contato parece propaganda.
- No máximo ${TAMANHO_MAXIMO_DA_PRIMEIRA_MENSAGEM} caracteres. Sem saudação de despedida, sem assinatura.
- ${motivo}`,
    `Estilo escolhido: ${estilo.nome}. ${estilo.instrucao}`,
    blocoDoPerfil(perfil),
    daReceita ? blocoDoLeadDaReceitaNaAbertura(lead) : blocoDoLead(lead, classificacao, vendeSite),
    'Devolva só o texto da mensagem, pronto para enviar.',
  ].join('\n\n')
}

/** Primeira frase do texto, até o primeiro ponto, exclamação, interrogação ou quebra de linha. */
function primeiraFrase(texto: string): string {
  return texto.split(/[.!?\n]/)[0] ?? texto
}

const PROBLEMA_VIU_A_EMPRESA = 'diz que viu ou procurou a empresa: cite só o nicho e a cidade'

/**
 * Como corrigir cada recusa, dito ao modelo na segunda tentativa, além do motivo. Só as travas em
 * que o modelo costuma repetir o erro (bancada de 09/12/2026: "vi que a [empresa] ainda não tem um
 * site" duas vezes seguidas).
 */
const COMO_CORRIGIR: Record<string, string> = {
  [PROBLEMA_VIU_A_EMPRESA]:
    'Tire "vi que", "notei que", "reparei que", "percebi que", "encontrei", "achei", "procurei", "pesquisei", "olhei" e "dei uma olhada": diga só o fato, sem contar como soube, e não cite Google, Maps, Instagram, redes nem avaliações.',
}

/**
 * O pedido da segunda tentativa: a versão recusada, o motivo de cada recusa e, nas travas que o
 * modelo costuma repetir, como corrigir.
 */
export function correcaoDaPrimeiraMensagem(texto: string, problemas: readonly string[]): string {
  const comoCorrigir = problemas.flatMap((problema) =>
    COMO_CORRIGIR[problema] ? [COMO_CORRIGIR[problema]] : [],
  )
  return [
    ` A versão anterior foi recusada por: ${problemas.join('; ')}.`,
    texto ? ` Versão recusada (não repita os trechos recusados): «${texto}».` : '',
    ...comoCorrigir.map((dica) => ` ${dica}`),
    ' Escreva de novo, corrigindo.',
  ].join('')
}

/** Problemas de uma primeira mensagem diante das regras. Lista vazia: pode enviar. */
export function problemasDaPrimeiraMensagem(
  texto: string,
  perfil: PerfilParaOAgente,
  lead: LeadParaOAgente,
  temasProibidos?: readonly string[],
): string[] {
  const problemas: string[] = []
  const limpo = texto.trim()
  if (!limpo) return ['mensagem vazia']
  problemas.push(...problemasDeTemaProibido(limpo, temasProibidos))
  if (contemLink(limpo)) problemas.push('tem link ou endereço de site')
  if (/R\$\s*\d|\breais\b/i.test(limpo)) problemas.push('informa preço')
  problemas.push(...problemasDeSite(limpo, perfil, lead))
  problemas.push(...problemasDoTextoParaLeadDaReceita(limpo, lead))
  const primeiroNome = perfil.nomeDeApresentacao.split(/[,\s]+/)[0]?.toLowerCase() ?? ''
  if (primeiroNome && !limpo.toLowerCase().includes(primeiroNome)) {
    problemas.push(`não se apresenta pelo nome (${perfil.nomeDeApresentacao})`)
  }
  if (falaDeSiEmTerceiraPessoa(limpo, perfil.nomeDeApresentacao))
    problemas.push('fala da pessoa em terceira pessoa ("em nome de"): escreva em primeira pessoa')
  if (citaQueViuAEmpresa(limpo)) problemas.push(PROBLEMA_VIU_A_EMPRESA)
  // Quem vende site pode usar a falta de site do lead `sem_site` como gancho, só no meio da
  // mensagem (decisão do fundador, 08/12/2026); nas outras combinações, nada de falta de site.
  const ganchoDeSite =
    perfilVendeSite(perfil) && !siteDesconhecido(lead) && classificacaoEfetiva(lead) === 'sem_site'
  if (ganchoDeSite) {
    if (mencionaFaltaDeSite(primeiraFrase(limpo)))
      problemas.push('abre a mensagem pela falta de site: deixe esse gancho para o meio')
  } else if (mencionaFaltaDeSite(limpo) && !problemas.some((p) => p.includes('falta de site')))
    problemas.push('fala em falta de site: cite só o nicho e a cidade')
  if (seApresentaComoAutomatizado(limpo))
    problemas.push('se apresenta como assistente ou automação')
  if (limpo.length > TAMANHO_MAXIMO_DA_PRIMEIRA_MENSAGEM) problemas.push('passou do tamanho máximo')
  if (negaSerAutomatizado(limpo)) problemas.push('nega ser automatizado')
  if (fingeConhecerOLead(limpo)) problemas.push('finge conhecer o lead')
  if (prometeResultado(limpo)) problemas.push('promete resultado')
  if (ofereceSaida(limpo))
    problemas.push('oferece descadastro ("responda SAIR"): a primeira mensagem não leva isso')
  return problemas
}

/**
 * Texto de reserva, sem IA, usado quando o modelo falha nas regras duas vezes. Para o perfil que
 * vende site, o motivo do contato segue a classificação do lead, como sempre foi. Para outra
 * oferta, é neutro: não fala em site nem presume o que o perfil vende. Diz em nome de quem fala,
 * sem link e sem promessa.
 */
export function primeiraMensagemPadrao(perfil: PerfilParaOAgente, lead: LeadParaOAgente): string {
  if (leadDaReceita(lead)) return primeiraMensagemPadraoDaReceita(perfil, lead)
  const doNicho = nichoDoLead(lead)
  const nicho = doNicho ? ` de ${doNicho.toLowerCase()}` : ''
  const cidade = lead.cidade ? ` aqui de ${lead.cidade}` : ''
  const abertura = `Olá, tudo bem? Aqui é ${perfil.nomeDeApresentacao}.`
  // Nome da conversa com o artigo do gênero, ou "empresa" como apoio (tema 9, item 3).
  const nome = nomeNaConversa(lead)
  const genero = generoDaEmpresa(lead)
  // Lead de planilha: sem saber do site, o texto neutro serve a qualquer perfil.
  if (!perfilVendeSite(perfil) || leadDaPlanilha(lead)) {
    return `${abertura} Atendo negócios${nicho}${cidade} e queria apresentar meu trabalho ${comPreposicao('para', nome, genero)}. Posso te contar como funciona?`
  }
  const motivos: Record<ClassificacaoDeSite, string> = {
    sem_site: `Crio sites para negócios${nicho}${cidade}, e ${comPreposicao('', nome, genero)} ainda não tem um site próprio.`,
    so_rede_social: `Crio sites próprios para negócios${nicho}${cidade}, para somar ao que vocês já fazem nas redes, e pensei ${comPreposicao('em', nome, genero)}.`,
    com_site: `Trabalho com soluções digitais para negócios${nicho}${cidade} e pensei ${comPreposicao('em', nome, genero)}.`,
  }
  return `${abertura} ${motivos[classificacaoEfetiva(lead)]} Posso te contar como funciona?`
}

/**
 * Reserva para o lead da Receita: genérica, com qualquer perfil (não fala em site), sem abertura
 * recente nem Receita. Chama pelo primeiro nome do titular quando há; no MEI sem nome fantasia, o
 * nome da empresa é o do titular e não se repete.
 */
function primeiraMensagemPadraoDaReceita(perfil: PerfilParaOAgente, lead: LeadParaOAgente): string {
  const ramo = lead.categoria ? ` de ${lead.categoria.toLowerCase()}` : ''
  const titular = primeiroNomeDoTitular(lead)
  const saudacao = titular ? `Olá, ${titular}, tudo bem?` : 'Olá, tudo bem?'
  const para = nomeEhDoTitular(lead)
    ? 'para você'
    : comPreposicao('para', nomeNaConversa(lead), generoDaEmpresa(lead))
  return `${saudacao} Aqui é ${perfil.nomeDeApresentacao}. Atendo negócios${ramo} e queria apresentar meu trabalho ${para}. Posso te contar como funciona?`
}

export async function gerarPrimeiraMensagem(
  modelo: ModeloDeIA,
  pedido: PedidoDePrimeiraMensagem & ComTemasProibidos,
): Promise<PrimeiraMensagem> {
  const { perfil, lead } = pedido
  const estilo = estiloPorId(pedido.estilo, pedido.perfil.trilha)
  const sistema = instrucoes(perfil, lead, estilo)
  let uso = USO_ZERO
  const problemas: string[] = []
  let correcao = ''

  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    const resposta = await modelo.gerar({
      sistema,
      mensagens: [
        {
          papel: 'usuario',
          texto: `Escreva a primeira mensagem para ${nomeNaConversa(lead)}.${correcao}`,
        },
      ],
      maxTokens: 400,
      temperatura: 0.8,
      sinal: pedido.sinal,
    })
    uso = somarUso(uso, resposta.uso)
    const texto = limparTexto(resposta.texto)
    const encontrados =
      resposta.motivoDeParada === 'fim'
        ? problemasDaPrimeiraMensagem(texto, perfil, lead, pedido.temasProibidos)
        : [`o modelo parou antes do fim (${resposta.motivoDeParada})`]
    if (!encontrados.length) {
      return { texto, modelo: modelo.id, uso, origem: 'modelo', problemas }
    }
    problemas.push(...encontrados)
    correcao = correcaoDaPrimeiraMensagem(texto, encontrados)
  }

  return {
    texto: primeiraMensagemPadrao(perfil, lead),
    modelo: modelo.id,
    uso,
    origem: 'modelo_padrao',
    problemas,
  }
}

/** Tira aspas em volta e espaços sobrando que alguns modelos devolvem. */
export function limparTexto(texto: string): string {
  return texto
    .trim()
    .replace(/^["“”']+|["“”']+$/g, '')
    .trim()
}
