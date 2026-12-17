// Estágios do funil e quem está falando em cada conversa.

export const ESTAGIOS_DO_FUNIL = [
  'na_fila',
  'abordado',
  'respondeu',
  'interessado',
  'fechado',
  'perdido',
] as const
export type EstagioDoFunil = (typeof ESTAGIOS_DO_FUNIL)[number]

/** O bot move a conversa por estes estágios, sozinho. */
export const ESTAGIOS_DO_BOT = [
  'na_fila',
  'abordado',
  'respondeu',
  'interessado',
] as const satisfies readonly EstagioDoFunil[]

/** Só o usuário marca estes. `fechado` aceita o valor da venda (opcional). */
export const ESTAGIOS_DO_USUARIO = [
  'fechado',
  'perdido',
] as const satisfies readonly EstagioDoFunil[]

export const NOME_DO_ESTAGIO: Record<EstagioDoFunil, string> = {
  na_fila: 'Na fila',
  abordado: 'Abordado',
  respondeu: 'Respondeu',
  interessado: 'Interessado',
  fechado: 'Fechado',
  perdido: 'Perdido',
}

export const QUEM_FALA = ['bot', 'usuario'] as const
/** `usuario`: o bot fica calado naquela conversa até o usuário devolvê-la com o botão. */
export type QuemFala = (typeof QUEM_FALA)[number]

export const ORIGENS_DA_CONVERSA = ['bot', 'externa'] as const
/**
 * `bot`: lead que o bot abordou. `externa`: alguém que escreveu para o número sem ter sido abordado;
 * aparece na caixa de entrada, sem estágio, e o bot nunca responde.
 */
export type OrigemDaConversa = (typeof ORIGENS_DA_CONVERSA)[number]

export const MOTIVOS_DE_ENCERRAMENTO = [
  'recusa',
  'sem_resposta',
  'fechado',
  'perdido',
  'excluida',
  'fora_do_criterio',
] as const
/**
 * `fora_do_criterio`: o lead não passou no critério de corte da qualificação (RF27). O agente não
 * encerra sozinho: passa à pessoa responsável (passagem `fora_do_criterio`, decisão do fundador na
 * #34), e o encerramento com este motivo é o que ela decidir. Não é recusa: não bloqueia o telefone
 * nem suprime o CNPJ, não conta como recusa na saúde do número e aparece à parte no funil.
 *
 * `excluida`: o usuário excluiu a empresa (oculta na conta, tema 1, item 2): a conversa encerra, as
 * retomadas e o acompanhamento pendentes saem e o bot não responde mais. O histórico fica; se o lead
 * escrever depois, a conversa aparece para o usuário, sem automação.
 */
export type MotivoDeEncerramento = (typeof MOTIVOS_DE_ENCERRAMENTO)[number]

export const AUTORES_DA_MENSAGEM = [
  'bot',
  'usuario_plataforma',
  'usuario_aparelho',
  'lead',
  'sistema',
] as const
/**
 * `usuario_plataforma`: enviada pelo usuário na caixa de entrada do PJ Closer. `usuario_aparelho`:
 * enviada pelo usuário no próprio WhatsApp (o bot se cala do mesmo jeito). `sistema`: aviso
 * automático da plataforma (por exemplo, "a pessoa responsável foi chamada").
 */
export type AutorDaMensagem = (typeof AUTORES_DA_MENSAGEM)[number]

export const TIPOS_DE_MENSAGEM = ['texto', 'audio', 'imagem', 'outro'] as const
export type TipoDeMensagem = (typeof TIPOS_DE_MENSAGEM)[number]

export const ESTADOS_DA_MENSAGEM = ['pendente', 'enviada', 'falhou', 'recebida'] as const
export type EstadoDaMensagem = (typeof ESTADOS_DA_MENSAGEM)[number]

export const MOTIVOS_DA_PASSAGEM = [
  'interesse',
  'pergunta_fora_do_perfil',
  'imagem',
  'teto_de_mensagens',
  /**
   * O lead não passou no critério de corte da qualificação (RF27): a pessoa responsável decide
   * (decisão do fundador, #34). Não move o lead a interessado nem conta como recusa.
   */
  'fora_do_criterio',
  /** A resposta do bot se perdeu (falha técnica em todas as tentativas): não é escolha do agente. */
  'sem_resposta_do_assistente',
  /**
   * O bot achou que a mensagem era automática da empresa (boas-vindas, ausência, menu), mas a trava
   * sem modelo não confirmou: a pessoa confere. O lead não recebe aviso (ele cairia num robô).
   */
  'possivel_mensagem_automatica',
  /**
   * A mensagem automática da empresa indica outro número, canal ou e-mail (ou diz que este canal não
   * atende): o contato vai à pessoa responsável. O lead não recebe aviso (ele cairia num robô).
   */
  'outro_canal',
  /**
   * A empresa de um vendedor escreveu no número de OUTRO vendedor da conta (seção 16): a mensagem
   * entra na conversa do vendedor dono, o PJ Closer não responde e a pessoa responde pelo número do
   * dono. O lead não recebe aviso (ele escreveu para outro número).
   */
  'numero_de_outro_vendedor',
] as const
export type MotivoDaPassagem = (typeof MOTIVOS_DA_PASSAGEM)[number]

export const ESTADOS_DA_PASSAGEM = ['aberta', 'assumida', 'devolvida', 'encerrada'] as const
/**
 * `aberta`: o usuário ainda não assumiu (a conversa fica em "precisa de você agora"). `assumida`: o
 * usuário respondeu. `devolvida`: o usuário devolveu a conversa ao bot. `encerrada`: a conversa
 * terminou (fechado, perdido ou recusa).
 */
export type EstadoDaPassagem = (typeof ESTADOS_DA_PASSAGEM)[number]
