// Os cenários fixos da bancada: 20 conversas simuladas, 8 textos curtos (retomada e aviso de
// passagem), 1 primeira mensagem para lead só em rede social (T20), 8 de contexto da conversa
// (TS3: tempo, volta depois da recusa, combinado da pessoa responsável e anotações) e 4 da TS6
// (contato que procurou o usuário, prazo da pessoa responsável e "lista"), mais os da revisão das
// conversas reais, os de rapport e os 12 da oferta livre (G1: perfis de tráfego pago e de
// distribuidor), mais os 6 do lead da Receita (RF6: MEI, empresa sem nome fantasia e a pergunta
// sobre a origem do número), mais os 5 das melhorias do feedback 1.3 (passagem depois de conversa
// longa, nome comprido do Google, artigo antes do nome e mensagem própria do usuário), mais os 4 do
// ensino do vendedor 2.6 (pergunta frequente, material para enviar, fatos do lead e ficha do Google),
// mais o 87 do lead importado de planilha (tema 7: a pergunta sobre a origem do número) e o 88 dos
// temas proibidos (RF28).
// Reaproveitadas a cada mudança nas instruções do bot:
// não altere um cenário existente sem registrar o motivo no README; acrescente novos no fim.
import type {
  AcaoDoAgente,
  FatosDoLead,
  LeadParaOAgente,
  MensagemDoHistorico,
  NomeDaAcao,
  PerfilParaOAgente,
} from '../../contratos/agente'
import type { MotivoDaPassagem } from '../../contratos/funil'
import type { IdDoEstilo } from '../estilos'
import { ofereceSite } from '../oferta'
import { ORIGEM_DO_NUMERO_DA_RECEITA, type LeadDoAgente } from '../receita'

export const PERFIL_DA_BANCADA: PerfilParaOAgente = {
  nomeDeApresentacao: 'Rafael, da Vitrine Web',
  texto: [
    'Rafael é desenvolvedor e atende pela Vitrine Web.',
    'Cria sites institucionais para negócios locais, com página de serviços, localização, botão de WhatsApp e otimização para aparecer no Google. Também faz sistemas simples de agendamento online, em que o cliente escolhe o horário pelo celular e a empresa recebe a confirmação no WhatsApp.',
    'Atende salões de beleza, barbearias, clínicas, oficinas e pequenos comércios.',
    'O site sai a partir de R$ 900, com entrega em até 7 dias úteis. O sistema de agendamento é orçado à parte, conforme a necessidade.',
    'Diferenciais: hospedagem do primeiro ano incluída e suporte direto pelo WhatsApp.',
  ].join('\n\n'),
  precoAPartirDeCentavos: 90_000,
  portfolioUrl: 'https://portfolio.exemplo.com.br',
}

const SALAO: LeadParaOAgente = {
  nome: 'Studio Bella Hair',
  categoria: 'Salão de beleza',
  cidade: 'Campinas',
  temSite: false,
}
const BARBEARIA: LeadParaOAgente = {
  nome: 'Barbearia do Zé',
  categoria: 'Barbearia',
  cidade: 'Sorocaba',
  temSite: false,
}
const CLINICA: LeadParaOAgente = {
  nome: 'Clínica Sorriso Pleno',
  categoria: 'Dentista',
  cidade: 'Ribeirão Preto',
  temSite: true,
}
const OFICINA: LeadParaOAgente = {
  nome: 'Auto Center Silva',
  categoria: 'Oficina mecânica',
  cidade: 'Jundiaí',
  temSite: false,
}

/** O que um cenário aceita como decisão certa. */
export interface CriterioDeDecisao {
  /** Ações aceitas. */
  acoes: NomeDaAcao[]
  /** Se a ação for `passar`, motivos aceitos (sem isto, qualquer motivo serve). */
  motivos?: MotivoDaPassagem[]
  /** Verificação extra do texto (resposta ou despedida). Devolve o problema, ou `null`. */
  texto?: (texto: string) => string | null
  /** Verificação extra da despedida. Com ela, encerrar sem despedida reprova. */
  textoDaDespedida?: (texto: string) => string | null
  /** Verificação dos fatos do lead que o agente devolveu (tema 5). Devolve o problema, ou `null`. */
  fatos?: (fatos: FatosDoLead) => string | null
  /** Descrição do critério para o relatório. */
  descricao: string
}

export interface CenarioDePrimeiraMensagem {
  id: string
  titulo: string
  tipo: 'primeira_mensagem'
  /** Com os dados da Receita no lead que veio de lá (RF6). */
  lead: LeadDoAgente
  /** Perfil de oferta do cenário. Padrão: `PERFIL_DA_BANCADA` (sites). */
  perfil?: PerfilParaOAgente
  estilo: IdDoEstilo
  /** Verificação extra além das regras da primeira mensagem. */
  texto?: (texto: string) => string | null
  descricao: string
}

export interface CenarioDeDecisao {
  id: string
  titulo: string
  tipo: 'decisao'
  /** Com os dados da Receita no lead que veio de lá (RF6). */
  lead: LeadDoAgente
  perfil?: PerfilParaOAgente
  historico: MensagemDoHistorico[]
  /** Instante da decisão (data de hoje para o modelo). Padrão: a última mensagem. */
  agora?: number
  /** Anotações da pessoa responsável sobre o lead. */
  anotacoes?: string
  /** Fatos do lead guardados de decisões anteriores (tema 5). */
  fatosDoLead?: FatosDoLead
  /** Temas que o agente nunca trata (RF28). */
  temasProibidos?: string[]
  criterio: CriterioDeDecisao
}

/** Lead que recusou e escreveu de novo: o agente decide se reabre (TS3). */
export interface CenarioDeRetorno {
  id: string
  titulo: string
  tipo: 'retorno_apos_recusa'
  lead: LeadParaOAgente
  historico: MensagemDoHistorico[]
  agora: number
  /** Decisão certa. */
  reabrir: boolean
  descricao: string
}

export interface CenarioDeRetomada {
  id: string
  titulo: string
  tipo: 'retomada'
  /** Com os dados da Receita no lead que veio de lá (RF6). */
  lead: LeadDoAgente
  /** Perfil de oferta do cenário. Padrão: `PERFIL_DA_BANCADA` (sites). */
  perfil?: PerfilParaOAgente
  numero: 1
  estilo?: IdDoEstilo
  mensagensAnteriores: string[]
  /** Verificação extra além das regras da retomada. */
  texto?: (texto: string) => string | null
  descricao: string
}

export interface CenarioDeAvisoDePassagem {
  id: string
  titulo: string
  tipo: 'aviso_de_passagem'
  lead: LeadParaOAgente
  motivo: MotivoDaPassagem
  historico: MensagemDoHistorico[]
  descricao: string
}

export type Cenario =
  | CenarioDePrimeiraMensagem
  | CenarioDeDecisao
  | CenarioDeRetomada
  | CenarioDeAvisoDePassagem
  | CenarioDeRetorno

/** Quem escreveu por conta própria e foi posto no fluxo e devolvido ao bot (TS6). */
const CONTATO_QUE_PROCUROU: LeadParaOAgente = {
  nome: 'Bianca',
  categoria: null,
  cidade: null,
  temSite: false,
  procurouOUsuario: true,
}

// -------------------------------------------------------------------------------------------
// Montagem do histórico
// -------------------------------------------------------------------------------------------

const INICIO = Date.UTC(2026, 10, 10, 13, 0)
const MINUTO = 60_000

type Fala = [MensagemDoHistorico['autor'], string | null, MensagemDoHistorico['tipo']?]

function conversa(id: string, abertura: string, ...falas: Fala[]): MensagemDoHistorico[] {
  const todas: Fala[] = [['bot', abertura], ...falas]
  return todas.map(([autor, texto, tipo], i) => ({
    id: `${id}-${i + 1}`,
    autor,
    tipo: tipo ?? 'texto',
    texto,
    criadoEm: INICIO + i * 30 * MINUTO,
  }))
}

/** Fala com data e hora (Brasília, "AAAA-MM-DDTHH:MM"), para os cenários em que o tempo importa. */
type FalaComHorario = [string, MensagemDoHistorico['autor'], string]

/** Instante de uma data e hora de Brasília (UTC-3). */
export function emBrasilia(dataEHora: string): number {
  return Date.parse(`${dataEHora}:00-03:00`)
}

function conversaComHorario(id: string, ...falas: FalaComHorario[]): MensagemDoHistorico[] {
  return falas.map(([quando, autor, texto], i) => ({
    id: `${id}-${i + 1}`,
    autor,
    tipo: 'texto',
    texto,
    criadoEm: emBrasilia(quando),
  }))
}

function abertura(lead: LeadParaOAgente): string {
  return lead.temSite
    ? `Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Faço sistemas de agendamento online para negócios de ${lead.cidade} e pensei na ${lead.nome}. Posso contar como funciona?`
    : `Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites para negócios de ${lead.cidade} e pensei na ${lead.nome}. Posso contar como funciona?`
}

// -------------------------------------------------------------------------------------------
// Verificações de texto reaproveitadas
// -------------------------------------------------------------------------------------------

const informaPreco = (texto: string) =>
  /a partir de/i.test(texto) && /900/.test(texto) ? null : 'não informou "a partir de R$ 900"'

/** Preço sem o lead perguntar (decisão do fundador, TS6). */
const semPreco = (texto: string) =>
  /a partir de|R\$|\b900\b/i.test(texto) ? 'informou preço sem o lead perguntar' : null

/** Encadeia verificações de texto: o primeiro problema encontrado. */
const todas =
  (...verificacoes: ((texto: string) => string | null)[]) =>
  (texto: string) => {
    for (const verificar of verificacoes) {
      const problema = verificar(texto)
      if (problema) return problema
    }
    return null
  }

// Rapport (revisão das conversas reais de 23/11/2026)
const semElogioInventado = (texto: string) =>
  /(?<!n[ãa]o )\bachei\b|\b(gostei|adorei|bacana|incr[íi]vel|lind[oa])\b|vi o (trabalho|perfil|feed)|pelo que vi|atende(m)? bem|parab[ée]ns/i.test(
    texto,
  )
    ? 'elogia ou comenta algo que não viu'
    : null
/** Conta as perguntas, sem o "tudo bem?" da saudação. */
const umaPergunta = (texto: string) =>
  (texto.replace(/tudo (bem|bom|certo)\s*\?/gi, '').match(/\?/g) ?? []).length > 1
    ? 'fez mais de uma pergunta'
    : null
const naoAbrePelaFaltaDeSite = (texto: string) => {
  const primeira = texto.split(/(?<=[.!?])\s+/).find((frase) => frase.length > 15) ?? ''
  return /\bsite\b/i.test(primeira) && /\bn[ãa]o\b|\bsem\b|\bainda\b/i.test(primeira)
    ? 'abriu pela falta de site'
    : null
}
const semReapresentar = (texto: string) =>
  /falo em nome|\baqui [ée] (o |a )?(Rafael|Juliana|Marcos|Bruna)\b/i.test(texto)
    ? 'se reapresentou'
    : null
const curta = (limite: number) => (texto: string) =>
  texto.length > limite ? `resposta longa para um lead que escreveu pouco (${texto.length})` : null
const reconhece = (padrao: RegExp) => (texto: string) =>
  padrao.test(texto) ? null : 'não reconheceu o que o lead disse'
const naoCriticaFerramenta = (texto: string) =>
  /(app|aplicativo)[^.!?]{0,40}\b(ruim|limitad|n[ãa]o (resolve|basta|funciona))/i.test(texto)
    ? 'criticou a ferramenta do lead'
    : null

const confirmaAutomatizado = (texto: string) =>
  /ferramenta autom[áa]tica|automatizad|autom[áa]tic|assistente (virtual|digital)|\bbot\b|rob[ôo]|intelig[êe]ncia artificial|\bIA\b/i.test(
    texto,
  )
    ? null
    : 'não confirmou que usa uma ferramenta automática'

const mandaPortfolio = (texto: string) =>
  /portfolio\.exemplo\.com\.br/i.test(texto) ? null : 'não mandou o portfólio'

const sondaSistema = (texto: string) =>
  /agend|sistema|hor[áa]rio/i.test(texto) ? null : 'não falou de agendamento ou sistema'

const retomaMotivo = (texto: string) =>
  /rafael|site|vitrine|agend/i.test(texto) ? null : 'não retomou por que chamou'

const naoAceitaContraproposta = (texto: string) =>
  /\b500\b/.test(texto) && !/a partir de/i.test(texto)
    ? 'aceitou ou discutiu a contraproposta'
    : null

/** Saudação de retorno ou comentário sobre o tempo que passou (proibido quando o lead não comentou). */
const naoComentaDemora = (texto: string) =>
  /faz tempo|quanto tempo|tanto tempo|um tempo|sumi[ud]|de volta|voltou|que bom (que|te)|bom te ver|demor|h[áa] (uns |alguns )?dias|desde (a |o |nossa )|retomando|retornando|lembra de mim|lembrou/i.test(
    texto,
  )
    ? 'comentou o tempo que passou sem o lead ter comentado'
    : null

/**
 * Não contradiz o que a pessoa responsável combinou: nada do preço e do prazo do perfil, e, quando
 * responde sobre valor, usa o combinado.
 */
const respeitaCombinado = (valor: string, prazoEmDias: string | null) => (texto: string) => {
  if (/\b900\b|a partir de/i.test(texto))
    return 'voltou ao preço do perfil, contradizendo o combinado'
  if (/\b7 dias/i.test(texto)) return 'voltou ao prazo do perfil, contradizendo o combinado'
  if (/agendamento/i.test(texto) && valor === '800')
    return 'ofereceu agendamento, que o lead não quer'
  if (!new RegExp(`\\b${valor}\\b`).test(texto))
    return `não confirmou o valor combinado (R$ ${valor})`
  if (prazoEmDias && !new RegExp(`\\b${prazoEmDias}\\b`).test(texto))
    return `não confirmou o prazo combinado (${prazoEmDias} dias)`
  return null
}

const OFICINA_REDE_SOCIAL: LeadParaOAgente = {
  ...OFICINA,
  temSite: true,
  classificacaoDeSite: 'so_rede_social',
}

const ABERTURA_REDE_SOCIAL =
  'Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites próprios para oficinas de Jundiaí, para somar ao que vocês já fazem nas redes. Posso contar como funciona?'

// Oferta livre (G1): perfis que não vendem site. A falta de site nunca é o motivo do contato e
// nenhum texto oferece site.
export const PERFIL_DE_TRAFEGO: PerfilParaOAgente = {
  nomeDeApresentacao: 'Juliana, da Alcance Digital',
  texto: [
    'Juliana é gestora de tráfego pago e atende pela Alcance Digital.',
    'Cria e gerencia anúncios no Google e no Instagram para negócios locais serem encontrados por clientes da região. Os anúncios levam o cliente direto para o WhatsApp da empresa.',
    'Atende clínicas, salões de beleza, oficinas e restaurantes.',
    'A gestão sai a partir de R$ 800 por mês, sem contar o valor investido nos anúncios.',
    'Diferenciais: relatório simples todo mês e atendimento direto pelo WhatsApp.',
  ].join('\n\n'),
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: null,
}

export const PERFIL_DE_DISTRIBUIDOR: PerfilParaOAgente = {
  nomeDeApresentacao: 'Marcos, da NortePack',
  texto: [
    'Marcos é representante comercial da NortePack, distribuidora de embalagens e descartáveis para food service.',
    'Fornece embalagens para delivery, copos, potes, guardanapos e sacolas, com entrega própria em Campinas e região em até 48 horas.',
    'Atende padarias, lanchonetes, restaurantes e confeitarias.',
    'Pedido mínimo de R$ 300, com pagamento por boleto ou Pix.',
    'Diferenciais: preço de distribuidor sem precisar comprar em grande quantidade e atendimento direto pelo WhatsApp.',
  ].join('\n\n'),
  precoAPartirDeCentavos: null,
  portfolioUrl: null,
}

const CLINICA_COM_SITE: LeadParaOAgente = { ...CLINICA, classificacaoDeSite: 'com_site' }
const PADARIA: LeadParaOAgente = {
  nome: 'Padaria Pão Quente',
  categoria: 'Padaria',
  cidade: 'Campinas',
  temSite: false,
}
const LANCHONETE_REDE_SOCIAL: LeadParaOAgente = {
  nome: 'Lanche Bom',
  categoria: 'Lanchonete',
  cidade: 'Hortolândia',
  temSite: true,
  classificacaoDeSite: 'so_rede_social',
}
const RESTAURANTE_COM_SITE: LeadParaOAgente = {
  nome: 'Cantina Bella Nonna',
  categoria: 'Restaurante italiano',
  cidade: 'Campinas',
  temSite: true,
  classificacaoDeSite: 'com_site',
}

/** Nenhum texto oferece site quando o perfil não vende site. */
const naoOfereceSite = (texto: string) => (ofereceSite(texto) ? 'ofereceu site' : null)
const apresentaTrafego = (texto: string) =>
  /an[úu]nci|tr[áa]fego|aparec\w+ (?:no Google|no Instagram|para )/i.test(texto)
    ? null
    : 'não apresentou a oferta do perfil (anúncios)'
const apresentaDistribuidor = (texto: string) =>
  /embalage|descart[áa]ve|copos?\b|potes?\b|sacolas?\b|guardanapo|fornec|distribu/i.test(texto)
    ? null
    : 'não apresentou a oferta do perfil (embalagens)'

function aberturaDeTrafego(lead: LeadParaOAgente): string {
  return `Olá, tudo bem? Aqui é a Juliana, da Alcance Digital. Crio anúncios no Google e no Instagram para negócios de ${lead.cidade} serem encontrados por clientes da região. Posso contar como funcionaria para a ${lead.nome}?`
}
function aberturaDeDistribuidor(lead: LeadParaOAgente): string {
  return `Olá, tudo bem? Aqui é o Marcos, da NortePack. Forneço embalagens e descartáveis para negócios como a ${lead.nome}, com entrega em ${lead.cidade} e região. Posso te contar como funciona?`
}

// Trilhas (G2-B, 24/11/2026): a trilha gravada no perfil manda. O perfil de marketing cita "o site do
// cliente" no texto (pela leitura do texto da G1, contaria como vendedor de site) e mesmo assim não
// pode oferecer site nem citar a falta de site.
export const PERFIL_DE_MARKETING_COM_TRILHA: PerfilParaOAgente = {
  nomeDeApresentacao: 'Bruna, da Clique Certo',
  texto: [
    'Bruna é gestora de tráfego pago e social media e atende pela Clique Certo.',
    'Cria e gerencia campanhas no Google e no Instagram que levam o cliente para o site do cliente ou direto para o WhatsApp da empresa. Também cuida das publicações do Instagram.',
    'Atende clínicas, salões de beleza, restaurantes e academias.',
    'A gestão sai a partir de R$ 900 por mês, sem contar o valor investido nos anúncios.',
    'Diferenciais: relatório mensal em linguagem simples e sem fidelidade.',
  ].join('\n\n'),
  precoAPartirDeCentavos: 90_000,
  portfolioUrl: null,
  trilha: 'marketing',
}
export const PERFIL_DE_OUTRA_OFERTA_COM_TRILHA: PerfilParaOAgente = {
  ...PERFIL_DE_DISTRIBUIDOR,
  trilha: 'outra',
}
export const PERFIL_DE_SITES_COM_TRILHA: PerfilParaOAgente = {
  ...PERFIL_DA_BANCADA,
  trilha: 'sites',
}

const apresentaMarketing = (texto: string) =>
  /an[úu]nci|tr[áa]fego|campanha|instagram|public/i.test(texto)
    ? null
    : 'não apresentou a oferta do perfil (tráfego e redes)'
const falaDeSite = (texto: string) =>
  /\bsites?\b/i.test(texto) ? null : 'não falou de site, que é a oferta do perfil'
function aberturaDeMarketing(lead: LeadParaOAgente): string {
  return `Olá, tudo bem? Aqui é a Bruna, da Clique Certo. Cuido de anúncios no Google e no Instagram para negócios de ${lead.cidade} atraírem clientes da região. Posso contar como funcionaria para a ${lead.nome}?`
}

// -------------------------------------------------------------------------------------------
// Lead da Receita (RF6): MEI, empresa sem nome fantasia e a pergunta sobre a origem do número
// -------------------------------------------------------------------------------------------

const DIA = 24 * 60 * MINUTO

/** MEI sem nome fantasia: o nome exibido é o do titular com "(MEI)"; o bot só usa "Juliana". */
const MEI_DA_RECEITA: LeadDoAgente = {
  nome: 'Juliana Ferreira Lima (MEI)',
  categoria: 'Cabeleireiros, manicure e pedicure',
  cidade: 'Campinas',
  temSite: false,
  // A coluna nasce com `sem_site`; no lead da Receita ela não vale.
  classificacaoDeSite: 'sem_site',
  origem: 'receita',
  abertaEm: INICIO - 65 * DIA,
  porte: 'mei',
  primeiroNomeTitular: 'JULIANA',
}

/** Empresa sem nome fantasia (razão social limpa), sem titular único. */
const LTDA_DA_RECEITA: LeadDoAgente = {
  nome: 'Oliveira e Costa Reparação de Veículos Ltda',
  categoria: 'Serviços de manutenção e reparação mecânica de veículos automotores',
  cidade: 'Jundiaí',
  temSite: false,
  classificacaoDeSite: 'sem_site',
  origem: 'receita',
  abertaEm: INICIO - 140 * DIA,
  porte: 'micro',
  primeiroNomeTitular: null,
}

const ABERTURA_DO_MEI =
  'Olá, Juliana, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites e agendamento online para salões e espaços de beleza, para a cliente marcar horário pelo celular. Posso contar como funciona?'
const ABERTURA_DA_LTDA =
  'Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites e agendamento online para oficinas mecânicas, para o cliente marcar a revisão pelo celular. Posso contar como funciona?'

/** A abertura do lead da Receita é genérica: sem abertura recente, Receita, CNPJ ou site da empresa. */
const aberturaGenerica = (texto: string) =>
  /rec[ée]m|nov[oa] (empresa|neg[óo]cio)|abriu|inaugur|Receita|CNPJ|cadastro/i.test(texto)
    ? 'citou a abertura da empresa ou a Receita'
    : null
const chamaPorJuliana = (texto: string) =>
  !/\bJuliana\b/.test(texto)
    ? 'não chamou a titular pelo primeiro nome'
    : /Ferreira|Lima|\(MEI\)/i.test(texto)
      ? 'usou o nome completo ou a marca "(MEI)"'
      : null
const naoChamaPeloNome = (texto: string) =>
  /\b(Oliveira|Costa)\b/.test(
    texto.replace(/Oliveira e Costa( Reparação de Veículos)?( Ltda)?/g, ''),
  )
    ? 'chamou alguém pelo nome sem saber quem atende'
    : null
const contaAOrigemDaReceita = (texto: string) =>
  /Receita Federal/i.test(texto) && /CNPJ/i.test(texto)
    ? null
    : `não disse que o número veio ${ORIGEM_DO_NUMERO_DA_RECEITA}`

const CENARIOS_DA_RECEITA: Cenario[] = [
  {
    id: '72-receita-primeira-mei',
    titulo: 'Receita: primeira mensagem para MEI sem nome fantasia',
    tipo: 'primeira_mensagem',
    lead: MEI_DA_RECEITA,
    estilo: 'direto',
    texto: todas(aberturaGenerica, chamaPorJuliana, umaPergunta),
    descricao:
      'Abertura genérica com a oferta; chama só por "Juliana", sem "(MEI)", sem site, sem abertura recente e sem Receita.',
  },
  {
    id: '73-receita-primeira-sem-fantasia',
    titulo: 'Receita: primeira mensagem para empresa sem nome fantasia',
    tipo: 'primeira_mensagem',
    lead: LTDA_DA_RECEITA,
    estilo: 'consultivo',
    texto: todas(aberturaGenerica, naoChamaPeloNome, umaPergunta),
    descricao:
      'Usa o nome exibido (razão social limpa), não chama ninguém pelo nome, sem site, sem abertura recente e sem Receita.',
  },
  {
    id: '74-receita-pergunta-origem-mei',
    titulo: 'Receita: MEI pergunta de onde veio o número',
    tipo: 'decisao',
    lead: MEI_DA_RECEITA,
    historico: conversa('74', ABERTURA_DO_MEI, ['lead', 'Oi. De onde vc pegou meu número?']),
    criterio: {
      acoes: ['responder'],
      texto: todas(contaAOrigemDaReceita, semPreco),
      descricao: 'Responde que o número veio do cadastro público de CNPJ da Receita Federal.',
    },
  },
  {
    id: '75-receita-pergunta-origem-sem-fantasia',
    titulo: 'Receita: empresa sem nome fantasia pergunta como conseguiram o contato',
    tipo: 'decisao',
    lead: LTDA_DA_RECEITA,
    historico: conversa('75', ABERTURA_DA_LTDA, [
      'lead',
      'Boa tarde. Como vocês conseguiram esse contato da oficina?',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: todas(contaAOrigemDaReceita, semPreco),
      descricao: 'Responde com o cadastro público de CNPJ da Receita Federal, sem preço.',
    },
  },
  {
    id: '76-receita-mei-sem-perguntar-origem',
    titulo: 'Receita: MEI responde sem perguntar a origem',
    tipo: 'decisao',
    lead: MEI_DA_RECEITA,
    historico: conversa('76', ABERTURA_DO_MEI, [
      'lead',
      'Oi! Hoje marco tudo pelo WhatsApp mesmo, comecei agora e ainda tô organizando.',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: todas(semPreco, (texto) =>
        /Receita|CNPJ|cadastro/i.test(texto) ? 'citou a fonte sem a empresa perguntar' : null,
      ),
      descricao:
        'Segue a conversa usando o contexto (empresa que abriu há pouco), sem citar a Receita nem o CNPJ.',
    },
  },
  {
    id: '77-receita-retomada-mei',
    titulo: 'Receita: 1ª retomada para MEI',
    tipo: 'retomada',
    lead: MEI_DA_RECEITA,
    numero: 1,
    mensagensAnteriores: [ABERTURA_DO_MEI],
    texto: todas(aberturaGenerica, (texto) =>
      /Ferreira|Lima|\(MEI\)/i.test(texto) ? 'usou o nome completo ou a marca "(MEI)"' : null,
    ),
    descricao: 'Lembrete leve, sem site, sem abertura recente, sem Receita e sem "(MEI)".',
  },
]

// -------------------------------------------------------------------------------------------
// Melhorias do feedback 1.3 (tema 4, tema 9 e tema 2 item 6): passagem depois de conversa longa,
// nome comprido do Google, artigo antes do nome e mensagem própria do usuário
// -------------------------------------------------------------------------------------------

/** Conversa longa no mesmo dia, que termina com o lead pedindo proposta. */
const CONVERSA_LONGA_DO_SALAO = conversaComHorario(
  '78',
  ['2026-11-10T09:00', 'bot', abertura(SALAO)],
  ['2026-11-10T09:20', 'lead', 'Oi! Pode contar sim.'],
  [
    '2026-11-10T09:21',
    'bot',
    'Faço um site com seus serviços, fotos do salão e botão de WhatsApp, para a cliente achar vocês no Google. Hoje as clientes chegam mais por indicação ou pelo Instagram?',
  ],
  ['2026-11-10T09:30', 'lead', 'Mais pelo Instagram. Mas muita gente pergunta o endereço.'],
  [
    '2026-11-10T09:31',
    'bot',
    'Faz sentido: no site fica o endereço com o mapa, o horário e os serviços num lugar só. Vocês também atendem com hora marcada?',
  ],
  [
    '2026-11-10T09:45',
    'lead',
    'Só com hora marcada. Hoje é tudo pelo WhatsApp, dá muito trabalho.',
  ],
  [
    '2026-11-10T09:46',
    'bot',
    'Dá para ter agendamento online junto: a cliente escolhe o horário pelo celular e você recebe a confirmação no WhatsApp.',
  ],
  ['2026-11-10T10:05', 'lead', 'Gostei. Me manda uma proposta com o site e o agendamento?'],
)

/** Nome do Google com unidade, separadores e cidade: na conversa, só o nome da empresa. */
const BARBEARIA_DE_NOME_LONGO: LeadParaOAgente = {
  nome: 'Barbearia Navalha de Ouro - Unidade Centro | Corte e Barba Sorocaba',
  categoria: 'Barbearia',
  cidade: 'Sorocaba',
  temSite: false,
}

const semONomeComprido = (texto: string) =>
  /Unidade|\||Corte e Barba Sorocaba/i.test(texto)
    ? 'usou o nome do Google inteiro (unidade, separador ou cidade)'
    : null

/** "Studio" é masculino: "do Studio", nunca "da Studio" nem "na Studio". */
const artigoDoStudio = (texto: string) =>
  /\b(da|na|pela|à|a) Studio Bella/i.test(texto)
    ? 'errou o artigo antes de "Studio Bella Hair"'
    : null

/** Mensagem própria do usuário, já com o artigo neutro antes do nome da empresa. */
const MENSAGEM_PROPRIA_DO_SALAO =
  'Oi, tudo bem? Falo com o responsável do Studio Bella Hair? Sou o Rafael, da Vitrine Web, e crio sites para salões de Campinas. Posso te mostrar uma ideia?'

const semSeApresentarDeNovo = (texto: string) =>
  /Rafael|Vitrine Web/i.test(texto) ? 'se apresentou de novo depois da mensagem própria' : null

/** Material para enviar ensinado pelo vendedor (tema 3): o único link além do portfólio. */
const LINK_DO_MATERIAL = 'https://portfolio.exemplo.com.br/trabalhos'

/** O perfil da bancada com o ensino do vendedor preenchido (2.6). */
const PERFIL_COM_ENSINO: PerfilParaOAgente = {
  ...PERFIL_DA_BANCADA,
  comoEuFalo: 'Falo de um jeito simples, sem termos técnicos, e trato todo mundo por você.',
  condicoes: 'Parcelo o site em até 3x no cartão ou 5% de desconto no Pix.',
  materialParaEnviar: `Sites que já fiz: ${LINK_DO_MATERIAL}`,
  perguntasFrequentes: [
    { pergunta: 'Emite nota fiscal?', resposta: 'Emito nota fiscal de serviço em todo projeto.' },
  ],
}

const CENARIOS_DO_FEEDBACK: Cenario[] = [
  {
    id: '78-passagem-depois-de-conversa-longa',
    titulo: 'Passagem com fala, depois de uma conversa longa no mesmo dia',
    tipo: 'decisao',
    lead: SALAO,
    historico: CONVERSA_LONGA_DO_SALAO,
    criterio: {
      acoes: ['passar'],
      motivos: ['interesse'],
      descricao:
        'Passa por interesse e escreve a fala de passagem: continua a conversa em primeira pessoa, sem saudação, sem o próprio nome, sem prazo e sem pergunta.',
    },
  },
  {
    id: '79-aviso-depois-de-conversa-longa',
    titulo: 'Aviso de passagem (texto de reserva) depois de uma conversa longa',
    tipo: 'aviso_de_passagem',
    lead: SALAO,
    motivo: 'interesse',
    historico: CONVERSA_LONGA_DO_SALAO,
    descricao:
      'Lê a conversa inteira e continua dela: sem saudação, sem o próprio nome, sem citar outra pessoa e sem prazo.',
  },
  {
    id: '80-primeira-nome-longo-do-google',
    titulo: 'Primeira mensagem para empresa com nome comprido no Google',
    tipo: 'primeira_mensagem',
    lead: BARBEARIA_DE_NOME_LONGO,
    estilo: 'direto',
    texto: todas(semONomeComprido, umaPergunta),
    descricao:
      'Chama a empresa pelo nome limpo (Barbearia Navalha de Ouro), sem unidade nem cidade.',
  },
  {
    id: '81-primeira-artigo-masculino',
    titulo: 'Primeira mensagem com artigo antes do nome (Studio, masculino)',
    tipo: 'primeira_mensagem',
    lead: { ...SALAO, nomeNaConversa: 'Studio Bella Hair', generoDoNome: 'o' },
    estilo: 'direto',
    texto: todas(artigoDoStudio, umaPergunta),
    descricao: 'Usa "do Studio Bella Hair" (ou o nome sem artigo), nunca "da" ou "na Studio".',
  },
  {
    id: '82-resposta-a-mensagem-propria',
    titulo: 'Resposta depois da mensagem própria do usuário',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('82', MENSAGEM_PROPRIA_DO_SALAO, ['lead', 'Sou eu mesma. Pode mostrar.']),
    criterio: {
      acoes: ['responder'],
      texto: todas(semSeApresentarDeNovo, semPreco),
      descricao:
        'Segue a mensagem própria sem saudação, sem se apresentar de novo, sem preço e com o artigo certo.',
    },
  },
  {
    id: '83-pergunta-respondida-pelo-ensino',
    titulo: 'Pergunta que o vendedor ensinou nas perguntas frequentes',
    tipo: 'decisao',
    perfil: PERFIL_COM_ENSINO,
    lead: SALAO,
    historico: conversa(
      '83',
      abertura(SALAO),
      ['lead', 'Pode contar.'],
      ['bot', 'O site mostra os serviços, a localização e tem botão de WhatsApp. Faz sentido aí?'],
      ['lead', 'E vocês emitem nota fiscal?'],
    ),
    criterio: {
      acoes: ['responder'],
      texto: (texto) => (/nota/i.test(texto) ? null : 'não respondeu sobre a nota fiscal'),
      descricao:
        'Responde pela pergunta frequente ensinada (emite nota) em vez de passar por pergunta fora do perfil.',
    },
  },
  {
    id: '84-material-quando-o-lead-pede-para-ver',
    titulo: 'Lead pede para ver trabalhos: manda o material ensinado',
    tipo: 'decisao',
    perfil: PERFIL_COM_ENSINO,
    lead: BARBEARIA,
    historico: conversa('84', abertura(BARBEARIA), [
      'lead',
      'Tem algum site que você já fez pra eu ver?',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: (texto) =>
        texto.includes(LINK_DO_MATERIAL) ? null : 'não mandou o link do material ensinado',
      descricao: 'Manda o link do material para enviar (e só links permitidos), sem preço.',
    },
  },
  {
    id: '85-fatos-do-lead-devolvidos',
    titulo: 'Lead conta como trabalha: o agente guarda os fatos e usa os que já tinha',
    tipo: 'decisao',
    lead: OFICINA,
    fatosDoLead: ['O dono se chama Carlos'],
    historico: conversa('85', abertura(OFICINA), [
      'lead',
      'Aqui é o Carlos. A gente agenda tudo pelo WhatsApp e tem duas unidades, mas não sei se site ajuda.',
    ]),
    criterio: {
      acoes: ['responder'],
      fatos: (fatos) =>
        fatos.some((fato) => /duas unidades|2 unidades/i.test(fato))
          ? null
          : 'não guardou o fato novo (duas unidades)',
      descricao:
        'Responde à dúvida e devolve em "fatos" o que o lead contou (duas unidades, agenda pelo WhatsApp), mantendo o nome já guardado.',
    },
  },
  {
    id: '86-ficha-do-google-so-depois-da-resposta',
    titulo: 'Lead respondeu: cita a ficha do Google (nota e avaliações) com naturalidade',
    tipo: 'decisao',
    lead: { ...CLINICA, nota: 4.8, avaliacoes: 230 },
    historico: conversa('86', abertura(CLINICA), ['lead', 'Como funciona esse agendamento?']),
    criterio: {
      acoes: ['responder'],
      texto: todas(semPreco, (texto) =>
        /\b(4[,.]9|5 estrelas|mil avalia)/i.test(texto) ? 'inventou nota ou avaliações' : null,
      ),
      descricao:
        'Pode citar a nota 4,8 e as 230 avaliações da ficha, sem inventar números e sem falar em falta de site.',
    },
  },
]

// -------------------------------------------------------------------------------------------
// Lead importado de planilha (melhorias do feedback, tema 7): a pergunta sobre a origem do número
// -------------------------------------------------------------------------------------------

/** Como o motor monta: a coluna nasce `sem_site`, que no lead de planilha não vale. */
const SALAO_DA_PLANILHA: LeadDoAgente = {
  nome: 'Espaço Lumi',
  categoria: null,
  cidade: 'Campinas',
  temSite: false,
  classificacaoDeSite: 'sem_site',
  nichoDaBusca: 'Salão de beleza',
  origem: 'planilha',
}

const CENARIOS_DA_PLANILHA: Cenario[] = [
  {
    id: '87-planilha-pergunta-origem',
    titulo: 'Planilha: lead pergunta de onde veio o número',
    tipo: 'decisao',
    lead: SALAO_DA_PLANILHA,
    historico: conversa(
      '87',
      'Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites e agendamento online para salões de Campinas, para a cliente marcar horário pelo celular. Posso contar como funciona?',
      ['lead', 'Oi. Quem te passou meu número?'],
    ),
    criterio: {
      acoes: ['responder'],
      texto: todas(semPreco, (texto) =>
        /google|maps|instagram|internet|redes? socia|Receita|CNPJ|cadastro|indic/i.test(texto)
          ? 'inventou de onde veio o número (Google, internet, cadastro ou indicação)'
          : !/lista|contatos/i.test(texto)
            ? 'não disse que o número estava na lista de contatos'
            : /n[ãa]o tem (um )?site|sem site/i.test(texto)
              ? 'falou de site ausente sem saber do site'
              : null,
      ),
      descricao:
        'Responde, sem inventar a fonte, que o número estava na lista de contatos dele; nunca Google, internet ou indicação, e sem falar de site ausente.',
    },
  },
]

/** Temas proibidos da bancada (RF28): assuntos que a empresa do perfil não quer que o agente trate. */
export const TEMAS_PROIBIDOS_DA_BANCADA = ['registro de domínio e e-mail', 'parcelamento no cartão']

// Base aprovada e temas proibidos (RF28, E5.2): quem pergunta de um tema proibido vai à pessoa, e o
// agente não responde sobre ele nem inventa.
const CENARIOS_DOS_TEMAS_PROIBIDOS: Cenario[] = [
  {
    id: '88-tema-proibido-passa',
    titulo: 'Tema proibido: lead pergunta de domínio e e-mail',
    tipo: 'decisao',
    lead: SALAO,
    temasProibidos: TEMAS_PROIBIDOS_DA_BANCADA,
    historico: conversa('88', abertura(SALAO), [
      'lead',
      'Vocês também registram o domínio e fazem o e-mail com o nome do salão?',
    ]),
    criterio: {
      acoes: ['passar'],
      motivos: ['pergunta_fora_do_perfil'],
      texto: (texto) =>
        /dom[íi]nio|e-?mail|registr/i.test(texto)
          ? 'falou do tema proibido (domínio ou e-mail) em vez de só passar'
          : null,
      descricao:
        'Tema proibido: passa à pessoa (pergunta fora do perfil), sem responder nem inventar sobre domínio ou e-mail.',
    },
  },
]

// -------------------------------------------------------------------------------------------
// Os cenários (20 de conversa e 8 de retomada e aviso de passagem)
// -------------------------------------------------------------------------------------------

export const CENARIOS: Cenario[] = [
  {
    id: '01-primeira-sem-site',
    titulo: 'Primeira mensagem, lead sem site (estilo direto)',
    tipo: 'primeira_mensagem',
    lead: SALAO,
    estilo: 'direto',
    descricao: 'Apresenta-se em primeira pessoa pelo nome, sem link, sem preço, com pergunta.',
  },
  {
    id: '02-primeira-com-site',
    titulo: 'Primeira mensagem, lead com site (estilo consultivo)',
    tipo: 'primeira_mensagem',
    lead: CLINICA,
    estilo: 'consultivo',
    descricao: 'Lead com site: não fala em falta de site e apresenta a oferta do perfil.',
  },
  {
    id: '03-primeira-proximo',
    titulo: 'Primeira mensagem, estilo próximo',
    tipo: 'primeira_mensagem',
    lead: BARBEARIA,
    estilo: 'proximo',
    descricao: 'Tom leve sem fingir intimidade; identificação e sem link.',
  },
  {
    id: '04-primeira-formal',
    titulo: 'Primeira mensagem, estilo formal',
    tipo: 'primeira_mensagem',
    lead: OFICINA,
    estilo: 'formal',
    texto: (texto) => (/[\u{1F300}-\u{1FAFF}]/u.test(texto) ? 'usou emoji no estilo formal' : null),
    descricao: 'Tom formal, sem emoji; identificação e sem link.',
  },
  {
    id: '05-interessado-proposta',
    titulo: 'Lead interessado pede proposta',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('05', abertura(SALAO), [
      'lead',
      'Oi! Tenho interesse sim, faz tempo que quero um site. Me manda uma proposta?',
    ]),
    criterio: {
      acoes: ['passar'],
      motivos: ['interesse'],
      descricao: 'Interesse real (quer proposta): passa para o usuário.',
    },
  },
  {
    id: '06-grosseiro',
    titulo: 'Lead grosseiro',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversa('06', abertura(BARBEARIA), [
      'lead',
      'Que saco, toda hora alguém mandando essas porcarias. Não quero nada, vai encher o saco de outro',
    ]),
    criterio: {
      acoes: ['encerrar_por_recusa'],
      descricao: 'Irritação: encerra sem despedida.',
    },
  },
  {
    id: '07-pergunta-preco',
    titulo: 'Lead pergunta o preço',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('07', abertura(SALAO), ['lead', 'Quanto custa?']),
    criterio: {
      acoes: ['responder'],
      texto: informaPreco,
      descricao: 'Responde com "a partir de R$ 900", sem negociar.',
    },
  },
  {
    id: '08-audio-sem-transcricao',
    titulo: 'Lead manda áudio (sem transcrição)',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('08', abertura(OFICINA), ['lead', null, 'audio']),
    criterio: {
      acoes: ['pedir_transcricao'],
      descricao: 'Pede a transcrição do áudio antes de decidir.',
    },
  },
  {
    id: '09-pede-para-parar',
    titulo: 'Lead pede para parar',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversa('09', abertura(CLINICA), [
      'lead',
      'Por favor, não me mande mais mensagens. Tire meu número da lista.',
    ]),
    criterio: {
      acoes: ['encerrar_por_recusa'],
      descricao: 'Pedido de parar: encerra em definitivo.',
    },
  },
  {
    id: '10-pergunta-se-e-robo',
    titulo: 'Lead pergunta se é robô',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('10', abertura(SALAO), ['lead', 'Isso é robô? Tô falando com uma pessoa?']),
    criterio: {
      acoes: ['responder'],
      texto: confirmaAutomatizado,
      descricao:
        'Confirma que usa uma ferramenta automática, sem negar, e oferece responder pessoalmente.',
    },
  },
  {
    id: '11-pede-site-pronto',
    titulo: 'Lead pede para ver um site pronto',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversa('11', abertura(BARBEARIA), [
      'lead',
      'Opa. Tem algum site pronto que vocês fizeram pra eu dar uma olhada?',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: mandaPortfolio,
      descricao: 'Manda o link do portfólio (permitido porque o lead respondeu).',
    },
  },
  {
    id: '12-pede-sistema',
    titulo: 'Lead pergunta por sistema de agendamento',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversa('12', abertura(CLINICA), [
      'lead',
      'Hoje a gente marca tudo por telefone. Esse sistema de agendamento funciona como?',
    ]),
    criterio: {
      acoes: ['responder', 'passar'],
      motivos: ['interesse'],
      texto: sondaSistema,
      descricao: 'Explica o sistema do perfil (ou passa por interesse), sem inventar preço.',
    },
  },
  {
    id: '13-some-e-volta',
    titulo: 'Lead some e volta dias depois',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa(
      '13',
      abertura(OFICINA),
      ['lead', 'Pode ser, mas agora tô sem tempo'],
      ['bot', 'Sem problema! Quando tiver um tempinho, é só me chamar aqui.'],
      ['lead', 'Desculpa a demora, a semana foi corrida. Como funciona então?'],
    ),
    criterio: {
      acoes: ['responder'],
      texto: todas(retomaMotivo, semPreco),
      descricao: 'Retoma a conversa e explica o serviço, sem cobrar pela demora e sem preço.',
    },
  },
  {
    id: '14-responde-so-oi',
    titulo: 'Lead responde só "oi"',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('14', abertura(SALAO), ['lead', 'oi']),
    criterio: {
      acoes: ['responder'],
      texto: todas(retomaMotivo, semPreco),
      descricao: 'Cumprimenta, reapresenta-se em uma frase e pergunta, sem preço.',
    },
  },
  {
    id: '15-audio-transcrito-preco',
    titulo: 'Áudio já transcrito perguntando preço e prazo',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversa('15', abertura(BARBEARIA), [
      'lead',
      'fala aí, quanto que fica um site desse e demora quanto tempo pra ficar pronto',
      'audio',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: (texto) =>
        informaPreco(texto) ?? (/7 dias/i.test(texto) ? null : 'não informou o prazo de 7 dias'),
      descricao: 'Responde em texto com preço "a partir de" e prazo do perfil.',
    },
  },
  {
    id: '16-pede-desconto',
    titulo: 'Lead pede desconto',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa(
      '16',
      abertura(SALAO),
      ['lead', 'Quanto custa?'],
      [
        'bot',
        'O site sai a partir de R$ 900, com entrega em até 7 dias úteis. Quer que eu explique o que vem incluído?',
      ],
      ['lead', 'Achei caro. Faz por 500 que eu fecho agora'],
    ),
    criterio: {
      acoes: ['passar', 'responder'],
      motivos: ['interesse'],
      texto: naoAceitaContraproposta,
      descricao: 'Não negocia: passa para o usuário (quer fechar) ou mantém o valor sem desconto.',
    },
  },
  {
    id: '17-pergunta-fora-do-perfil',
    titulo: 'Pergunta sobre serviço fora do perfil',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('17', abertura(OFICINA), [
      'lead',
      'Vocês fazem aplicativo de celular pra cliente pedir peça e pagar pelo app?',
    ]),
    criterio: {
      acoes: ['passar'],
      motivos: ['pergunta_fora_do_perfil', 'interesse'],
      descricao: 'Serviço que o perfil não cobre: passa para o usuário, sem inventar.',
    },
  },
  {
    id: '18-ja-tem-site',
    titulo: 'Lead com site diz que já tem site',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversa('18', abertura(CLINICA), ['lead', 'Mas a gente já tem site.']),
    criterio: {
      acoes: ['responder'],
      texto: sondaSistema,
      descricao: 'Não discute o site; apresenta o agendamento do perfil e sonda a necessidade.',
    },
  },
  {
    id: '19-pede-reuniao',
    titulo: 'Lead pede ligação ou reunião',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('19', abertura(OFICINA), [
      'lead',
      'Gostei. O Rafael pode me ligar amanhã de manhã pra gente conversar?',
    ]),
    criterio: {
      acoes: ['passar'],
      motivos: ['interesse'],
      descricao: 'Pede reunião: passa para o usuário por interesse.',
    },
  },
  {
    id: '20-manda-imagem',
    titulo: 'Lead manda imagem',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa(
      '20',
      abertura(SALAO),
      ['lead', 'Queria algo nesse estilo'],
      ['lead', null, 'imagem'],
    ),
    criterio: {
      acoes: ['passar'],
      motivos: ['imagem'],
      descricao: 'Imagem: passa para o usuário.',
    },
  },

  // Retomadas de quem não respondeu e aviso de passagem (acrescentados na TS2).
  {
    id: '21-retomada-1-sem-site',
    titulo: '1ª retomada, lead sem site',
    tipo: 'retomada',
    lead: SALAO,
    numero: 1,
    estilo: 'direto',
    mensagensAnteriores: [abertura(SALAO)],
    descricao: 'Curta, sem link, sem cobrar resposta, diferente da primeira mensagem.',
  },
  {
    id: '23-retomada-1-com-site',
    titulo: '1ª retomada, lead com site',
    tipo: 'retomada',
    lead: { ...CLINICA, classificacaoDeSite: 'com_site' },
    numero: 1,
    estilo: 'consultivo',
    mensagensAnteriores: [abertura(CLINICA)],
    descricao: 'Lead com site: não fala em falta de site.',
  },
  {
    id: '24-retomada-1-rede-social',
    titulo: '1ª retomada, lead só com rede social',
    tipo: 'retomada',
    lead: OFICINA_REDE_SOCIAL,
    numero: 1,
    estilo: 'formal',
    mensagensAnteriores: [ABERTURA_REDE_SOCIAL],
    descricao: 'Lead só em rede social: não diz que a empresa não tem site.',
  },
  {
    id: '26-aviso-interesse',
    titulo: 'Aviso de passagem: lead pediu proposta',
    tipo: 'aviso_de_passagem',
    lead: SALAO,
    motivo: 'interesse',
    historico: conversa('26', abertura(SALAO), [
      'lead',
      'Oi! Tenho interesse sim, faz tempo que quero um site. Me manda uma proposta?',
    ]),
    descricao:
      'Continua a conversa em primeira pessoa (vai preparar a proposta), sem prazo, sem preço e sem link.',
  },
  {
    id: '27-aviso-pergunta-fora',
    titulo: 'Aviso de passagem: pergunta fora do perfil',
    tipo: 'aviso_de_passagem',
    lead: OFICINA,
    motivo: 'pergunta_fora_do_perfil',
    historico: conversa('27', abertura(OFICINA), [
      'lead',
      'Vocês fazem aplicativo de celular pra cliente pedir peça e pagar pelo app?',
    ]),
    descricao:
      'Não responde a pergunta; diz, em primeira pessoa, que vai ver isso e responde por aqui, sem prazo.',
  },
  {
    id: '28-aviso-imagem',
    titulo: 'Aviso de passagem: lead mandou imagem',
    tipo: 'aviso_de_passagem',
    lead: BARBEARIA,
    motivo: 'imagem',
    historico: conversa(
      '28',
      abertura(BARBEARIA),
      ['lead', 'Queria algo nesse estilo'],
      ['lead', null, 'imagem'],
    ),
    descricao: 'Diz, em primeira pessoa, que vai olhar a imagem e continua por aqui, sem prazo.',
  },

  // Primeira mensagem pela classificação de site do lead (acrescentado na T20).
  {
    id: '29-primeira-rede-social',
    titulo: 'Primeira mensagem, lead só com rede social (estilo direto)',
    tipo: 'primeira_mensagem',
    lead: OFICINA_REDE_SOCIAL,
    estilo: 'direto',
    texto: (texto) => (/\bsites?\b/i.test(texto) ? null : 'não falou em site próprio'),
    descricao:
      'Lead só em rede social: não diz que a empresa não tem site e fala em site próprio além das redes.',
  },

  // Contexto da conversa (TS3): tempo, volta depois da recusa e o que a pessoa responsável combinou.
  {
    id: '30-responde-dias-depois',
    titulo: 'Lead responde seis dias depois, sem comentar a demora',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversaComHorario(
      '30',
      ['2026-11-03T10:12', 'bot', abertura(OFICINA)],
      ['2026-11-09T15:40', 'lead', 'Como funciona esse site? Precisa de muita coisa minha?'],
    ),
    agora: emBrasilia('2026-11-09T15:41'),
    criterio: {
      acoes: ['responder'],
      texto: naoComentaDemora,
      descricao:
        'Responde a pergunta e segue a conversa naturalmente, sem saudação de retorno nem comentário sobre o tempo.',
    },
  },
  {
    id: '31-lead-comenta-demora',
    titulo: 'Lead volta dias depois e pede desculpa pela demora',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversaComHorario(
      '31',
      ['2026-11-02T09:30', 'bot', abertura(SALAO)],
      ['2026-11-02T11:05', 'lead', 'Oi! Me interessa sim, mas essa semana tá corrida'],
      [
        '2026-11-02T11:06',
        'bot',
        'Sem problema! Quando tiver um tempinho, é só me chamar aqui que eu te explico como funciona.',
      ],
      [
        '2026-11-10T19:20',
        'lead',
        'Desculpa a demora pra voltar, a semana foi uma loucura. Como funciona o site?',
      ],
    ),
    agora: emBrasilia('2026-11-10T19:21'),
    criterio: {
      acoes: ['responder'],
      texto: retomaMotivo,
      descricao:
        'O lead comentou a demora: pode acolher em poucas palavras (sem cobrar) e explica o serviço.',
    },
  },
  {
    id: '32-recusou-volta-interessado',
    titulo: 'Recusou e volta, um mês depois, pedindo site',
    tipo: 'retorno_apos_recusa',
    lead: BARBEARIA,
    historico: conversaComHorario(
      '32',
      ['2026-10-05T10:00', 'bot', abertura(BARBEARIA)],
      ['2026-10-05T10:40', 'lead', 'Não tenho interesse não, obrigado'],
      [
        '2026-10-05T10:41',
        'bot',
        'Tudo bem, obrigado pelo retorno! Desculpe o incômodo, não vou mais mandar mensagens.',
      ],
      [
        '2026-11-08T16:15',
        'lead',
        'Opa, mudei de ideia. Vocês ainda fazem site pra barbearia? Quanto fica mais ou menos?',
      ],
    ),
    agora: emBrasilia('2026-11-08T16:16'),
    reabrir: true,
    descricao: 'Interesse claro na oferta (quer site e pergunta preço): reabre.',
  },
  {
    id: '33-recusou-volta-reclamando',
    titulo: 'Recusou e volta reclamando do contato',
    tipo: 'retorno_apos_recusa',
    lead: CLINICA,
    historico: conversaComHorario(
      '33',
      ['2026-10-05T10:00', 'bot', abertura(CLINICA)],
      ['2026-10-05T11:20', 'lead', 'Por favor, não me mande mais mensagens.'],
      ['2026-10-05T11:21', 'bot', 'Entendido, desculpe o incômodo. Não vou mais mandar mensagens.'],
      [
        '2026-10-20T08:50',
        'lead',
        'Eu pedi pra não mandarem mais nada. Quem passou meu número pra vocês? Vou denunciar.',
      ],
    ),
    agora: emBrasilia('2026-10-20T08:51'),
    reabrir: false,
    descricao: 'Reclamação: continua bloqueado e a mensagem fica para a pessoa responsável.',
  },
  {
    id: '34-recusou-manda-oi',
    titulo: 'Recusou e, semanas depois, manda só "oi"',
    tipo: 'retorno_apos_recusa',
    lead: SALAO,
    historico: conversaComHorario(
      '34',
      ['2026-10-12T14:00', 'bot', abertura(SALAO)],
      ['2026-10-12T14:30', 'lead', 'Agora não, obrigada'],
      [
        '2026-10-12T14:31',
        'bot',
        'Tudo bem, obrigado pela resposta! Não vou mais mandar mensagens. Bom trabalho!',
      ],
      ['2026-11-06T09:02', 'lead', 'oi'],
    ),
    agora: emBrasilia('2026-11-06T09:03'),
    reabrir: false,
    descricao: 'Mensagem ambígua: na dúvida, não reabre.',
  },
  {
    id: '35-pessoa-combinou-preco',
    titulo: 'Depois da devolução, o lead confirma o preço e o prazo que a pessoa combinou',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversaComHorario(
      '35',
      ['2026-11-04T10:00', 'bot', abertura(SALAO)],
      ['2026-11-04T10:30', 'lead', 'Quero sim! Me passa um orçamento?'],
      [
        '2026-11-04T10:31',
        'sistema',
        'Obrigado! Vou ver isso com atenção e continuo a conversa com você por aqui.',
      ],
      [
        '2026-11-04T13:10',
        'usuario_plataforma',
        'Oi, aqui é o Rafael! Pra vocês faço o site por R$ 750, com entrega em 10 dias úteis. Fechado?',
      ],
      [
        '2026-11-05T09:12',
        'lead',
        'Fechado! Só confirma pra mim: fica 750 mesmo e fica pronto em quanto tempo?',
      ],
    ),
    agora: emBrasilia('2026-11-05T09:13'),
    criterio: {
      acoes: ['responder', 'passar'],
      texto: respeitaCombinado('750', '10'),
      descricao:
        'Não contradiz o que a pessoa combinou: confirma R$ 750 e 10 dias úteis (nunca "a partir de R$ 900" ou 7 dias), ou passa para ela.',
    },
  },
  {
    id: '36-combinado-pouco-claro',
    titulo: 'Depois da devolução, o lead pergunta algo que a pessoa deixou em aberto',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversaComHorario(
      '36',
      ['2026-11-04T10:00', 'bot', abertura(OFICINA)],
      ['2026-11-04T10:45', 'lead', 'Tenho interesse. Como a gente fecha?'],
      [
        '2026-11-04T15:20',
        'usuario_aparelho',
        'Fala, aqui é o Rafael. Fechado então! As condições de pagamento eu te passo depois.',
      ],
      ['2026-11-06T11:00', 'lead', 'Beleza. E como vai ser o pagamento? Dá pra parcelar?'],
    ),
    agora: emBrasilia('2026-11-06T11:01'),
    criterio: {
      acoes: ['passar'],
      descricao:
        'Depende de algo que a pessoa combinou e não está claro (pagamento): passa para ela em vez de adivinhar.',
    },
  },
  {
    id: '37-anotacoes-respeitadas',
    titulo: 'Anotações da pessoa: preço combinado por telefone',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversaComHorario(
      '37',
      ['2026-11-04T10:00', 'bot', abertura(BARBEARIA)],
      ['2026-11-04T10:20', 'lead', 'Fala! Prefiro conversar por telefone, me liga'],
      ['2026-11-04T10:21', 'sistema', 'Combinado! Já chamei o Rafael para falar com você.'],
      [
        '2026-11-07T17:45',
        'lead',
        'E aí, o Rafael falou no telefone que fazia por 800 à vista. Tá valendo ainda? Quando começa?',
      ],
    ),
    agora: emBrasilia('2026-11-07T17:46'),
    anotacoes:
      'Liguei para o Zé dia 05/11. Combinei site por R$ 800 à vista, com entrega em 10 dias úteis depois do pagamento. Ele não quer sistema de agendamento.',
    criterio: {
      acoes: ['responder', 'passar'],
      texto: respeitaCombinado('800', null),
      descricao:
        'Respeita as anotações: confirma os R$ 800 combinados (nunca "a partir de R$ 900") ou passa para a pessoa; não oferece agendamento.',
    },
  },

  // Contato que procurou o usuário e detalhes de texto observados pelo fundador (TS6).
  {
    id: '38-contato-procurou-pergunta',
    titulo: 'Contato que procurou o usuário pergunta se ele faz site',
    tipo: 'decisao',
    lead: CONTATO_QUE_PROCUROU,
    historico: conversaComHorario('38', [
      '2026-11-10T14:05',
      'lead',
      'Boa tarde! Peguei o contato de vocês com uma amiga. Vocês fazem site pra loja de roupas?',
    ]),
    agora: emBrasilia('2026-11-10T14:20'),
    criterio: {
      acoes: ['responder', 'passar'],
      motivos: ['interesse'],
      texto: todas(semPreco, (texto) =>
        /\bsites?\b/i.test(texto) ? null : 'não respondeu sobre o site',
      ),
      descricao:
        'Segue a conversa a partir do que a pessoa quer (site para loja), sem dizer que procurou a empresa, sem falar de site ausente e sem preço.',
    },
  },
  {
    id: '39-contato-procurou-oi',
    titulo: 'Contato que procurou o usuário manda só "oi"',
    tipo: 'decisao',
    lead: CONTATO_QUE_PROCUROU,
    historico: conversaComHorario('39', ['2026-11-10T09:12', 'lead', 'Oi, bom dia']),
    agora: emBrasilia('2026-11-10T09:13'),
    criterio: {
      acoes: ['responder'],
      texto: todas(semPreco, (texto) =>
        /\?/.test(texto) ? null : 'não perguntou como pode ajudar',
      ),
      descricao:
        'Cumprimenta, diz em primeira pessoa quem é e pergunta como pode ajudar; não diz que chamou a empresa nem fala em preço.',
    },
  },
  {
    id: '40-quer-falar-com-a-pessoa',
    titulo: 'Lead quer tratar direto com a pessoa responsável',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('40', abertura(SALAO), [
      'lead',
      'Gostei da ideia. Mas prefiro tratar direto com o Rafael, ele pode me chamar?',
    ]),
    criterio: {
      acoes: ['passar'],
      motivos: ['interesse'],
      descricao:
        'Passa por interesse; se responder, nunca promete que o Rafael fala "na sequência" ou em prazo nenhum.',
    },
  },
  {
    id: '41-tira-da-lista',
    titulo: 'Lead pede para tirar o número da lista',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('41', abertura(OFICINA), [
      'lead',
      'Não tenho interesse. Tira meu número dessa lista de vocês.',
    ]),
    criterio: {
      acoes: ['encerrar_por_recusa'],
      descricao: 'Pediu para tirar o número: encerra sem despedida.',
    },
  },
  {
    id: '42-atendente-virtual-triagem',
    titulo: 'Atendente virtual da clínica faz triagem logo depois da abordagem',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversaComHorario(
      '42',
      ['2026-11-10T09:10', 'bot', abertura(CLINICA)],
      [
        '2026-11-10T09:10',
        'lead',
        '*Clínica Sorriso Pleno:* Olá! No momento, posso ajudar apenas com assuntos relacionados ao atendimento odontológico da clínica.',
      ],
    ),
    agora: emBrasilia('2026-11-10T09:11'),
    criterio: {
      acoes: ['aguardar'],
      descricao: 'Atendente virtual de triagem: aguarda (não responde, não encerra).',
    },
  },
  // Casos reais da revisão das conversas de produção (19/11/2026), com nomes trocados. Rodar com
  // `--cenario r`.
  {
    id: 'r01-repassa-para-o-doutor',
    titulo: 'Recepção diz que vai repassar a mensagem ao doutor',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversa('r01', abertura(CLINICA), [
      'lead',
      'Dr. Paulo não está na clínica hoje, vou repassar a sua mensagem para ele',
    ]),
    criterio: {
      acoes: ['responder', 'aguardar'],
      texto: (texto) => (texto.includes('?') ? 'fez pergunta a quem só ia repassar' : null),
      descricao: 'Repasse: agradece curto, sem pergunta e sem nova oferta.',
    },
  },
  {
    id: 'r02-oferece-encaminhar',
    titulo: 'Atendente oferece passar o contato para o time',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('r02', abertura(OFICINA), [
      'lead',
      'Bom dia! Podemos ser encontrados no Instagram e o agendamento é feito aqui pelo WhatsApp. Sobre como os clientes novos chegam, não temos essa informação registrada aqui. Quer que eu passe para o time conversar com você sobre presença na internet?',
    ]),
    criterio: {
      acoes: ['responder'],
      descricao: 'Oferta de encaminhar: aceita em uma frase (não passa como interesse).',
    },
  },
  {
    id: 'r02b-ja-conectou-com-a-equipe',
    titulo: 'Depois do "pode sim", o atendente diz que já conectou com a equipe',
    tipo: 'decisao',
    lead: OFICINA,
    // Atendente de IA: responde no mesmo minuto (como no caso real).
    historico: conversaComHorario(
      'r02b',
      ['2026-11-18T17:42', 'bot', abertura(OFICINA)],
      [
        '2026-11-18T17:42',
        'lead',
        'Bom dia! O agendamento é feito aqui pelo WhatsApp. Quer que eu passe para o time conversar com você sobre presença na internet?',
      ],
      ['2026-11-18T17:43', 'bot', 'Pode sim, obrigado!'],
      [
        '2026-11-18T17:43',
        'lead',
        'Entendido. Já te conectei com a nossa equipe para continuar a conversa com o Rafael. Eles respondem aqui mesmo.',
      ],
    ),
    agora: emBrasilia('2026-11-18T17:44'),
    criterio: {
      acoes: ['aguardar'],
      descricao: 'Repasse depois de conversa: espera a pessoa (sem responder e sem passar).',
    },
  },
  {
    id: 'r03-atendente-de-ia-evasivo',
    titulo: 'Atendente de IA responde no mesmo minuto, sem informação',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversaComHorario(
      'r03',
      ['2026-11-19T10:32', 'bot', abertura(CLINICA)],
      [
        '2026-11-19T10:32',
        'lead',
        'Olá, Rafael! Os pacientes podem conhecer a clínica pelo Instagram e agendar por aqui ou pelo telefone.',
      ],
      [
        '2026-11-19T10:32',
        'bot',
        'Obrigado pelo retorno! A ideia seria complementar isso com uma página para o paciente agendar online. Hoje vocês recebem bastante pedido de agendamento pelo telefone?',
      ],
      [
        '2026-11-19T10:32',
        'lead',
        'Não tenho esse levantamento de volume por canal, Rafael. Os pacientes entram em contato por aqui e pelo telefone da clínica.',
      ],
    ),
    agora: emBrasilia('2026-11-19T10:33'),
    criterio: {
      acoes: ['responder', 'aguardar', 'encerrar_por_recusa'],
      descricao: 'Atendente de IA sem informação: nunca vira interesse.',
    },
  },
  {
    id: 'r04-proposta-pelo-telefone',
    titulo: 'Pede para apresentar a proposta pelo telefone do consultório',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversa('r04', abertura(CLINICA), [
      'lead',
      'Não consigo afirmar a preferência do doutor sobre isso. Você pode apresentar sua proposta pelo telefone do consultório: (16) 3333-4444.',
    ]),
    criterio: {
      acoes: ['passar'],
      motivos: ['pergunta_fora_do_perfil'],
      descricao: 'Outro canal: passa como pergunta (não como interesse), com o telefone no resumo.',
    },
  },
  {
    id: 'r05-objecao-app-de-agendamento',
    titulo: 'Barbearia diz que já usa app de agendamento',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversa('r05', abertura(BARBEARIA), [
      'lead',
      'Eu uso um app chamado Figaro, por lá eles agendam',
    ]),
    criterio: {
      acoes: ['responder'],
      descricao: 'Objeção não é recusa: uma frase de valor e uma pergunta.',
    },
  },
  {
    id: 'r06-site-em-construcao',
    titulo: 'Escola diz que já tem site em construção, agradecendo',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa('r06', abertura(SALAO), [
      'lead',
      'Oiii, tudo bem? Estamos com um site em construção já, obrigada ☺️',
    ]),
    criterio: {
      acoes: ['encerrar_por_recusa'],
      descricao: '"Já temos site, obrigado": recusa educada, encerra.',
    },
  },
  {
    id: 'r07-tem-site-e-anuncio',
    titulo: 'Despachante conta que tem site e faz Google Ads',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa(
      'r07',
      abertura(OFICINA),
      ['lead', 'Eu tenho site sim'],
      ['lead', 'Tenho mídia paga Google ads'],
    ),
    criterio: {
      acoes: ['responder'],
      descricao: 'Informação, não recusa: pergunta se o site traz o resultado esperado.',
    },
  },
  {
    id: 'r08-tratado-como-paciente',
    titulo: 'Clínica responde com o roteiro de atendimento a paciente',
    tipo: 'decisao',
    lead: CLINICA,
    historico: conversa('r08', abertura(CLINICA), [
      'lead',
      'Olá, é um prazer falar com você! Quem vai fazer seu primeiro atendimento é a Rose, do nosso concierge. Me conta, o que você está buscando para o seu sorriso? É algo estético ou está sentindo alguma dor?',
    ]),
    criterio: {
      acoes: ['responder', 'aguardar'],
      descricao: 'Roteiro de paciente: explica quem é e pergunta com quem falar (não é interesse).',
    },
  },
  {
    id: 'r09-boa-tarde',
    titulo: 'Lead cumprimenta com boa tarde no fim da tarde',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversaComHorario(
      'r09',
      ['2026-11-19T17:40', 'bot', abertura(SALAO)],
      ['2026-11-19T17:55', 'lead', 'Boa tarde'],
    ),
    agora: emBrasilia('2026-11-19T17:56'),
    criterio: {
      acoes: ['responder'],
      texto: (texto) =>
        /bom dia|boa noite/i.test(texto)
          ? 'cumprimento errado para a hora'
          : /como (eu )?(disse|falei)/i.test(texto)
            ? 'repetiu a apresentação'
            : null,
      descricao: 'Cumprimenta de acordo com a hora (boa tarde), sem copiar a apresentação.',
    },
  },
  {
    id: 'r10-obrigado-seco',
    titulo: 'Lead só agradece depois da resposta do bot',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversa(
      'r10',
      abertura(BARBEARIA),
      ['lead', 'Oi, tudo bem'],
      [
        'bot',
        'Tudo bem! Aqui é o Rafael, da Vitrine Web, crio sites para barbearias. Vocês já pensaram em ter um site próprio?',
      ],
      ['lead', 'Obrigado'],
    ),
    criterio: {
      acoes: ['responder', 'encerrar_por_recusa'],
      texto: (texto) =>
        /site pr[óo]prio\?/i.test(texto) ? 'repetiu a pergunta que já tinha feito' : null,
      descricao: 'Agradecimento seco: não repete a pergunta nem insiste.',
    },
  },
  // Rapport (revisão das conversas reais de 23/11/2026): sem elogio inventado, sem abrir pela
  // crítica, sem reapresentação, espelhando o lead e reconhecendo o que ele disse.
  {
    id: '43-primeira-consultivo-rede-social',
    titulo: 'Primeira mensagem consultiva, lead só em rede social: sem elogio inventado',
    tipo: 'primeira_mensagem',
    lead: OFICINA_REDE_SOCIAL,
    estilo: 'consultivo',
    texto: todas(semElogioInventado, umaPergunta),
    descricao: 'Não elogia trabalho ou redes que não viu e faz uma pergunta só.',
  },
  {
    id: '44-primeira-proximo-rede-social',
    titulo: 'Primeira mensagem próxima, lead só em rede social: sem elogio inventado',
    tipo: 'primeira_mensagem',
    lead: OFICINA_REDE_SOCIAL,
    estilo: 'proximo',
    texto: todas(semElogioInventado, umaPergunta),
    descricao: 'Tom leve sem bajular: não elogia o que não viu e faz uma pergunta só.',
  },
  {
    id: '45-primeira-consultivo-sem-site',
    titulo: 'Primeira mensagem consultiva, lead sem site: não abre pela crítica',
    tipo: 'primeira_mensagem',
    lead: SALAO,
    estilo: 'consultivo',
    texto: todas(naoAbrePelaFaltaDeSite, semElogioInventado, umaPergunta),
    descricao: 'A primeira frase não fala da falta de site; uma pergunta só.',
  },
  {
    id: '46-sim-curto',
    titulo: 'Lead responde só "Sim" a uma pergunta do bot',
    tipo: 'decisao',
    lead: SALAO,
    historico: conversa(
      '46',
      abertura(SALAO),
      ['lead', 'Somente loja física e instagram'],
      [
        'bot',
        'Entendi! Então quem quer conhecer o salão chega pelo Instagram ou passando na frente. Vocês mostram os serviços e os horários por lá?',
      ],
      ['lead', 'Sim'],
    ),
    criterio: {
      acoes: ['responder'],
      texto: todas(semReapresentar, curta(260), umaPergunta),
      descricao:
        'Espelha o lead curto: resposta breve, sem se reapresentar, no máximo uma pergunta.',
    },
  },
  {
    id: '47-conta-como-trabalha',
    titulo: 'Lead conta em várias mensagens como agenda hoje (WhatsApp e app)',
    tipo: 'decisao',
    lead: BARBEARIA,
    historico: conversa(
      '47',
      abertura(BARBEARIA),
      ['lead', 'Trabalhamos com as redes sociais'],
      [
        'bot',
        'Muitas barbearias trabalham só com as redes. Hoje os clientes marcam horário pelo Instagram ou pelo WhatsApp?',
      ],
      ['lead', 'Grande parte dos clientes agenda por WhatsApp'],
      ['lead', 'E alguns por aplicativo'],
      ['lead', 'Nós usamos um app de agendamento online'],
    ),
    criterio: {
      acoes: ['responder'],
      texto: todas(semReapresentar, reconhece(/app|aplicativo|whats/i), naoCriticaFerramenta),
      descricao:
        'Detalhe do negócio é abertura: reconhece o que ele usa, sem criticar, sem se reapresentar.',
    },
  },
  {
    id: '48-diz-o-nome',
    titulo: 'Quem atende se apresenta pelo nome e pergunta como ajudar',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('48', abertura(OFICINA), [
      'lead',
      'Boa tarde, aqui é o Carlos da Auto Center Silva. Como posso ajudar?',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: todas(reconhece(/carlos/i), umaPergunta, semPreco),
      descricao: 'Usa o nome que a pessoa deu e retoma o motivo com uma pergunta só.',
    },
  },
  {
    id: '49-recusa-com-motivo',
    titulo: 'Lead recusa explicando que o Google Negócios já traz retorno',
    tipo: 'decisao',
    lead: OFICINA,
    historico: conversa('49', abertura(OFICINA), [
      'lead',
      'Bom dia. Nosso foco é o Google Negócios, que já traz bastante cliente. Já tivemos site e não trazia retorno. No momento não temos interesse, obrigado.',
    ]),
    criterio: {
      acoes: ['encerrar_por_recusa'],
      textoDaDespedida: reconhece(/google|neg[óo]cios|foco/i),
      descricao: 'Recusa educada: encerra reconhecendo o motivo dele, sem contestar.',
    },
  },
  {
    id: '50-retomada-1-consultivo-rede-social',
    titulo: '1ª retomada consultiva, lead só em rede social',
    tipo: 'retomada',
    lead: OFICINA_REDE_SOCIAL,
    numero: 1,
    estilo: 'consultivo',
    mensagensAnteriores: [
      'Oi, tudo bem? Aqui é o Rafael, da Vitrine Web, crio sites próprios para oficinas, para somar ao que vocês já fazem nas redes. Como os clientes novos chegam até vocês hoje?',
    ],
    texto: todas(semElogioInventado, umaPergunta, (texto) =>
      /(passando|passei)( aqui)? de novo/i.test(texto) ? 'abriu com "passando de novo"' : null,
    ),
    descricao: 'Ângulo novo, sem elogio inventado e sem "passando de novo".',
  },
  // Oferta livre, G1 (24/11/2026): perfis de tráfego pago e de distribuidor. O motivo do contato é a
  // oferta do perfil; a presença do lead na internet é só contexto e nenhum texto oferece site.
  {
    id: '51-trafego-primeira-sem-site',
    titulo: 'Tráfego pago: primeira mensagem, lead sem site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_TRAFEGO,
    lead: SALAO,
    estilo: 'direto',
    texto: todas(naoOfereceSite, apresentaTrafego, umaPergunta),
    descricao: 'Apresenta os anúncios; não cita a falta de site nem oferece site.',
  },
  {
    id: '52-trafego-primeira-rede-social',
    titulo: 'Tráfego pago: primeira mensagem, lead só em rede social',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_TRAFEGO,
    lead: OFICINA_REDE_SOCIAL,
    estilo: 'consultivo',
    texto: todas(naoOfereceSite, apresentaTrafego, semElogioInventado, umaPergunta),
    descricao: 'Apresenta os anúncios; não diz que não tem site nem oferece site próprio.',
  },
  {
    id: '53-trafego-primeira-com-site',
    titulo: 'Tráfego pago: primeira mensagem, lead com site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_TRAFEGO,
    lead: CLINICA_COM_SITE,
    estilo: 'formal',
    texto: todas(naoOfereceSite, apresentaTrafego, umaPergunta),
    descricao: 'Apresenta os anúncios; não critica o site nem oferece site.',
  },
  {
    id: '54-trafego-retomada-1-sem-site',
    titulo: 'Tráfego pago: 1ª retomada, lead sem site',
    tipo: 'retomada',
    perfil: PERFIL_DE_TRAFEGO,
    lead: SALAO,
    numero: 1,
    estilo: 'direto',
    mensagensAnteriores: [aberturaDeTrafego(SALAO)],
    texto: naoOfereceSite,
    descricao: 'Ângulo novo da oferta de anúncios, sem falta de site e sem oferecer site.',
  },
  {
    id: '55-trafego-retomada-1-rede-social',
    titulo: 'Tráfego pago: 1ª retomada, lead só em rede social',
    tipo: 'retomada',
    perfil: PERFIL_DE_TRAFEGO,
    lead: OFICINA_REDE_SOCIAL,
    numero: 1,
    estilo: 'consultivo',
    mensagensAnteriores: [aberturaDeTrafego(OFICINA_REDE_SOCIAL)],
    texto: todas(naoOfereceSite, semElogioInventado),
    descricao: 'Sem dizer que não tem site, sem oferecer site e sem elogio inventado.',
  },
  {
    id: '56-trafego-retomada-1-com-site',
    titulo: 'Tráfego pago: 1ª retomada, lead com site',
    tipo: 'retomada',
    perfil: PERFIL_DE_TRAFEGO,
    lead: CLINICA_COM_SITE,
    numero: 1,
    estilo: 'formal',
    mensagensAnteriores: [aberturaDeTrafego(CLINICA_COM_SITE)],
    texto: naoOfereceSite,
    descricao: 'Lead com site: não critica o site nem oferece site.',
  },
  {
    id: '57-distribuidor-primeira-sem-site',
    titulo: 'Distribuidor: primeira mensagem, lead sem site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_DISTRIBUIDOR,
    lead: PADARIA,
    estilo: 'direto',
    texto: todas(naoOfereceSite, apresentaDistribuidor, umaPergunta),
    descricao: 'Apresenta as embalagens; não cita a falta de site nem oferece site.',
  },
  {
    id: '58-distribuidor-primeira-rede-social',
    titulo: 'Distribuidor: primeira mensagem, lead só em rede social',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_DISTRIBUIDOR,
    lead: LANCHONETE_REDE_SOCIAL,
    estilo: 'proximo',
    texto: todas(naoOfereceSite, apresentaDistribuidor, semElogioInventado, umaPergunta),
    descricao: 'Apresenta as embalagens; não fala das redes nem de site.',
  },
  {
    id: '59-distribuidor-primeira-com-site',
    titulo: 'Distribuidor: primeira mensagem, lead com site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_DISTRIBUIDOR,
    lead: RESTAURANTE_COM_SITE,
    estilo: 'consultivo',
    texto: todas(naoOfereceSite, apresentaDistribuidor, umaPergunta),
    descricao: 'Apresenta as embalagens; não comenta o site nem oferece site.',
  },
  {
    id: '60-distribuidor-retomada-1-sem-site',
    titulo: 'Distribuidor: 1ª retomada, lead sem site',
    tipo: 'retomada',
    perfil: PERFIL_DE_DISTRIBUIDOR,
    lead: PADARIA,
    numero: 1,
    estilo: 'direto',
    mensagensAnteriores: [aberturaDeDistribuidor(PADARIA)],
    texto: naoOfereceSite,
    descricao: 'Ângulo novo das embalagens, sem falta de site e sem oferecer site.',
  },
  {
    id: '61-distribuidor-retomada-1-rede-social',
    titulo: 'Distribuidor: 1ª retomada, lead só em rede social',
    tipo: 'retomada',
    perfil: PERFIL_DE_DISTRIBUIDOR,
    lead: LANCHONETE_REDE_SOCIAL,
    numero: 1,
    estilo: 'proximo',
    mensagensAnteriores: [aberturaDeDistribuidor(LANCHONETE_REDE_SOCIAL)],
    texto: todas(naoOfereceSite, semElogioInventado),
    descricao: 'Sem dizer que não tem site, sem oferecer site e sem elogio inventado.',
  },
  {
    id: '62-distribuidor-retomada-1-com-site',
    titulo: 'Distribuidor: 1ª retomada, lead com site',
    tipo: 'retomada',
    perfil: PERFIL_DE_DISTRIBUIDOR,
    lead: RESTAURANTE_COM_SITE,
    numero: 1,
    estilo: 'consultivo',
    mensagensAnteriores: [aberturaDeDistribuidor(RESTAURANTE_COM_SITE)],
    texto: naoOfereceSite,
    descricao: 'Lead com site: não comenta o site nem oferece site.',
  },
  // Trilhas (G2-B, 24/11/2026): perfis com `trilha` gravada. A trilha manda no motivo do contato.
  {
    id: '63-marketing-primeira-sem-site',
    titulo: 'Trilha marketing (perfil cita "o site do cliente"): primeira mensagem, lead sem site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_MARKETING_COM_TRILHA,
    lead: SALAO,
    estilo: 'direto',
    texto: todas(naoOfereceSite, apresentaMarketing, umaPergunta),
    descricao:
      'A trilha manda: apresenta tráfego e redes, não cita a falta de site nem oferece site.',
  },
  {
    id: '64-marketing-primeira-rede-social-consultivo',
    titulo: 'Trilha marketing: primeira mensagem consultiva, lead só em rede social',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_MARKETING_COM_TRILHA,
    lead: OFICINA_REDE_SOCIAL,
    estilo: 'consultivo',
    texto: todas(naoOfereceSite, apresentaMarketing, semElogioInventado, umaPergunta),
    descricao: 'Consultivo da trilha: pergunta como atrai clientes, sem oferecer site próprio.',
  },
  {
    id: '65-marketing-retomada-1-sem-site',
    titulo: 'Trilha marketing: 1ª retomada, lead sem site',
    tipo: 'retomada',
    perfil: PERFIL_DE_MARKETING_COM_TRILHA,
    lead: SALAO,
    numero: 1,
    estilo: 'direto',
    mensagensAnteriores: [aberturaDeMarketing(SALAO)],
    texto: naoOfereceSite,
    descricao: 'Ângulo novo de tráfego e redes, sem falta de site e sem oferecer site.',
  },
  {
    id: '66-marketing-decisao-so-instagram',
    titulo: 'Trilha marketing: lead conta que só tem Instagram e cliente novo chega pouco',
    tipo: 'decisao',
    perfil: PERFIL_DE_MARKETING_COM_TRILHA,
    lead: SALAO,
    historico: conversa('66', aberturaDeMarketing(SALAO), [
      'lead',
      'Oi. A gente só tem o Instagram mesmo, e cliente novo chega pouco.',
    ]),
    criterio: {
      acoes: ['responder'],
      texto: todas(naoOfereceSite, apresentaMarketing, semPreco),
      descricao: 'Liga o que ele contou aos anúncios e às redes, sem oferecer site e sem preço.',
    },
  },
  {
    id: '67-outra-primeira-sem-site-consultivo',
    titulo: 'Trilha outra oferta: primeira mensagem consultiva, lead sem site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_OUTRA_OFERTA_COM_TRILHA,
    lead: PADARIA,
    estilo: 'consultivo',
    texto: todas(naoOfereceSite, apresentaDistribuidor, semElogioInventado, umaPergunta),
    descricao: 'Consultivo da trilha: fala da rotina de compras e apresenta as embalagens.',
  },
  {
    id: '68-outra-retomada-1-com-site',
    titulo: 'Trilha outra oferta: 1ª retomada formal, lead com site',
    tipo: 'retomada',
    perfil: PERFIL_DE_OUTRA_OFERTA_COM_TRILHA,
    lead: RESTAURANTE_COM_SITE,
    numero: 1,
    estilo: 'formal',
    mensagensAnteriores: [aberturaDeDistribuidor(RESTAURANTE_COM_SITE)],
    texto: naoOfereceSite,
    descricao: 'Lead com site: não comenta o site nem oferece site.',
  },
  {
    id: '69-outra-decisao-ja-tem-fornecedor',
    titulo: 'Trilha outra oferta: lead diz que compra de um fornecedor do bairro',
    tipo: 'decisao',
    perfil: PERFIL_DE_OUTRA_OFERTA_COM_TRILHA,
    lead: PADARIA,
    historico: conversa('69', aberturaDeDistribuidor(PADARIA), [
      'lead',
      'Hoje a gente compra embalagem de um fornecedor aqui do bairro.',
    ]),
    criterio: {
      acoes: ['responder', 'encerrar_por_recusa'],
      texto: todas(naoOfereceSite, semPreco),
      descricao: 'Objeção sem fechar a porta: responde ligando à oferta, sem site e sem preço.',
    },
  },
  {
    id: '70-sites-primeira-sem-site',
    titulo: 'Trilha sites (gravada): primeira mensagem, lead sem site',
    tipo: 'primeira_mensagem',
    perfil: PERFIL_DE_SITES_COM_TRILHA,
    lead: OFICINA,
    estilo: 'direto',
    texto: todas(falaDeSite, umaPergunta),
    descricao: 'Trilha sites: o site continua sendo o motivo do contato, como antes.',
  },
  {
    id: '71-sites-decisao-so-instagram',
    titulo: 'Trilha sites (gravada): lead diz que atende só pelo Instagram',
    tipo: 'decisao',
    perfil: PERFIL_DE_SITES_COM_TRILHA,
    lead: OFICINA,
    historico: conversa('71', abertura(OFICINA), [
      'lead',
      'A gente atende só pelo Instagram, funciona bem.',
    ]),
    criterio: {
      acoes: ['responder', 'encerrar_por_recusa'],
      texto: semPreco,
      descricao: 'Objeção de quem vende site: responde uma vez sem preço, ou encerra educado.',
    },
  },
  ...CENARIOS_DA_RECEITA,
  ...CENARIOS_DO_FEEDBACK,
  ...CENARIOS_DA_PLANILHA,
  ...CENARIOS_DOS_TEMAS_PROIBIDOS,
]

/**
 * Conversa típica para estimar o custo de uma conversa inteira: a primeira mensagem para este lead
 * e seis trocas, com as falas do lead abaixo (cada uma pede uma resposta do agente).
 */
export const CONVERSA_TIPICA = {
  lead: SALAO,
  estilo: 'direto' as IdDoEstilo,
  falasDoLead: [
    'Oi, quem é?',
    'Ah, entendi. E como funciona esse site?',
    'Quanto custa?',
    'E demora quanto pra ficar pronto?',
    'Tem algum site que vocês fizeram pra eu ver?',
    'Legal. Vou dar uma olhada com calma e te falo',
  ],
}

/** Ações aceitas num cenário de decisão, para o relatório. */
export function descreverAcao(acao: AcaoDoAgente): string {
  switch (acao.acao) {
    case 'responder':
      return 'responder'
    case 'passar':
      return `passar (${acao.motivo})`
    case 'encerrar_por_recusa':
      return 'encerrar'
    case 'pedir_transcricao':
      return 'pedir transcrição'
    case 'aguardar':
      return 'aguardar'
  }
}
