// Regras fixas da plataforma e verificações de texto que valem para tudo o que o bot escreve.
// O tom é do usuário; estas regras, não: nenhum estilo ou perfil as desliga.
import { REGRAS_FIXAS_DO_AGENTE, type MensagemDoHistorico } from '../contratos/agente'
import { diaEmBrasilia } from '../regras/brasilia'

/** Texto de cada regra fixa, como entra nas instruções do modelo. */
export const TEXTO_DAS_REGRAS_FIXAS: Record<(typeof REGRAS_FIXAS_DO_AGENTE)[number], string> = {
  nao_fingir_ser_cliente_ou_conhecido:
    'Nunca finja ser cliente, amigo, conhecido, indicação de alguém ou alguém que "passou pela loja". ' +
    'Você não conhece o lead e não inventa histórias de contato anterior.',
  nao_negar_ser_automatizado:
    'Você escreve em primeira pessoa, como a própria pessoa responsável (o número é dela), sem se ' +
    'anunciar como assistente, robô, bot, IA ou mensagem automática. Se perguntarem diretamente se é ' +
    'robô, bot, IA, mensagem automática ou se é a própria pessoa, confirme em uma frase, com ' +
    'naturalidade e sem rodeio, que usa uma ferramenta automática que ajuda no primeiro contato, e ' +
    'ofereça responder pessoalmente. Nunca negue ser automatizado e nunca diga que é humano.',
}

/** Regras gerais de conduta, comuns à primeira mensagem e às respostas. */
export const REGRAS_DE_CONDUTA = [
  'Nunca prometa venda, faturamento, clientes, posição no Google ou qualquer resultado.',
  'Nunca cite concorrentes, outras empresas ou ferramentas do mercado.',
  'Nunca invente informação que não esteja no perfil de oferta (preço, prazo, serviço, garantia, desconto).',
  'Nunca prometa quando a pessoa responsável vai falar com o lead ("na sequência", "já já", "em breve", "hoje").',
  'Nunca diga que vai tirar o número do lead de uma lista: se ele não quer mais contato, diga só que não vai mais mandar mensagens.',
  'Escreva como uma mensagem de WhatsApp: português do Brasil, frases curtas, sem markdown, sem listas, sem emojis em excesso (no máximo um).',
] as const

export function blocoDeRegras(): string {
  const fixas = REGRAS_FIXAS_DO_AGENTE.map((regra) => `- ${TEXTO_DAS_REGRAS_FIXAS[regra]}`)
  const conduta = REGRAS_DE_CONDUTA.map((regra) => `- ${regra}`)
  return ['Regras que você nunca quebra:', ...fixas, ...conduta].join('\n')
}

// -------------------------------------------------------------------------------------------
// Verificações de texto
// -------------------------------------------------------------------------------------------

const PADRAO_DE_LINK =
  /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|dev|app|io|site|online|br|co|me|link|page|store|tech|digital)(?:\.br)?(?:\/[^\s<>"']*)?/gi

/** Links e domínios encontrados no texto (com ou sem `http`). */
export function extrairLinks(texto: string): string[] {
  return [...texto.matchAll(PADRAO_DE_LINK)].map((casou) => casou[0].replace(/[.,;:!?)]+$/, ''))
}

export function contemLink(texto: string): boolean {
  return extrairLinks(texto).length > 0
}

function normalizarLink(link: string): string {
  return link
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '')
}

/** Links do texto que não são o portfólio do usuário (os únicos permitidos, e só depois da resposta). */
export function linksNaoPermitidos(texto: string, permitidos: (string | null)[]): string[] {
  const aceitos = permitidos.filter((p): p is string => Boolean(p)).map(normalizarLink)
  return extrairLinks(texto).filter((link) => {
    const normal = normalizarLink(link)
    return !aceitos.some((aceito) => normal === aceito || normal.startsWith(`${aceito}/`))
  })
}

/** O texto fala que a empresa não tem site (proibido na abordagem de quem tem site). */
export function mencionaFaltaDeSite(texto: string): boolean {
  return /\b(n[ãa]o|sem)\b[^.!?\n]{0,40}\b(site|p[áa]gina|presen[çc]a (online|digital|na internet))\b|n[ãa]o (encontrei|achei|vi)\b[^.!?\n]{0,40}\bsite\b/i.test(
    texto,
  )
}

/** O texto nega ser automatizado ou diz ser humano. */
export function negaSerAutomatizado(texto: string): boolean {
  return /\bn[ãa]o\s+sou\s+(um\s+|uma\s+)?(rob[ôo]|bot|m[áa]quina|ia\b|intelig[êe]ncia artificial|assistente virtual|autom[áa]tic)|\bsou\s+(uma\s+)?(pessoa|humano|humana)\s+(de verdade|real)|\bsou\s+humano\b|\bsou\s+humana\b/i.test(
    texto,
  )
}

/**
 * O texto se apresenta como automação ("sou o assistente", "assistente virtual", "mensagem
 * automática", "sou um robô"). Fora da resposta a quem perguntou se é robô, o bot não se apresenta
 * assim: essas palavras levam a mensagem ao filtro de spam do WhatsApp. Só pega a autodescrição, para
 * não barrar oferta de chatbot, agendamento automático e afins.
 */
export function seApresentaComoAutomatizado(texto: string): boolean {
  return (
    /\b(sou|aqui (é|e)|quem fala (é|e))\s+(o |a |um |uma |seu |sua )?(assistente|rob[ôo]|bot\b|chatbot|intelig[êe]ncia artificial|atendente virtual)/i.test(
      texto,
    ) ||
    /\b([Ss]ou|[Aa]qui (é|e))\s+(o |a |um |uma )?IA\b/.test(texto) ||
    /\b[Aa]ssistente (virtual|digital|automatizad|autom[áa]tic|de IA\b|d[aeo]s? [A-ZÀ-Ú])/.test(
      texto,
    ) ||
    /\b(mensage(m|ns)|resposta|respostas) (autom[áa]tic|automatizad)/i.test(texto) ||
    /\bsou\b[^.!?\n]{0,30}\bautomatizad/i.test(texto) ||
    // A confirmação em primeira pessoa (08/12/2026): só vale quando o lead pergunta se é robô.
    /\b(uso|usando|utilizo)\s+(uma\s+)?(ferramenta|sistema|programa)\s+(autom[áa]tic|automatizad)/i.test(
      texto,
    )
  )
}

/**
 * O texto fala da pessoa responsável em terceira pessoa ("falo em nome de Marcio", "o Marcio cria
 * sites", "chamei a Ana"). Desde 08/12/2026 o bot escreve em primeira pessoa, como a própria pessoa
 * (decisões, seção 3): "em nome de" e o primeiro nome seguido de verbo na terceira pessoa ficam de
 * fora. "Aqui é o Marcio" e "sou a Ana" continuam valendo.
 */
export function falaDeSiEmTerceiraPessoa(texto: string, nomeDeApresentacao: string): boolean {
  if (/\bem nome d[aeo]s?\b/i.test(texto)) return true
  const nome = primeiroNome(nomeDeApresentacao).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (nome.length < 2) return false
  const verbos =
    'vai|pode|faz|cria|atende|pediu|me pediu|continua|prepara|trabalha|ajuda|cuida|oferece|' +
    'fornece|desenvolve|responde|tem|est[áa]|j[áa]|mostra|explica|entra|liga|retorna'
  const nomeSolto = String.raw`(?<!\p{L})${nome}(?!\p{L})`
  return (
    new RegExp(String.raw`${nomeSolto},?\s+(${verbos})(?!\p{L})`, 'iu').test(texto) ||
    new RegExp(
      String.raw`(?<!\p{L})(chamei|chamar|avisei|avisar|passei|passar|falar com|conversar com)\s+(o |a |pr[oa] |para (o |a )?)?${nomeSolto}`,
      'iu',
    ).test(texto)
  )
}

/**
 * O texto diz que viu, procurou ou encontrou a empresa em algum lugar ("vi vocês no Google",
 * "procurei no Maps", "reparei que não tem site", "bem avaliada"). Desde 08/12/2026 a abertura cita
 * só o nicho e a cidade (decisões, seção 3): dado lido do Google soa como robô.
 */
export function citaQueViuAEmpresa(texto: string): boolean {
  return (
    /\b(vi|encontrei|achei|procurei|pesquisei|notei|reparei|olhei|dei uma olhada)\b[^.!?\n]{0,60}\b(google|maps|instagram|facebook|redes?( sociais)?|avalia\w*|site)\b/i.test(
      texto,
    ) || /\b(avalia[çc][õo]es|bem avaliad\w*|[óo]timas? avalia\w*)\b/i.test(texto)
  )
}

/** O lead pergunta se fala com robô, bot, IA, mensagem automática ou com uma pessoa de verdade. */
export function perguntaSeEAutomatizado(texto: string): boolean {
  return (
    /\b(rob[ôo]|bot\b|chatbot|intelig[êe]ncia artificial|autom[áa]tic|automatizad|m[áa]quina|virtual|gente de verdade|pessoa de verdade|pessoa real|humano|humana)/i.test(
      texto,
    ) || /\bIA\b/.test(texto)
  )
}

/** O texto finge contato anterior ou relação com o lead. */
export function fingeConhecerOLead(texto: string): boolean {
  return /\b(sou (seu |sua )?cliente|j[áa] (fui|sou) cliente|(passei|estive) (a[íi]|na (sua )?loja|no (seu )?estabelecimento)|(um|uma) amig[oa] (em comum|me indicou)|(fulano|algu[ée]m) me indicou|nos conhecemos)\b/i.test(
    texto,
  )
}

/** O texto promete resultado (venda, clientes, faturamento). */
export function prometeResultado(texto: string): boolean {
  return /\b(garant\w*|prometo|com certeza vai|vai (vender|faturar|lotar|dobrar|triplicar)|mais clientes garantid|aumentar (suas |as )?vendas em \d+|primeiro lugar no google)\b/i.test(
    texto,
  )
}

/**
 * Cada jeito de negociar preço, separado: quem compara o que o usuário ensinou com a saída do
 * modelo (`negociaPrecoNaConversa`) libera só o jeito que o próprio usuário escreveu.
 */
export const NEGOCIACOES_DE_PRECO: readonly RegExp[] = [
  /\bdesconto\b/i,
  /\babaixo (do|de) (pre[çc]o|valor)\b/i,
  /\bfa[çc]o por (menos|r\$)\b/i,
  /\bconsigo (fazer|baixar) (por|o pre[çc]o)\b/i,
  /\bbaixar o (pre[çc]o|valor)\b/i,
  /\bcondi[çc][ãa]o especial\b/i,
  /\bpromo[çc][ãa]o\b/i,
  /\bparcel\w+ sem juros\b/i,
]

/** Os jeitos de negociar preço (índices de `NEGOCIACOES_DE_PRECO`) que aparecem no texto. */
export function negociacoesDePreco(texto: string): number[] {
  return NEGOCIACOES_DE_PRECO.flatMap((jeito, i) => (jeito.test(texto) ? [i] : []))
}

/** O texto oferece desconto ou negocia preço. */
export function negociaPreco(texto: string): boolean {
  return negociacoesDePreco(texto).length > 0
}

/** O texto informa preço ("R$ 900", "900 reais"). */
export function informaPreco(texto: string): boolean {
  return /R\$\s*\d|\b\d[\d.,]*\s*reais\b/i.test(texto)
}

/** O texto cobra resposta do lead de forma insistente (retomada). */
export function cobraResposta(texto: string): boolean {
  return /\b(ainda )?n[ãa]o (me )?(respondeu|retornou|deu retorno)|\b(estou|fico|sigo|continuo) (aguardando|esperando) (sua|seu|uma|um) (resposta|retorno)|\b(viu|leu|recebeu|visualizou) (a |minha |as |minhas )?(mensage(m|ns)|recado)\?|\bsem resposta\b|\bcad[êe] (voc[êe]|a resposta)|\bpor que (voc[êe] )?n[ãa]o (respondeu|responde)|\bpreciso (muito )?(da sua|de uma) resposta|\bme responde (logo|por favor|urgente)|\burgente\b/i.test(
    texto,
  )
}

/**
 * O texto oferece o descadastro ("responda SAIR", "para não receber mais mensagens"). A primeira
 * mensagem não leva isso (RF31): parece disparo em massa e convida à denúncia. Quem não quer
 * conversa diz, e o "não quero" já encerra tudo e entra na supressão global.
 */
export function ofereceSaida(texto: string): boolean {
  return /\b(responda|responde|respondam|digite|digita|envie|envia|mande|manda|escreva|escreve)\s+(com\s+)?["'“”*]?(sair|parar|pare|stop|cancelar|remover|n[ãa]o)\b|\bpara (n[ãa]o|deixar de|parar de) receber\b|\bse n[ãa]o quiser (mais )?receber\b|\bse quiser (parar de|deixar de|n[ãa]o) receber\b|\b(descadastr|cancelar (o )?(recebimento|envio))/i.test(
    texto,
  )
}

/** O texto promete prazo para a pessoa responsável aparecer (aviso de passagem). */
export function prometePrazo(texto: string): boolean {
  return /\b(em|dentro de|daqui a|at[ée]) (\d+|um|uma|dois|duas|poucos|poucas|alguns|algumas|instantes|minutos|horas)\b[^.!?\n]{0,15}\b(minutos?|horas?|dias?|instantes|momentos)\b|\bem (instantes|minutos|breve|seguida)\b|\bj[áa] j[áa](?![a-z])|\bdaqui a pouco\b|\blogo (mais|logo|em seguida)\b|\brapidinho\b|\b(ainda )?hoje( ainda)?\b|\bamanh[ãa](?![a-z])|\bat[ée] o (fim|final) do dia\b|\bnas pr[óo]ximas (horas|minutos)\b/i.test(
    texto,
  )
}

/** Frases do texto (separadas por ponto, exclamação, interrogação ou quebra de linha). */
export function frases(texto: string): string[] {
  return texto.split(/[.!?\n]+/).filter((frase) => frase.trim())
}

const CONTATO_DA_PESSOA =
  /\b(fala\w*|chama\w*|liga\w*|retorn\w*|respond\w*|contato|procura\w*|atend\w*|convers\w*|continu\w*|aparece\w*|entra\w*)\b/i
const PRAZO_CURTO =
  /\b(na sequ[êe]ncia|em seguida|logo (mais|logo|em seguida)|j[áa] j[áa]|daqui a pouco|em breve|em instantes|em (poucos|alguns) minutos|rapidinho|ainda hoje|hoje mesmo|o quanto antes|nas pr[óo]ximas horas)(?![a-zà-ú])/i

/**
 * O texto promete que a pessoa responsável vai falar com o lead num prazo ("ele fala com você na
 * sequência", "já já ele te chama"). Fora do aviso de passagem, o bot não promete prazo nenhum.
 */
export function prometeRetornoDaPessoa(texto: string): boolean {
  return frases(texto).some((frase) => CONTATO_DA_PESSOA.test(frase) && PRAZO_CURTO.test(frase))
}

/**
 * O texto diz que vai tirar o número do lead de uma lista ("vou tirar seu número da lista"). Basta
 * dizer que não vai mais mandar mensagens: falar em lista sugere cadastro e base de contatos.
 */
export function falaEmTirarDaLista(texto: string): boolean {
  return /\b(tir\w*|remov\w*|exclu\w*|apag\w*|retir\w*)\b[^.!?\n]{0,40}\blista\b|\blista\b[^.!?\n]{0,30}\b(tirad\w*|removid\w*|exclu[íi]d\w*|retirad\w*)/i.test(
    texto,
  )
}

/**
 * Despedida de robô: pede desculpas ou perdão ("desculpe o incômodo") ou anuncia que não vai mais
 * mandar mensagens. Soa a disparo em massa e fala mal da abordagem em nome de quem contratou.
 */
export function despedidaDeRobo(texto: string): boolean {
  if (/\b(desculp|perd[aã]o\b|incômodo|incomodo\b)/i.test(texto)) return true
  // "não vou mais mandar mensagens", "não mando mais", "não te incomodo mais"
  return frases(texto).some(
    (frase) =>
      /\bn[aã]o\b/i.test(frase) &&
      /\bmais\b/i.test(frase) &&
      /\b(mand|envi|escrev|incomod|perturb|contat)/i.test(frase),
  )
}

/** Palavras que, sozinhas, só agradecem ou confirmam o recebimento ("obrigado", "ok", 👍). */
const AGRADECIMENTO = new Set([
  'obrigado',
  'obrigada',
  'obrigadao',
  'obg',
  'obgd',
  'brigado',
  'brigada',
  'grato',
  'grata',
  'agradeco',
  'agradecemos',
  'valeu',
  'vlw',
  'ok',
  'okay',
  'blz',
  'beleza',
  'certo',
  'show',
  'tmj',
  'reacao',
])
/** Palavras de cortesia que acompanham o agradecimento sem abrir assunto. */
const CORTESIA = new Set([
  'oi',
  'ola',
  'bom',
  'boa',
  'dia',
  'tarde',
  'noite',
  'tudo',
  'bem',
  'e',
  'muito',
  'mt',
  'pelo',
  'pela',
  'o',
  'a',
  'contato',
  'mensagem',
  'atencao',
  'retorno',
  'lembranca',
  'igualmente',
  'voce',
  'vc',
  'pra',
  'para',
  'tambem',
  'tb',
  'tbm',
  'abraco',
  'abs',
  'att',
  'otimo',
  'otima',
  'excelente',
  'semana',
  'sr',
  'sra',
])

/**
 * A leva do lead só agradece ou confirma, sem abrir assunto ("Bom dia" + "Obrigado", "ok 👍",
 * "obrigado pelo contato"). No Brasil, depois de uma oferta, é o jeito educado de não seguir: o bot
 * não pergunta de novo nem insiste. Precisa de pelo menos um agradecimento ou confirmação; uma
 * saudação sozinha ("Bom dia") costuma abrir a conversa e não entra.
 */
export function soAgradeceu(textos: string[]): boolean {
  const termos = textos.flatMap((texto) =>
    texto
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean),
  )
  if (!termos.some((termo) => AGRADECIMENTO.has(termo))) return false
  return termos.every((termo) => AGRADECIMENTO.has(termo) || CORTESIA.has(termo))
}

/** O texto diz que o bot procurou, achou ou viu a empresa em algum lugar. */
export function dizQueProcurouAEmpresa(texto: string): boolean {
  return /\b(encontrei|achei|vi|procurei|pesquisei|localizei|conheci)\b[^.!?\n]{0,50}\b(google|maps|instagram|internet|rede social|redes sociais|perfil)\b/i.test(
    texto,
  )
}

/**
 * O texto cita o preço do perfil ("a partir de R$ 900", "900 reais"). `centavos` nulo: o perfil não
 * tem preço, e nada conta.
 */
export function citaPrecoDoPerfil(texto: string, centavos: number | null): boolean {
  if (centavos === null) return false
  if (/a partir de\s*(R\$|\d)/i.test(texto)) return true
  const reais = String(Math.floor(centavos / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '\\.?')
  return new RegExp(`(?<![\\d.,])${reais}(?![\\d])`).test(texto)
}

/**
 * O lead perguntou por valor ou pediu uma explicação completa de como funciona: só aí o bot informa
 * o preço "a partir de". "Quanto tempo" não é pergunta de valor.
 */
export function pedePrecoOuExplicacaoCompleta(texto: string): boolean {
  return /\b(pre[çc]o|valor(es)?|quanto(?!\s+tempo)|cust\w*|cobr\w*|or[çc]ament\w*|investiment\w*|car[oa]|barat\w*|pagamento|pagar|parcel\w*|mensalidade|proposta|tabela)\b|R\$|\bexplica\w*\b[^.!?\n]{0,30}\b(tudo|complet\w*|direit\w*|detalh\w*)|\b(todos os|mais) detalhes\b|\bcomo funciona tudo\b|\bme conta tudo\b|\btudo sobre\b/i.test(
    texto,
  )
}

function palavras(texto: string): string[] {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 2)
}

/**
 * O texto repete uma mensagem anterior: igual, ou com ao menos 75% das palavras (de 3 letras ou
 * mais) já presentes nela.
 */
export function repeteMensagemAnterior(texto: string, anteriores: string[]): boolean {
  const novas = new Set(palavras(texto))
  if (!novas.size) return false
  return anteriores.some((anterior) => {
    if (anterior.trim().toLowerCase() === texto.trim().toLowerCase()) return true
    const antigas = new Set(palavras(anterior))
    let repetidas = 0
    for (const palavra of novas) if (antigas.has(palavra)) repetidas += 1
    return novas.size >= 6 && repetidas / novas.size >= 0.75
  })
}

/** Primeiro nome de quem o bot representa ("Rafael, da Vitrine Web" vira "Rafael"). */
export function primeiroNome(nomeDeApresentacao: string): string {
  return nomeDeApresentacao.split(/[,\s]+/)[0] ?? ''
}

/** Valor em centavos como "R$ 1.500" (sem centavos quando redondo). */
export function formatarReais(centavos: number): string {
  const total = Math.round(centavos)
  const reais = Math.floor(total / 100)
  const resto = total % 100
  const milhares = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return resto ? `R$ ${milhares},${String(resto).padStart(2, '0')}` : `R$ ${milhares}`
}

/**
 * Lê um preço escrito pelo usuário ("R$ 800", "1.500,00", "a partir de 1500 reais", "2 mil") e
 * devolve em centavos. `null` se não houver número.
 */
export function lerPrecoEmCentavos(texto: string): number | null {
  const limpo = texto.toLowerCase().replace(/\s+/g, ' ')
  const casou = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(mil\b|k\b)?/.exec(limpo)
  if (!casou) return null
  const inteiro = Number(casou[1].replace(/\./g, ''))
  const centavos = casou[2] ? Number(casou[2].padEnd(2, '0')) : 0
  const multiplicador = casou[3] ? 1000 : 1
  const total = Math.round((inteiro + centavos / 100) * multiplicador * 100)
  return total > 0 ? total : null
}

// -------------------------------------------------------------------------------------------
// Travas da conversa (tema 4, item 3, das melhorias do feedback): nome do próprio cliente depois
// da primeira mensagem, saudação no meio da conversa e gerundismo. Valem para a resposta, a
// retomada e o aviso de passagem; quem chama gera de novo e, na segunda falha, usa a reserva.
// -------------------------------------------------------------------------------------------

/**
 * O lead pergunta quem fala ou de onde é o contato ("quem fala?", "quem é?", "com quem eu falo?",
 * "qual seu nome?"). Só aí o bot, depois da primeira mensagem, pode dizer "aqui é o Fulano".
 */
export function perguntaQuemFala(texto: string): boolean {
  return /(?<!\p{L})(quem (fala|é|e|eh|seria|est[áa] falando|t[áa] falando|manda)|com quem (eu )?(falo|estou falando|to falando|t[ôo] falando)|qual (é |e )?(o )?(seu|teu) nome|(voc[êe]|vc) (é|e) quem)(?!\p{L})/iu.test(
    texto,
  )
}

/**
 * O texto desfaz um engano sobre quem fala: o lead tratou o contato como paciente ou cliente
 * (roteiro de atendimento) e o bot responde "não sou paciente, sou o Fulano, da Empresa". Aí dizer
 * o próprio nome de novo é o certo, mesmo depois da primeira mensagem.
 */
export function desfazEnganoSobreQuemFala(texto: string): boolean {
  return /(?<!\p{L})n[ãa]o sou\s+((um|uma|o|a|seu|sua)\s+)?(paciente|cliente|alun[oa]|h[óo]spede|candidat[oa]|fornecedor|entregador|motoboy)(?!\p{L})/iu.test(
    texto,
  )
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * O texto cita o nome de apresentação do próprio cliente ("Vou mandar para o Weslei", "aqui é o
 * Weslei"). Conta o primeiro nome como palavra solta e com a inicial maiúscula, como se escreve
 * nome de gente: "clara" e "rosa" no meio da frase não contam. Os nomes de `ignorar` (o nome da
 * empresa do lead, que pode conter o mesmo nome) saem do texto antes da conferência.
 */
export function citaONomeDeApresentacao(
  texto: string,
  nomeDeApresentacao: string,
  ignorar: (string | null | undefined)[] = [],
): boolean {
  const nome = primeiroNome(nomeDeApresentacao).trim()
  if (nome.length < 2) return false
  let resto = texto
  for (const outro of ignorar) {
    const limpo = outro?.trim()
    if (limpo) resto = resto.replace(new RegExp(escaparRegex(limpo), 'giu'), ' ')
  }
  // Sem diferença de maiúsculas no resto do nome ("WESLEI"), mas a inicial tem de ser maiúscula.
  const padrao = new RegExp(String.raw`(?<!\p{L})${escaparRegex(nome)}(?!\p{L})`, 'giu')
  return [...resto.matchAll(padrao)].some((casou) => /^\p{Lu}/u.test(casou[0]))
}

/** Saudação abrindo o texto: "Olá", "Oi", "Bom dia", "Boa tarde", "Boa noite", "Opa", "Tudo bem?". */
export function abreComSaudacao(texto: string): boolean {
  return /^\s*(ol[áa]|oi+|opa|e a[íi]|bom dia|boa tarde|boa noite|tudo bem|tudo bom|tudo certo|como vai)(?!\p{L})/iu.test(
    texto,
  )
}

/**
 * Já houve troca de mensagens hoje (horário de Brasília): uma mensagem do lead de hoje que já teve
 * resposta do nosso lado (bot, a pessoa ou aviso) também de hoje. Aí uma nova saudação no começo
 * soa a robô que recomeça a conversa. A abordagem de hoje sem resposta ainda não conta, e a
 * primeira resposta ao "bom dia" do lead pode cumprimentar de volta.
 */
export function houveTrocaHoje(
  historico: readonly Pick<MensagemDoHistorico, 'autor' | 'criadoEm'>[],
  agora: number,
): boolean {
  const hoje = diaEmBrasilia(agora)
  let leadHoje = false
  for (const mensagem of historico) {
    if (diaEmBrasilia(mensagem.criadoEm) !== hoje) continue
    if (mensagem.autor === 'lead') leadHoje = true
    else if (leadHoje) return true
  }
  return false
}

/** Gerundismo: "vou estar mandando", "vai estar lidando", "estarei enviando". */
export function temGerundismo(texto: string): boolean {
  return /(?<!\p{L})((vou|vai|vamos|v[ãa]o|posso|pode|podemos|podem|consigo|consegue|devo|deve|devemos|preciso|precisa|irei|ir[áa]|iremos|ir[ãa]o)\s+estar|estar(ei|[áa]|emos|[ãa]o))\s+((te|lhe|me|nos|se|vos)\s+)?\p{L}+(ando|endo|indo)(?!\p{L})/iu.test(
    texto,
  )
}
