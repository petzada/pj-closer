// O que as telas mostram da assinatura, em linguagem simples. Funções puras: recebem o resumo da
// T15 (`repositorioDeAssinaturas(...).resumo`) e o relógio, e devolvem textos e datas prontos. As
// regras (prazos, preço, permissões) continuam em `shared/assinatura`; aqui só se traduz.
import {
  LEITURA_DEPOIS_DO_VENCIMENTO_MS,
  PRECO_CENTAVOS,
  toleraAtrasoDoPix,
} from '@shared/assinatura'
import { valorDaParcela, type ParcelasDoAnual } from '@shared/assinatura/anual'
import {
  planoEm,
  precoNaData,
  type DecisaoDaSubida,
  type MotivoParaNaoSubir,
  type PlanoGravado,
} from '@shared/assinatura/planos'
import type {
  CicloDaAssinatura,
  EstadoDoPagamento,
  PlanoDaAssinatura,
  TipoDePagamento,
} from '@shared/contratos/assinatura'
import { DIA_MS, type Instante } from '@shared/contratos/tempo'
import type { Pagamento, ResumoDaAssinatura } from '@shared/db/repos/assinaturas/assinaturas'
import type { DescontoDePermanenciaNaTela } from './permanencia'

/** Para onde vai o pedido de reembolso e qualquer dúvida de cobrança. */
export const EMAIL_DE_SUPORTE = 'suporte@pjcloser.com'

export type SituacaoNaTela = ResumoDaAssinatura['situacao']
export type MeioNaTela = 'cartao' | 'pix_automatico'
export type Tom = 'sucesso' | 'atencao' | 'perigo' | 'neutro' | 'ouro'

const FUSO = 'America/Sao_Paulo'
const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: FUSO,
})
const DIA_SEM_ANO = new Intl.DateTimeFormat('pt-BR', {
  day: 'numeric',
  month: 'long',
  timeZone: FUSO,
})
const DIA_E_HORA = new Intl.DateTimeFormat('pt-BR', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: FUSO,
})

const DATA_CURTA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: FUSO,
})

/** "07/12/2027", para as linhas de resumo do plano anual (vale até, renova em). */
export function formatarData(instante: Instante): string {
  return DATA_CURTA.format(instante)
}

/** "11 de dezembro de 2026", no horário de Brasília (igual no servidor e no navegador). */
export function formatarDia(instante: Instante): string {
  return DIA_E_MES.format(instante)
}

/** "11 de dezembro", para frases curtas em que o ano não faz falta. */
export function formatarDiaCurto(instante: Instante): string {
  return DIA_SEM_ANO.format(instante)
}

/** "11 de dezembro às 15:00", no horário de Brasília. */
export function formatarDiaEHora(instante: Instante): string {
  return DIA_E_HORA.format(instante).replace(', ', ' às ')
}

/** "R$ 342,00": o valor sempre com os centavos, para as linhas das parcelas ficarem alinhadas. */
export function reaisComCentavos(centavos: number): string {
  const total = Math.round(centavos)
  const reais = String(Math.floor(total / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `R$ ${reais},${String(total % 100).padStart(2, '0')}`
}

/** "3x de R$ 117,09": as parcelas de um total do anual (escolha, botão, resumo e Conta). */
export function textoDasParcelas(parcelas: ParcelasDoAnual, totalCentavos: number): string {
  return `${parcelas}x de ${reaisComCentavos(valorDaParcela(totalCentavos, parcelas))}`
}

export const NOME_DO_MEIO: Record<MeioNaTela, string> = {
  cartao: 'Cartão de crédito',
  pix_automatico: 'Pix Automático',
}

export interface AssinaturaNaTela {
  situacao: SituacaoNaTela
  /** Selo curto: "Ativa", "Vencida". */
  rotulo: string
  tom: Tom
  /** O que está acontecendo e o que fazer, em uma ou duas frases. */
  explicacao: string
  /** No anual, o preço do ano. */
  precoCentavos: number | null
  /** Ciclo da assinatura (seção 17). Sem assinatura, `mensal`. */
  ciclo: CicloDaAssinatura
  /**
   * Em quantas vezes saiu o último pagamento pago (1 a 3 na adesão do anual; 1 no resto). Quem lê o
   * histórico preenche com `comParcelasDoUltimoPagamento`; sem ele, 1.
   */
  parcelasDoUltimoPagamento: number
  meio: MeioNaTela | null
  /** O usuário já cancelou e está usando o que resta do período pago. */
  cancelada: boolean
  /** Dia da próxima cobrança (assinatura em dia e não cancelada). */
  proximoVencimentoEm: Instante | null
  /** Cancelada: até quando tudo continua funcionando. */
  acessoAte: Instante | null
  novaTentativaEm: Instante | null
  /** Vencida: até quando dá para ler e responder, e quantos dias faltam (arredondado para cima). */
  leituraAte: Instante | null
  diasDeLeitura: number | null
  /** Dia em que o número será desconectado, se a assinatura está a caminho disso. */
  desconexaoEm: Instante | null
  /** Reserva aberta: até quando a vaga fica guardada. */
  reservaAte: Instante | null
  /** Prazo da garantia de 7 dias, só enquanto ainda vale. */
  garantiaAte: Instante | null
  podeCancelar: boolean
  /** Faz sentido oferecer "assinar" (ou "voltar a assinar"). */
  podeAssinar: boolean
  /** Fim do trial dado pelo fundador, enquanto ele vale. `null` sem trial em curso. */
  trialAte?: Instante | null
  /** Desconto da oferta de permanência em curso (aceita ao tentar cancelar). */
  desconto?: DescontoDePermanenciaNaTela | null
  /**
   * Planos Essencial e Completo (seção 20). Vem com a chave `configuracoes.planos` ligada e, com
   * ela desligada, só para quem tem o Completo gravado (o plano gravado vale sempre; aí sem
   * subida). No Essencial com a chave desligada, a resposta é a de antes da seção 20.
   */
  planos?: PlanosNaTela
}

/** O plano da conta para a tela (seção 20). */
export interface PlanosNaTela {
  /** O plano que vale agora (com a descida já vencida, Essencial). Sem assinatura, Essencial. */
  plano: PlanoDaAssinatura
  /** Descida para o Essencial marcada e ainda por vir: o dia em que o Completo acaba. */
  descidaEm: Instante | null
  /** Pode subir para o Completo agora. */
  podeSubir: boolean
  /** Sem poder subir, o porquê (`podeSubirParaOCompleto`); `null` quando pode. */
  motivoParaNaoSubir: MotivoParaNaoSubir | null
  /**
   * No Completo: o preço de cada cobrança depois de descer (`precoNaData` na data da descida: o
   * travado de antes do Completo, ou a tabela do Essencial, com o teto). Ausente fora do Completo.
   */
  precoDepoisDeDescerCentavos?: number
}

/** Assinatura gravada, com o que a tela dos planos lê (seção 20). */
export type AssinaturaDosPlanos = PlanoGravado & {
  precoCentavos: number
  ciclo?: CicloDaAssinatura
  periodoAte: Instante | null
}

/**
 * Monta o plano da tela a partir da assinatura gravada e da decisão da subida. `vendaAberta` é a
 * chave `planos`: desligada, ninguém sobe (o Completo gravado continua valendo).
 */
export function planosNaTela(
  a: AssinaturaDosPlanos | null,
  decisao: DecisaoDaSubida,
  agora: Instante,
  vendaAberta = true,
): PlanosNaTela {
  const plano = a ? planoEm(a, agora) : 'inicial'
  const descidaEm =
    a && plano === 'crescimento' && a.descidaDoPlanoEm != null && a.descidaDoPlanoEm > agora
      ? a.descidaDoPlanoEm
      : null
  const podeSubir = vendaAberta && decisao.pode
  const tela: PlanosNaTela = {
    plano,
    descidaEm,
    podeSubir,
    motivoParaNaoSubir: podeSubir ? null : decisao.pode ? 'ja_completo' : decisao.motivo,
  }
  if (a && plano === 'crescimento') {
    // A descida vale no fim do período pago (`marcarDescida`), ou na data já marcada.
    const quando = descidaEm ?? a.periodoAte
    tela.precoDepoisDeDescerCentavos = precoNaData(
      { ...a, descidaDoPlanoEm: quando ?? agora },
      quando ?? agora,
    )
  }
  return tela
}

const VAZIA = {
  precoCentavos: null,
  ciclo: 'mensal',
  parcelasDoUltimoPagamento: 1,
  meio: null,
  cancelada: false,
  proximoVencimentoEm: null,
  acessoAte: null,
  novaTentativaEm: null,
  leituraAte: null,
  diasDeLeitura: null,
  desconexaoEm: null,
  reservaAte: null,
  garantiaAte: null,
  podeCancelar: false,
  podeAssinar: false,
} satisfies Partial<AssinaturaNaTela>

function dias(quantos: number): string {
  return quantos === 1 ? '1 dia' : `${quantos} dias`
}

/**
 * Traduz o resumo da T15 para a tela, com o trial em curso (se houver). `parcelasDoUltimoPagamento`
 * vem do histórico (o resumo não traz pagamentos); sem ele, 1.
 */
export function assinaturaNaTela(
  resumo: ResumoDaAssinatura,
  agora: Instante,
  parcelasDoUltimoPagamento = 1,
): AssinaturaNaTela {
  const tela = assinaturaSemTrial(resumo, agora)
  return {
    ...tela,
    parcelasDoUltimoPagamento,
    trialAte: resumo.trial?.vigente ? resumo.trial.ate : null,
  }
}

/** O último pagamento pago do histórico (que vem do mais recente ao mais antigo). */
export function ultimoPagamentoPago(historico: PagamentoNaTela[]): PagamentoNaTela | null {
  // A diferença da subida (seção 20) e o débito em dobro (seção 21) não são a mensalidade: não
  // dizem as parcelas do anual.
  return (
    historico.find((p) => p.estado === 'pago' && (p.tipo ?? 'mensalidade') === 'mensalidade') ??
    null
  )
}

/** A mesma tela, com as parcelas do último pagamento pago do histórico. */
export function comParcelasDoUltimoPagamento(
  tela: AssinaturaNaTela,
  historico: PagamentoNaTela[],
): AssinaturaNaTela {
  return { ...tela, parcelasDoUltimoPagamento: ultimoPagamentoPago(historico)?.parcelas ?? 1 }
}

function assinaturaSemTrial(resumo: ResumoDaAssinatura, agora: Instante): AssinaturaNaTela {
  const a = resumo.assinatura
  if (resumo.situacao === 'isenta') {
    return {
      ...VAZIA,
      situacao: 'isenta',
      rotulo: 'Conta isenta',
      tom: 'ouro',
      explicacao: 'Esta conta usa o PJ Closer sem cobrança. Não há pagamento nem vencimento.',
    }
  }
  if (resumo.situacao === 'sem_assinatura' || !a) {
    return {
      ...VAZIA,
      situacao: 'sem_assinatura',
      rotulo: 'Sem assinatura',
      tom: 'neutro',
      explicacao:
        'Você ainda não assina o PJ Closer. Sem assinatura, o PJ Closer não envia mensagens.',
      podeAssinar: true,
    }
  }

  const meio: MeioNaTela | null = a.meio === 'isenta' ? null : a.meio
  const desconexaoEm = resumo.removerConexaoEm
  const base = {
    ...VAZIA,
    precoCentavos: a.precoCentavos,
    ciclo: a.ciclo ?? 'mensal',
    meio,
    garantiaAte: resumo.garantia?.vigente ? resumo.garantia.prazoAte : null,
    desconexaoEm,
  }

  switch (resumo.situacao) {
    case 'aguardando_pagamento':
      return {
        ...base,
        situacao: 'aguardando_pagamento',
        rotulo: 'Aguardando pagamento',
        tom: 'atencao',
        explicacao: a.novaTentativaEm
          ? `Sua vaga está guardada até ${formatarDiaEHora(a.novaTentativaEm)}. Conclua o pagamento para começar.`
          : 'Sua vaga está guardada. Conclua o pagamento para começar.',
        reservaAte: a.novaTentativaEm,
        podeAssinar: true,
      }
    case 'ativa': {
      if (a.canceladaEm !== null) {
        return {
          ...base,
          situacao: 'ativa',
          rotulo: 'Cancelada',
          tom: 'atencao',
          cancelada: true,
          acessoAte: a.periodoAte,
          explicacao: !a.periodoAte
            ? 'Você cancelou. Não haverá novas cobranças.'
            : a.ciclo === 'anual'
              ? `Renovação desligada. Seu PJ Closer funciona até ${formatarData(a.periodoAte)}. Depois disso, nada é cobrado.`
              : `Você cancelou. Tudo continua funcionando até ${formatarDia(a.periodoAte)}. Depois disso os envios param e você tem 3 dias para ler e responder as conversas.`,
        }
      }
      return {
        ...base,
        situacao: 'ativa',
        rotulo: 'Ativa',
        tom: 'sucesso',
        explicacao: 'Sua assinatura está em dia e o PJ Closer está funcionando normalmente.',
        proximoVencimentoEm: a.periodoAte,
        podeCancelar: true,
      }
    }
    case 'em_tentativa': {
      if (meio === 'pix_automatico' && toleraAtrasoDoPix(a)) {
        // Quem tenta de novo é a Woovi, por até 7 dias: não houve recusa definitiva ainda, e a
        // cobrança do dia pode simplesmente não ter saído (decisão do fundador, 26/11/2026).
        const ate = a.novaTentativaEm ? ` até ${formatarDia(a.novaTentativaEm)}` : ''
        return {
          ...base,
          situacao: 'em_tentativa',
          rotulo: 'Aguardando o Pix Automático',
          tom: 'atencao',
          explicacao: `A mensalidade deste mês ainda não foi confirmada pelo Pix Automático. O banco pode fazer a cobrança${ate}, e até lá tudo continua funcionando. Confira no aplicativo do seu banco se há saldo e se a autorização do Pix Automático continua ativa.`,
          novaTentativaEm: a.novaTentativaEm,
          podeCancelar: true,
        }
      }
      const quando = a.novaTentativaEm ? ` em ${formatarDia(a.novaTentativaEm)}` : ' em breve'
      if (a.ciclo === 'anual') {
        return {
          ...base,
          situacao: 'em_tentativa',
          rotulo: 'Pagamento não passou',
          tom: 'atencao',
          explicacao: `O pagamento da renovação não passou. Vamos tentar de novo${quando}; até lá tudo continua funcionando. Confira se o cartão tem limite e está dentro da validade. Se nenhuma nova tentativa passar, os envios param.`,
          novaTentativaEm: a.novaTentativaEm,
          podeCancelar: a.canceladaEm === null,
          cancelada: a.canceladaEm !== null,
        }
      }
      const dica =
        meio === 'pix_automatico'
          ? 'Confira no aplicativo do seu banco se há saldo e se a autorização do Pix Automático continua ativa.'
          : 'Confira se o cartão tem limite e está dentro da validade.'
      return {
        ...base,
        situacao: 'em_tentativa',
        rotulo: 'Pagamento em nova tentativa',
        tom: 'atencao',
        explicacao: `A última cobrança não foi aprovada. Vamos tentar de novo${quando}; até lá tudo continua funcionando. ${dica} Se nenhuma nova tentativa passar, os envios param.`,
        novaTentativaEm: a.novaTentativaEm,
        podeCancelar: a.canceladaEm === null,
        cancelada: a.canceladaEm !== null,
      }
    }
    case 'vencida_leitura': {
      const leituraAte = (a.vencidaEm ?? agora) + LEITURA_DEPOIS_DO_VENCIMENTO_MS
      const diasDeLeitura = Math.max(1, Math.ceil((leituraAte - agora) / DIA_MS))
      const desconexao = desconexaoEm
        ? ` Em ${formatarDia(desconexaoEm)} seu número será desconectado do PJ Closer.`
        : ''
      return {
        ...base,
        situacao: 'vencida_leitura',
        rotulo: 'Vencida',
        tom: 'perigo',
        cancelada: a.canceladaEm !== null,
        explicacao: `Os envios estão parados. Você ainda pode ler e responder suas conversas por mais ${dias(diasDeLeitura)}, até ${formatarDia(leituraAte)}.${desconexao} Para voltar a enviar, assine de novo.`,
        leituraAte,
        diasDeLeitura,
        podeAssinar: true,
      }
    }
    case 'encerrada': {
      const aindaConectado = desconexaoEm !== null && desconexaoEm > agora
      return {
        ...base,
        // Encerrada, o preço volta ao único: é o que vale para quem assinar de novo (no mensal).
        precoCentavos: PRECO_CENTAVOS,
        ciclo: 'mensal',
        garantiaAte: null,
        situacao: 'encerrada',
        rotulo: 'Encerrada',
        tom: 'perigo',
        cancelada: a.canceladaEm !== null,
        explicacao: aindaConectado
          ? `Sua assinatura acabou: os envios estão parados e as conversas, fechadas. Seu número será desconectado em ${formatarDia(desconexaoEm)}. Assine de novo antes disso para continuar de onde parou.`
          : 'Sua assinatura acabou e seu número foi desconectado do PJ Closer. Para voltar, assine de novo e conecte o número outra vez.',
        desconexaoEm: aindaConectado ? desconexaoEm : null,
        podeAssinar: true,
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Faixa de aviso da área logada
// ---------------------------------------------------------------------------------------------

export interface FaixaDeAviso {
  tom: 'info' | 'atencao' | 'perigo'
  titulo: string
  texto: string
  acao: { href: string; rotulo: string }
}

/** A faixa só aparece em nova tentativa e vencida: são as duas situações em que dá tempo de agir. */
export function faixaDaAssinatura(tela: AssinaturaNaTela): FaixaDeAviso | null {
  // Trial dado pelo fundador, sem assinatura paga: lembra até quando vale e chama para assinar.
  if (tela.trialAte && tela.situacao !== 'ativa' && tela.situacao !== 'em_tentativa') {
    return {
      tom: 'info',
      titulo: `Você está no período de teste até ${formatarDiaCurto(tela.trialAte)}`,
      texto: 'Assine antes do fim do teste para o PJ Closer continuar prospectando sem parar.',
      acao: { href: '/assinar', rotulo: 'Assinar agora' },
    }
  }
  if (tela.situacao === 'em_tentativa' && tela.meio === 'pix_automatico') {
    return {
      tom: 'atencao',
      titulo: 'A mensalidade do Pix Automático ainda não foi confirmada',
      texto: tela.novaTentativaEm
        ? `O banco pode fazer a cobrança até ${formatarDiaCurto(tela.novaTentativaEm)}. Se ela não entrar, os envios param.`
        : 'O banco ainda pode fazer a cobrança. Se ela não entrar, os envios param.',
      acao: { href: '/conta#assinatura', rotulo: 'Ver o que fazer' },
    }
  }
  if (tela.situacao === 'em_tentativa') {
    return {
      tom: 'atencao',
      titulo: 'Seu pagamento não foi aprovado',
      texto: tela.novaTentativaEm
        ? `Vamos tentar de novo em ${formatarDiaCurto(tela.novaTentativaEm)}. Se nenhuma nova tentativa passar, os envios param.`
        : 'Vamos tentar de novo em breve. Se nenhuma nova tentativa passar, os envios param.',
      acao: {
        href: '/conta#assinatura',
        rotulo: tela.meio === 'cartao' && !tela.cancelada ? 'Pagar agora' : 'Ver o que fazer',
      },
    }
  }
  if (tela.situacao === 'vencida_leitura' && tela.diasDeLeitura !== null) {
    return {
      tom: 'perigo',
      titulo: 'Sua assinatura venceu e os envios estão parados',
      texto: `Você ainda lê e responde as conversas por mais ${dias(tela.diasDeLeitura)}.`,
      acao: { href: '/assinar', rotulo: 'Voltar a assinar' },
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Histórico de pagamentos
// ---------------------------------------------------------------------------------------------

export interface PagamentoNaTela {
  id: string
  /** Quando aconteceu o que o selo diz (pago, recusado, devolvido ou aberto). */
  em: Instante
  valorCentavos: number
  estado: EstadoDoPagamento
  rotulo: string
  tom: Tom
  meio: MeioNaTela | null
  /** Ciclo que o pagamento cobre e em quantas vezes saiu no cartão (1 fora da adesão do anual). */
  ciclo: CicloDaAssinatura
  parcelas: number
  /** A mensalidade (ou a adesão) ou a diferença da subida para o Completo (seção 20). */
  tipo?: TipoDePagamento
  /**
   * Só na subida paga (`tipo` `subida_de_plano`, `estado` `pago`): `true` quando ela valeu (deu o
   * Completo); `false` quando não mudou o plano e o valor será devolvido à mão. O motivo interno
   * não sai.
   */
  subidaValeu?: boolean
}

const ESTADO_DO_PAGAMENTO: Record<EstadoDoPagamento, { rotulo: string; tom: Tom }> = {
  pago: { rotulo: 'Pago', tom: 'sucesso' },
  pendente: { rotulo: 'Aguardando', tom: 'neutro' },
  falhou: { rotulo: 'Não aprovado', tom: 'perigo' },
  reembolsado: { rotulo: 'Devolvido', tom: 'atencao' },
}

/** Só o que a tela mostra: nada de identificador do provedor nem do erro técnico. */
export function pagamentoNaTela(p: Pagamento): PagamentoNaTela {
  const em =
    (p.estado === 'reembolsado' ? p.reembolsadoEm : null) ??
    (p.estado === 'falhou' ? p.falhouEm : null) ??
    p.pagoEm ??
    p.criadoEm
  return {
    id: p.id,
    em,
    valorCentavos: p.valorCentavos,
    estado: p.estado,
    ...ESTADO_DO_PAGAMENTO[p.estado],
    meio: p.meio === 'isenta' ? null : p.meio,
    ciclo: p.ciclo,
    parcelas: p.parcelas,
    tipo: p.tipo,
  }
}
