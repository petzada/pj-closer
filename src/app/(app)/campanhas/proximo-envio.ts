// O que a tela diz sobre a próxima mensagem de uma campanha (decisões das melhorias do feedback,
// tema 6, item 3): a hora estimada ("por volta das", nunca minuto prometido) ou o motivo da espera
// em linguagem simples, com a saída quando há o que fazer. Funções puras, para a tela e os testes.
import type { MotivoDaEspera, MotivoDePausa, ProximoEnvio } from '@shared/contratos/campanha'

/** O que a pessoa pode fazer para a mensagem sair. `null`: é só esperar. */
export type SaidaDaEspera = 'retomar' | 'por_em_foco' | 'numero' | 'assinatura' | 'suporte'

export interface EsperaNaTela {
  /** A frase principal: a hora da próxima mensagem ou, sem hora, o motivo. */
  linha: string
  /** Por que não sai agora (quando a linha é a hora) ou o que fazer (quando a linha é o motivo). */
  detalhe: string | null
  saida: SaidaDaEspera | null
  /** Há hora estimada: a linha é uma previsão, não um problema. */
  temHora: boolean
}

const BRASILIA = 'America/Sao_Paulo'
const DIA = 24 * 60 * 60 * 1000
/** Hora estimada que já passou há pouco: o motor dispara de minuto em minuto. */
const EM_INSTANTES = 'Próxima mensagem deste número em instantes'

const DIAS_DA_SEMANA = [
  'no domingo',
  'na segunda',
  'na terça',
  'na quarta',
  'na quinta',
  'na sexta',
  'no sábado',
]

/** Ano, mês, dia, dia da semana, hora e minuto no horário de Brasília. */
function emBrasilia(instante: number) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: BRASILIA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instante)
  const parte = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value ?? 0)
  const [ano, mes, dia] = [parte('year'), parte('month'), parte('day')]
  // O dia do calendário de Brasília como se fosse UTC: serve para contar dias e saber o da semana.
  const diaCorrido = Date.UTC(ano, mes - 1, dia)
  return { mes, dia, hora: parte('hour'), minuto: parte('minute'), diaCorrido }
}

const dois = (numero: number) => String(numero).padStart(2, '0')

/**
 * "por volta das 14:32" (hoje), "amanhã, por volta das 09:00", "na sexta, por volta das 09:00" ou
 * "em 22/12, por volta das 09:00" (a uma semana ou mais). Sempre no horário de Brasília.
 */
export function quandoSai(estimadoEm: number, agora: number): string {
  const alvo = emBrasilia(estimadoEm)
  const hoje = emBrasilia(agora)
  const dias = Math.round((alvo.diaCorrido - hoje.diaCorrido) / DIA)
  const hora = `por volta ${alvo.hora === 1 ? 'da' : 'das'} ${dois(alvo.hora)}:${dois(alvo.minuto)}`
  if (dias <= 0) return hora
  if (dias === 1) return `amanhã, ${hora}`
  if (dias < 7) return `${DIAS_DA_SEMANA[new Date(alvo.diaCorrido).getUTCDay()]}, ${hora}`
  return `em ${dois(alvo.dia)}/${dois(alvo.mes)}, ${hora}`
}

/** Por que a mensagem só sai na hora estimada. */
const POR_QUE_SO_DEPOIS: Partial<Record<MotivoDaEspera, string>> = {
  fora_do_horario: 'Agora está fora do seu horário de envio.',
  limite_do_dia: 'O limite de mensagens de hoje já foi atingido. É ele que protege o seu número.',
  aquecimento:
    'Seu número acabou de conectar. O PJ Closer espera um pouco antes de começar, para protegê-lo.',
}

/** Os mesmos motivos quando o servidor não mandou a hora. */
const SEM_HORA: Partial<Record<MotivoDaEspera, string>> = {
  fora_do_horario: 'Fora do seu horário de envio',
  limite_do_dia: 'O limite de mensagens de hoje já foi atingido',
  aquecimento: 'Seu número acabou de conectar',
}

type SemPrevisao = Pick<EsperaNaTela, 'linha' | 'detalhe' | 'saida'>

const NUMERO_DESCONECTADO: SemPrevisao = {
  linha: 'Seu número está desconectado',
  detalhe: 'Conecte o número de novo para as mensagens voltarem a sair.',
  saida: 'numero',
}

const ENVIOS_PAUSADOS: Record<MotivoDePausa, SemPrevisao> = {
  usuario: {
    linha: 'Os envios estão pausados',
    detalhe: 'Você pausou os envios deste número. Retome na tela Número.',
    saida: 'numero',
  },
  recusas: {
    linha: 'Os envios pararam para proteger o seu número',
    detalhe: 'Muitas empresas recusaram as mensagens. Veja o que fazer na tela Número.',
    saida: 'numero',
  },
  silencio: {
    linha: 'Os envios pararam para proteger o seu número',
    detalhe: 'Poucas empresas estão respondendo. Veja o que fazer na tela Número.',
    saida: 'numero',
  },
  conexao_caiu: NUMERO_DESCONECTADO,
  assinatura: {
    linha: 'Os envios pararam porque a assinatura venceu',
    detalhe: 'Eles voltam assim que o pagamento passar.',
    saida: 'assinatura',
  },
  restricao_do_whatsapp: {
    linha: 'O WhatsApp segurou as conversas novas deste número',
    detalhe:
      'Costuma voltar sozinho em algumas horas. O PJ Closer testa e retoma, sem você fazer nada.',
    saida: null,
  },
  administracao: {
    linha: 'A equipe do PJ Closer pausou os envios desta conta',
    detalhe: 'Fale com o Suporte para saber o motivo e voltar a enviar.',
    saida: 'suporte',
  },
  vendedor_fora_de_vigor: {
    linha: 'O pagamento deste vendedor não passou',
    detalhe: 'Os envios voltam sozinhos com o pagamento.',
    saida: null,
  },
}

function semPrevisao(
  motivo: MotivoDaEspera,
  motivoDaPausa: MotivoDePausa | null | undefined,
): SemPrevisao {
  switch (motivo) {
    case 'campanha_pausada':
      return {
        linha: 'Campanha pausada',
        detalhe: 'Nada é enviado até você retomar.',
        saida: 'retomar',
      }
    case 'sem_fila':
      return { linha: 'Não há empresas na fila desta campanha', detalhe: null, saida: null }
    case 'fora_de_foco':
      return {
        linha: 'Esperando vaga',
        detalhe:
          'As mensagens começam quando ela entrar em foco. Ela entra sozinha quando uma vaga abrir, ou você pode pôr em foco em Campanhas.',
        saida: 'por_em_foco',
      }
    case 'sem_numero':
      return {
        linha: 'Você ainda não conectou um número',
        detalhe: 'Conecte o seu WhatsApp para as mensagens começarem a sair.',
        saida: 'numero',
      }
    case 'desconectado':
      return NUMERO_DESCONECTADO
    case 'envios_pausados':
      return (
        (motivoDaPausa ? ENVIOS_PAUSADOS[motivoDaPausa] : undefined) ?? {
          linha: 'Os envios estão pausados',
          detalhe: 'Veja o motivo na tela Número.',
          saida: 'numero',
        }
      )
    default:
      return { linha: SEM_HORA[motivo] ?? 'Sem previsão por enquanto', detalhe: null, saida: null }
  }
}

/**
 * O texto do próximo envio. A hora é a da próxima mensagem do número (do vendedor), não da campanha:
 * duas campanhas em foco no mesmo número mostram a mesma hora, e a frase diz "deste número" para
 * não parecer que cada uma recebe aquele envio. Com hora estimada, a linha é a hora e o detalhe diz por que só então
 * (fora do horário, limite do dia, aquecimento). Sem hora, a linha é o motivo e o detalhe a saída.
 * `null`: o servidor não tem o que dizer (sem hora e sem motivo).
 */
export function textoDoProximoEnvio(
  proximoEnvio: ProximoEnvio | null | undefined,
  agora: number,
): EsperaNaTela | null {
  if (!proximoEnvio) return null
  const { estimadoEm, motivo, motivoDaPausa } = proximoEnvio
  if (estimadoEm !== null) {
    return {
      linha:
        estimadoEm <= agora
          ? EM_INSTANTES
          : `Próxima mensagem deste número ${quandoSai(estimadoEm, agora)}`,
      detalhe: (motivo && POR_QUE_SO_DEPOIS[motivo]) ?? null,
      saida: null,
      temHora: true,
    }
  }
  if (motivo === null) return null
  return { ...semPrevisao(motivo, motivoDaPausa), temHora: false }
}

/** Para onde a saída leva e o que o botão diz. "Retomar" e "Pôr em foco" são botões da tela. */
export const DESTINO_DA_SAIDA: Partial<Record<SaidaDaEspera, { href: string; rotulo: string }>> = {
  numero: { href: '/numero', rotulo: 'Ver o número' },
  assinatura: { href: '/conta', rotulo: 'Ver a assinatura' },
  suporte: { href: '/ajuda', rotulo: 'Falar com o Suporte' },
}

/**
 * O que a confirmação diz logo depois de criar a campanha: a previsão da primeira mensagem (ou o
 * motivo da espera, com a saída em palavras) ou, criada pausada, onde ela começa. `null` quando a
 * previsão não chegou: a confirmação fica só com o resumo do envio.
 */
export function comecoDaCampanha(
  inicio: 'agora' | 'pausada',
  proximoEnvio: ProximoEnvio | null,
  agora: number,
): string | null {
  if (inicio === 'pausada') {
    return 'Ela está pausada: começa quando você tocar em "Retomar", em Campanhas.'
  }
  const espera = textoDoProximoEnvio(proximoEnvio, agora)
  if (!espera) return null
  return [`${espera.linha}.`, espera.detalhe].filter(Boolean).join(' ')
}
