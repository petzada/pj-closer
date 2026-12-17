// Acompanhamento (follow-up) único de quem respondeu e parou depois de uma pergunta do bot (decisão do
// fundador, 30/11/2026: 13% das conversas com uma pessoa paravam assim, sem nenhum novo contato).
// Uma mensagem só, um dia útil depois, retomando o que o lead disse, sem repetir a pergunta, sem
// cobrar resposta e sem link. Sem resposta, a conversa encerra (`motor/src/campanha/ciclo.ts`).
// Se o modelo falhar nas regras duas vezes, nada sai: não há texto de reserva genérico.
import type { MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import type { ModeloDeIA } from '../contratos/ia'
import { problemasDasTravas } from './decisao'
import { problemasDeTemaProibido, type ComTemasProibidos } from './temas-proibidos'
import { tomDaConversa } from './estilos'
import { gerarTextoVerificado } from './geracao'
import { blocoDoPerfil, blocoDeRegras, carimbo, identidade } from './instrucoes'
import { mascararDadosSensiveis } from './mascarar'
import {
  categoriaComoContexto,
  leadDaReceita,
  nichoDoLead,
  nomeNaConversa,
  type LeadDoAgente,
} from './receita'
import {
  cobraResposta,
  contemLink,
  fingeConhecerOLead,
  informaPreco,
  negaSerAutomatizado,
  negociaPreco,
  prometeResultado,
  repeteMensagemAnterior,
  seApresentaComoAutomatizado,
} from './regras'

export const TAMANHO_MAXIMO_DO_ACOMPANHAMENTO = 320

export interface PedidoDeAcompanhamento extends ComTemasProibidos {
  perfil: PerfilParaOAgente
  lead: LeadDoAgente
  /** Histórico completo da conversa, em ordem de envio. */
  historico: MensagemDoHistorico[]
  /** Hora do envio (ms): decide a trava da saudação. Sem ela, a da última mensagem. */
  agora?: number
  /** Estilo da campanha (tema 3, item 2). Ausente: sem bloco de tom. */
  estilo?: string | null
  /** A campanha abre com mensagem escrita pelo usuário: acompanha o tom dela. */
  mensagemPropria?: boolean
  sinal?: AbortSignal
}

const ROTULO: Record<MensagemDoHistorico['autor'], string> = {
  bot: 'Você',
  usuario_plataforma: 'Pessoa responsável',
  usuario_aparelho: 'Pessoa responsável',
  lead: 'Lead',
  sistema: 'Aviso automático',
}

function conversaEmTexto(historico: MensagemDoHistorico[]): string {
  return historico
    .filter((m) => m.texto?.trim())
    .map(
      (m) =>
        `${carimbo(m.criadoEm)} ${ROTULO[m.autor]}: ${mascararDadosSensiveis((m.texto ?? '').trim())}`,
    )
    .join('\n')
}

function instrucoes(pedido: PedidoDeAcompanhamento): string {
  const { perfil, lead } = pedido
  // Nome como se fala na conversa e o nicho buscado, como nos outros textos (tema 9 e tema 2).
  const categoria = categoriaComoContexto(lead)
  return [
    identidade(perfil),
    'Sua tarefa agora: escrever UMA mensagem de acompanhamento no WhatsApp para uma empresa que conversou com você e parou de responder depois da sua última pergunta, há cerca de um dia.',
    blocoDeRegras(),
    `Regras do acompanhamento:
- Retome o que o lead contou na conversa, com as palavras dele, e ligue isso a um benefício concreto do perfil em uma frase.
- Não repita a sua última pergunta nem a sua apresentação, e não abra com "passando de novo" ou "só para lembrar".
- Termine oferecendo um próximo passo fácil (ver um exemplo, ou você preparar uma proposta para a empresa) ou com uma pergunta curta e diferente das anteriores.
- Nunca cobre resposta: nada de "você não respondeu", "estou aguardando", "viu minha mensagem?". Sem pressão, sem urgência e sem desconto.
- Não diga que é assistente, robô, bot, IA ou mensagem automática.
- Nunca coloque link, endereço de site, e-mail ou @ de rede social. Não informe preço.
- No máximo ${TAMANHO_MAXIMO_DO_ACOMPANHAMENTO} caracteres (duas frases curtas). Sem assinatura. Sem markdown.`,
    tomDaConversa(pedido.estilo, pedido.mensagemPropria),
    blocoDoPerfil(perfil),
    leadDaReceita(lead)
      ? `Empresa: ${nomeNaConversa(lead)}`
      : [
          'Empresa (lead):',
          `- Nome: ${nomeNaConversa(lead)}`,
          `- Nicho: ${nichoDoLead(lead) ?? 'não informado'}`,
          ...(categoria ? [`- Categoria no Google (só contexto): ${categoria}`] : []),
          `- Cidade: ${lead.cidade ?? 'não informada'}`,
        ].join('\n'),
    `Conversa até agora:\n${conversaEmTexto(pedido.historico)}`,
    'Devolva só o texto da mensagem, pronto para enviar.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Problemas do acompanhamento diante das regras, com as travas da conversa (tema 4, item 3: nome
 * do próprio assinante, saudação no meio da conversa de hoje e gerundismo). Lista vazia: pode
 * enviar.
 */
export function problemasDoAcompanhamento(
  texto: string,
  pedido: Pick<
    PedidoDeAcompanhamento,
    'perfil' | 'lead' | 'historico' | 'agora' | 'temasProibidos'
  >,
): string[] {
  const problemas: string[] = []
  const limpo = texto.trim()
  if (!limpo) return ['mensagem vazia']
  if (contemLink(limpo)) problemas.push('tem link ou endereço de site')
  if (informaPreco(limpo)) problemas.push('informa preço')
  if (cobraResposta(limpo)) problemas.push('cobra resposta')
  const nossas = pedido.historico
    .filter((m) => m.autor === 'bot' && m.texto)
    .map((m) => m.texto as string)
  if (repeteMensagemAnterior(limpo, nossas)) problemas.push('repete uma mensagem anterior')
  if (limpo.length > TAMANHO_MAXIMO_DO_ACOMPANHAMENTO) problemas.push('passou do tamanho máximo')
  if (negaSerAutomatizado(limpo)) problemas.push('nega ser automatizado')
  if (seApresentaComoAutomatizado(limpo))
    problemas.push('se apresenta como assistente ou automação')
  if (fingeConhecerOLead(limpo)) problemas.push('finge conhecer o lead')
  if (prometeResultado(limpo)) problemas.push('promete resultado')
  if (negociaPreco(limpo)) problemas.push('negocia preço')
  problemas.push(...problemasDasTravas(limpo, pedido))
  problemas.push(...problemasDeTemaProibido(limpo, pedido.temasProibidos))
  return problemas
}

/**
 * Escreve o acompanhamento. `null` no texto quando o modelo falhou nas regras duas vezes: aí nada
 * sai (melhor nenhuma mensagem do que um texto genérico no meio de uma conversa).
 */
export async function gerarAcompanhamento(
  modelo: ModeloDeIA,
  pedido: PedidoDeAcompanhamento,
): Promise<{ texto: string | null; uso: Awaited<ReturnType<typeof gerarTextoVerificado>>['uso'] }> {
  const gerado = await gerarTextoVerificado(modelo, {
    sistema: instrucoes(pedido),
    tarefa: `Escreva o acompanhamento para ${nomeNaConversa(pedido.lead)}.`,
    maxTokens: 300,
    temperatura: 0.7,
    verificar: (texto) => problemasDoAcompanhamento(texto, pedido),
    reserva: () => '',
    sinal: pedido.sinal,
  })
  return { texto: gerado.origem === 'modelo' ? gerado.texto : null, uso: gerado.uso }
}
