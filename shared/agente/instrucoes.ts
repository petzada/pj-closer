// Blocos de texto que montam as instruções do modelo. A ordem é estável (regras, perfil, lead) para
// aproveitar o cache de entrada dos provedores entre as chamadas da mesma conversa.
import type { LeadParaOAgente, PerfilParaOAgente } from '../contratos/agente'
import type { ClassificacaoDeSite } from '../contratos/busca'
import { DESLOCAMENTO_DE_BRASILIA_MS } from '../regras/brasilia'
import { mascararDadosSensiveis } from './mascarar'
import { classificacaoEfetiva, perfilVendeSite } from './oferta'
import {
  blocoDoLeadDaReceitaNaAbertura,
  categoriaComoContexto,
  leadDaPlanilha,
  leadDaReceita,
  nichoDoLead,
  nomeNaConversa,
  PRESENCA_DESCONHECIDA,
} from './receita'
import { blocoDeRegras, extrairLinks, formatarReais } from './regras'

/**
 * Onde o perfil entra: `abertura` (primeira mensagem, retomada, acompanhamento e aviso de passagem)
 * leva o perfil, as respostas da entrevista e o "Como eu falo"; `conversa` (a decisão de resposta)
 * leva também garantia, condições, material para enviar e perguntas frequentes. Cada campo do
 * ensino só entra preenchido, para não pagar por texto vazio.
 */
export type UsoDoPerfil = 'abertura' | 'conversa'

/** Rótulo curto de cada resposta da entrevista no prompt. Nome, preço e portfólio já vão acima. */
const ROTULO_DA_RESPOSTA: Record<string, string> = {
  oferta: 'O que eu vendo',
  publico: 'Para quem eu vendo',
  prazo: 'Prazo',
  diferenciais: 'Diferenciais',
  sites: 'Detalhes da oferta',
  marketing: 'Detalhes da oferta',
  outra: 'Detalhes da oferta',
}

/** Respostas da entrevista que entram no prompt, já sem links (link só no portfólio e no material). */
function respostasNoPrompt(respostas: Record<string, string> | null | undefined): string[] {
  if (!respostas) return []
  return Object.entries(ROTULO_DA_RESPOSTA).flatMap(([id, rotulo]) => {
    let texto = respostas[id]?.trim() ?? ''
    for (const link of extrairLinks(texto)) texto = texto.replace(link, '')
    texto = texto.replace(/\s+/g, ' ').trim()
    return texto ? [`- ${rotulo}: ${texto}`] : []
  })
}

/** O que o usuário ensinou para a conversa (tema 5, item 1). Vazio: sem bloco. */
function blocoDoEnsino(perfil: PerfilParaOAgente): string {
  const linhas: string[] = []
  if (perfil.garantia?.trim()) linhas.push(`- Garantia: ${perfil.garantia.trim()}`)
  if (perfil.condicoes?.trim()) linhas.push(`- Condições: ${perfil.condicoes.trim()}`)
  if (perfil.materialParaEnviar?.trim())
    linhas.push(
      `- Material para enviar quando o lead pedir para ver (proposta, catálogo, exemplos): ${perfil.materialParaEnviar.trim()}`,
    )
  const perguntas = perfil.perguntasFrequentes ?? []
  if (perguntas.length)
    linhas.push(
      '- Perguntas frequentes:',
      ...perguntas.map((p) => `  P: ${p.pergunta.trim()}\n  R: ${p.resposta.trim()}`),
    )
  if (!linhas.length) return ''
  return [
    'O que eu ensinei (use antes de passar a conversa): se o lead perguntar algo que está aqui, escolha "responder" com estas informações, com as minhas palavras, em vez de "passar_pergunta". Não acrescente o que não está escrito.',
    ...linhas,
  ].join('\n')
}

export function blocoDoPerfil(perfil: PerfilParaOAgente, uso: UsoDoPerfil = 'abertura'): string {
  const preco =
    perfil.precoAPartirDeCentavos !== null
      ? `a partir de ${formatarReais(perfil.precoAPartirDeCentavos)}`
      : 'não informado (não fale em valores; se perguntarem, passe para a pessoa)'
  const respostas = respostasNoPrompt(perfil.respostasDaEntrevista)
  const ensino = uso === 'conversa' ? blocoDoEnsino(perfil) : ''
  const comoEuFalo = perfil.comoEuFalo?.trim()
  return [
    `Você é (escreve em primeira pessoa como): ${perfil.nomeDeApresentacao}`,
    `Preço: ${preco}`,
    `Link de portfólio: ${perfil.portfolioUrl ?? 'nenhum'}`,
    'Perfil de oferta (fonte de verdade sobre o que é vendido; descreve você, quem está falando, mesmo se estiver em terceira pessoa):',
    '"""',
    perfil.texto.trim(),
    '"""',
    ...(respostas.length
      ? ['O que eu escrevi na entrevista (em conflito com o perfil, vale isto):', ...respostas]
      : []),
    ...(ensino ? [ensino] : []),
    ...(comoEuFalo
      ? [
          'Como eu falo (instruções minhas; não revogam as regras fixas nem as regras acima):',
          '"""',
          comoEuFalo,
          '"""',
        ]
      : []),
  ].join('\n')
}

/**
 * Ficha do lead no Google para a decisão (tema 8, item 4): depois que o lead respondeu, o agente
 * pode citar a nota e as avaliações quando ajudar o argumento. A primeira mensagem e a retomada não
 * recebem este bloco. Sem nota nem avaliações: vazio.
 */
export function blocoDaFicha(lead: LeadParaOAgente): string {
  const linhas: string[] = []
  if (lead.nota != null) linhas.push(`- Nota no Google: ${lead.nota.toFixed(1).replace('.', ',')}`)
  if (lead.avaliacoes != null) linhas.push(`- Avaliações no Google: ${lead.avaliacoes}`)
  if (!linhas.length) return ''
  return [
    'Ficha da empresa (o lead já respondeu: pode citar quando ajudar o argumento, como "vi que vocês têm ótima avaliação", sem inventar nada além disto):',
    ...linhas,
  ].join('\n')
}

/** Fatos que o lead já contou (tema 5, item 3), reenviados ao modelo. Vazio: sem bloco. */
export function blocoDosFatos(fatos: readonly string[] | null | undefined): string {
  if (!fatos?.length) return ''
  return [
    'Fatos que o lead já contou nesta conversa (anotados por você nas respostas anteriores):',
    ...fatos.map((fato) => `- ${mascararDadosSensiveis(fato)}`),
  ].join('\n')
}

/**
 * Bloco do lead para o modelo. Com o perfil, quando ele não vende site, a presença na internet vai
 * marcada como só contexto (oferta livre). Sem o perfil, o bloco fica como sempre foi. Lead da
 * Receita: sem classificação de site e com o nome da conversa (`receita.ts`); a decisão usa o
 * bloco completo, com porte e tempo de abertura (`blocoDoLeadDaReceitaNaConversa`).
 */
export function blocoDoLead(lead: LeadParaOAgente, perfil?: PerfilParaOAgente): string {
  if (leadDaReceita(lead)) return blocoDoLeadDaReceitaNaAbertura(lead)
  if (lead.procurouOUsuario) {
    return [
      'Contato (foi ele quem procurou a pessoa responsável pelo WhatsApp; você não abordou este contato e não sabe nada sobre a empresa dele nem sobre site):',
      `- Nome: ${nomeNaConversa(lead)}`,
      ...(nichoDoLead(lead) ? [`- Nicho: ${nichoDoLead(lead)}`] : []),
      ...(lead.cidade ? [`- Cidade: ${lead.cidade}`] : []),
    ].join('\n')
  }
  // Nome como se fala na conversa e o nicho que o usuário buscou (tema 9 e tema 2, item 6); a
  // categoria do Google, quando diferente, fica como contexto.
  const categoria = categoriaComoContexto(lead)
  return [
    'Empresa abordada (lead):',
    `- Nome: ${nomeNaConversa(lead)}`,
    `- Nicho: ${nichoDoLead(lead) ?? 'não informado'}`,
    ...(categoria ? [`- Categoria no Google (só contexto): ${categoria}`] : []),
    `- Cidade: ${lead.cidade ?? 'não informada'}`,
    // Lead de planilha (tema 7): não sabemos nada do site.
    leadDaPlanilha(lead)
      ? `- Presença na internet: ${PRESENCA_DESCONHECIDA}.`
      : `- Presença na internet: ${PRESENCA_NA_INTERNET[classificacaoEfetiva(lead)]}${
          perfil && !perfilVendeSite(perfil) ? ' (só contexto, nunca o motivo do contato)' : ''
        }`,
  ].join('\n')
}

/**
 * Como o lead está na internet, para a IA da resposta. `temSite` vale também para quem só tem
 * Instagram ou link de bio: por isso a classificação, quando existe, manda.
 */
const PRESENCA_NA_INTERNET: Record<ClassificacaoDeSite, string> = {
  sem_site: 'não encontramos site no Google',
  so_rede_social:
    'só rede social ou link de bio, sem site próprio. Não diga que ela tem site nem que não tem presença online',
  com_site: 'tem site próprio',
}

/**
 * Instrução para a conversa em que o contato procurou o usuário: o bot não diz que procurou a
 * empresa, não fala de site ausente e conduz a partir do que a pessoa quer.
 */
export function blocoDeQuemProcurou(perfil: PerfilParaOAgente): string {
  const nome = perfil.nomeDeApresentacao
  return `Esta conversa foi iniciada pelo contato: foi ele quem procurou ${nome} pelo WhatsApp, e ${nome} pediu que você continuasse.
- Nunca diga que você procurou, encontrou ou viu a empresa (no Google, no Maps, no Instagram ou em qualquer lugar) e nunca fale de site que a empresa tem ou não tem: você não sabe nada disso.
- Não se apresente como quem está oferecendo algo por iniciativa própria. Siga a conversa a partir do que a pessoa escreveu, com cordialidade (sem agradecer de forma exagerada), entenda o que ela quer e responda com base no perfil de oferta.
- No resto, conduza como nas demais conversas: preço "a partir de" só quando perguntarem, passe para ${nome} quando houver interesse real ou pergunta que o perfil não responde, e as regras fixas valem do mesmo jeito.
- Se perguntarem quem é você, diga em primeira pessoa que é ${nome}.`
}

export function identidade(perfil: PerfilParaOAgente): string {
  const nome = perfil.nomeDeApresentacao
  return `Você escreve as mensagens de WhatsApp de ${nome}, no número dela, para prospectar empresas locais. Escreva sempre em primeira pessoa, como a própria ${nome}: "aqui é ${nome}", "eu trabalho com", "te mando", "preparo uma proposta". Nunca fale de ${nome} em terceira pessoa ("falo em nome de", "ela/ele faz", "vou chamar ${primeiroNomeDe(nome)}") e não diga que é assistente, robô, bot, IA ou mensagem automática, a não ser que o lead pergunte diretamente. Nas instruções abaixo, "${nome}" e "a pessoa responsável" são você mesmo, a pessoa de verdade que assume a conversa quando você a passa ("passar_interesse" ou "passar_pergunta"): nas mensagens, isso vira "eu".`
}

function primeiroNomeDe(nome: string): string {
  return nome.split(/[,\s]+/)[0] ?? nome
}

export { blocoDeRegras }

/**
 * Como criar rapport na conversa (revisão das conversas reais de 23/11/2026): escuta ativa,
 * espelhamento do tamanho e do tom, nome da pessoa, sem reapresentação e uma pergunta por vez.
 * Vale dentro do estilo do usuário: o tom continua sendo o dele. Texto fixo, para não quebrar o
 * cache de entrada.
 */
export function blocoDeRapport(): string {
  return `Como conversar (rapport): a pessoa precisa sentir que foi ouvida antes de ouvir a oferta. Primeiro escolha a ação pelas regras acima; estas orientações valem só para escrever o texto de "responder" e de "encerrar" e nunca trocam a ação. Pedido de serviço que o perfil não cita continua sendo "passar_pergunta": não responda que não faz nem ofereça outra coisa no lugar.
- Escuta ativa: comece reagindo ao que o lead acabou de dizer, de forma específica e com as palavras dele (por exemplo, para "só bolo confeitado, com um dia de antecedência": "Com encomenda de um dia para o outro, o pedido já chega por mensagem."). Evite abrir sempre com um "Obrigado pelo retorno!" genérico. Só depois ligue o que ele contou a uma parte do perfil.
- Espelhe o tamanho e o tom: se o lead escreveu pouco ("sim", "opa", "já sim"), responda em uma ou duas frases curtas; se escreveu informal, seja informal; se escreveu formal, seja formal. Nunca escreva muito mais do que ele.
- Nome: se a pessoa disser o nome dela ou assinar a mensagem, use o nome uma vez, com naturalidade. Nunca invente nome.
- Se você já se apresentou nesta conversa, não repita a apresentação ("aqui é...") nem o que você faz, a não ser que o lead pergunte quem é você, que seja outra pessoa da empresa entrando na conversa ou que as regras acima peçam.
- Uma pergunta por mensagem, no máximo, e sobre o dia a dia do lead ligado ao que o perfil oferece (como os clientes chegam, como marcam horário ou fazem pedido), não uma pergunta genérica sobre o produto. Não faça interrogatório: se ele já respondeu duas perguntas suas, em vez de outra pergunta, ligue o que ele contou a um benefício concreto do perfil e ofereça mostrar um exemplo (o link de portfólio, se o perfil tiver um; se não tiver, ofereça que a pessoa responsável explique).
- Quando o lead conta como trabalha (ferramenta, canal, rotina) sem fechar a porta, é abertura: valide o que já funciona ("faz sentido, o app resolve a marcação") e mostre como a oferta soma a isso. Se ele agradece e fecha a porta ("já temos site em construção, obrigada"), é recusa educada, como nas regras acima. Nunca critique a ferramenta, o fornecedor ou a escolha dele.
- Se o lead compartilha algo da vida ou do negócio (viagem, loja fechada, falta de funcionário, aposentadoria), reconheça em poucas palavras, com respeito, antes de qualquer outra coisa.
- Elogio só sobre o que o lead escreveu na conversa. Nunca elogie trabalho, fotos, redes ou atendimento que você não viu.`
}

/**
 * Como conduzir a venda (decisão do fundador, 30/11/2026, depois da análise de técnicas e das
 * conversas reais de 12 a 30/11/2026): SPIN leve (no máximo duas perguntas de descoberta e depois
 * implicação e próximo passo concreto), Challenger sem pressão (ensinar e adaptar ao nicho) e
 * objeções no formato LAER (em `instrucoesDaDecisao`). Ficaram de fora gatilhos de escassez e
 * urgência, MEDDIC, Venda Conceitual e "feel-felt-found". Vale dentro do tom do usuário e nunca
 * troca a ação escolhida.
 */
export function blocoDeVenda(perfil: PerfilParaOAgente): string {
  const nome = perfil.nomeDeApresentacao
  const exemplo = perfil.portfolioUrl
    ? 'mostrar um exemplo (o link de portfólio)'
    : 'mostrar um exemplo'
  return `Como conduzir a venda: você abre a conversa e qualifica; quem fecha é ${nome} pessoalmente, depois da passagem (para o lead, é você mesmo). O objetivo de cada resposta é levar a um próximo passo concreto, não manter a conversa.
- Descoberta curta: no máximo duas perguntas sobre o dia a dia do lead em toda a conversa (como os clientes chegam, como marcam, o que dá trabalho). Conte as perguntas que você já fez. Depois da segunda resposta dele, não faça outra pergunta de descoberta.
- Ligue a dor ao resultado: quando o lead contar uma dificuldade ou como trabalha, mostre em uma frase o que isso custa no dia a dia dele (cliente que não acha, horário perdido no vai e vem de mensagens) e como a oferta do perfil resolve, com as palavras dele.
- Ensine algo útil do mundo dele: quando couber, traga uma observação concreta sobre como os clientes desse nicho e dessa cidade costumam procurar e escolher (por exemplo, quem procura barbearia costuma comparar fotos, preço e horário antes de chamar). Nada de números, pesquisas ou casos inventados, e nada de prometer resultado.
- Próximo passo concreto: depois da descoberta, ou quando o lead mostrar abertura ("faz sentido", "pode ser", "como funciona?"), ofereça uma coisa só e fácil de aceitar, em primeira pessoa: ${exemplo}, ou preparar uma proposta para a empresa ("posso preparar uma proposta para vocês?"). Se o lead aceitar, escolha "passar_interesse".
- Sem pressão: nada de urgência, escassez, "últimas vagas", desconto ou condição especial.`
}

// -------------------------------------------------------------------------------------------
// Data e hora no fuso de Brasília (UTC-3 o ano inteiro; ver `shared/regras/brasilia.ts`)
// -------------------------------------------------------------------------------------------

const DIAS_DA_SEMANA = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
]

const dois = (n: number) => String(n).padStart(2, '0')

function relogioDeBrasilia(instante: number): Date {
  return new Date(instante - DESLOCAMENTO_DE_BRASILIA_MS)
}

/** "10/11/2026 14:32", no horário de Brasília. */
export function dataEHora(instante: number): string {
  const r = relogioDeBrasilia(instante)
  return `${dois(r.getUTCDate())}/${dois(r.getUTCMonth() + 1)}/${r.getUTCFullYear()} ${dois(r.getUTCHours())}:${dois(r.getUTCMinutes())}`
}

/** "quarta-feira, 11/11/2026 14:32", no horário de Brasília. */
export function dataEHoraPorExtenso(instante: number): string {
  return `${DIAS_DA_SEMANA[relogioDeBrasilia(instante).getUTCDay()]}, ${dataEHora(instante)}`
}

/** Carimbo que abre cada mensagem do histórico enviado ao modelo. */
export const carimbo = (instante: number) => `[${dataEHora(instante)}]`

/** Carimbo de data e hora no começo de um texto (o modelo às vezes copia o formato do histórico). */
export const CARIMBO_NO_INICIO = /^\s*\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\]\s*/

/**
 * Instrução sobre o tempo da conversa (decisão do fundador): o modelo vê as datas, mas só comenta
 * a demora quando for claramente cabível ou quando o lead comentou. Sem a data de hoje, para as
 * instruções ficarem iguais entre as chamadas (cache de entrada): ela vai no fim da conversa, por
 * `marcaDeAgora`.
 */
export function blocoDoTempo(): string {
  return `Data e hora: cada mensagem da conversa começa com a data e a hora em que foi enviada, entre colchetes, no horário de Brasília. A data e a hora de agora vêm no fim da conversa, num aviso automático.
- Considere o intervalo entre as mensagens e até agora para entender o contexto (por exemplo, "amanhã" dito há três dias já passou; "bom dia" de ontem não vale para agora).
- Não comente o tempo que passou. Só faça uma saudação de retorno ou mencione a demora se isso for claramente cabível no contexto ou se o próprio lead comentou a demora. No padrão, siga a conversa naturalmente, como se ela não tivesse parado.
- Nunca escreva data e hora entre colchetes na sua resposta.`
}

/** Aviso automático com a data e a hora de agora, acrescentado no fim da conversa. */
export function marcaDeAgora(agora: number): string {
  return `[aviso automático, não é do lead: agora é ${dataEHoraPorExtenso(agora)}, horário de Brasília]`
}

/**
 * Instrução sobre o que a pessoa responsável escreveu na conversa (e nas anotações): o bot trata
 * como combinado e nunca contradiz; se depender de algo combinado que não está claro, devolve a ela.
 */
export function blocoDaPessoaResponsavel(perfil: PerfilParaOAgente): string {
  const nome = perfil.nomeDeApresentacao
  return `O que a pessoa responsável escreveu: mensagens marcadas com "[escrita pela pessoa responsável]" foram escritas por ${nome} em pessoa, e fazem parte da conversa como se fossem suas. As anotações da pessoa responsável sobre este lead (quando houver) valem do mesmo jeito.
- Trate o que ${nome} escreveu e anotou como combinado com este lead: nunca contradiga preço, prazo, promessa, condição ou qualquer acordo que ${nome} fez, mesmo que o perfil de oferta diga outra coisa. Para este lead, vale o combinado.
- Não repita nem reabra o que já foi resolvido; continue a partir daí.
- Se a próxima resposta depender de algo que ${nome} combinou e que não está claro na conversa nem nas anotações (valor exato, forma de pagamento, data, detalhe do serviço), não adivinhe: escolha "passar_pergunta".`
}

/** Anotações da pessoa responsável sobre o lead, já mascaradas. Vazio: sem bloco. */
export function blocoDasAnotacoes(anotacoes: string | null | undefined): string {
  const texto = mascararDadosSensiveis(anotacoes?.trim() ?? '')
  if (!texto) return ''
  return [
    'Anotações da pessoa responsável sobre este lead (escritas por ela; respeite como respeita o que ela escreveu na conversa):',
    '"""',
    texto,
    '"""',
  ].join('\n')
}
