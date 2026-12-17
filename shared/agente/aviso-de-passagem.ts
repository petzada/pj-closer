// Aviso curto ao lead de que a conversa segue com a pessoa responsável (passagem). Desde
// 08/12/2026 o bot escreve em primeira pessoa, como ela (decisões, seção 3): o aviso diz que você
// vai ver aquilo com atenção e continua por aqui, sem "chamei Fulano". No tom do perfil, sem
// prometer prazo, sem link e sem responder a pergunta que motivou a passagem.
//
// Desde o tema 4 das melhorias do feedback, quem escreve a fala de passagem é a própria decisão
// (`decisao.ts`). Este aviso é a reserva: passagem sem fala (decidida sem o modelo, ou com a fala
// recusada duas vezes). Ele lê a conversa inteira e passa pelas mesmas travas (nome do cliente,
// gerundismo e saudação no começo, esta em qualquer dia).
import type {
  GerarAvisoDePassagem,
  MensagemDoHistorico,
  PedidoDeAvisoDePassagem,
  PerfilParaOAgente,
} from '../contratos/agente'
import type { MotivoDaPassagem } from '../contratos/funil'
import {
  historicoParaOModelo,
  problemasDasTravas,
  TAMANHO_MAXIMO_DA_FALA_DE_PASSAGEM,
} from './decisao'
import { tomDaConversa } from './estilos'
import { gerarTextoVerificado } from './geracao'
import { blocoDeRegras, blocoDoLead, blocoDoPerfil, identidade } from './instrucoes'
import { nomeNaConversa } from './receita'
import {
  contemLink,
  falaDeSiEmTerceiraPessoa,
  fingeConhecerOLead,
  informaPreco,
  negaSerAutomatizado,
  seApresentaComoAutomatizado,
  negociaPreco,
  prometePrazo,
  prometeResultado,
} from './regras'

export const TAMANHO_MAXIMO_DO_AVISO = TAMANHO_MAXIMO_DA_FALA_DE_PASSAGEM

const CONTEXTO_DO_MOTIVO: Record<MotivoDaPassagem, string> = {
  interesse: 'O lead demonstrou interesse (quer proposta, fechar, conversar ou negociar).',
  pergunta_fora_do_perfil: 'O lead perguntou algo que só a pessoa responsável sabe responder.',
  imagem: 'O lead mandou uma imagem, que a pessoa responsável vai olhar.',
  teto_de_mensagens: 'A conversa já está longa e a pessoa responsável vai continuar daqui.',
  sem_resposta_do_assistente:
    'A última mensagem do lead ficou sem resposta e a pessoa responsável vai continuar daqui.',
  possivel_mensagem_automatica: 'A pessoa responsável vai conferir a conversa e continuar daqui.',
  outro_canal: 'A pessoa responsável vai procurar a empresa pelo canal indicado.',
  numero_de_outro_vendedor: 'A pessoa responsável vai continuar a conversa por aqui.',
}

/** A conversa inteira, em texto, para o aviso encaixar (antes eram só as 6 últimas mensagens). */
function trechoDaConversa(pedido: PedidoDeAvisoDePassagem): string {
  const mensagens = historicoParaOModelo(pedido.historico ?? [])
  if (!mensagens.length) return ''
  const linhas = mensagens.map(
    (m) => `${m.papel === 'usuario' ? 'Lead' : 'Você'}: ${m.texto.slice(0, 500)}`,
  )
  return `A conversa até aqui:\n${linhas.join('\n')}`
}

/**
 * O pedido do aviso com o tom da campanha (tema 3, item 2). O contrato (`PedidoDeAvisoDePassagem`)
 * não muda: `estilo` e `mensagemPropria` são campos a mais, opcionais, que o módulo de passagem pode
 * mandar. Sem eles, o aviso segue o tom do perfil e o "Como eu falo".
 */
export type PedidoDeAvisoComTom = PedidoDeAvisoDePassagem & {
  estilo?: string | null
  mensagemPropria?: boolean
}

function instrucoes(pedido: PedidoDeAvisoComTom): string {
  const { perfil, lead, motivo } = pedido
  return [
    identidade(perfil),
    'Sua tarefa agora: avisar o lead, numa mensagem curta de WhatsApp e em primeira pessoa, que você vai ver isso com atenção e continua a conversa pessoalmente por aqui.',
    blocoDeRegras(),
    `Regras do aviso:
- ${CONTEXTO_DO_MOTIVO[motivo]}
- É a continuação da conversa abaixo: sem saudação no começo ("Olá", "Oi", "Bom dia", "tudo bem?").
- Em primeira pessoa: diga que vai olhar aquilo com atenção (ou preparar o que ele pediu) e que continua a conversa com ele por aqui. Nunca diga que chamou ou passou para outra pessoa, nunca fale de ${perfil.nomeDeApresentacao} em terceira pessoa e não escreva o seu próprio nome.
- Escreva "vou ver", "vou mandar", nunca "vou estar vendo" ou "vou estar mandando".
- Não diga QUANDO vai responder nem quando vai mandar algo: nenhuma palavra de tempo, prazo ou horário. A mensagem termina logo depois de dizer que você continua a conversa por aqui.
- Não responda a pergunta do lead, não informe preço, não mande link e não faça perguntas.
- Use o tom do perfil de oferta, de forma natural. Uma ou duas frases, no máximo ${TAMANHO_MAXIMO_DO_AVISO} caracteres.`,
    tomDaConversa(pedido.estilo, pedido.mensagemPropria),
    blocoDoPerfil(perfil),
    blocoDoLead(lead),
    trechoDaConversa(pedido),
    'Devolva só o texto da mensagem, pronto para enviar.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Marca de que a abordagem já saiu: o aviso nunca é a primeira mensagem da conversa. */
const ABORDAGEM_JA_FEITA: MensagemDoHistorico = {
  id: '',
  autor: 'bot',
  tipo: 'texto',
  texto: null,
  criadoEm: 0,
}

/**
 * Problemas de um aviso de passagem diante das regras. Lista vazia: pode enviar. Valem também as
 * travas da conversa (`problemasDasTravas`): o nome do cliente, o gerundismo e a saudação no
 * começo, em qualquer dia (a passagem continua a conversa).
 */
export function problemasDoAviso(
  texto: string,
  perfil: PerfilParaOAgente,
  pedido?: Pick<PedidoDeAvisoDePassagem, 'lead' | 'historico'>,
): string[] {
  const problemas: string[] = []
  const limpo = texto.trim()
  if (!limpo) return ['mensagem vazia']
  if (falaDeSiEmTerceiraPessoa(limpo, perfil.nomeDeApresentacao))
    problemas.push(
      'fala da pessoa em terceira pessoa ("chamei", "em nome de"): escreva em primeira pessoa',
    )
  const historico = pedido?.historico ?? []
  problemas.push(
    ...problemasDasTravas(
      limpo,
      {
        perfil,
        lead: pedido?.lead ?? { nome: '', categoria: null, cidade: null, temSite: false },
        historico: [ABORDAGEM_JA_FEITA, ...historico],
        agora: historico.at(-1)?.criadoEm ?? 0,
      },
      { saudacao: 'sempre' },
    ),
  )
  if (prometePrazo(limpo)) problemas.push('promete prazo')
  if (contemLink(limpo)) problemas.push('tem link ou endereço de site')
  if (informaPreco(limpo)) problemas.push('informa preço')
  if (limpo.length > TAMANHO_MAXIMO_DO_AVISO) problemas.push('passou do tamanho máximo')
  if (negaSerAutomatizado(limpo)) problemas.push('nega ser automatizado')
  if (seApresentaComoAutomatizado(limpo))
    problemas.push('se apresenta como assistente ou automação')
  if (fingeConhecerOLead(limpo)) problemas.push('finge conhecer o lead')
  if (prometeResultado(limpo)) problemas.push('promete resultado')
  if (negociaPreco(limpo)) problemas.push('negocia preço')
  return problemas
}

/** Texto de reserva, sem IA, usado quando o modelo falha nas regras duas vezes. */
export function avisoDePassagemPadrao(): string {
  return 'Obrigado pela mensagem! Vou ver isso com atenção e continuo a conversa com você por aqui.'
}

export const gerarAvisoDePassagem: GerarAvisoDePassagem = (modelo, pedido: PedidoDeAvisoComTom) =>
  gerarTextoVerificado(modelo, {
    sistema: instrucoes(pedido),
    tarefa: `Escreva o aviso para ${nomeNaConversa(pedido.lead)}.`,
    maxTokens: 200,
    temperatura: 0.6,
    verificar: (texto) => problemasDoAviso(texto, pedido.perfil, pedido),
    reserva: () => avisoDePassagemPadrao(),
    sinal: pedido.sinal,
  })
