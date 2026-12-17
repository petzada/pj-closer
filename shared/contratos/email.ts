// E-mail (T47): provedor de envio e avisos ao cliente. O envio é sempre melhor-esforço: um e-mail
// que não sai nunca derruba cobrança, passagem, rotina nem rota. A implementação do provedor fica em
// `shared/email` (MillionSend); a fila de saída, na tabela `emails` (`shared/db/repos/emails`).
import type { PlanoDaAssinatura } from './assinatura'
import type { MotivoDaPassagem } from './funil'
import type { Instante } from './tempo'

/** Um e-mail pronto para sair. Só texto simples: os avisos são curtos e sem formatação. */
export interface EmailParaEnviar {
  /** Um endereço. */
  para: string
  assunto: string
  texto: string
  /**
   * Corpo HTML próprio (o modelo com a marca, `shared/email/modelo-html.ts`). Sem ele, o HTML é
   * gerado do texto (`htmlDoTexto`). O texto vai junto sempre.
   */
  html?: string
  /** Para onde vai a resposta do cliente (o e-mail de suporte). */
  responderPara?: string
  /** Nome que aparece como remetente, no lugar do nome padrão (o endereço não muda). */
  nomeDoRemetente?: string
  /**
   * Chave de idempotência no provedor: a mesma chave em duas chamadas manda o e-mail uma vez só.
   * Usada na nova tentativa de um envio que pode ter saído.
   */
  chaveDeIdempotencia?: string
}

/** Quem envia e-mail. A MillionSend é a única implementação. */
export interface ProvedorDeEmail {
  /** Devolve o identificador do e-mail no provedor. Lança `ErroDoEmail` quando não sai. */
  enviar(email: EmailParaEnviar): Promise<{ idNoProvedor: string | null }>
}

export type CodigoDoErroDoEmail =
  /** Falta `MILLIONSEND_API_KEY` ou `EMAIL_REMETENTE`. */
  | 'sem_configuracao'
  /** O provedor recusou (chave inválida, remetente não verificado, endereço inválido). */
  | 'recusado'
  /**
   * O provedor não enviou porque o destinatário está na lista de supressão dele (devolução
   * definitiva, spam ou descadastro anteriores). Desfecho esperado, não defeito: o e-mail é
   * descartado sem virar erro da rotina.
   */
  | 'suprimido'
  /** Fora do ar, limite de envio ou erro de rede: vale tentar de novo mais tarde. */
  | 'temporario'

export class ErroDoEmail extends Error {
  constructor(
    readonly codigo: CodigoDoErroDoEmail,
    mensagem: string,
    readonly status: number | null = null,
  ) {
    super(mensagem)
    this.name = 'ErroDoEmail'
  }

  get tentarDeNovo(): boolean {
    return this.codigo === 'temporario'
  }
}

/** Avisos por e-mail ao cliente (o endereço é o do login, `user.email`). */
export const TIPOS_DE_EMAIL = [
  /** A cobrança não entrou; há nova tentativa marcada. */
  'cobranca_falhou',
  /** A assinatura venceu: campanha pausada, 3 dias para ler e responder, conexão sai em 7. */
  'assinatura_vencida',
  /** Acesso encerrado: 7 dias depois do vencimento, a conexão do número foi removida. */
  'acesso_encerrado',
  /** O número do bot caiu e não voltou sozinho. */
  'numero_caiu',
  /** O número do bot foi banido pelo WhatsApp. */
  'numero_banido',
  /** Aviso de passagem e lembretes (desde 17/11/2026 em todo aviso, não só como reserva). */
  'passagem',
  /** Recuperação: oferta de desconto para quem criou a conta e não assinou. É marketing. */
  'recuperacao_oferta',
  /** Recuperação: lembrete, 6 horas antes de a oferta vencer. É marketing. */
  'recuperacao_lembrete',
  /** Onboarding parado antes do contato: o que falta e o link para continuar. Sem desconto. */
  'onboarding_lembrete',
  /**
   * Pausa de proteção do número, volta dos envios ou restrição do WhatsApp (erro 463), quando o
   * aviso não pode sair pelo WhatsApp pessoal (não cadastrado, igual ao número conectado, conexão
   * caída ou envio recusado).
   */
  'protecao_do_numero',
  /**
   * Descontinuados (#210): avisos da revisão de ofertas, que saiu. Ficam no contrato só para a
   * fila descartar com segurança algum que ainda esteja gravado (`TIPOS_DE_EMAIL_DESCONTINUADOS`).
   * Nada novo é enfileirado com eles.
   */
  'oferta_recusada',
  'oferta_liberada',
  /**
   * Progresso da primeira semana (decisão do fundador, 25/11/2026): para quem pagou há 3 ou 6 dias
   * e não entra no PJ Closer há 48 h, os números reais da conta e o link para as conversas. Sai em
   * nome do fundador. Sem oferta.
   */
  'progresso_da_ativacao',
  /**
   * Ativação de quem pagou (entrega 4.5, 26/11/2026): sem número em 2 h e em 24 h, ou conectado e
   * 24 h sem envio por pausa ou campanha. Sai em nome do fundador. Sem oferta.
   */
  'ativacao_do_pagante',
  /**
   * Recuperação em 1 hora (entrega 4.7, 26/11/2026): abriu o `/assinar` e saiu sem pagar; sai 30 a
   * 60 minutos depois, uma vez, citando as empresas da prévia e a oferta que já vale. Do fundador.
   */
  'recuperacao_do_checkout',
  /**
   * Novidade das empresas novas da Receita (decisão do fundador, 30/11/2026): uma vez por conta,
   * para quem nunca assinou (convite para o `/assinar`) e para quem já pagou e saiu (convite para
   * voltar, com o WhatsApp de suporte). Sem desconto. Do fundador, com o modelo HTML da marca.
   */
  'novidade_da_receita',
  /**
   * Vendedor adicional (seção 16): a cobrança do adicional não entrou (nova tentativa em um dia) e
   * o adicional venceu (vendedor parado, 3 dias para ler e responder). Com o nome do vendedor.
   */
  'adicional_cobranca_falhou',
  'adicional_vencido',
  /**
   * Plano anual (seção 17): 7 dias antes da renovação automática, a data, o valor gravado e como
   * cancelar. Um por período (a chave leva a data da renovação). Transacional: não é suprimido.
   */
  'renovacao_anual',
  /**
   * E-mails do vendedor (issue #675, decisões do fundador de 15/12/2026; regras em
   * `shared/email/vendedor/regras.ts`). `vendedor_parado`: uma vez por conta, nos primeiros dias da
   * assinatura, sem nenhuma interessada e com o vendedor parado; sai em nome do fundador.
   * `resumo_semanal`: um por semana (a chave leva a segunda), com os números da semana e a fila.
   * Montados com os dados de agora (`shared/email/vendedor/preparar.ts`). Suprimíveis.
   */
  'vendedor_parado',
  'resumo_semanal',
] as const
export type TipoDeEmail = (typeof TIPOS_DE_EMAIL)[number]

/** Tipos que não saem mais: o envio descarta o que ainda estiver na fila (#210). */
export const TIPOS_DE_EMAIL_DESCONTINUADOS = [
  'oferta_recusada',
  'oferta_liberada',
] as const satisfies readonly TipoDeEmail[]
export function ehEmailDescontinuado(tipo: TipoDeEmail): boolean {
  return (TIPOS_DE_EMAIL_DESCONTINUADOS as readonly TipoDeEmail[]).includes(tipo)
}

/**
 * E-mails que o motor deixa de mandar ao destinatário suprimido (#165): os de marketing e os
 * lembretes, que são o volume que gerava devolução repetida. Os transacionais (cobrança, acesso,
 * número, passagem, proteção do número) continuam saindo: também são eles que mostram, com uma
 * entrega, que a caixa voltou a receber.
 */
export const TIPOS_DE_EMAIL_SUPRIMIVEIS = [
  'recuperacao_oferta',
  'recuperacao_lembrete',
  'onboarding_lembrete',
  'progresso_da_ativacao',
  'ativacao_do_pagante',
  'recuperacao_do_checkout',
  'novidade_da_receita',
  'vendedor_parado',
  'resumo_semanal',
] as const satisfies readonly TipoDeEmail[]
export function ehEmailSuprimivel(tipo: TipoDeEmail): boolean {
  return (TIPOS_DE_EMAIL_SUPRIMIVEIS as readonly TipoDeEmail[]).includes(tipo)
}

/**
 * Resultado da entrega de um e-mail que saiu, contado pelo aviso (webhook) da MillionSend (#165):
 * - `entregue`: o servidor do destinatário aceitou;
 * - `devolvido_temporario`: o provedor desistiu depois de tentar (caixa cheia, servidor ocupado);
 * - `devolvido_definitivo`: o endereço não existe ou recusa de vez;
 * - `reclamacao`: o destinatário marcou como spam.
 */
export const ENTREGAS_DO_EMAIL = [
  'entregue',
  'devolvido_temporario',
  'devolvido_definitivo',
  'reclamacao',
] as const
export type EntregaDoEmail = (typeof ENTREGAS_DO_EMAIL)[number]

/** E-mails de oferta: a pessoa pode pedir para não receber, e saem em nome do fundador. */
export const TIPOS_DE_EMAIL_DE_OFERTA = ['recuperacao_oferta', 'recuperacao_lembrete'] as const
export function ehEmailDeOferta(tipo: TipoDeEmail): boolean {
  return (TIPOS_DE_EMAIL_DE_OFERTA as readonly TipoDeEmail[]).includes(tipo)
}

/**
 * Mudança na proteção do número que o usuário precisa saber (`shared/aviso-de-protecao` tem o
 * texto, igual no WhatsApp e no e-mail).
 */
export type MudancaDaProtecao =
  | { tipo: 'pausa'; motivo: 'recusas' | 'silencio' }
  | { tipo: 'retomada'; limiteDoDia: number | null }
  /**
   * O WhatsApp recusou começar conversas novas (erro 463) e o motor de campanhas pausou os envios
   * por `horas`. `repetida`: o envio de teste depois da pausa anterior também foi recusado.
   */
  | { tipo: 'restricao'; repetida: boolean; horas: number }

/** O que cada aviso guarda para ser montado e conferido na hora do envio. */
export interface DadosDoEmail {
  /** `cobranca_falhou`: quando é a nova tentativa. */
  novaTentativaEm?: Instante | null
  /** `assinatura_vencida`: quando venceu. */
  vencidaEm?: Instante | null
  /** `numero_caiu` e `numero_banido`: a conexão que caiu. */
  conexaoId?: string
  /** `passagem`. */
  passagemId?: string
  empresa?: string
  motivo?: MotivoDaPassagem
  /** `passagem`: lembrete de passagem ainda não assumida; ausente no primeiro aviso. */
  lembrete?: 'lembrete_2h' | 'lembrete_dia_seguinte'
  /** `passagem` (desde 26/11/2026): cidade do lead, para o texto do aviso. */
  cidade?: string | null
  /** `passagem`: a última mensagem do lead, já mascarada. */
  ultimaMensagem?: string | null
  /** `passagem`: o resumo da conversa. */
  resumo?: string
  /** `passagem`: a conversa que o link curto abre. */
  conversaId?: string
  /** `passagem`: quando a conversa passou para o usuário (para "esperando há 2 h"). */
  passagemEm?: Instante
  /** `recuperacao_oferta` e `recuperacao_lembrete`: qual oferta (1 ou 2). */
  ofertaNumero?: number
  /** `onboarding_lembrete`: qual lembrete (1 ou 2; o segundo é o último). */
  lembreteNumero?: number
  /** `progresso_da_ativacao`: qual e-mail da primeira semana (1 no dia 3, 2 no dia 6). */
  progressoNumero?: number
  /**
   * `ativacao_do_pagante`: qual e-mail (`EmailDeAtivacao`). `fila_acabando`: o aviso de fila
   * acabando (#675), a qualquer tempo da assinatura, com os dados em `fila`.
   */
  ativacao?: 'sem_numero_2h' | 'sem_numero_24h' | 'sem_envio_24h' | 'fila_acabando'
  /** `ativacao_do_pagante` com `ativacao: 'fila_acabando'`: motivo e números do aviso. */
  fila?: {
    motivo: 'desligado' | 'sem_cota' | 'sem_empresas'
    naFila: number
    nicho: string | null
    cidade: string | null
    renovaEm: string | null
  }
  /** `novidade_da_receita`: para quem nunca assinou ou para quem já pagou e saiu. */
  novidade?: 'nao_assinou' | 'saiu'
  /** `protecao_do_numero`: a mudança avisada. */
  protecao?: MudancaDaProtecao
  /** `adicional_cobranca_falhou` e `adicional_vencido`: o adicional e o nome do vendedor. */
  adicionalId?: string
  vendedor?: string
  /**
   * `adicional_vencido`: o vendedor, para o link da página de pagar. `ativacao_do_pagante` com
   * `ativacao: 'fila_acabando'`: o vendedor do aviso.
   */
  vendedorId?: string
  /**
   * `renovacao_anual`: a assinatura, quando renova (`proximaCobrancaEm`) e o valor da cobrança da
   * renovação (`precoNaData`: com a descida do Completo marcada, o do Essencial).
   */
  assinaturaId?: string
  renovacaoEm?: Instante
  valorCentavos?: number
  /** `renovacao_anual`: o plano em que a assinatura renova (seção 20). Ausente nos avisos de antes. */
  plano?: PlanoDaAssinatura
}

export const ESTADOS_DO_EMAIL = [
  'pendente',
  /** Reservado por um envio em andamento (evita mandar duas vezes). */
  'enviando',
  'enviado',
  /** Não vale mais (o cliente pagou, o número voltou, a passagem foi assumida). */
  'descartado',
  'falhou',
] as const
export type EstadoDoEmail = (typeof ESTADOS_DO_EMAIL)[number]
