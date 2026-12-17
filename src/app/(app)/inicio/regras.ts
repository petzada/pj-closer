// Regras puras da tela inicial: períodos, textos em linguagem simples e o próximo passo sugerido.
// Sem banco e sem React: a rota de API monta os dados com elas e a tela só mostra.
import {
  avisoDeFilaNoInicio,
  type AvisoDeFilaNoInicio,
  type DadosDoAvisoDeFila,
} from '@shared/aviso-de-fila'
import type { MotivoDePausa } from '@shared/contratos/campanha'
import type { MotivoDaPassagem } from '@shared/contratos/funil'
import { DIA_MS, MINUTO_MS, type Instante } from '@shared/contratos/tempo'
import type { EstadoDaConexao } from '@shared/contratos/whatsapp'
import {
  diasDeCalendarioEntre,
  horarioDeBrasilia,
  meiaNoiteDeBrasilia,
  meiaNoiteSeguinte,
} from '@shared/regras/brasilia'
import { janelaValida, proximaAberturaDaJanela, type JanelaDeEnvio } from '@shared/regras/janela'
import {
  FALE_COM_O_SUPORTE,
  LINK_DO_SUPORTE,
  PAUSA_DA_ADMINISTRACAO,
} from '@/components/base/suporte'

// ---------------------------------------------------------------------------------------------
// Períodos
// ---------------------------------------------------------------------------------------------

export const PERIODOS = ['hoje', '7d', '30d', 'tudo'] as const
export type Periodo = (typeof PERIODOS)[number]

export const PERIODO_PADRAO: Periodo = '7d'

export const NOME_DO_PERIODO: Record<Periodo, string> = {
  hoje: 'Hoje',
  '7d': '7 dias',
  '30d': '30 dias',
  tudo: 'Tudo',
}

export function lerPeriodo(valor: string | null | undefined): Periodo | null {
  if (valor === null || valor === undefined || valor === '') return PERIODO_PADRAO
  return (PERIODOS as readonly string[]).includes(valor) ? (valor as Periodo) : null
}

/**
 * Começo do período, em dias de calendário de Brasília e contando hoje ("7 dias" = hoje e os seis
 * dias anteriores). `null` = desde sempre.
 */
export function inicioDoPeriodo(periodo: Periodo, agora: Instante): Instante | null {
  const hoje = meiaNoiteDeBrasilia(agora)
  if (periodo === 'hoje') return hoje
  if (periodo === '7d') return hoje - 6 * DIA_MS
  if (periodo === '30d') return hoje - 29 * DIA_MS
  return null
}

// ---------------------------------------------------------------------------------------------
// Números
// ---------------------------------------------------------------------------------------------

/** "De cada 10 abordados, 2 responderam", sem porcentagem. */
export function descreverTaxaDeResposta(abordados: number, responderam: number): string {
  if (abordados <= 0) {
    return responderam > 0
      ? 'As respostas deste período são de empresas abordadas antes dele.'
      : 'Nenhuma empresa foi abordada neste período ainda.'
  }
  if (responderam <= 0) return 'Ninguém respondeu ainda. As respostas costumam levar alguns dias.'
  const emDez = Math.min(10, Math.round((responderam / abordados) * 10))
  if (emDez < 1) return 'De cada 10 empresas abordadas, menos de 1 respondeu.'
  if (emDez === 10) return 'Todas as empresas abordadas responderam.'
  return `De cada 10 empresas abordadas, ${emDez} ${emDez === 1 ? 'respondeu' : 'responderam'}.`
}

// ---------------------------------------------------------------------------------------------
// Esperam você
// ---------------------------------------------------------------------------------------------

/** Por que o PJ Closer passou a conversa, do jeito que o usuário fala. */
export const MOTIVO_DA_PASSAGEM_EM_TEXTO: Record<MotivoDaPassagem, string> = {
  interesse: 'Quer avançar',
  pergunta_fora_do_perfil: 'Fez uma pergunta que o PJ Closer não sabe responder',
  imagem: 'Mandou uma imagem',
  teto_de_mensagens: 'Conversa longa, sem decisão',
  fora_do_criterio: 'Fora do critério da qualificação',
  sem_resposta_do_assistente: 'Ficou sem resposta do PJ Closer',
  possivel_mensagem_automatica: 'Parece mensagem automática, confira',
  outro_canal: 'Indicou outro número ou canal',
  numero_de_outro_vendedor: 'Escreveu no número de outro vendedor',
}

// ---------------------------------------------------------------------------------------------
// Número
// ---------------------------------------------------------------------------------------------

/**
 * Como o número está, para a tela: `sem_numero` (nunca conectou ou não terminou de conectar),
 * `conectado`, `desconectado` (caiu) ou `banido`.
 */
export type SituacaoDoNumero = 'sem_numero' | 'conectado' | 'desconectado' | 'banido'

export function situacaoDoNumero(
  estado: EstadoDaConexao | null | undefined,
  /**
   * A conexão já esteve conectada alguma vez. Conexão recém-criada aparece "desconectada" no
   * provedor até o QR code ser lido: isso não é queda (mesma regra da tela Número).
   */
  jaConectou = true,
): SituacaoDoNumero {
  if (estado === 'conectada') return 'conectado'
  if (estado === 'desconectada') return jaConectou ? 'desconectado' : 'sem_numero'
  if (estado === 'banida') return 'banido'
  return 'sem_numero'
}

const DIAS_DA_SEMANA = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
] as const

/** Envio previsto para até este prazo é "nos próximos minutos" (o intervalo entre mensagens). */
const LOGO_MS = 20 * MINUTO_MS

function horaEmTexto(minutosDoDia: number): { texto: string; singular: boolean } {
  const hora = Math.floor(minutosDoDia / 60)
  const minutos = minutosDoDia % 60
  return {
    texto: minutos === 0 ? `${hora}h` : `${hora}h${String(minutos).padStart(2, '0')}`,
    singular: hora === 1,
  }
}

export interface ContextoDoProximoEnvio {
  /** Janela de envio da conta. Sem ela (ou inválida), vale só o horário gravado. */
  janela?: JanelaDeEnvio | null
  /** O limite de hoje já foi atingido: nada sai antes de amanhã. */
  limiteDeHojeAtingido?: boolean
}

/**
 * Primeiro instante em que o próximo envio pode sair, juntando o horário gravado ("não antes de"),
 * o limite do dia e a janela da conta. Domingo nunca entra (a janela não aceita domingo).
 * `abertura` diz se o instante é a abertura da janela de um dia ("a partir das 9h").
 */
function primeiroEnvioPossivel(
  em: Instante,
  agora: Instante,
  { janela, limiteDeHojeAtingido }: ContextoDoProximoEnvio,
): { instante: Instante; abertura: boolean } {
  let base = Math.max(em, agora)
  if (limiteDeHojeAtingido) base = Math.max(base, meiaNoiteSeguinte(agora))
  if (!janela || !janelaValida(janela)) return { instante: base, abertura: false }
  // Mesma margem do agendador: perto do fechamento, o envio fica para a próxima abertura.
  const instante = proximaAberturaDaJanela(janela, base, MINUTO_MS)
  const { diaDaSemana, minutosDoDia } = horarioDeBrasilia(instante)
  const abertura = janela.dias.includes(diaDaSemana) && minutosDoDia === janela.inicioMinutos
  return { instante, abertura }
}

/**
 * Quando sai o próximo envio, em linguagem aproximada: "nos próximos minutos", "hoje a partir das
 * 9h" (antes de a janela abrir), "hoje, por volta das 14h", "amanhã a partir das 9h", "segunda-feira
 * a partir das 9h". O horário gravado é "não antes de", e com a janela da conta o texto nunca diz
 * "nos próximos minutos" com a janela fechada (de madrugada, depois do fim ou no domingo).
 */
export function descreverProximoEnvio(
  em: Instante | null,
  agora: Instante,
  contexto: ContextoDoProximoEnvio = {},
): string | null {
  if (em === null) return null
  const { instante, abertura } = primeiroEnvioPossivel(em, agora, contexto)
  if (instante <= agora + LOGO_MS) return 'nos próximos minutos'
  const { minutosDoDia, diaDaSemana } = horarioDeBrasilia(instante)
  const dias = diasDeCalendarioEntre(agora, instante)
  if (abertura) {
    const hora = horaEmTexto(minutosDoDia)
    const aPartir = `a partir ${hora.singular ? 'da' : 'das'} ${hora.texto}`
    if (dias === 0) return `hoje ${aPartir}`
    if (dias === 1) return `amanhã ${aPartir}`
    if (dias < 7) return `${DIAS_DA_SEMANA[diaDaSemana]} ${aPartir}`
    return `em ${dias} dias`
  }
  if (dias === 0) {
    // Hoje o horário é aproximado: arredonda para a meia hora mais próxima.
    const arredondado = Math.min(Math.round(minutosDoDia / 30) * 30, 23 * 60 + 30)
    const hora = horaEmTexto(arredondado)
    return `hoje, por volta ${hora.singular ? 'da' : 'das'} ${hora.texto}`
  }
  const hora = horaEmTexto(minutosDoDia)
  const as = hora.singular ? 'à' : 'às'
  if (dias === 1) return `amanhã ${as} ${hora.texto}`
  if (dias < 7) return `${DIAS_DA_SEMANA[diaDaSemana]} ${as} ${hora.texto}`
  return `em ${dias} dias`
}

export interface Acao {
  href: string
  rotulo: string
}

export interface ExplicacaoDaPausa {
  motivo: MotivoDePausa
  titulo: string
  /** Por que parou. */
  explicacao: string
  /** O que o usuário faz agora. */
  oQueFazer: string
  acao: Acao
}

/** A pausa por recusas ou por silêncio vem do monitor de saúde do número. */
export function pausaPorSaude(motivo: MotivoDePausa | null | undefined): boolean {
  return motivo === 'recusas' || motivo === 'silencio'
}

export function explicarPausa(motivo: MotivoDePausa | null | undefined): ExplicacaoDaPausa {
  switch (motivo) {
    case 'recusas':
      return {
        motivo,
        titulo: 'Envios pausados para proteger o seu número',
        explicacao:
          'Várias empresas seguidas pediram para não receber mensagens. Continuar assim pode fazer o WhatsApp bloquear o seu número.',
        oQueFazer:
          'Os envios voltam sozinhos 24 horas depois da pausa, mais devagar, e sobem aos poucos. Enquanto isso, reveja o jeito de abordar nas suas campanhas.',
        acao: { href: '/numero', rotulo: 'Ver o que fazer' },
      }
    case 'silencio':
      return {
        motivo,
        titulo: 'Envios pausados para proteger o seu número',
        explicacao:
          'Ninguém respondeu às últimas abordagens. Muitas mensagens sem resposta podem fazer o WhatsApp bloquear o seu número.',
        oQueFazer:
          'Os envios voltam sozinhos 24 horas depois da pausa, mais devagar, e sobem aos poucos. Enquanto isso, reveja o jeito de abordar e o tipo de empresa das suas campanhas.',
        acao: { href: '/numero', rotulo: 'Ver o que fazer' },
      }
    case 'conexao_caiu':
      return {
        motivo,
        titulo: 'Envios pausados: o número caiu',
        explicacao: 'O WhatsApp do seu número se desconectou do PJ Closer.',
        oQueFazer: 'Conecte o número de novo. Os envios voltam sozinhos em seguida.',
        acao: { href: '/numero', rotulo: 'Conectar de novo' },
      }
    case 'assinatura':
      return {
        motivo,
        titulo: 'Envios pausados: confira a sua assinatura',
        explicacao: 'A sua assinatura precisa de atenção, e por isso o PJ Closer parou de abordar.',
        oQueFazer:
          'Regularize a assinatura na tela Conta. Os envios voltam sozinhos quando estiver tudo certo.',
        acao: { href: '/conta', rotulo: 'Abrir a minha conta' },
      }
    case 'restricao_do_whatsapp':
      return {
        motivo,
        titulo:
          'Envios pausados: o WhatsApp não está deixando este número começar conversas novas agora',
        explicacao:
          'O número continua conectado, mas o WhatsApp recusou a mensagem para uma empresa nova. Isso costuma acontecer com chip novo. Nenhuma empresa foi gasta: elas continuam esperando a abordagem.',
        oQueFazer:
          'O PJ Closer tenta de novo sozinho em algumas horas, com uma mensagem só. Enquanto isso, use o WhatsApp desse número normalmente: converse com seus contatos e coloque foto e nome no perfil. Isso costuma ajudar.',
        acao: { href: '/numero', rotulo: 'Ver o que fazer' },
      }
    case 'vendedor_fora_de_vigor':
      return {
        motivo,
        titulo: 'Envios pausados: a cobrança deste vendedor não está em dia',
        explicacao:
          'A cobrança deste vendedor venceu ou foi cancelada. A assinatura e os outros vendedores seguem normalmente.',
        oQueFazer:
          'Confira a cobrança do vendedor na tela Conta. Os envios voltam sozinhos quando ela estiver em dia.',
        acao: { href: '/conta', rotulo: 'Abrir a minha conta' },
      }
    case 'administracao':
      return {
        motivo,
        titulo: 'Envios pausados pela equipe do PJ Closer',
        explicacao: 'A equipe do PJ Closer pausou os envios desta conta, e só ela pode retomar.',
        oQueFazer: FALE_COM_O_SUPORTE,
        acao: { href: LINK_DO_SUPORTE, rotulo: PAUSA_DA_ADMINISTRACAO.rotuloDoLink },
      }
    default:
      return {
        motivo: 'usuario',
        titulo: 'Você pausou os envios',
        explicacao:
          'O PJ Closer não aborda empresas novas enquanto estiver pausado. Ele continua respondendo quem já está conversando.',
        oQueFazer: 'Quando quiser voltar, retome os envios na tela Número.',
        acao: { href: '/numero', rotulo: 'Retomar os envios' },
      }
  }
}

// ---------------------------------------------------------------------------------------------
// Próximo passo sugerido
// ---------------------------------------------------------------------------------------------

export interface SituacaoDaConta {
  numero: SituacaoDoNumero
  /** Envios da conta pausados, e por quê. `null` = não está pausado. */
  pausa: MotivoDePausa | null
  /** Campanhas que podem enviar (estado `ativa`). */
  campanhasAtivas: number
  /** Campanhas que o usuário pausou. */
  campanhasPausadas: number
  /** Empresas esperando a abordagem nas campanhas ativas. */
  naFilaDasAtivas: number
  /** Empresas esperando a abordagem nas campanhas pausadas. */
  naFilaDasPausadas: number
  /**
   * Fila com menos de 1 dia de envio e o automático sem resolver (#675): o motivo, a fila e a
   * campanha principal. Ausente ou `null`: a fila está bem (ou o automático está cuidando).
   */
  filaAcabando?: { dados: DadosDoAvisoDeFila; campanhaId: string | null } | null
}

export type TipoDeProximoPasso =
  | 'conectar'
  | 'reconectar'
  | 'rever_abordagem'
  | 'regularizar_assinatura'
  | 'aquecer_numero'
  | 'falar_com_o_suporte'
  | 'retomar_envios'
  | 'retomar_campanha'
  | 'buscar'
  | 'fila_acabando'
  | 'nada_a_fazer'

export interface ProximoPasso {
  tipo: TipoDeProximoPasso
  titulo: string
  descricao: string
  /** `null`: não há nada a fazer agora. */
  acao: Acao | null
  /** Só na fila acabando: a linha de cima ("Fila acabando") e a pose da assistente. */
  chapeu?: string
  pose?: AvisoDeFilaNoInicio['pose']
}

/**
 * Uma sugestão só, a mais urgente. Ordem: sem número, não há envio possível; depois o que está
 * parando os envios; depois falta de empresas na fila; por fim, tudo andando.
 */
export function sugerirProximoPasso(situacao: SituacaoDaConta): ProximoPasso {
  if (situacao.numero === 'sem_numero') {
    return {
      tipo: 'conectar',
      titulo: 'Conecte o seu número de WhatsApp',
      descricao: 'É por ele que o PJ Closer aborda as empresas e conversa por você.',
      acao: { href: '/numero', rotulo: 'Conectar o número' },
    }
  }
  if (situacao.numero === 'banido') {
    return {
      tipo: 'reconectar',
      titulo: 'Conecte um número novo',
      descricao:
        'O WhatsApp bloqueou o número que estava conectado. Suas empresas e conversas continuam guardadas.',
      acao: { href: '/numero', rotulo: 'Conectar outro número' },
    }
  }
  if (situacao.numero === 'desconectado' || situacao.pausa === 'conexao_caiu') {
    return {
      tipo: 'reconectar',
      titulo: 'Conecte o seu número de novo',
      descricao: 'O número caiu, e o PJ Closer não consegue enviar nem responder enquanto isso.',
      acao: { href: '/numero', rotulo: 'Conectar de novo' },
    }
  }
  if (pausaPorSaude(situacao.pausa)) {
    return {
      tipo: 'rever_abordagem',
      titulo: 'Reveja a sua abordagem',
      descricao:
        situacao.pausa === 'recusas'
          ? 'Muitas empresas recusaram as mensagens. Ajuste o jeito de abordar antes de os envios voltarem sozinhos, 24 horas depois da pausa.'
          : 'As últimas abordagens ficaram sem resposta. Ajuste o jeito de abordar ou o tipo de empresa antes de os envios voltarem sozinhos, 24 horas depois da pausa.',
      acao: { href: '/campanhas', rotulo: 'Rever as campanhas' },
    }
  }
  if (situacao.pausa === 'restricao_do_whatsapp') {
    return {
      tipo: 'aquecer_numero',
      titulo: 'Use o WhatsApp desse número normalmente',
      descricao:
        'O WhatsApp não está deixando este número começar conversas novas agora, o que costuma acontecer com chip novo. O PJ Closer tenta de novo sozinho em algumas horas. Conversar com seus contatos e ter foto e nome no perfil costuma ajudar.',
      acao: { href: '/numero', rotulo: 'Ver o que fazer' },
    }
  }
  if (situacao.pausa === 'administracao') {
    return {
      tipo: 'falar_com_o_suporte',
      titulo: 'Fale com o suporte',
      descricao: `Envios pausados pela equipe do PJ Closer. ${FALE_COM_O_SUPORTE}`,
      acao: { href: LINK_DO_SUPORTE, rotulo: PAUSA_DA_ADMINISTRACAO.rotuloDoLink },
    }
  }
  if (situacao.pausa === 'vendedor_fora_de_vigor') {
    return {
      tipo: 'regularizar_assinatura',
      titulo: 'Confira a cobrança deste vendedor',
      descricao: 'Os envios dele voltam sozinhos assim que a cobrança estiver em dia.',
      acao: { href: '/conta', rotulo: 'Abrir a minha conta' },
    }
  }
  if (situacao.pausa === 'assinatura') {
    return {
      tipo: 'regularizar_assinatura',
      titulo: 'Confira a sua assinatura',
      descricao: 'Os envios voltam sozinhos assim que a assinatura estiver em dia.',
      acao: { href: '/conta', rotulo: 'Abrir a minha conta' },
    }
  }
  if (situacao.pausa === 'usuario') {
    return {
      tipo: 'retomar_envios',
      titulo: 'Retome os envios quando quiser',
      descricao: 'Você pausou os envios. Enquanto isso o PJ Closer não aborda empresas novas.',
      acao: { href: '/numero', rotulo: 'Retomar os envios' },
    }
  }
  if (situacao.filaAcabando) {
    const aviso = avisoDeFilaNoInicio(situacao.filaAcabando.dados, situacao.filaAcabando.campanhaId)
    return {
      tipo: 'fila_acabando',
      chapeu: 'Fila acabando',
      titulo: aviso.titulo,
      descricao: aviso.descricao,
      acao: { href: aviso.acao.caminho, rotulo: aviso.acao.texto },
      pose: aviso.pose,
    }
  }
  if (situacao.campanhasAtivas > 0 && situacao.naFilaDasAtivas > 0) {
    return {
      tipo: 'nada_a_fazer',
      titulo: 'Nada a fazer agora',
      descricao:
        'Suas campanhas estão rodando. O PJ Closer aborda as empresas aos poucos e avisa quando alguém quiser falar com você.',
      acao: null,
    }
  }
  if (situacao.campanhasPausadas > 0 && situacao.naFilaDasPausadas > 0) {
    return {
      tipo: 'retomar_campanha',
      titulo: 'Retome uma campanha',
      descricao: 'Há empresas esperando a abordagem em campanhas que você pausou.',
      acao: { href: '/campanhas', rotulo: 'Ver as campanhas' },
    }
  }
  return {
    tipo: 'buscar',
    titulo: 'Busque empresas para o PJ Closer abordar',
    descricao:
      situacao.campanhasAtivas + situacao.campanhasPausadas > 0
        ? 'Não há mais empresas para abordar. Busque mais para o PJ Closer continuar.'
        : 'Você ainda não tem campanhas. Busque empresas e escolha quais o PJ Closer deve abordar.',
    acao: { href: '/buscar', rotulo: 'Buscar empresas' },
  }
}
