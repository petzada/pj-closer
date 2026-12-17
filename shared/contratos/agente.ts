// Ações que o agente devolve ao decidir o que fazer com uma conversa. A decisão é da T12
// (`shared/agente`); quem executa a ação é o motor (T21 e T22).
import type { ClassificacaoDeSite, GeneroDoNome } from './busca'
import type { AutorDaMensagem, MotivoDaPassagem, TipoDeMensagem } from './funil'
import type { IdDoModelo, ModeloDeIA, UsoDoModelo } from './ia'
import type { TrilhaDeOferta } from './oferta'

export type AcaoDoAgente =
  /** Enviar esta resposta ao lead. */
  | { acao: 'responder'; texto: string }
  /**
   * Passar a conversa para o usuário: interesse real (quer proposta, quer fechar, pede reunião),
   * pergunta que o perfil não responde, imagem recebida ou teto de mensagens atingido.
   */
  | { acao: 'passar'; motivo: MotivoDaPassagem; resumo: string }
  /** Recusa ou irritação: encerrar em definitivo e pôr o número na lista de bloqueio global. */
  | { acao: 'encerrar_por_recusa'; despedida: string | null }
  /** Há um áudio sem transcrição: transcrever e decidir de novo. */
  | { acao: 'pedir_transcricao'; idDaMensagem: string }
  /**
   * O que chegou é mensagem automática ou atendente virtual da empresa (triagem, encaminhamento),
   * não a pessoa: não enviar nada, não encerrar e esperar alguém da empresa escrever. `motivo` vai
   * só para o registro.
   */
  | { acao: 'aguardar'; motivo: string }

export type NomeDaAcao = AcaoDoAgente['acao']

export interface DecisaoDoAgente {
  acao: AcaoDoAgente
  modelo: IdDoModelo
  uso: UsoDoModelo
  /**
   * Fatos que o lead contou até aqui (tema 5, item 3), devolvidos pela mesma chamada que decide a
   * resposta. Ausente: a decisão não trouxe fatos (sem modelo ou falha), e vale a lista gravada.
   */
  fatosDoLead?: FatosDoLead
}

/** Uma mensagem do histórico, do jeito que o agente lê. */
export interface MensagemDoHistorico {
  id: string
  autor: AutorDaMensagem
  tipo: TipoDeMensagem
  /** Texto da mensagem ou a transcrição do áudio. `null` em áudio ainda não transcrito e em imagem. */
  texto: string | null
  criadoEm: number
}

/** O mínimo do lead que entra nas instruções do agente. */
export interface LeadParaOAgente {
  nome: string
  categoria: string | null
  cidade: string | null
  /** O Google Maps informa algum site (próprio ou rede social). */
  temSite: boolean
  /**
   * Como o lead está na internet (`leads.classificacao_de_site`). Com `so_rede_social` ou
   * `com_site`, a abertura nunca diz que a empresa "não tem site"; com `so_rede_social`, o assunto
   * é ter um site próprio além do Instagram ou link de bio. Ausente: vale `temSite` (sem site ou
   * com site).
   */
  classificacaoDeSite?: ClassificacaoDeSite
  /**
   * Foi o contato quem procurou o usuário (conversa de origem externa, posta no fluxo e devolvida
   * ao bot): não há empresa do Google associada, o bot não a abordou e não sabe nada sobre site.
   * Ausente ou `false`: empresa abordada pelo bot.
   */
  procurouOUsuario?: boolean
  /**
   * Nome da empresa como se fala na conversa (`leads.nome_na_conversa`, tema 9). Ausente ou `null`
   * (lead ainda não tratado): vale a limpeza por regra de `nome`, que é o nome cru do Google.
   */
  nomeNaConversa?: string | null
  /**
   * Gênero de `nomeNaConversa` (`leads.genero_do_nome`): acerta "da"/"do" antes do nome. Ausente
   * ou `null`: desconhecido, e o texto usa "empresa" como apoio ("da empresa El Patron").
   */
  generoDoNome?: GeneroDoNome | null
  /**
   * Nicho que o usuário digitou na busca (`leads.nicho_da_busca`, tema 2, item 6): é ele que vira
   * `{nicho}` e o "Nicho" das instruções. Ausente ou `null` (lead antigo): vale `categoria`.
   */
  nichoDaBusca?: string | null
  /**
   * Nota média no Google (`leads.nota`, tema 8, item 4). O agente pode citar depois que o lead
   * respondeu, nunca na primeira mensagem nem na retomada. Ausente ou `null`: sem nota.
   */
  nota?: number | null
  /** Número de avaliações no Google (`leads.avaliacoes`), com a mesma regra de `nota`. */
  avaliacoes?: number | null
}

/** Perfil de oferta do usuário, redigido pela IA na entrevista e revisado por ele. */
export interface PerfilParaOAgente {
  /** Em nome de quem o bot fala. */
  nomeDeApresentacao: string
  texto: string
  /** Faixa de preço informada ("a partir de R$ X"), em centavos. O bot informa e não negocia. */
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
  /**
   * Trilha da oferta (`shared/contratos/oferta.ts`). Ausente: vale `sites` (`trilhaDaOferta`), como
   * nas contas criadas antes das trilhas.
   */
  trilha?: TrilhaDeOferta
  /**
   * Respostas originais da entrevista (`perfis_dos_vendedores.respostas`, tema 3, item 1), entregues
   * abaixo do perfil como "O que eu escrevi". Em conflito com `texto`, valem estas. Ausente ou
   * vazio: só o perfil.
   */
  respostasDaEntrevista?: Record<string, string> | null
  /** "Como eu falo" (tema 3, item 3): instruções livres do usuário, até `LIMITE_DO_COMO_EU_FALO`. */
  comoEuFalo?: string | null
  /** Garantia que o usuário oferece (tema 5, item 1), até `LIMITE_DA_GARANTIA`. */
  garantia?: string | null
  /** Condições: prazo, forma de pagamento, o que está incluso (tema 5), até `LIMITE_DAS_CONDICOES`. */
  condicoes?: string | null
  /**
   * Texto ou link pronto (proposta, catálogo) que o agente manda quando o lead pede para ver
   * (tema 5), até `LIMITE_DO_MATERIAL_PARA_ENVIAR`. Link só aqui e no portfólio.
   */
  materialParaEnviar?: string | null
  /** Perguntas frequentes ensinadas pelo usuário (tema 5), até `MAXIMO_DE_PERGUNTAS_FREQUENTES`. */
  perguntasFrequentes?: PerguntaFrequente[]
}

// -------------------------------------------------------------------------------------------
// O que o usuário ensina ao vendedor (decisões do fundador, 08/12/2026, temas 3 e 5). Campos do
// perfil em `perfis_dos_vendedores`, fora do cadastro obrigatório. Tudo passa pelas verificações
// de saída (promessa de resultado continua recusada).
// -------------------------------------------------------------------------------------------

/** "Como eu falo": tamanho máximo (`perfis_dos_vendedores.como_eu_falo`). */
export const LIMITE_DO_COMO_EU_FALO = 500
/** Garantia: tamanho máximo (`perfis_dos_vendedores.garantia`). */
export const LIMITE_DA_GARANTIA = 400
/** Condições: tamanho máximo (`perfis_dos_vendedores.condicoes`). */
export const LIMITE_DAS_CONDICOES = 400
/** Material para enviar: tamanho máximo (`perfis_dos_vendedores.material_para_enviar`). */
export const LIMITE_DO_MATERIAL_PARA_ENVIAR = 600

/** Uma pergunta frequente: o agente responde com as palavras do usuário em vez de passar a conversa. */
export interface PerguntaFrequente {
  pergunta: string
  resposta: string
}
/** Teto de pares em `perfis_dos_vendedores.perguntas_frequentes`. */
export const MAXIMO_DE_PERGUNTAS_FREQUENTES = 10
export const LIMITE_DA_PERGUNTA_FREQUENTE = 120
export const LIMITE_DA_RESPOSTA_FREQUENTE = 400

/**
 * Fatos que o lead contou na conversa (dor, objeção, o que pediu, quem decide; tema 5, item 3), em
 * `conversas.fatos_do_lead`. Só o que o lead disse, nada inferido do Maps. Reenviados ao modelo nas
 * respostas seguintes e mostrados ao usuário na conversa e no aviso de interessado.
 */
export type FatosDoLead = string[]
export const MAXIMO_DE_FATOS_DO_LEAD = 8
export const LIMITE_DO_FATO_DO_LEAD = 120

/**
 * Pergunta que o vendedor não soube responder (tema 5, item 2): toda passagem por pergunta
 * (`passar_pergunta`) grava a pergunta do lead em `perguntas_sem_resposta`. A Conta lista as
 * `aberta`; "Ensinar a resposta" cria a pergunta frequente já preenchida e marca `ensinada`;
 * "Dispensar" marca `dispensada`. Perguntas iguais ou quase iguais têm a mesma `chave` (texto
 * normalizado) e aparecem uma vez por vendedor.
 */
export const ESTADOS_DA_PERGUNTA_SEM_RESPOSTA = ['aberta', 'ensinada', 'dispensada'] as const
export type EstadoDaPerguntaSemResposta = (typeof ESTADOS_DA_PERGUNTA_SEM_RESPOSTA)[number]
/** Tamanho máximo da pergunta gravada (`perguntas_sem_resposta.pergunta`). */
export const LIMITE_DA_PERGUNTA_SEM_RESPOSTA = 300

// -------------------------------------------------------------------------------------------
// Textos curtos que o agente escreve fora da decisão de resposta: retomada de quem não respondeu
// (motor de campanha) e aviso ao lead de que a pessoa responsável foi chamada (passagem). Os dois
// passam pelas verificações das regras fixas e têm texto de reserva sem IA.
// -------------------------------------------------------------------------------------------

/** Texto curto escrito pelo agente. */
export interface TextoDoAgente {
  texto: string
  modelo: IdDoModelo
  uso: UsoDoModelo
  /** `modelo`: escrito pela IA. `modelo_padrao`: a IA falhou nas regras e entrou o texto de reserva. */
  origem: 'modelo' | 'modelo_padrao'
  /** Problemas encontrados nas tentativas da IA (vazio quando a primeira tentativa passou). */
  problemas: string[]
}

export interface PedidoDeRetomada {
  perfil: PerfilParaOAgente
  /**
   * Vale `lead.classificacaoDeSite` (opcional; sem ela, `temSite`): com `so_rede_social` ou
   * `com_site`, a retomada nunca diz que a empresa "não tem site".
   */
  lead: LeadParaOAgente
  /** A retomada (`retomada_1` no envio). A 2ª saiu em 26/11/2026. */
  numero: 1
  /**
   * Textos já enviados ao lead (a primeira mensagem), em ordem. A retomada não pode repetir nenhum
   * deles.
   */
  mensagensAnteriores: string[]
  /** Estilo da campanha (`IdDoEstilo`), para manter o tom da abordagem. Desconhecido cai no padrão. */
  estilo?: string | null
  sinal?: AbortSignal
}

export interface PedidoDeAvisoDePassagem {
  perfil: PerfilParaOAgente
  lead: LeadParaOAgente
  /** Por que a conversa foi para a pessoa. */
  motivo: MotivoDaPassagem
  /** Histórico até aqui, para o aviso encaixar na conversa. Opcional. */
  historico?: MensagemDoHistorico[]
  sinal?: AbortSignal
}

/** Gera a retomada para quem não respondeu (`shared/agente/retomada.ts`). */
export type GerarRetomada = (modelo: ModeloDeIA, pedido: PedidoDeRetomada) => Promise<TextoDoAgente>

/** Gera o aviso ao lead de que a pessoa responsável foi chamada (`shared/agente/aviso-de-passagem.ts`). */
export type GerarAvisoDePassagem = (
  modelo: ModeloDeIA,
  pedido: PedidoDeAvisoDePassagem,
) => Promise<TextoDoAgente>

/**
 * Regras fixas da plataforma, que nenhum tom do usuário altera: não fingir ser cliente ou conhecido;
 * não negar ser automatizado. O texto das instruções é da T12.
 */
export const REGRAS_FIXAS_DO_AGENTE = [
  'nao_fingir_ser_cliente_ou_conhecido',
  'nao_negar_ser_automatizado',
] as const
