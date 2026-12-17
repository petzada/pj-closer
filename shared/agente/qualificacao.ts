// Qualificação configurável (RF27): 3 ou 4 perguntas por agente, cada uma com um critério de corte
// em texto (`PerguntaDeQualificacao`, gravadas em `perfis_dos_vendedores.perguntas_de_qualificacao`).
// O desfecho (reunião, horários) só vem com o lead qualificado.
//
// Quem julga a resposta do lead diante do critério é o modelo, na mesma chamada que decide a
// resposta (`decisao.ts`, campo "qualificacao"). A conta que vale é a daqui, sem modelo:
// - pergunta sem critério (`corte: null`) passa com qualquer resposta;
// - uma resposta fora do critério basta para o lead ficar fora (`fora_do_criterio`);
// - só com todas respondidas e dentro do critério o lead está `qualificado`.
// `podeReceberHorarios` é a trava que o desfecho (E6, RF32) consulta antes de oferecer horários.
import type { PerguntaDeQualificacao } from '../contratos/agentes'

export const MINIMO_DE_PERGUNTAS_DE_QUALIFICACAO = 3
export const MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO = 4
export const LIMITE_DA_PERGUNTA_DE_QUALIFICACAO = 160
export const LIMITE_DO_CRITERIO_DE_CORTE = 200
/** Tamanho máximo da resposta do lead guardada por pergunta. */
export const LIMITE_DA_RESPOSTA_DE_QUALIFICACAO = 200

/** Como o modelo julgou a resposta de uma pergunta. */
export const VEREDITOS_DA_QUALIFICACAO = ['pendente', 'passou', 'nao_passou'] as const
export type VereditoDaQualificacao = (typeof VEREDITOS_DA_QUALIFICACAO)[number]

/** A resposta do lead a uma pergunta, na ordem das perguntas do agente. */
export interface RespostaDeQualificacao {
  /** O que o lead respondeu, com as palavras dele. `null`: ainda não respondeu. */
  resposta: string | null
  veredito: VereditoDaQualificacao
}

/**
 * - `sem_perguntas`: o agente não tem qualificação configurada; vale o comportamento herdado.
 * - `em_andamento`: falta resposta a alguma pergunta.
 * - `qualificado`: todas respondidas e dentro do critério.
 * - `fora_do_criterio`: alguma resposta ficou fora do critério de corte.
 */
export const SITUACOES_DA_QUALIFICACAO = [
  'sem_perguntas',
  'em_andamento',
  'qualificado',
  'fora_do_criterio',
] as const
export type SituacaoDaQualificacao = (typeof SITUACOES_DA_QUALIFICACAO)[number]

export interface EstadoDaQualificacao {
  situacao: SituacaoDaQualificacao
  /** Uma por pergunta, na ordem do agente. */
  respostas: RespostaDeQualificacao[]
  /** Índice da próxima pergunta sem resposta. `null`: nenhuma falta. */
  proximaPergunta: number | null
  /** Índice da primeira resposta fora do critério. `null`: nenhuma. */
  cortadaNa: number | null
}

function textoLimpo(valor: unknown, limite: number): string {
  return typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim().slice(0, limite) : ''
}

/**
 * Lê as perguntas gravadas (JSON livre do banco): tira espaços, descarta as sem texto e corta no
 * máximo de perguntas. Critério vazio vira `null` (segue com qualquer resposta).
 */
export function limparPerguntasDeQualificacao(valor: unknown): PerguntaDeQualificacao[] {
  if (!Array.isArray(valor)) return []
  const perguntas: PerguntaDeQualificacao[] = []
  for (const item of valor) {
    if (!item || typeof item !== 'object') continue
    const objeto = item as Record<string, unknown>
    const pergunta = textoLimpo(objeto.pergunta, LIMITE_DA_PERGUNTA_DE_QUALIFICACAO)
    if (!pergunta) continue
    const corte = textoLimpo(objeto.corte, LIMITE_DO_CRITERIO_DE_CORTE)
    perguntas.push({ pergunta, corte: corte || null })
    if (perguntas.length === MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO) break
  }
  return perguntas
}

/**
 * Problemas da configuração, para a tela que grava as perguntas do agente. Lista vazia: pode
 * gravar. Exige de 3 a 4 perguntas, sem repetir, e ao menos um critério de corte (sem nenhum, a
 * qualificação não corta ninguém).
 */
export function problemasDasPerguntasDeQualificacao(perguntas: PerguntaDeQualificacao[]): string[] {
  const problemas: string[] = []
  const quantidade = perguntas.length
  if (
    quantidade < MINIMO_DE_PERGUNTAS_DE_QUALIFICACAO ||
    quantidade > MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO
  )
    problemas.push(
      `Cadastre de ${MINIMO_DE_PERGUNTAS_DE_QUALIFICACAO} a ${MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO} perguntas de qualificação.`,
    )
  const vistas = new Set<string>()
  perguntas.forEach((item, i) => {
    const pergunta = item.pergunta.trim()
    if (!pergunta) problemas.push(`A pergunta ${i + 1} está vazia.`)
    else if (pergunta.length > LIMITE_DA_PERGUNTA_DE_QUALIFICACAO)
      problemas.push(
        `A pergunta ${i + 1} passou de ${LIMITE_DA_PERGUNTA_DE_QUALIFICACAO} caracteres.`,
      )
    if ((item.corte?.trim().length ?? 0) > LIMITE_DO_CRITERIO_DE_CORTE)
      problemas.push(
        `O critério da pergunta ${i + 1} passou de ${LIMITE_DO_CRITERIO_DE_CORTE} caracteres.`,
      )
    const chave = pergunta.toLocaleLowerCase('pt-BR')
    if (pergunta && vistas.has(chave)) problemas.push(`A pergunta ${i + 1} repete outra.`)
    vistas.add(chave)
  })
  if (quantidade > 0 && perguntas.every((p) => !p.corte?.trim()))
    problemas.push('Informe o critério de corte de ao menos uma pergunta.')
  return problemas
}

/** Lê o campo "qualificacao" da saída do modelo. `undefined`: o campo não veio. */
export function lerRespostasDoModelo(valor: unknown): RespostaDeQualificacao[] | undefined {
  if (!Array.isArray(valor)) return undefined
  return valor.map((item): RespostaDeQualificacao => {
    const objeto = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const resposta = textoLimpo(objeto.resposta, LIMITE_DA_RESPOSTA_DE_QUALIFICACAO) || null
    const veredito = (VEREDITOS_DA_QUALIFICACAO as readonly unknown[]).includes(objeto.veredito)
      ? (objeto.veredito as VereditoDaQualificacao)
      : 'pendente'
    return { resposta, veredito }
  })
}

/** Minúsculas, sem acento e só letras, dígitos e espaço: para comparar a resposta com a conversa. */
function normalizar(texto: string): string {
  return texto
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * A resposta citada pelo modelo aparece no que o lead escreveu? Conferência barata contra resposta
 * inventada: basta uma palavra da resposta (de 3 letras ou mais, ou um número) estar nas mensagens
 * do lead; resposta curta ("sim", "5") precisa aparecer como palavra inteira. Paráfrase sem nenhuma
 * palavra em comum não passa (as instruções pedem as palavras do lead).
 */
export function respostaApareceNaConversa(resposta: string, textosDoLead: string[]): boolean {
  const conversa = ` ${normalizar(textosDoLead.join(' '))} `
  const palavras = normalizar(resposta).split(' ').filter(Boolean)
  if (!palavras.length) return false
  const fortes = palavras.filter((p) => p.length >= 3 || /\d/.test(p))
  return (fortes.length ? fortes : palavras).some((p) => conversa.includes(` ${p} `))
}

/**
 * Situação do lead diante das perguntas do agente. `respostas` vem do modelo, na ordem das
 * perguntas (pode faltar ou sobrar: o que falta fica pendente, o que sobra sai). Regras:
 * - sem resposta, a pergunta fica pendente, seja qual for o veredito do modelo;
 * - com `textosDoLead`, resposta que não aparece no que o lead escreveu
 *   (`respostaApareceNaConversa`) é tratada como não dada: o modelo não qualifica nem corta com
 *   resposta inventada;
 * - pergunta sem critério passa com qualquer resposta;
 * - com critério, só o veredito "passou" conta como dentro; "pendente" com resposta continua
 *   pendente (o modelo ainda não sabe julgar) e o lead não fica qualificado;
 * - uma resposta "nao_passou" numa pergunta com critério põe o lead fora, mesmo com outras
 *   pendentes.
 */
export function avaliarQualificacao(
  perguntas: PerguntaDeQualificacao[],
  respostas: RespostaDeQualificacao[] = [],
  textosDoLead?: string[],
): EstadoDaQualificacao {
  if (perguntas.length === 0)
    return { situacao: 'sem_perguntas', respostas: [], proximaPergunta: null, cortadaNa: null }

  const normalizadas = perguntas.map((pergunta, i): RespostaDeQualificacao => {
    const dada = respostas[i]
    const resposta = dada?.resposta?.trim() || null
    if (!resposta) return { resposta: null, veredito: 'pendente' }
    if (textosDoLead && !respostaApareceNaConversa(resposta, textosDoLead))
      return { resposta: null, veredito: 'pendente' }
    if (!pergunta.corte) return { resposta, veredito: 'passou' }
    return { resposta, veredito: dada?.veredito ?? 'pendente' }
  })
  const cortada = normalizadas.findIndex((r) => r.veredito === 'nao_passou')
  const pendente = normalizadas.findIndex((r) => r.veredito === 'pendente')
  const proximaPergunta = normalizadas.findIndex((r) => r.resposta === null)
  const situacao: SituacaoDaQualificacao =
    cortada >= 0 ? 'fora_do_criterio' : pendente >= 0 ? 'em_andamento' : 'qualificado'
  return {
    situacao,
    respostas: normalizadas,
    proximaPergunta: proximaPergunta >= 0 ? proximaPergunta : null,
    cortadaNa: cortada >= 0 ? cortada : null,
  }
}

/**
 * O lead pode receber horários (o desfecho, RF27 e RF32)? Só qualificado. O agente sem perguntas
 * configuradas não tem o que cortar e segue o comportamento herdado.
 */
export function podeReceberHorarios(estado: Pick<EstadoDaQualificacao, 'situacao'>): boolean {
  return estado.situacao === 'qualificado' || estado.situacao === 'sem_perguntas'
}

const DIA_DA_SEMANA = String.raw`(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(-feira)?`

/**
 * O texto oferece reunião, ligação ou horários: propõe marcar, agendar, ligar ou um papo; pergunta
 * qual dia ou horário fica melhor; dá opções de dia ("segunda ou terça"); combina conversar num dia
 * ("conversar amanhã"); fala em horários livres; ou cita um horário ("às 14h", "15 horas", "10:30").
 * Horário de funcionamento ou de atendimento da empresa ("abrem das 8:00 às 18:00", "atendem 24
 * horas") não conta.
 */
export function ofereceReuniaoOuHorarios(texto: string): boolean {
  const t = texto.toLocaleLowerCase('pt-BR')
  const encontro = String.raw`(reuni[ãa]o|conversa|liga[çc][ãa]o|call|videochamada|meet|bate-papo|papo|visita)`
  if (new RegExp(String.raw`\b(marc|agend)(ar|amos|o|a|e)\b[^.?!]{0,40}\b${encontro}\b`).test(t))
    return true
  if (new RegExp(String.raw`\b${encontro}\b[^.?!]{0,40}\b(marc|agend)(ar|amos)\b`).test(t))
    return true
  if (/\bagend(ar|amos|o|a|e)\s+com\b/.test(t)) return true
  if (
    new RegExp(String.raw`\b(topa|bora|vamos|podemos|que tal)\b[^.?!]{0,20}\b${encontro}\b`).test(t)
  )
    return true
  // Ligar: "posso te ligar?", "te ligo amanhã", "ligo pra você".
  if (
    /\b(te|lhe) lig(ar|o|amos)\b|\b(posso|podemos|vou|eu) (te |lhe )?ligar\b|\blig(o|ar) (pra|para) (voc[êe]|vc)\b/.test(
      t,
    )
  )
    return true
  // Dia e horário: "qual dia é bom?", "melhor horário", "segunda ou terça", "conversar amanhã".
  if (/\bqu(al|e) (o )?(melhor )?dia\b(?! a dia)/.test(t) || /\bmelhor (dia|hor[áa]rio)\b/.test(t))
    return true
  if (/\bhor[áa]rios?\b[^.?!]{0,40}\b(melhor|fica bom|prefer\w*)\b[^.?!]*\?/.test(t)) return true
  if (/\bhor[áa]rios? (livres?|dispon[íi]ve(l|is))\b/.test(t)) return true
  if (new RegExp(String.raw`\b${DIA_DA_SEMANA}\s+(ou|e)\s+${DIA_DA_SEMANA}\b`).test(t)) return true
  if (
    /\b(conversar|falar|ligar|conversarmos|falarmos)\b[^.?!]{0,25}\b(amanh[ãa]|hoje [àa] tarde|semana que vem|pr[óo]xima semana)(?![a-zà-ú])/.test(
      t,
    )
  )
    return true
  // Horário citado. Funcionamento ou atendimento da empresa não é oferta de horário.
  if (
    /\b(funcionamento|expediente|atend(e|em|imento)|abr(e|em)|fech(a|am)|aberto|aberta)\b/.test(t)
  )
    return false
  return (
    /(?:^|[\s,(])([àa]s|l[áa] pelas|umas|por volta das)\s+\d{1,2}(?:h\d{0,2}\b|:\d{2}|\s?horas\b)/.test(
      t,
    ) ||
    /\b\d{1,2}:\d{2}\b/.test(t) ||
    /\b\d{1,2}\s?(h|horas)\s+(da manh[ãa]|da tarde|da noite|amanh[ãa]|hoje)(?![a-zà-ú])/.test(t) ||
    /\b(amanh[ãa]|hoje|segunda|ter[çc]a|quarta|quinta|sexta)\b[^.?!]{0,15}\b\d{1,2}\s?(h|horas)\b/.test(
      t,
    )
  )
}

/**
 * O lead pede para falar com uma pessoa ("quero falar com alguém", "prefiro pessoalmente") ou
 * aceita a oferta de resposta pessoal feita na mensagem anterior do nosso lado. Vale mesmo antes de
 * qualificar: a conversa passa à pessoa (sem horários).
 */
export function pedeParaFalarComPessoa(textosNovosDoLead: string[], ultimaNossa?: string): boolean {
  const lead = textosNovosDoLead.join(' ').toLocaleLowerCase('pt-BR')
  if (
    /\b(falar|conversar|tratar)\s+(direto\s+)?com\s+(algu[ée]m|uma pessoa|um humano|uma humana|gente|um atendente|uma atendente|atendente|o respons[áa]vel|a respons[áa]vel|o dono|a dona|voc[êe] mesm[oa])\b/.test(
      lead,
    ) ||
    /\b(pessoa de verdade|ser humano|prefiro pessoalmente)\b/.test(lead)
  )
    return true
  const ofereceu = /\bpessoalmente\b/i.test(ultimaNossa ?? '')
  return ofereceu && /^\s*(sim|pode|prefiro|quero|claro|ok|beleza|por favor)\b/.test(lead)
}

/**
 * Bloco das instruções da decisão: as perguntas, os critérios e como devolver o campo
 * "qualificacao". Vazio sem perguntas (o campo nem vai ao esquema). Prevalece sobre as regras
 * herdadas da conversa quando elas conflitam.
 */
export function blocoDaQualificacao(perguntas: PerguntaDeQualificacao[]): string {
  if (perguntas.length === 0) return ''
  const lista = perguntas
    .map(
      (p, i) =>
        `${i + 1}. ${p.pergunta}${p.corte ? ` (critério de corte: ${p.corte})` : ' (sem critério: qualquer resposta serve)'}`,
    )
    .join('\n')
  return `Qualificação (antes de qualquer reunião). Este bloco prevalece sobre as regras acima quando elas conflitarem: por exemplo, pedido de reunião, proposta ou orçamento antes de qualificar não é "passar_interesse", é a próxima pergunta.
${lista}
- Faça essas perguntas ao longo da conversa, uma por mensagem e na ordem, com as suas palavras e encaixadas no que o lead acabou de dizer. Não pergunte de novo o que ele já respondeu, mesmo que de outro jeito.
- Enquanto faltar resposta, ou alguma resposta não couber no critério, não ofereça reunião, ligação, horários nem diga que vai marcar. Se o lead pedir reunião antes disso, aceite em poucas palavras e faça a próxima pergunta ("responder"), sem "passar_interesse".
- Exceção: se o lead pedir para falar com uma pessoa ("quero falar com alguém", "prefiro pessoalmente") ou aceitar a sua oferta de responder pessoalmente, escolha "passar_interesse", sem oferecer horários.
- Se uma resposta ficar fora do critério de corte, não insista, não ofereça reunião nem outra coisa: escolha "passar_pergunta", com a sua última fala ao lead no "texto" (como nas outras passagens). A pessoa responsável decide o que fazer.
- Só com todas respondidas e dentro do critério, o interesse em seguir vira "passar_interesse".
- No campo "qualificacao", devolva uma entrada por pergunta, na mesma ordem: "resposta" com as palavras do lead (vazio se ainda não respondeu) e "veredito": "pendente" (sem resposta ou ainda não dá para julgar), "passou" ou "nao_passou" (fora do critério de corte). Pergunta sem critério passa com qualquer resposta. Só o que o lead escreveu conta: nada do perfil, da ficha nem suposição.`
}
