// Retomada de quem não respondeu. Hoje o calendário (`shared/regras/retomadas.ts`) tem uma só; a
// 2ª (mais curta, a última tentativa, sem pressão) fica pronta para quando ele voltar a ter duas.
// Curta, sem link, sem cobrar resposta, diferente da primeira mensagem. Respeita a classificação
// do lead: não diz que a empresa "não tem site" quando ela tem site ou só rede social.
// O assunto é a oferta do perfil: a falta de site só entra quando o perfil vende site ou presença
// online (`perfilVendeSite`: a trilha gravada ou, sem ela, o texto); para qualquer outra oferta, a presença é só contexto.
// Lead da Receita (RF6, `receita.ts`): sem classificação de site, sem falar do site da empresa,
// sem citar a abertura recente nem a Receita, e com o primeiro nome do titular quando houver.
// Lead de planilha (tema 7): também sem classificação de site; o assunto é só a oferta do perfil.
// Desde o tema 4 das melhorias do feedback, a retomada não repete o nome do cliente (a primeira
// mensagem já disse quem fala) e passa pela trava do gerundismo; o nome da empresa é o da conversa,
// com o artigo certo, e o nicho é o da busca.
import type {
  GerarRetomada,
  LeadParaOAgente,
  PedidoDeRetomada,
  PerfilParaOAgente,
} from '../contratos/agente'
import type { ClassificacaoDeSite } from '../contratos/busca'
import type { ModeloDeIA } from '../contratos/ia'
import { estiloPorId } from './estilos'
import { gerarTextoVerificado } from './geracao'
import { problemasDeTemaProibido, type ComTemasProibidos } from './temas-proibidos'
import { blocoDeRegras, blocoDoPerfil, identidade } from './instrucoes'
import { mascararDadosSensiveis } from './mascarar'
import { classificacaoEfetiva, perfilVendeSite, problemasDeSite } from './oferta'
import { comPreposicao } from './nome-da-empresa'
import {
  blocoDoLeadDaReceitaNaAbertura,
  categoriaComoContexto,
  generoDaEmpresa,
  leadDaPlanilha,
  leadDaReceita,
  nichoDoLead,
  nomeEhDoTitular,
  nomeNaConversa,
  primeiroNomeDoTitular,
  problemasDoTextoParaLeadDaReceita,
} from './receita'
import {
  citaONomeDeApresentacao,
  citaQueViuAEmpresa,
  cobraResposta,
  contemLink,
  falaDeSiEmTerceiraPessoa,
  fingeConhecerOLead,
  informaPreco,
  negaSerAutomatizado,
  seApresentaComoAutomatizado,
  negociaPreco,
  ofereceSaida,
  prometeResultado,
  repeteMensagemAnterior,
  temGerundismo,
} from './regras'

export const TAMANHO_MAXIMO_DA_RETOMADA = 320
/** A 2ª retomada é a última tentativa: mais curta que a 1ª. */
export const TAMANHO_MAXIMO_DA_2A_RETOMADA = 220

/**
 * O pedido da retomada com o número dela. O contrato (`PedidoDeRetomada.numero`) ainda só tem a
 * 1ª; até ele aceitar a 2ª (pendência serial do E5.4), o tipo daqui aceita as duas.
 */
export type PedidoDaRetomada = Omit<PedidoDeRetomada, 'numero'> & {
  numero: 1 | 2
} & ComTemasProibidos

const tamanhoMaximo = (numero: 1 | 2) =>
  numero === 2 ? TAMANHO_MAXIMO_DA_2A_RETOMADA : TAMANHO_MAXIMO_DA_RETOMADA

export { classificacaoEfetiva }

/** Presença do lead na internet, para o perfil que vende site. */
const SOBRE_O_SITE: Record<ClassificacaoDeSite, string> = {
  sem_site:
    'Não encontramos site dessa empresa no Google. Se for citar isso, faça com delicadeza, sem julgar.',
  so_rede_social:
    'A empresa aparece só em rede social (Instagram, Facebook ou parecido). NÃO diga que ela não tem site nem que não tem presença online. Se falar de site, fale em ter um site próprio para complementar o que ela já faz nas redes, sem criticar.',
  com_site:
    'A empresa JÁ TEM SITE. Não fale em falta de site e não critique o site dela. Fale de outra parte da oferta do perfil que possa ajudar o negócio.',
}

/**
 * Presença do lead na internet, para qualquer outra oferta: só contexto. Não afirma que o perfil não
 * vende site (o sinal é conservador); só manda não citar a falta de site e falar da oferta do perfil.
 */
const SOBRE_A_PRESENCA_OUTRA_OFERTA: Record<ClassificacaoDeSite, string> = {
  sem_site:
    'O assunto é a oferta descrita no perfil. Não encontramos site dessa empresa no Google, mas isso é só contexto: não fale em site, em falta de site nem em presença na internet, e não ofereça nada que o perfil não inclua.',
  so_rede_social:
    'O assunto é a oferta descrita no perfil. A empresa aparece só em rede social, mas isso é só contexto: NÃO diga que ela não tem site nem que não tem presença online, não critique as redes e não ofereça nada que o perfil não inclua.',
  com_site:
    'O assunto é a oferta descrita no perfil. A empresa tem site, mas isso é só contexto: não comente nem critique o site dela e não ofereça nada que o perfil não inclua.',
}

/** Lead da Receita: não sabemos nada da presença na internet e a abertura recente não entra. */
const SOBRE_O_LEAD_DA_RECEITA =
  'O assunto é a oferta descrita no perfil. Não sabemos se a empresa tem site: não fale do site dela (se tem ou não tem). Não diga que a empresa abriu há pouco tempo ou é nova, não cite CNPJ, Receita Federal nem de onde veio o contato, e não ofereça nada que o perfil não inclua.'

/** Lead de planilha: não sabemos nada da presença na internet. */
const SOBRE_O_LEAD_SEM_SABER_DO_SITE =
  'O assunto é a oferta descrita no perfil. Não sabemos se a empresa tem site: não fale do site dela (se tem ou não tem) nem da presença dela na internet, e não ofereça nada que o perfil não inclua.'

const PAPEL_DA_RETOMADA: Record<1 | 2, string> = {
  1: 'É a 1ª retomada: um lembrete leve, dias depois da primeira mensagem. Traga um ângulo novo e concreto, visto do lado do cliente da empresa (uma situação do dia a dia desse nicho que a oferta do perfil resolve), e termine com uma pergunta curta e fácil de responder. Um ângulo só: não liste recursos (suporte, hospedagem, prazo).',
  2: 'É a 2ª e última retomada: a última tentativa, alguns dias depois da 1ª, e a mais curta de todas (uma ou duas frases). Sem pressão e sem argumento de venda novo: deixe a porta aberta, diga em poucas palavras que fica à disposição se um dia fizer sentido e termine com uma pergunta bem simples (de sim ou não). Não diga que é a última mensagem nem crie urgência.',
}

function instrucoes(pedido: PedidoDaRetomada): string {
  const { perfil, lead } = pedido
  const estilo = estiloPorId(pedido.estilo, pedido.perfil.trilha)
  const classificacao = classificacaoEfetiva(lead)
  const daReceita = leadDaReceita(lead)
  const sobreAPresenca = daReceita
    ? SOBRE_O_LEAD_DA_RECEITA
    : leadDaPlanilha(lead)
      ? SOBRE_O_LEAD_SEM_SABER_DO_SITE
      : (perfilVendeSite(perfil) ? SOBRE_O_SITE : SOBRE_A_PRESENCA_OUTRA_OFERTA)[classificacao]
  const anteriores = pedido.mensagensAnteriores.length
    ? pedido.mensagensAnteriores
        .map((m, i) => `${i + 1}. """${mascararDadosSensiveis(m.trim())}"""`)
        .join('\n')
    : '(nenhuma registrada)'
  return [
    identidade(perfil),
    'Sua tarefa agora: escrever uma mensagem de RETOMADA no WhatsApp para uma empresa que recebeu sua abordagem e ainda não respondeu.',
    blocoDeRegras(),
    `Regras da retomada:
- ${PAPEL_DA_RETOMADA[pedido.numero]}
- Escreva em primeira pessoa, como continuação da primeira mensagem, que está logo acima no WhatsApp: não escreva o seu nome (${perfil.nomeDeApresentacao}) de novo, não escreva "em nome de", não fale de si em terceira pessoa, não diga que é assistente, robô, bot, IA ou mensagem automática, não repita a apresentação da primeira mensagem e não abra com "passando de novo".
- Escreva "vou mandar", "posso mostrar", nunca "vou estar mandando" (gerundismo).
- Nunca elogie trabalho, fotos ou redes da empresa: você não viu.
- Nunca cobre resposta: nada de "você não respondeu", "estou aguardando", "viu minha mensagem?". Sem pressão e sem tom de cobrança.
- Não repita as mensagens anteriores: frases, abertura e pergunta diferentes (não refaça a pergunta da primeira mensagem, mesmo que o tom da campanha peça uma pergunta parecida).
- Nunca coloque link, endereço de site, e-mail ou @ de rede social.
- Não informe preço.
- Não ofereça descadastro ("responda SAIR", "para não receber mais mensagens").
- No máximo ${tamanhoMaximo(pedido.numero)} caracteres (${pedido.numero === 2 ? 'uma ou duas frases curtas' : 'duas ou três frases curtas'}). Sem assinatura.
- ${sobreAPresenca}`,
    `Tom da campanha: ${estilo.nome}. ${estilo.instrucao}`,
    blocoDoPerfil(perfil),
    daReceita
      ? blocoDoLeadDaReceitaNaAbertura(lead)
      : [
          'Empresa abordada (lead):',
          `- Nome: ${nomeNaConversa(lead)}`,
          `- Nicho: ${nichoDoLead(lead) ?? 'não informado'}`,
          ...(categoriaComoContexto(lead)
            ? [`- Categoria no Google (só contexto): ${categoriaComoContexto(lead)}`]
            : []),
          `- Cidade: ${lead.cidade ?? 'não informada'}`,
        ].join('\n'),
    `Mensagens já enviadas a esta empresa, sem resposta:\n${anteriores}`,
    'Devolva só o texto da mensagem, pronto para enviar.',
  ].join('\n\n')
}

/** "última", "ultima vez", "últimas": a 2ª retomada não diz que é a última. */
function falaEmUltima(texto: string): boolean {
  return /\bultim[ao]s?\b/.test(
    texto
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase(),
  )
}

/** Problemas de uma retomada diante das regras. Lista vazia: pode enviar. */
export function problemasDaRetomada(texto: string, pedido: PedidoDaRetomada): string[] {
  const { perfil, lead } = pedido
  const problemas: string[] = []
  const limpo = texto.trim()
  if (!limpo) return ['mensagem vazia']
  if (contemLink(limpo)) problemas.push('tem link ou endereço de site')
  if (informaPreco(limpo)) problemas.push('informa preço')
  problemas.push(...problemasDeSite(limpo, perfil, lead))
  problemas.push(...problemasDoTextoParaLeadDaReceita(limpo, lead))
  if (citaONomeDeApresentacao(limpo, perfil.nomeDeApresentacao, [nomeNaConversa(lead), lead.nome]))
    problemas.push(
      `citou o próprio nome (${perfil.nomeDeApresentacao}): a primeira mensagem já disse quem fala`,
    )
  if (temGerundismo(limpo))
    problemas.push('gerundismo ("vou estar mandando"): escreva "vou mandar"')
  if (falaDeSiEmTerceiraPessoa(limpo, perfil.nomeDeApresentacao))
    problemas.push('fala da pessoa em terceira pessoa ("em nome de"): escreva em primeira pessoa')
  // Como na primeira mensagem (tema 8, item 4): só nicho e cidade, sem avaliações nem "vi vocês".
  if (citaQueViuAEmpresa(limpo))
    problemas.push('diz que viu ou procurou a empresa: cite só o nicho e a cidade')
  if (cobraResposta(limpo)) problemas.push('cobra resposta')
  if (ofereceSaida(limpo)) problemas.push('oferece descadastro ("responda SAIR")')
  if (repeteMensagemAnterior(limpo, pedido.mensagensAnteriores)) {
    problemas.push('repete uma mensagem anterior')
  }
  if (limpo.length > tamanhoMaximo(pedido.numero)) problemas.push('passou do tamanho máximo')
  // A 2ª não anuncia que é a última: soa como pressão.
  if (pedido.numero === 2 && falaEmUltima(limpo))
    problemas.push('diz que é a última mensagem: só deixe a porta aberta')
  if (negaSerAutomatizado(limpo)) problemas.push('nega ser automatizado')
  if (seApresentaComoAutomatizado(limpo))
    problemas.push('se apresenta como assistente ou automação')
  if (fingeConhecerOLead(limpo)) problemas.push('finge conhecer o lead')
  if (prometeResultado(limpo)) problemas.push('promete resultado')
  if (negociaPreco(limpo)) problemas.push('negocia preço')
  problemas.push(...problemasDeTemaProibido(limpo, pedido.temasProibidos))
  return problemas
}

function assuntoDeSite(classificacao: ClassificacaoDeSite): string {
  if (classificacao === 'sem_site') return 'um site próprio'
  if (classificacao === 'so_rede_social') return 'um site próprio para somar às redes sociais'
  return 'soluções digitais para o negócio'
}

/**
 * Texto de reserva, sem IA, usado quando o modelo falha nas regras duas vezes. Para o perfil que
 * vende site, o assunto segue a classificação do lead, como sempre foi. Para outra oferta, é
 * neutro: não fala em site nem presume o que o perfil vende. Em primeira pessoa, sem o nome do
 * cliente (a primeira mensagem já disse), sem link, sem promessa e sem cobrar resposta. O artigo
 * antes do nome da empresa segue o gênero dele, ou usa "empresa" como apoio.
 */
export function retomadaPadrao(
  perfil: PerfilParaOAgente,
  lead: LeadParaOAgente,
  numero: 1 | 2 = 1,
): string {
  const nome = nomeNaConversa(lead)
  const genero = generoDaEmpresa(lead)
  // A 2ª: só a porta aberta, curta, sem assunto novo.
  if (numero === 2) {
    const titular = leadDaReceita(lead) ? primeiroNomeDoTitular(lead) : null
    const saudacao = titular ? `Oi, ${titular}, tudo bem?` : 'Oi, tudo bem?'
    return `${saudacao} Fico à disposição se um dia fizer sentido conversarmos. Posso te chamar mais pra frente?`
  }
  if (leadDaReceita(lead)) {
    const titular = primeiroNomeDoTitular(lead)
    const saudacao = titular ? `Oi, ${titular}, tudo bem?` : 'Oi, tudo bem?'
    const com = nomeEhDoTitular(lead) ? 'com você' : comPreposicao('com', nome, genero)
    return `${saudacao} Só um lembrete: continuo à disposição para conversar ${com} quando for bom para vocês. Faz sentido?`
  }
  if (perfilVendeSite(perfil) && !leadDaPlanilha(lead)) {
    const sobre = assuntoDeSite(classificacaoEfetiva(lead))
    return `Oi, tudo bem? Só um lembrete: posso ajudar ${comPreposicao('', nome, genero)} com ${sobre}. Faz sentido conversarmos?`
  }
  return `Oi, tudo bem? Só um lembrete: continuo à disposição para conversar ${comPreposicao('com', nome, genero)} quando for bom para vocês. Faz sentido?`
}

/**
 * Escreve a retomada. Com `temasProibidos` (RF28), o texto que cita um deles é recusado e, na
 * segunda recusa, sai a reserva fixa.
 */
export const gerarRetomada = (
  modelo: ModeloDeIA,
  pedido: PedidoDaRetomada,
): ReturnType<GerarRetomada> =>
  gerarTextoVerificado(modelo, {
    sistema: instrucoes(pedido),
    tarefa: `Escreva a retomada para ${nomeNaConversa(pedido.lead)}.`,
    maxTokens: 300,
    temperatura: 0.8,
    verificar: (texto) => problemasDaRetomada(texto, pedido),
    reserva: () => retomadaPadrao(pedido.perfil, pedido.lead, pedido.numero),
    sinal: pedido.sinal,
  })
