// Suporte ao vivo dentro do PJ Closer (decisão do fundador, 25/11/2026): o balão no canto da área
// logada abre uma conversa com o atendente de IA (`shared/suporte`), que responde sozinho com a
// ficha da conta e a base de conhecimento. O que ele não sabe, o que é sensível ou o que precisa de
// um dado a que ele não tem acesso vira um caso para o fundador, avisado no Telegram; ele responde
// pelo painel `/admin/suporte`, na mesma conversa (decisão de 08/12/2026,
// `docs/prd.md`, tema 10).

import { HORA_MS, MINUTO_MS } from './tempo'

/**
 * - `com_atendente`: o atendente de IA responde.
 * - `com_fundador`: um caso foi aberto para o fundador e o atendente espera a resposta dele. O
 *   cliente pode continuar escrevendo; as mensagens vão para o caso como complemento.
 * - `encerrada`: acabou. Uma mensagem nova do cliente abre outra conversa.
 */
export const ESTADOS_DO_SUPORTE = ['com_atendente', 'com_fundador', 'encerrada'] as const
export type EstadoDoSuporte = (typeof ESTADOS_DO_SUPORTE)[number]

/** Quem escreveu: o cliente, o atendente de IA, o fundador (texto dele, sem reescrita) ou o sistema. */
export const AUTORES_NO_SUPORTE = ['cliente', 'atendente', 'fundador', 'sistema'] as const
export type AutorNoSuporte = (typeof AUTORES_NO_SUPORTE)[number]

/**
 * Por que a conversa acabou.
 * - `cliente`: o cliente encerrou pelo botão.
 * - `pediu_humano`: o cliente pediu para falar com uma pessoa (botão ou mensagem); a tela oferece o
 *   WhatsApp de suporte.
 * - `fundador_assumiu`: o fundador respondeu que vai atender ele mesmo; a tela oferece o WhatsApp.
 * - `fundador_encerrou`: o fundador mandou encerrar.
 * - `inatividade`: ninguém escreveu por `INATIVIDADE_DO_SUPORTE_MS`.
 */
export const MOTIVOS_DO_FIM_DO_SUPORTE = [
  'cliente',
  'pediu_humano',
  'fundador_assumiu',
  'fundador_encerrou',
  'inatividade',
] as const
export type MotivoDoFimDoSuporte = (typeof MOTIVOS_DO_FIM_DO_SUPORTE)[number]

/** Os motivos em que a tela mostra a avaliação e o WhatsApp de suporte (decisão do fundador). */
export const FINS_COM_SAIDA_PARA_HUMANO: readonly MotivoDoFimDoSuporte[] = [
  'cliente',
  'pediu_humano',
  'fundador_assumiu',
]

/** Por que o atendente chamou o fundador. Vai no caso e no painel. */
export const MOTIVOS_DO_CASO = [
  'nao_sabe',
  'dinheiro',
  'dado_sem_acesso',
  'problema_tecnico',
  'insatisfacao',
] as const
export type MotivoDoCaso = (typeof MOTIVOS_DO_CASO)[number]

export const ROTULO_DO_MOTIVO_DO_CASO: Record<MotivoDoCaso, string> = {
  nao_sabe: 'o atendente não sabe responder',
  dinheiro: 'assunto de dinheiro (cobrança, reembolso, cancelamento, preço)',
  dado_sem_acesso: 'precisa de um dado a que o atendente não tem acesso',
  problema_tecnico: 'parece um problema técnico (bug)',
  insatisfacao: 'cliente insatisfeito',
}

/** O que o fundador mandou fazer com o caso (bloco `pj-closer` devolvido pelo agentes.chat). */
export const ACOES_DO_FUNDADOR = ['responder', 'whatsapp', 'encerrar'] as const
export type AcaoDoFundador = (typeof ACOES_DO_FUNDADOR)[number]

export interface RespostaDoFundador {
  caso: string
  acao: AcaoDoFundador
  /** O que o fundador disse, fiel. Em `responder`, o atendente transforma em resposta ao cliente. */
  instrucao: string
}

/**
 * Uma tarefa do agentes.chat ligada ao caso (o caso e cada complemento abrem uma). `perguntadaEm`:
 * quando o motor viu a tarefa esperando o fundador (`waiting_input`, o card de pergunta). Só a
 * tarefa que passou por aí pode terminar com uma resposta válida dada pelo card.
 */
export interface TarefaDoCaso {
  id: string
  perguntadaEm: number | null
}

/** Tamanho máximo de uma mensagem do cliente. */
export const TAMANHO_MAXIMO_NO_SUPORTE = 2000
/** Mensagens do cliente por conta numa hora (proteção de custo e de abuso). */
export const MENSAGENS_DO_CLIENTE_POR_HORA = 30
/** Respostas do atendente de IA por conta num dia. Passou disso, o caso vai ao fundador. */
export const RESPOSTAS_DO_ATENDENTE_POR_DIA = 80
/** Sem mensagem de ninguém por este tempo, a conversa com o atendente se encerra sozinha. */
export const INATIVIDADE_DO_SUPORTE_MS = 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------------------------
// Avisos e lembretes ao fundador no Telegram (decisão do fundador, 08/12/2026,
// `docs/prd.md`, tema 10, itens 1 e 4)
// ---------------------------------------------------------------------------------------------

/**
 * Espera do fundador (colunas em `conversas_de_suporte`): `esperandoFundadorDesde` marca o começo;
 * `avisosAoFundadorNaEspera` conta os avisos gravados em `avisos_ao_fundador` nesta espera (o
 * primeiro incluído) e `ultimoAvisoAoFundadorEm` guarda o último. O primeiro aviso sai na hora,
 * a qualquer hora. Sem resposta do fundador, os lembretes saem 30 min e 2 h depois do começo da
 * espera (`LEMBRETES_AO_FUNDADOR_MS`, contados de `esperandoFundadorDesde`) e daí a cada
 * `INTERVALO_DOS_LEMBRETES_MS` depois do último aviso, só no horário comercial: fora dele, esperam
 * a abertura. Valem até a resposta do fundador ou o fim da conversa.
 */
export const LEMBRETES_AO_FUNDADOR_MS = [30 * MINUTO_MS, 2 * HORA_MS] as const
export const INTERVALO_DOS_LEMBRETES_MS = 4 * HORA_MS

/**
 * Horário comercial do suporte, no horário de Brasília: segunda a sexta (1 a 5, `getUTCDay` da
 * hora local), das 9h às 18h (fim exclusivo). Vale para os lembretes e para a promessa da tela.
 */
export const HORARIO_COMERCIAL_DO_SUPORTE = {
  diasDaSemana: [1, 2, 3, 4, 5],
  inicioHora: 9,
  fimHora: 18,
} as const

/** Promessa de resposta quando o caso vai para o fundador: até 4 horas úteis. */
export const PRAZO_DE_RESPOSTA_DO_FUNDADOR_HORAS_UTEIS = 4

/**
 * Chave do aviso ao fundador (`avisos_ao_fundador.chave`) de uma conversa de suporte: um aviso por
 * conversa e número dele na espera, para a repetição do mesmo lembrete não duplicar o aviso.
 * `numero` é o valor de `avisosAoFundadorNaEspera` depois deste aviso (1 = o primeiro);
 * `desde` é `esperandoFundadorDesde`, que separa uma espera da seguinte na mesma conversa.
 */
export const chaveDoAvisoDeSuporte = (conversaId: string, desde: number, numero: number) =>
  `suporte:${conversaId}:${desde}:${numero}`

/** Conversa de suporte como a tela recebe. */
export interface ConversaDeSuporteNaTela {
  id: string
  estado: EstadoDoSuporte
  motivoDoFim: MotivoDoFimDoSuporte | null
  /** A tela mostra a avaliação (uma vez) e, se houver, o link do WhatsApp de suporte. */
  pedeAvaliacao: boolean
  avaliada: boolean
  mensagens: MensagemDeSuporteNaTela[]
  /**
   * O atendente está escrevendo (há mensagem do cliente sem resposta ainda). Nunca com o fundador
   * no comando: o atendente não responde.
   */
  respondendo: boolean
  /**
   * O fundador escreveu pelo painel e conduz a conversa (o atendente de IA está pausado). A tela
   * não mostra aviso; só deixa de mostrar "escrevendo" e continua consultando no ritmo normal.
   */
  fundadorNoComando: boolean
}

export interface MensagemDeSuporteNaTela {
  id: string
  autor: AutorNoSuporte
  texto: string
  criadoEm: number
}

/** O que o cliente lê quando o fundador encerra a conversa (pelo agentes.chat ou pelo painel). */
export const AVISO_DE_ENCERRAMENTO_PELO_FUNDADOR = 'O Marcio encerrou este atendimento.'

// ---------------------------------------------------------------------------------------------
// Painel de suporte do /admin (decisão do fundador, 25/11/2026)
// ---------------------------------------------------------------------------------------------

/**
 * Situação da conversa no painel:
 * - `esperando_voce`: caso aberto (`com_fundador`), o atendente chamou o fundador;
 * - `com_bot`: o atendente de IA responde;
 * - `voce_no_comando`: o fundador escreveu pelo painel e o atendente está pausado;
 * - `encerrada`: acabou.
 */
export const SITUACOES_NO_PAINEL = [
  'esperando_voce',
  'com_bot',
  'voce_no_comando',
  'encerrada',
] as const
export type SituacaoNoPainel = (typeof SITUACOES_NO_PAINEL)[number]

export function situacaoNoPainel(conversa: {
  estado: EstadoDoSuporte
  fundadorNoControleDesde: number | null
}): SituacaoNoPainel {
  if (conversa.estado === 'encerrada') return 'encerrada'
  if (conversa.estado === 'com_fundador') return 'esperando_voce'
  return conversa.fundadorNoControleDesde !== null ? 'voce_no_comando' : 'com_bot'
}

/** As encerradas aparecem no painel por estes dias depois do fim. */
export const DIAS_DAS_ENCERRADAS_NO_PAINEL = 7

/**
 * Nota ao agente do agentes.chat quando o fundador responde (ou encerra) pelo painel um caso que
 * estava esperando por ele: o agente não precisa mais perguntar.
 */
export const NOTA_DE_RESPOSTA_PELO_PAINEL = (codigo: string) =>
  `CASO ${codigo}: respondido pelo painel do PJ Closer, não precisa responder.`

/** Uma linha da lista do painel. Sem o texto das mensagens (decisão do fundador). */
export interface ConversaNoPainel {
  id: string
  contaId: string
  nomeDoCliente: string | null
  situacao: SituacaoNoPainel
  /** Tela em que o cliente abriu o balão. */
  pagina: string | null
  caso: string | null
  criadoEm: number
  ultimaMensagemEm: number
  /** Última mensagem do cliente (o painel toca o som quando aparece uma mais nova). */
  ultimaDoClienteEm: number | null
  encerradaEm: number | null
  nota: number | null
  resolvido: boolean | null
  naoLida: boolean
}

/** A conversa aberta no painel, com as mensagens. */
export interface DetalheDaConversaNoPainel extends ConversaNoPainel {
  emailDoCliente: string | null
  estado: EstadoDoSuporte
  motivoDoFim: MotivoDoFimDoSuporte | null
  motivoDoCaso: MotivoDoCaso | null
  perguntaDoCaso: string | null
  comentario: string | null
  mensagens: MensagemDeSuporteNaTela[]
}
