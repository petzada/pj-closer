// Campanhas, fila de envio, estado de envio por conta, saúde, reserva e bloqueio.

export const ESTADOS_DA_CAMPANHA = ['ativa', 'pausada', 'concluida', 'arquivada'] as const
export type EstadoDaCampanha = (typeof ESTADOS_DA_CAMPANHA)[number]

/**
 * De onde vieram as empresas da campanha (`campanhas.origem`; melhorias do feedback, tema 7, item
 * 2): `busca` (Google Maps ou Receita, todas as campanhas de antes) ou `planilha` (uma planilha
 * importada vira uma campanha própria, na aba de listas importadas). As duas disputam as mesmas 2
 * vagas de foco e o mesmo teto do dia.
 */
export const ORIGENS_DA_CAMPANHA = ['busca', 'planilha'] as const
export type OrigemDaCampanha = (typeof ORIGENS_DA_CAMPANHA)[number]
export const ORIGEM_PADRAO_DA_CAMPANHA: OrigemDaCampanha = 'busca'

export const TIPOS_DE_ENVIO = ['abordagem', 'retomada_1', 'retomada_2', 'acompanhamento'] as const
/**
 * Todo item da fila é uma mensagem que o bot inicia. `acompanhamento`: o follow-up único a quem
 * respondeu e parou depois de uma pergunta do bot (decisão do fundador, 30/11/2026).
 */
export type TipoDeEnvio = (typeof TIPOS_DE_ENVIO)[number]

/** As retomadas de quem não respondeu (contam no limite diário desde 08/12/2026). */
export const RETOMADAS: readonly TipoDeEnvio[] = ['retomada_1', 'retomada_2']

/**
 * Ritmo de envio escolhido pelo usuário, por vendedor (decisão do fundador, 08/12/2026). Só reduz:
 * vale o menor entre o ritmo e o limite por saúde. `automatico` segue o limite por saúde.
 */
export const RITMOS_DE_ENVIO = ['automatico', 'equilibrado', 'cuidadoso'] as const
export type RitmoDeEnvio = (typeof RITMOS_DE_ENVIO)[number]

export const ESTADOS_DO_ENVIO = ['pendente', 'enviando', 'enviado', 'falhou', 'cancelado'] as const
export type EstadoDoEnvio = (typeof ESTADOS_DO_ENVIO)[number]

export const MOTIVOS_DE_CANCELAMENTO_DO_ENVIO = [
  'bloqueado',
  'reservado',
  'sem_whatsapp',
  'lead_respondeu',
  'conversa_encerrada',
  'campanha_arquivada',
  'numero_trocado',
  /** A pessoa responsável assumiu a conversa: o bot não retoma. */
  'usuario_assumiu',
  /** A regra mudou depois de o item entrar na fila (ex.: a 2ª retomada saiu em 26/11/2026). */
  'regra_alterada',
  /**
   * A validação tirou o lead da abordagem depois de ele entrar na fila: marcado como contador
   * (RF11) ou com a validação reprovada (`invalida`, `inativa`, `contador`; RF12).
   */
  'fora_da_abordagem',
  /** A empresa (atendente virtual) já repassou a mensagem: retomar não adianta. */
  'empresa_repassou',
  /** A empresa indicou outro número ou canal: retomar aqui não adianta. */
  'outro_canal',
  /**
   * Uma empresa, um vendedor (decisões, seção 16): a empresa já é de outro vendedor da conta (o
   * dono gravado no lead, ou outra empresa com o mesmo CNPJ).
   */
  'outro_vendedor',
  /** O telefone da empresa é o número de um vendedor da própria conta: os números se ignoram. */
  'numero_de_vendedor',
  /** O vendedor adicional foi encerrado (fim do período, vencimento ou reembolso). */
  'vendedor_encerrado',
  /**
   * A retomada passou `DIAS_ATE_A_RETOMADA_VENCER` dias do horário agendado sem sair (decisão do
   * fundador, 07/12/2026). Nunca vale para a abordagem.
   */
  'vencida',
] as const
export type MotivoDeCancelamentoDoEnvio = (typeof MOTIVOS_DE_CANCELAMENTO_DO_ENVIO)[number]

export const MOTIVOS_DE_PAUSA = [
  'recusas',
  'silencio',
  'conexao_caiu',
  'assinatura',
  'usuario',
  'restricao_do_whatsapp',
  'administracao',
  'vendedor_fora_de_vigor',
] as const
/**
 * Por que a conta parou de iniciar mensagens. `recusas` e `silencio` vêm do monitor de saúde;
 * `conexao_caiu` da queda ou banimento do número; `assinatura` do vencimento; `usuario` é manual;
 * `restricao_do_whatsapp` vem do motor de campanhas quando o WhatsApp recusa começar conversas
 * novas (erro 463) e sai sozinha depois de algumas horas, com um envio de teste;
 * `administracao` é posta pela equipe do PJ Closer no painel administrativo;
 * `vendedor_fora_de_vigor` para só um vendedor adicional cuja vaga não está em vigor (cobrança
 * vencida, cancelada no fim do período ou compra não paga), sem mexer na assinatura nem nos outros
 * vendedores (seção 16).
 */
export type MotivoDePausa = (typeof MOTIVOS_DE_PAUSA)[number]

/** Fase da rampa: 1 a 4 (15, 15, 20 e 30 mensagens iniciadas por dia). Os números ficam em `shared/regras`. */
export type FaseDaRampa = 1 | 2 | 3 | 4

export const TIPOS_DE_EVENTO_DE_SAUDE = [
  'abordagem',
  'resposta',
  'recusa',
  'pausa',
  'retomada',
  'mudanca_de_fase',
  'queda',
  'banimento',
  'reconexao',
  /** O WhatsApp recusou um envio com o erro 463 (ver `restricao_de_envio` no contrato do provedor). */
  'restricao',
  /**
   * O bot ficou calado de propósito diante de mensagem automática ou atendente virtual da empresa
   * (ação `aguardar` do agente). O `id` é `aguardando:<id da mensagem do lead>`: a varredura de
   * respostas perdidas (`motor/src/avisos/sem-resposta.ts`) lê esta marca. Não entra na saúde.
   */
  'resposta_automatica',
  /**
   * A queda sem volta tirou 10 do limite por saúde e zerou a sequência de dias (decisão do
   * fundador, 08/12/2026). O `id` é `reducao:<id da queda>`: cada queda reduz uma vez só.
   */
  'reducao_por_queda',
] as const
export type TipoDeEventoDeSaude = (typeof TIPOS_DE_EVENTO_DE_SAUDE)[number]

export const ESTADOS_DA_RESERVA = ['ativa', 'em_conversa', 'fechada'] as const
/**
 * `ativa`: 7 dias para quem abordou primeiro. `em_conversa`: segue reservada enquanto a conversa
 * estiver ativa. `fechada`: sai da busca de todos por 30 dias contados da venda.
 */
export type EstadoDaReserva = (typeof ESTADOS_DA_RESERVA)[number]

export const MOTIVOS_DE_BLOQUEIO = ['recusa', 'pedido', 'administrativo'] as const
export type MotivoDeBloqueio = (typeof MOTIVOS_DE_BLOQUEIO)[number]

// ---------------------------------------------------------------------------------------------
// Começar a campanha e próximo envio (decisões do fundador, 08/12/2026,
// `docs/prd.md`, tema 6, itens 2 e 3)
// ---------------------------------------------------------------------------------------------

/**
 * Como a campanha nasce (último passo da criação, e também a campanha de planilha):
 * - `agora` (padrão): nasce `ativa`, como sempre foi;
 * - `pausada`: nasce `pausada` pelo usuário (`pausadaEm` preenchido) e começa pelo "Retomar" que já
 *   existe.
 */
export const INICIOS_DA_CAMPANHA = ['agora', 'pausada'] as const
export type InicioDaCampanha = (typeof INICIOS_DA_CAMPANHA)[number]
export const INICIO_PADRAO_DA_CAMPANHA: InicioDaCampanha = 'agora'

/**
 * Por que a próxima mensagem não sai agora, em ordem de precedência (o primeiro que valer é o que a
 * tela mostra). Saem das mesmas regras do motor (`motor/src/campanha/conta.ts`, `processarConta`,
 * e `shared/regras/`):
 * - `campanha_pausada`: a própria campanha está `pausada` (pelo usuário ou criada pausada);
 * - `sem_fila`: a campanha não tem empresa esperando a abordagem (concluída, arquivada ou vazia);
 * - `fora_de_foco`: a campanha não está em foco e espera a vez na fila do vendedor
 *   (`shared/regras/foco.ts`);
 * - `sem_numero`: o vendedor nunca conectou um número;
 * - `desconectado`: o número caiu (pausa `conexao_caiu`, ou queda ainda na carência);
 * - `envios_pausados`: os envios do vendedor estão pausados por outro motivo (`motivoDaPausa`:
 *   saúde, assinatura, restrição do WhatsApp, equipe, vaga do vendedor adicional, manual);
 * - `aquecimento`: número recém-conectado, na carência do começo da conexão
 *   (`ritmoDaConexao(...).naoAntesDe`, em `shared/regras/inicio.ts`);
 * - `limite_do_dia`: o limite de mensagens iniciadas no dia já foi atingido (`cabeNoLimite`);
 * - `fora_do_horario`: fora da janela de envio do vendedor (`dentroDaJanela`).
 *
 * O intervalo entre mensagens e a vez na agenda do dia não são motivo: entram só na hora estimada.
 */
export const MOTIVOS_DA_ESPERA = [
  'campanha_pausada',
  'sem_fila',
  'fora_de_foco',
  'sem_numero',
  'desconectado',
  'envios_pausados',
  'aquecimento',
  'limite_do_dia',
  'fora_do_horario',
] as const
export type MotivoDaEspera = (typeof MOTIVOS_DA_ESPERA)[number]

/** Motivos em que nada sai sem uma ação (do usuário, da equipe ou do número): sem hora estimada. */
export const ESPERAS_SEM_PREVISAO: readonly MotivoDaEspera[] = [
  'campanha_pausada',
  'sem_fila',
  'fora_de_foco',
  'sem_numero',
  'desconectado',
  'envios_pausados',
]

/**
 * Próxima mensagem de uma campanha, como a tela da campanha e a lista de campanhas recebem.
 * Estimativa pelas regras do motor, sem prometer minuto exato e sem previsão por empresa.
 */
export interface ProximoEnvio {
  /**
   * Hora estimada da próxima mensagem iniciada (ms desde 1970, UTC): "por volta das 14:32". Com
   * `fora_do_horario`, `limite_do_dia` ou `aquecimento`, é a primeira hora em que as regras
   * permitem. `null` quando a espera não tem previsão (`ESPERAS_SEM_PREVISAO`).
   */
  estimadoEm: number | null
  /** `null`: nada segura o envio; a mensagem sai por volta de `estimadoEm`. */
  motivo: MotivoDaEspera | null
  /** Só com `envios_pausados`: o motivo da pausa do vendedor, para a tela dizer em linguagem simples. */
  motivoDaPausa?: MotivoDePausa | null
}

// ---------------------------------------------------------------------------------------------
// Ver e editar a mensagem de uma empresa da fila (decisões do fundador, 08/12/2026,
// `docs/prd.md`, tema 9, item 4)
// ---------------------------------------------------------------------------------------------

/**
 * Texto salvo pelo usuário num item pendente da fila (`fila_de_envio.texto_do_usuario`): o mesmo
 * teto da mensagem escrita pelo usuário (`TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA`, em
 * `shared/agente/modelo-de-mensagem.ts`), sem link e sob as regras fixas. Na hora do envio, o texto
 * salvo que não passar mais nas regras cai na geração normal. Só abordagem (nunca retomada).
 */
export const LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA = 600

/**
 * Código estável dos 409 do "Ver mensagem" (a tela compara o código, nunca a frase):
 * - `perfil_por_revisar`: falta revisar o perfil do vendedor para o PJ Closer escrever;
 * - `item_indisponivel`: a empresa não espera mais a primeira mensagem (já saiu ou foi tirada).
 */
export const CODIGOS_DO_CONFLITO_DA_MENSAGEM_NA_FILA = [
  'perfil_por_revisar',
  'item_indisponivel',
] as const
export type CodigoDoConflitoDaMensagemNaFila =
  (typeof CODIGOS_DO_CONFLITO_DA_MENSAGEM_NA_FILA)[number]

/** Resposta do "Ver mensagem" de um item pendente da fila. */
export interface PreviaDaMensagemNaFila {
  /** Item da fila (`fila_de_envio.id`). */
  itemId: string
  /** O texto que sai na vez dela: o salvo pelo usuário, se houver; senão, o gerado agora. */
  texto: string
  /** `true`: `texto` é o salvo pelo usuário (`texto_do_usuario`). */
  editado: boolean
  /** Quando o usuário salvou (`texto_do_usuario_salvo_em`); `null` sem texto salvo. */
  salvoEm: number | null
  /** Prévias que a conta ainda pode gerar hoje (`TETOS_DE_USO_POR_DIA.previa_de_mensagem`). */
  previasRestantesHoje: number
}
