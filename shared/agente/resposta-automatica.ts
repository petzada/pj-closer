// Resposta automática de atendimento, conferida por regra fixa (sem modelo).
//
// Muita empresa abordada tem saudação automática no WhatsApp Business ("X agradece seu contato",
// "seja bem-vindo", "você está na lista de espera", horário de funcionamento, menu de opções, link
// de agendamento, "assim que possível retornaremos"). Essa mensagem não é a pessoa respondendo: não
// é recusa nem interesse. Quando a leva nova do lead é só isso, o bot não responde, não encerra e
// não gasta IA (`motor/src/avisos/responder.ts`); espera alguém da empresa escrever. A varredura de
// respostas perdidas (`motor/src/avisos/sem-resposta.ts`) também deixa essas conversas em paz.
//
// Três níveis de sinal (revisão das conversas reais de 12 a 30/11/2026, decisão do fundador de
// 30/11/2026):
// - texto de modelo pronto (`SINAIS_DE_AUTOMATICA`): vale até 60 minutos depois da nossa mensagem;
// - saudação padrão do WhatsApp Business ("X agradece seu contato", "Agradecemos sua mensagem. Não
//   estamos disponíveis no momento", marca invisível no começo): vale a qualquer hora, porque chega
//   quando o celular da empresa reconecta (até 9 horas depois, em produção);
// - sinais que uma pessoa também escreve ("Me chamo Ana, como posso te ajudar?", pedido de nome,
//   texto formatado com negrito, lista e emojis): só valem quando a mensagem chega em segundos
//   (`JANELA_DO_MODELO_RAPIDO_MS` e `JANELA_DO_FORMATO_MS`), rápido demais para alguém digitar.
// Texto idêntico a outro que o lead já mandou também é modelo pronto (a mesma saudação depois da
// retomada).
//
// A regra é estreita de propósito, e recusa ganha sempre: se a mensagem também recusa ("obrigado
// pelo contato, no momento não temos interesse"), não é automática para este fim, e a conversa
// segue o caminho normal.
import type { MensagemDoHistorico } from '../contratos/agente'
import { mensagensNovasDoLead } from './decisao'
import { pedeParaParar } from './recusa'
import { perguntaSeEAutomatizado } from './regras'

/**
 * Janela da trava do `aguardar` do modelo (`podeAguardarRespostaAutomatica`): a resposta
 * automática costuma chegar de 1 segundo a 4 minutos depois da nossa mensagem. A regra fixa pelo
 * texto usa a janela maior `JANELA_DO_TEXTO_AUTOMATICO_MS`.
 */
export const JANELA_DA_RESPOSTA_AUTOMATICA_MS = 5 * 60_000

/**
 * Janela da regra fixa, quando TODA a leva tem texto de mensagem automática
 * (`pareceRespostaAutomatica`) e o lead nunca escreveu como gente. Em produção (18 e 19/11/2026),
 * ausência, menu e boas-vindas chegaram de 9 a 35 minutos depois da abordagem, quando o celular da
 * empresa reconectou; com 5 minutos elas viravam passagem ao usuário e aviso a um robô. O texto já
 * precisa ter cara de automático, então a janela maior não cala quem escreve como gente depois.
 */
export const JANELA_DO_TEXTO_AUTOMATICO_MS = 60 * 60_000

/**
 * Sinais que uma pessoa também escreve (apresentação com nome e "como posso ajudar", pedido de
 * nome): só contam até 60 segundos depois da nossa mensagem. Em produção esses modelos chegaram de
 * 7 a 35 segundos depois.
 */
export const JANELA_DO_MODELO_RAPIDO_MS = 60_000

/**
 * Texto formatado (negrito, lista, vários emojis, link, texto longo): só conta até 30 segundos
 * depois da nossa mensagem, rápido demais para alguém digitar aquilo.
 */
export const JANELA_DO_FORMATO_MS = 30_000

/**
 * Atendente de IA respondendo: chega até 2 minutos depois da nossa mensagem. Depois disso, quem
 * escreve é tratado como pessoa.
 */
export const JANELA_DO_ATENDENTE_VIRTUAL_MS = 2 * 60_000

/** Marca invisível (U+200E) que o WhatsApp Business põe no começo da saudação automática. */
const MARCA_DO_WHATSAPP_BUSINESS = /^\s*‎/

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Saudação padrão do WhatsApp Business, já normalizada. É o texto que o próprio aplicativo
 * oferece; vale a qualquer hora.
 */
const SINAIS_DA_SAUDACAO_PADRAO = [
  /\ba?gradece (o |seu |o seu |pelo |pelo seu |a sua |sua )?(contato|mensagem)\b/,
  /\bagradecemos (a |sua |a sua )?mensagem nao estamos disponive(l|is) no momento\b/,
  /\bagradeco (a |sua |a sua )?mensagem nao estou disponivel no momento\b/,
]

/** Sinais de mensagem automática de atendimento, já normalizados (sem acento, minúsculas). */
const SINAIS_DE_AUTOMATICA = [
  // Saudação padrão do WhatsApp Business: "<empresa> agradece seu contato" (também com o erro de
  // digitação "gradece").
  /\ba?gradece (o |seu |o seu |pelo |pelo seu |a sua |sua )?(contato|mensagem|visita)\b/,
  // A mesma saudação sem o complemento: "Barbearia Exemplo E agradece . Como podemos ajudar?".
  /\bagradece como (posso|podemos) (te |lhe )?ajudar\b/,
  // "Agradecemos seu contato. Como podemos ajudar?" (só com as duas partes: "agradecemos o
  // contato, mas..." é frase de gente).
  /\bagradecemos (o |seu |o seu |pelo |pelo seu |a sua |sua )?(contato|mensagem)\b.*\bcomo podemos (te |lhe )?ajudar\b/,
  // Boas-vindas: "seja bem-vindo(a)", "bem vinda ao", "bem-vindo à".
  /\bseja (muito )?bem vind/,
  /\bbem vind[oa]s?( a)? (a|ao|as|aos|na|no) /,
  // Modelo de atendimento ao cliente: "Que bom receber seu contato" / "Que bom ter você aqui".
  // Só com um segundo sinal de modelo pronto (apresentação, triagem): sozinha é frase de gente.
  /\bque bom (receber|ter recebido) (o |seu |o seu |a sua |sua )?(contato|mensagem)\b.*\b(eu sou|me chamo|meu nome e|para que (eu )?possa|seja bem vind|como (posso|podemos) (te |lhe )?ajudar)/,
  // Fila e espera.
  /\blista de espera\b/,
  /\bvoce (ja )?(sera|vai ser) atendid/,
  /\b(logo|em breve|ja ja|assim que possivel) (sera|seras|voce sera) atendid/,
  /\bja ja (te |lhe )?(atenderemos|atendemos|responderemos|retornaremos)\b/,
  /\b(em breve|assim que possivel|o quanto antes|logo|brevemente) (retornaremos|responderemos|te retornaremos|te responderemos|entraremos em contato|daremos retorno|retornamos)\b/,
  /\b(retornaremos|responderemos) (sua|a sua|seu|o seu) (mensagem|contato)\b/,
  /\b(retornaremos|responderemos) (o mais breve|assim que|em breve|logo)\b/,
  /\baguarde (que|um momento|um instante|alguns instantes|so um momento)\b.*\b(atend|retorn|respond)/,
  /\b(um|so um|apenas um) (instante|momento) para (te |lhe )?atender\b/,
  /\balguem (da nossa equipe |do nosso time )?(ira |vai )?(te |lhe )?(retornara|respondera|retornar|responder)\b/,
  /\b(nao estamos|nao estou) disponive(l|is) no momento\b/,
  /\bno momento (estamos|nos encontramos) (em atendimento|ausentes|fora|indisponive)/,
  /\b(estamos|nos encontramos) (ausentes|fora do (horario|expediente))\b/,
  /\bfora do (nosso )?horario de (atendimento|funcionamento|expediente)\b/,
  // Horário de funcionamento.
  // Só com o horário em si: "qual o horário de atendimento?" é pergunta de gente.
  /\bhorarios? de (funcionamento|atendimento|expediente)\b.*\d/,
  /\bnosso expediente (e|eh)\b.*\d/,
  /\b(abertos|funcionamos|atendemos) (de|das) (segunda|terca|quarta|quinta|sexta|sabado|domingo|\d)/,
  // Menu de opções e atendimento eletrônico.
  /\b(digite|escolha|selecione) (o numero|uma das opcoes|a opcao|uma opcao)\b/,
  /\bdigite (o |a )?(\d|numero|opcao)/,
  /\batendimento (eletronico|automatico|virtual)\b/,
  /\b(e|eh) (uma )?(mensagem|resposta) automatica\b/,
  /\b(este|esse) (e|eh) (o )?nosso autoatendimento\b/,
  // Atendente virtual que se declara.
  /\b(assistente|atendente|recepcionista|secretaria) virtual\b/,
  // Formulário de triagem: "para agilizar seu atendimento, informe".
  /\b(para|pra) (agilizar|agilizarmos|adiantar|adiantarmos|facilitar|iniciarmos) (o |seu |o seu |nosso |sua |a sua )?(atendimento|agendamento|pedido|reserva)\b/,
  // Link de agendamento oferecido de cara, com o endereço na mensagem ("me manda o link para
  // agendar" é gente).
  /\b(agende|agendar|marque|faca seu agendamento)\b.*\b(https?|www)\b/,
  /\bpara (agendar|agendamento|marcar)\b.*\b(https?|www)\b/,
  // Plataformas de agenda, catálogo e link de bio mandados de cara.
  /\b(booksy|appbarber|trinks|agendin|horarioai|agendeonline|vocepede|biolink)\b/,
  /\b(linktr ee|wa me c|bio site)\b/,
  /\b(nosso|confira o nosso|conheca o nosso|veja o nosso) (catalogo|cardapio)\b/,
  // Mudança de canal: "nosso atendimento agora é pelo número...".
  /\batendimento\b.*\b(ficou|esta|foi) centralizado\b/,
  // Canal que não atende ali.
  /\b(este|esse|nosso) (canal|whatsapp|numero)\b.*\b(exclusivamente|e dedicado|apenas para|somente para|nao recebe|nao responde|nao atende)/,
  /\bnao (responde|respondemos|atendemos|lemos|recebemos) (mensagens|por aqui|por (esse|este) (aplicativo|canal|numero))/,
  /\bnao (atendemos|ouvimos|escutamos) (ligac|audio)/,
  /\bnosso (numero( de whatsapp)?|whatsapp|telefone) (foi alterado|mudou)\b/,
  /\bque alegria ter (voce|vc) (por )?aqui\b/,
  // Pedido de dados para iniciar o atendimento ("para que eu possa te atender... seu nome").
  /\bpara (que eu possa |melhor )?(te |lhe )?atender\b.*\b(nome|informe|me diga)\b/,
  /\bpor favor,? nos informe\b/,
  // Fila e repasse do sistema de atendimento.
  /\b(seu|o seu) atendimento (sera|vai ser) iniciado\b/,
  /\boutro atendente foi chamado\b/,
  /\b(em instantes|ja ja|logo|em breve) (vou|irei|iremos|vamos) (te |lhe )?(responder|atender|retornar)\b/,
  /\bassim que possivel (estarei|irei|vou|retorno|respondo)\b/,
  /\bresponderei (a )?(sua mensagem|voce)\b/,
  /\b(nosso|nossa|um|uma) (especialista|atendente|consultor|consultora) (entrara|ira entrar|vai entrar)\b/,
  /\b(atendimento|atendemos) por ordem de chegada\b/,
  // Fim de sessão do atendimento automático: "Mensagem finalizada por tempo de inatividade".
  /\b(finalizad|encerrad)[oa] por (tempo de )?inatividade\b/,
  /\b(devido (a )?inatividade|finalizando o (seu )?atendimento)\b/,
  // Atendente virtual que já repassou a conversa ("já te conectei com a nossa equipe", "vou chamar
  // alguém da nossa equipe para te atender"): quem responde depois é a pessoa.
  /\bja (te |lhe )?(conectei|transferi|encaminhei) (voce |com |para )(a |o )?(nossa |nosso )?(equipe|time|atendente|setor|uma pessoa|um atendente)\b/,
  /\bvou (chamar|transferir|direcionar) (voce |te |lhe )?(para )?(alguem|um atendente|uma pessoa) (da|do) (nossa |nosso )?(equipe|time)\b/,
]

/**
 * Modelos que uma pessoa também escreve, já normalizados: só contam quando a mensagem chega em
 * até `JANELA_DO_MODELO_RAPIDO_MS` depois da nossa.
 */
const SINAIS_DE_MODELO_RAPIDO = [
  // Persona com nome e oferta de ajuda: "Me chamo Catarina... Como posso lhe ajudar?".
  /\b(me chamo|meu nome e|sou (a|o) [a-z]+|aqui (e|eh) (a|o) [a-z]+|aqui quem fala)\b.*\b(como (posso|podemos) (te |lhe |voce )?(ajudar|ser util|orientar)|me (diga|conta|conte|informe)|seu nome|qual (e )?(a )?sua duvida)/,
  // "Como posso te ajudar?" de saudação, sozinho ou depois do nome da empresa.
  /^(ola|oi|oie|opa|bom dia|boa tarde|boa noite)?\b.{0,60}\bcomo (posso|podemos) (te |lhe |voce )?(ajudar|ser util)\b/,
  // Boas-vindas de modelo.
  /\bque (bom|alegria|prazer) (te ver|ter voce|ter vc|falar com voce|receber voce)( por)? aqui\b/,
  // Pedido de dados de cliente.
  /\b(qual|me diga|me informe|informe|me passa|me envie) (o )?seu nome\b/,
  /\bcomo (posso|devo) (te |lhe )?chamar\b/,
  /\b(o que|que) te (trouxe|motivou)\b/,
]

/** Sinais de que é a resposta de um atendente de IA (que conversa), já normalizados. */
const SINAIS_DE_ATENDENTE_VIRTUAL = [
  /\b(assistente|atendente|recepcionista|secretaria) virtual\b/,
  /\binteligencia artificial\b/,
  /\bsou (a|o|um|uma) (ia|robo|assistente automatic)/,
]

/**
 * Repasse a outra pessoa, já normalizado: "já te conectei com a nossa equipe", "vou deixar sua
 * mensagem com a responsável", "encaminhei sua mensagem". Depois disso não há o que responder: quem
 * fala em seguida é a pessoa. Vale para a trava do `aguardar` mesmo com conversa anterior.
 */
const SINAIS_DE_REPASSE = [
  /\bja (te |lhe )?(conectei|transferi|encaminhei|repassei)\b/,
  /\b(vou|irei) (deixar|passar|repassar|encaminhar|levar) (a |sua |a sua |seu |o seu )?(mensagem|contato|proposta|recado)\b/,
  /\b(encaminhei|repassei|deixei|passei) (a |sua |a sua |seu |o seu )?(mensagem|contato|proposta|recado)\b/,
  /\bvou (chamar|transferir|direcionar) .*\b(equipe|time|atendente|setor)\b/,
]

/**
 * A empresa indica outro canal ou outro número (ou diz que este canal não atende), já normalizado:
 * "pedimos que nos chame pelo nosso número", "nosso número foi alterado", "este canal é dedicado
 * aos clientes... proposta, envie para o e-mail". O contato novo vai à pessoa responsável.
 */
const SINAIS_DE_OUTRO_CANAL = [
  /\b(chame|chamar|ligue|ligar|liga|entre em contato|fale|falar|envie|enviar|mande|mandar)\b.{0,40}\b(no|pelo|para o|com o|ao|nesse|neste) (nosso )?(numero|whatsapp|telefone|fixo|celular|e mail|email)\b/,
  /\b(numero|whatsapp|contato|telefone)\b.{0,30}\b(foi alterado|mudou|agora e|novo numero|e outro)\b/,
  /\batendimento\b.*\b(ficou|esta|foi) centralizado\b/,
  /\b(este|esse|nosso) (canal|whatsapp|numero)\b.*\b(exclusivamente|e dedicado|apenas para|somente para|nao recebe|nao responde|nao atende)/,
  /\bnao (responde|respondemos|atendemos|lemos|recebemos) (mensagens|por aqui|por (esse|este) (aplicativo|canal|numero))/,
  /\b(esse|este) numero nao (e|eh) mais\b/,
  /\b(esse|este) numero (e|eh) (apenas|somente|so) para\b/,
]

/** O texto só repassa a conversa a outra pessoa (sem recusa nem pergunta)? */
export function eRepasse(texto: string): boolean {
  const limpo = normalizar(texto)
  if (!limpo || pedeParaParar(texto) || texto.includes('?')) return false
  return SINAIS_DE_REPASSE.some((sinal) => sinal.test(limpo))
}

/** A empresa manda procurar outro número, canal ou e-mail, ou diz que este canal não atende? */
export function indicaOutroCanal(texto: string): boolean {
  const limpo = normalizar(texto)
  if (!limpo || pedeParaParar(texto)) return false
  return SINAIS_DE_OUTRO_CANAL.some((sinal) => sinal.test(limpo))
}

/**
 * O texto tem cara de mensagem automática de atendimento? Recusa ganha sempre: texto que também
 * recusa ou pede para parar (`pedeParaParar`) nunca é tratado como automático. Só o texto conta
 * aqui; os sinais que dependem do tempo ficam em `eMensagemAutomatica`.
 */
export function pareceRespostaAutomatica(texto: string): boolean {
  const limpo = normalizar(texto)
  if (!limpo) return false
  if (pedeParaParar(texto)) return false
  if (perguntaSeOOutroLadoEAutomatico(texto)) return false
  return (
    MARCA_DO_WHATSAPP_BUSINESS.test(texto) ||
    SINAIS_DE_AUTOMATICA.some((sinal) => sinal.test(limpo))
  )
}

/**
 * Saudação padrão do WhatsApp Business ("X agradece seu contato", "Agradecemos sua mensagem. Não
 * estamos disponíveis no momento", ou a marca invisível no começo). Vale a qualquer hora.
 */
export function eSaudacaoPadraoDoWhatsappBusiness(texto: string): boolean {
  if (!texto.trim() || pedeParaParar(texto) || perguntaSeOOutroLadoEAutomatico(texto)) return false
  if (MARCA_DO_WHATSAPP_BUSINESS.test(texto)) return true
  const limpo = normalizar(texto)
  return SINAIS_DA_SAUDACAO_PADRAO.some((sinal) => sinal.test(limpo))
}

/** Quantos emojis o texto tem (pictográficos). */
function emojis(texto: string): number {
  return (texto.match(/\p{Extended_Pictographic}/gu) ?? []).length
}

/**
 * Formatação de mensagem pronta: pelo menos dois de negrito ou itálico do WhatsApp, lista ou menu,
 * três ou mais emojis, link, quatro ou mais linhas, texto longo (250+ caracteres).
 */
export function temFormatoDeModelo(texto: string): boolean {
  const sinais = [
    /(^|\s)[*_][^*_\n]{2,}[*_](\s|$|[.,!?:])/.test(texto),
    /(^|\n)\s*(•|-|✅|📌|▪|➡|\d+\s*[-).:]|\d️⃣|[a-d]\s*[-)])\s*\S/u.test(texto) || /\d️⃣/u.test(texto),
    emojis(texto) >= 3,
    /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|com\.br|app|me|site|link|ly)\b/i.test(texto),
    texto.split('\n').filter((linha) => linha.trim()).length >= 4,
    texto.trim().length >= 250,
  ]
  return sinais.filter(Boolean).length >= 2
}

/**
 * Alguma pergunta do texto quer saber se do outro lado é robô, IA ou mensagem automática ("isso é
 * mensagem automática?"). Só a frase que termina em "?" conta: a saudação automática fala de
 * "atendimento virtual" sem perguntar isso a ninguém.
 */
function perguntaSeOOutroLadoEAutomatico(texto: string): boolean {
  const perguntas = texto.match(/[^.!?\n]*\?/g) ?? []
  return perguntas.some((pergunta) => perguntaSeEAutomatizado(pergunta))
}

/** Última mensagem do nosso lado (bot, usuário ou sistema) antes da posição `i` do histórico. */
function nossaAntesDe(
  historico: readonly MensagemDoHistorico[],
  i: number,
): MensagemDoHistorico | undefined {
  for (let j = i - 1; j >= 0; j -= 1) if (historico[j].autor !== 'lead') return historico[j]
  return undefined
}

/**
 * A mensagem do lead na posição `i` é automática? Além do texto (`pareceRespostaAutomatica`),
 * conta o tempo desde a nossa mensagem anterior: modelo com apresentação e "como posso ajudar"
 * em até 60 segundos, texto formatado em até 30 segundos, e cópia de um texto que o lead já
 * mandou. Recusa, pergunta se é robô e mensagem sem texto nunca são automáticas.
 */
export function eMensagemAutomatica(historico: readonly MensagemDoHistorico[], i: number): boolean {
  const mensagem = historico[i]
  const texto = mensagem?.texto
  if (!mensagem || mensagem.autor !== 'lead' || !texto?.trim()) return false
  if (pedeParaParar(texto) || perguntaSeOOutroLadoEAutomatico(texto)) return false
  if (pareceRespostaAutomatica(texto) || eSaudacaoPadraoDoWhatsappBusiness(texto)) return true
  const limpo = normalizar(texto)
  // A mesma mensagem duas vezes (a saudação em dobro, ou de novo depois da retomada).
  if (
    limpo.length >= 40 &&
    historico.some(
      (m, j) => j !== i && m.autor === 'lead' && m.texto !== null && normalizar(m.texto) === limpo,
    )
  )
    return true
  const nossa = nossaAntesDe(historico, i)
  if (!nossa) return false
  const atraso = mensagem.criadoEm - nossa.criadoEm
  // Modelo de atendimento ou indicação de outro canal ("nos chame pelo número X") em segundos.
  if (
    atraso <= JANELA_DO_MODELO_RAPIDO_MS &&
    (SINAIS_DE_MODELO_RAPIDO.some((s) => s.test(limpo)) ||
      SINAIS_DE_OUTRO_CANAL.some((s) => s.test(limpo)))
  )
    return true
  return atraso <= JANELA_DO_FORMATO_MS && temFormatoDeModelo(texto)
}

/** O lead escreveu, em algum momento desta conversa, uma mensagem que não é automática? */
export function leadJaEscreveuComoGente(historico: readonly MensagemDoHistorico[]): boolean {
  return historico.some((m, i) => m.autor === 'lead' && !eMensagemAutomatica(historico, i))
}

/**
 * A leva nova do lead (as mensagens dele depois da última do nosso lado) é toda de resposta
 * automática? Vale só com as três condições, para nunca calar uma pessoa:
 * - toda mensagem da leva tem texto e é automática (`eMensagemAutomatica`; imagem sem legenda,
 *   áudio sem transcrição ou qualquer frase de gente fazem a conversa seguir o caminho normal);
 * - a leva começou até `JANELA_DO_TEXTO_AUTOMATICO_MS` depois da nossa última mensagem, a não ser
 *   que seja toda a saudação padrão do WhatsApp Business (vale a qualquer hora);
 * - o lead nunca escreveu como gente antes nesta conversa (com a conversa já andando, quem decide
 *   é o modelo).
 * Sem mensagem nova do lead, ou sem mensagem nossa antes dela: `false`.
 */
export function soRespostaAutomatica(historico: readonly MensagemDoHistorico[]): boolean {
  const novas = mensagensNovasDoLead([...historico])
  if (!novas.length) return false
  const inicio = historico.length - novas.length
  const anteriores = historico.slice(0, inicio)
  const nossa = anteriores.at(-1)
  if (!nossa) return false
  const saudacaoPadrao = novas.every(
    (m) => m.texto !== null && eSaudacaoPadraoDoWhatsappBusiness(m.texto),
  )
  if (!saudacaoPadrao && novas[0].criadoEm - nossa.criadoEm > JANELA_DO_TEXTO_AUTOMATICO_MS)
    return false
  if (leadJaEscreveuComoGente(anteriores)) return false
  return novas.every((_, k) => eMensagemAutomatica(historico, inicio + k))
}

/**
 * A leva nova é só automática e manda procurar outro número, canal ou e-mail? O contato novo vai à
 * pessoa responsável, sem aviso ao lead (cairia no robô).
 */
export function automaticaIndicaOutroCanal(historico: readonly MensagemDoHistorico[]): boolean {
  if (!soRespostaAutomatica(historico)) return false
  return mensagensNovasDoLead([...historico]).some(
    (m) => m.texto !== null && indicaOutroCanal(m.texto),
  )
}

/** Prefixo das respostas do bot (`motor/src/avisos/responder.ts`, `idDaResposta`). */
const PREFIXO_DA_RESPOSTA_DO_BOT = 'resposta:'

/**
 * Do outro lado está um atendente de IA (que conversa)? Ele se declara ("assistente virtual",
 * "inteligência artificial"), ou responde duas vezes a RESPOSTAS do bot (não à abordagem, que a
 * saudação automática responde) em até `JANELA_DO_FORMATO_MS`, com texto longo.
 */
export function eAtendenteVirtual(historico: readonly MensagemDoHistorico[]): boolean {
  let rapidasLongas = 0
  for (let i = 0; i < historico.length; i += 1) {
    const m = historico[i]
    if (m.autor !== 'lead' || !m.texto?.trim()) continue
    const limpo = normalizar(m.texto)
    if (SINAIS_DE_ATENDENTE_VIRTUAL.some((s) => s.test(limpo))) return true
    const nossa = nossaAntesDe(historico, i)
    if (
      nossa &&
      nossa.autor === 'bot' &&
      nossa.id.startsWith(PREFIXO_DA_RESPOSTA_DO_BOT) &&
      m.criadoEm - nossa.criadoEm <= JANELA_DO_FORMATO_MS &&
      m.texto.trim().length >= 120
    )
      rapidasLongas += 1
  }
  return rapidasLongas >= 2
}

/**
 * A leva tem a cara do atendente de IA, e não de uma pessoa que entrou depois dele: texto longo
 * (80+ caracteres no total), formatado ou com o sinal do atendente virtual. Uma pessoa costuma
 * entrar com pouco ("oi, sou a dona", "pode falar").
 */
function levaComCaraDeAtendente(novas: readonly MensagemDoHistorico[]): boolean {
  const textos = novas.map((m) => m.texto ?? '').filter((t) => t.trim())
  if (!textos.length) return false
  const total = textos.join(' ')
  return (
    total.trim().length >= 80 ||
    textos.some(temFormatoDeModelo) ||
    SINAIS_DE_ATENDENTE_VIRTUAL.some((s) => s.test(normalizar(total)))
  )
}

/**
 * Atendente de IA que já recebeu a nossa resposta e escreveu de novo, em segundos: o bot manda no
 * máximo uma mensagem a um atendente de IA (decisão do fundador, 30/11/2026) e depois espera uma
 * pessoa. A leva nova precisa ter chegado até `JANELA_DO_ATENDENTE_VIRTUAL_MS` depois da nossa
 * mensagem: quem escreve depois disso é tratado como pessoa.
 */
export function atendenteVirtualJaRespondido(historico: readonly MensagemDoHistorico[]): boolean {
  if (!eAtendenteVirtual(historico)) return false
  const novas = mensagensNovasDoLead([...historico])
  if (!novas.length) return false
  const anteriores = historico.slice(0, historico.length - novas.length)
  const nossa = anteriores.at(-1)
  if (!nossa || nossa.autor !== 'bot') return false
  if (novas[0].criadoEm - nossa.criadoEm > JANELA_DO_ATENDENTE_VIRTUAL_MS) return false
  if (!levaComCaraDeAtendente(novas)) return false
  // A leva do lead que o bot respondeu também tem de ser do atendente (rápida e com a cara dele):
  // assim a pessoa que entra depois do atendente, e a quem o bot respondeu, não é calada.
  let k = anteriores.length - 2
  const levaRespondida: MensagemDoHistorico[] = []
  while (k >= 0 && anteriores[k].autor === 'lead') levaRespondida.unshift(anteriores[k--])
  const antesDela = anteriores[k]
  if (!levaRespondida.length || !antesDela) return false
  return (
    (levaRespondida.at(-1) as MensagemDoHistorico).criadoEm - antesDela.criadoEm <=
      JANELA_DO_ATENDENTE_VIRTUAL_MS && levaComCaraDeAtendente(levaRespondida)
  )
}

/**
 * A leva nova chegou rápido como a de um atendente de IA (até `JANELA_DO_ATENDENTE_VIRTUAL_MS`
 * depois da nossa mensagem) numa conversa com atendente de IA? Aí o interesse que ele mostra não é
 * de uma pessoa: nunca vira passagem por interesse.
 */
export function levaDoAtendenteVirtual(historico: readonly MensagemDoHistorico[]): boolean {
  if (!eAtendenteVirtual(historico)) return false
  const novas = mensagensNovasDoLead([...historico])
  if (!novas.length) return false
  const nossa = historico[historico.length - novas.length - 1]
  return (
    !!nossa &&
    novas[0].criadoEm - nossa.criadoEm <= JANELA_DO_ATENDENTE_VIRTUAL_MS &&
    levaComCaraDeAtendente(novas)
  )
}

/**
 * Trava da ação `aguardar` do modelo (`decisao.ts`), para a mensagem automática ou o atendente
 * virtual que a regra fixa (`soRespostaAutomatica`) não reconhece pelo texto, como o atendente de
 * IA que faz triagem. O modelo acha que é automática; aqui se confere, sem modelo, que o momento
 * permite. Só vale com tudo isto, para nunca calar uma pessoa:
 * - a leva nova do lead começou E terminou até `JANELA_DA_RESPOSTA_AUTOMATICA_MS` depois da nossa
 *   última mensagem (a pessoa que escreve meia hora depois entra na mesma leva, porque nada nosso
 *   saiu no meio, e nunca pode ficar sem resposta);
 * - toda mensagem da leva tem texto, nenhuma recusa ou pede para parar (`pedeParaParar`) e
 *   nenhuma pergunta se do outro lado é robô ou mensagem automática;
 * - o lead nunca escreveu antes nesta conversa uma mensagem que não seja automática.
 * Fora disso, a decisão vira passagem ao usuário (ou espera em silêncio, quando o lead nunca
 * escreveu como gente: `decisao.ts`).
 */
export function podeAguardarRespostaAutomatica(historico: readonly MensagemDoHistorico[]): boolean {
  const novas = mensagensNovasDoLead([...historico])
  if (!novas.length) return false
  const anteriores = historico.slice(0, historico.length - novas.length)
  const nossa = anteriores.at(-1)
  if (!nossa) return false
  if (novas.some((m) => m.criadoEm - nossa.criadoEm > JANELA_DA_RESPOSTA_AUTOMATICA_MS))
    return false
  if (
    novas.some(
      (m) => !m.texto?.trim() || pedeParaParar(m.texto) || perguntaSeOOutroLadoEAutomatico(m.texto),
    )
  )
    return false
  // Repasse ("já te conectei com a equipe", "vou deixar sua mensagem com a responsável"): esperar
  // a pessoa vale mesmo depois de conversa (caso real: o atendente de IA oferece passar ao time, o
  // bot aceita e ele responde que já repassou).
  if (novas.every((m) => m.texto !== null && eRepasse(m.texto))) return true
  return !leadJaEscreveuComoGente(anteriores)
}

/**
 * A leva nova do lead é só reação (👍) ou figurinha? Não há o que responder: o bot fica quieto,
 * sem chamar o modelo (em produção, um 👍 virou uma nova pergunta repetida, e outro virou passagem
 * por "falha técnica"). A conversa segue como estava; o que o lead escrever depois é respondido.
 */
export function soReacaoOuFigurinha(historico: readonly MensagemDoHistorico[]): boolean {
  const novas = mensagensNovasDoLead([...historico])
  if (
    !novas.length ||
    !novas.every(
      (m) => m.tipo === 'outro' && /^\[(figurinha|reação\b[^\]]*)\]$/.test(m.texto ?? ''),
    )
  )
    return false
  // 👍 a uma pergunta de sim ou não ("Faz sentido conversarmos?") é um sim: o modelo decide.
  const nossa = historico[historico.length - novas.length - 1]
  const positiva = novas.some((m) => /^\[reação (👍|✅|👌|🙌|👏)/u.test(m.texto ?? ''))
  const simOuNao =
    nossa?.texto !== null &&
    nossa?.texto !== undefined &&
    /\b(posso|podemos|faz sentido|quer|querem|gostaria|gostariam|topa|pode ser|tem interesse)\b[^?]*\?\s*$/i.test(
      nossa.texto,
    )
  return !(positiva && simOuNao)
}
