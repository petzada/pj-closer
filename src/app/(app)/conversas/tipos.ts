// O que as rotas de `/api/conversas` e `/api/funil` devolvem para as telas. Só tipos e constantes:
// este arquivo entra no pacote do navegador.
import type { EstadoDoNumero } from '@/components/base/indicador-do-numero'
import type { FichaDaEmpresa } from '@shared/aviso-de-interessado/ficha'
import type {
  AutorDaMensagem,
  EstadoDaMensagem,
  EstagioDoFunil,
  MotivoDaPassagem,
  OrigemDaConversa,
  QuemFala,
  TipoDeMensagem,
} from '@shared/contratos/funil'

/** O vendedor de uma conversa, quando a conta tem (ou já teve) mais de um (seção 16). */
export interface VendedorDaConversa {
  id: string
  nome: string
  /** Quando o vendedor foi removido: a conversa fica só para leitura. `null`: não foi. */
  removidoEm: number | null
}

/** Uma conversa como aparece na caixa de entrada e no quadro. */
export interface ItemDeConversa {
  /** De qual vendedor é a conversa. `null` (ou ausente) na conta de um vendedor só. */
  vendedor?: VendedorDaConversa | null
  id: string
  /** Nome da empresa, ou do contato, ou o telefone. */
  empresa: string
  telefone: string | null
  cidade: string | null
  origem: OrigemDaConversa
  /** `null` em conversa de quem o bot não abordou. */
  estagio: EstagioDoFunil | null
  falando: QuemFala
  /**
   * Até quando o bot está pausado porque o usuário respondeu pelo celular (24 horas). `null` sem
   * pausa com prazo. A tela compara com a hora de agora.
   */
  pausadoAte: number | null
  precisaDoUsuario: boolean
  naoLidas: number
  ultimaMensagemEm: number | null
  previa: string | null
  encerrada: boolean
  valorDaVendaCentavos: number | null
  /**
   * Ficha da empresa (tema 8): só nos cartões do quadro do funil. `null` (ou ausente): não há o que
   * mostrar. Na conversa aberta ela vem em `RespostaDaConversa.ficha`.
   */
  ficha?: FichaDaEmpresa | null
}

export type { FichaDaEmpresa }

export interface MensagemDaTela {
  id: string
  autor: AutorDaMensagem
  tipo: TipoDeMensagem
  estado: EstadoDaMensagem
  texto: string | null
  /** Transcrição do áudio, quando já existe. */
  transcricao: string | null
  horario: number
  /**
   * A empresa escreveu no número de OUTRO vendedor da conta (seção 16): o nome do vendedor por onde
   * a mensagem chegou. `null`: chegou pelo número do vendedor da conversa.
   */
  chegouPeloVendedor: string | null
}

export interface PassagemDaTela {
  motivo: MotivoDaPassagem
  resumo: string
  /** Há quanto tempo o bot passou a conversa: "5 min", "2 h", "1 dia". */
  ha: string
}

/**
 * A conversa participa do funil (caixa de entrada, quadro, fechado, perdido, devolver ao bot): o
 * bot abordou a empresa, ou o usuário pôs a conversa no fluxo.
 */
export function estaNoFunil(conversa: Pick<ItemDeConversa, 'origem' | 'estagio'>): boolean {
  return conversa.origem === 'bot' || conversa.estagio !== null
}

/** Contato que chamou o usuário (o bot não abordou) e que ele pôs no fluxo. */
export function chamouVoce(conversa: Pick<ItemDeConversa, 'origem' | 'estagio'>): boolean {
  return conversa.origem === 'externa' && conversa.estagio !== null
}

export const ABAS_DA_CAIXA = ['abordadas', 'outras'] as const
/**
 * `abordadas`: a caixa de entrada (empresas que o bot abordou e contatos postos no fluxo).
 * `outras`: quem escreveu sem ter sido abordado e ainda não foi posto no fluxo.
 */
export type AbaDaCaixa = (typeof ABAS_DA_CAIXA)[number]

/** Onde a página seguinte começa: horário e id da última conversa da página (cursor composto). */
export interface CursorDaLista {
  antesDe: number
  depoisDe: string
}

export interface RespostaDaLista {
  conversas: ItemDeConversa[]
  /** Passe em `antesDe` e `depoisDe` para pedir a página seguinte. `null`: acabou. */
  proxima: CursorDaLista | null
  /** Quantas conversas estão em "precisa de você" (com filtro de vendedor, só as dele). */
  precisaDeVoce: number
  /** Com filtro de vendedor: quantas esperam você nos outros vendedores. Sem filtro, 0. */
  precisaEmOutros?: number
}

export interface RespostaDaConversa {
  conversa: ItemDeConversa
  mensagens: MensagemDaTela[]
  passagem: PassagemDaTela | null
  /** Ficha da empresa (tipo, nota, avaliações, site e Maps). `null`: não há o que mostrar. */
  ficha: FichaDaEmpresa | null
  /**
   * O resumo que o PJ Closer escreveu ao passar a conversa (3 a 5 linhas, uma quebra de
   * linha entre elas), da passagem mais recente que tem um. `null`: nenhuma passagem com resumo.
   */
  resumoDoLead: string | null
  /** O que a empresa contou na conversa (até 8 frases curtas). Vazio quando não há. */
  fatosDoLead: string[]
  /** Anotações do usuário sobre esta empresa (vazio quando não há). O bot lê e respeita. */
  anotacoes: string
  /** Quantos caracteres as anotações aceitam. */
  limiteDasAnotacoes: number
  /**
   * A empresa escreveu por último, a conversa está com o bot e ele não respondeu porque a
   * assinatura da conta não libera o bot (venceu). A tela mostra a nota com o botão de assinar.
   */
  botCaladoPorAssinatura: boolean
  /**
   * O número do vendedor desta conversa, na conta com mais de um vendedor: é ele que envia a
   * resposta. Ausente na conta de um vendedor só (vale o número da pílula).
   */
  numeroDoVendedor?: EstadoDoNumero | null
}

/** Empresa de uma campanha que ainda espera a primeira mensagem do bot. */
export interface EmpresaNaFila {
  leadId: string
  empresa: string
  cidade: string | null
  categoria: string | null
  /** Nome da campanha em que ela está. */
  campanha: string
  /** A campanha está pausada: o bot só aborda quando ela for retomada. */
  campanhaPausada: boolean
}

export interface ColunaDoQuadro {
  estagio: EstagioDoFunil
  /** Total no estágio (pode ser maior que os cartões carregados). */
  total: number
  conversas: ItemDeConversa[]
  /** Só na coluna "Na fila": as empresas das campanhas que ainda não receberam a 1ª mensagem. */
  naFila?: EmpresaNaFila[]
}

export interface RespostaDoQuadro {
  colunas: ColunaDoQuadro[]
}

export interface ErroDaApi {
  erro: string
}

/** Por que o PJ Closer passou a conversa, na frase inteira (folha "Resumo"). */
export const MOTIVO_DA_PASSAGEM: Record<MotivoDaPassagem, string> = {
  interesse: 'A empresa demonstrou interesse',
  pergunta_fora_do_perfil: 'Perguntaram algo que o PJ Closer não sabe responder',
  imagem: 'Mandaram uma imagem',
  teto_de_mensagens: 'A conversa ficou longa sem chegar a um interesse claro',
  fora_do_criterio: 'A empresa ficou fora do critério da qualificação. Você decide se segue',
  sem_resposta_do_assistente: 'O PJ Closer não conseguiu responder',
  possivel_mensagem_automatica: 'Parece mensagem automática: confira se é uma pessoa',
  outro_canal: 'A empresa indicou outro número ou canal',
  numero_de_outro_vendedor:
    'A empresa escreveu no número de outro vendedor seu. Responda por aqui: sai pelo número do vendedor dela',
}

/** O mesmo motivo em poucas palavras, para o marco de ouro no meio da conversa. */
export const MOTIVO_CURTO_DA_PASSAGEM: Record<MotivoDaPassagem, string> = {
  interesse: 'Quer avançar',
  pergunta_fora_do_perfil: 'Fez uma pergunta nova',
  imagem: 'Mandou uma imagem',
  teto_de_mensagens: 'Conversa longa, sem decisão',
  fora_do_criterio: 'Fora do critério',
  sem_resposta_do_assistente: 'Ficou sem resposta',
  possivel_mensagem_automatica: 'Parece mensagem automática',
  outro_canal: 'Indicou outro número ou canal',
  numero_de_outro_vendedor: 'Escreveu no número de outro vendedor',
}
