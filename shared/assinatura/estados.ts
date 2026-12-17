// Máquina de estados da assinatura. Funções puras: recebem a assinatura e o relógio (`agora`) e
// devolvem a assinatura nova, sem banco e sem provedor. O repositório
// (`shared/db/repos/assinaturas`) grava o resultado; os provedores de pagamento (T40, T41) só
// informam fatos (pago, falhou, cancelado, estornado).
//
// Estados gravados (`shared/contratos/assinatura.ts`):
// - `pendente`: assinatura criada, com a vaga reservada, aguardando o primeiro pagamento. Nada
//   liberado. `novaTentativaEm` guarda o fim da validade da reserva.
// - `ativa`: período pago em dia. Tudo liberado.
// - `em_tentativa`: a cobrança do período não entrou; há uma nova tentativa marcada
//   (`novaTentativaEm`; no cartão são três, `ESPERAS_DO_CARTAO_MS`). Tudo continua liberado até lá. No Pix Automático com recorrência
//   vinculada e sem cancelamento, quem tenta de novo é a Woovi, por até 7 dias: a assinatura fica
//   aqui, com tudo liberado e o preço mantido, até `periodoAte` + 8 dias
//   (`TOLERANCIA_DO_PIX_AUTOMATICO_MS`, `toleraAtrasoDoPix`).
// - `vencida_leitura`: venceu sem pagamento (ou foi cancelada e o período acabou). A campanha
//   pausa na hora; o usuário lê e responde as conversas por 3 dias.
// - `encerrada`: sem acesso. A conexão do WhatsApp é removida 7 dias depois do vencimento.
//
// Situação: é o que as telas e as regras leem. É o próprio estado, com uma troca de nome:
// `pendente` aparece como `aguardando_pagamento` (a vaga reservada para quem abriu o pagamento e
// ainda não pagou). Linhas gravadas antes da TS7 guardam essa mesma situação como `em_tentativa`
// sem `iniciadaEm`; `situacaoDaAssinatura` aceita as duas formas, e todo código decide pela
// situação, nunca pelo estado cru.
//
// A marca de cancelamento pedido pelo usuário e a data de apagamento dos dados ficam na conta
// (`contas.cancelada_em`, `contas.apagar_em`), não aqui: quem grava é o repositório
// (`registrarCancelamento` com `pedidoPeloUsuario`).
import type {
  CicloDaAssinatura,
  EstadoDaAssinatura,
  MeioDePagamento,
  PermissoesDaAssinatura,
  PlanoDaAssinatura,
  ProvedorDePagamento,
} from '../contratos/assinatura'
import type { Instante } from '../contratos/tempo'
import { PRECO_ANUAL_CENTAVOS, precoDoCiclo, somarUmAno } from './anual'
import {
  GARANTIA_MS,
  LEITURA_DEPOIS_DO_VENCIMENTO_MS,
  ESPERAS_DO_CARTAO_MS,
  MARGEM_DA_NOVA_TENTATIVA_MS,
  NOVA_TENTATIVA_MS,
  PRECO_CENTAVOS,
  REMOCAO_DA_CONEXAO_MS,
  TOLERANCIA_DO_PIX_AUTOMATICO_MS,
  VALIDADE_DA_RESERVA_MS,
  precoDoAssinante,
  somarUmMes,
} from './plano'

/** O que as regras leem de uma assinatura. A linha da tabela `assinaturas` serve como está. */
export interface DadosDaAssinatura {
  estado: EstadoDaAssinatura
  meio: MeioDePagamento
  /**
   * Ciclo (seção 17). Ausente = `mensal` (linhas e chamadores de antes do anual). No anual,
   * `precoCentavos` é o preço do ano.
   */
  ciclo?: CicloDaAssinatura
  /**
   * Plano (seção 20). Ausente = `essencial`. Só informa (a permanência, o teto do preço): a máquina
   * de estados não o muda; quem muda é o repositório (`subirParaOCompleto` e a descida).
   */
  plano?: PlanoDaAssinatura
  precoCentavos: number
  /** Marca do antigo preço de fundador (até 29/11/2026). Assinatura nova não leva; só histórico. */
  fundador: boolean
  /** Primeiro pagamento confirmado. `null` = nunca foi paga. */
  iniciadaEm: Instante | null
  /** Fim do período pago: é o vencimento. */
  periodoAte: Instante | null
  proximaCobrancaEm: Instante | null
  novaTentativaEm: Instante | null
  vencidaEm: Instante | null
  canceladaEm: Instante | null
  encerradaEm: Instante | null
  /**
   * Provedor e recorrência vinculados (`assinaturas.provedor` e `id_no_provedor`). Só a tolerância
   * do Pix Automático lê (`toleraAtrasoDoPix`); sem eles, valem os prazos do cartão.
   */
  provedor?: ProvedorDePagamento | null
  idNoProvedor?: string | null
}

/**
 * O atraso da parcela é tolerado por `TOLERANCIA_DO_PIX_AUTOMATICO_MS` (decisão do fundador,
 * 26/11/2026)? Só no Pix Automático já pago alguma vez, com a recorrência da Woovi vinculada e sem
 * cancelamento: é a Woovi quem tenta cobrar de novo, por até 7 dias. O cartão e o Pix sem
 * recorrência seguem os prazos de sempre.
 */
export function toleraAtrasoDoPix(a: DadosDaAssinatura): boolean {
  return (
    a.meio === 'pix_automatico' &&
    a.provedor === 'woovi' &&
    Boolean(a.idNoProvedor) &&
    a.canceladaEm === null &&
    a.iniciadaEm !== null &&
    a.periodoAte !== null
  )
}

export type SituacaoDaAssinatura = Exclude<EstadoDaAssinatura, 'pendente'> | 'aguardando_pagamento'

/**
 * Avisos que uma mudança pede ao usuário. O repositório põe na fila de e-mail (T47) a falha de
 * cobrança e o vencimento (`shared/db/repos/emails`); os outros ficam só na plataforma.
 */
export type AvisoDaAssinatura =
  | 'cobranca_falhou' // falhou; há nova tentativa marcada (`novaTentativaEm`)
  | 'vencida' // campanha pausada; 3 dias para ler e responder
  | 'encerrada' // acesso encerrado; conexão removida em até 7 dias do vencimento
  | 'reserva_expirada' // abriu o pagamento e não pagou: a vaga voltou

export interface Mudanca {
  assinatura: DadosDaAssinatura
  /** `false` quando nada mudou (fato repetido ou que não se aplica ao estado atual). */
  mudou: boolean
  avisos: AvisoDaAssinatura[]
}

export function situacaoDaAssinatura(a: DadosDaAssinatura): SituacaoDaAssinatura {
  if (a.estado === 'pendente') return 'aguardando_pagamento'
  // Forma antiga da reserva (antes da TS7): `em_tentativa` que nunca foi paga.
  if (a.estado === 'em_tentativa' && a.iniciadaEm === null) return 'aguardando_pagamento'
  return a.estado
}

function igual(a: DadosDaAssinatura, b: DadosDaAssinatura): boolean {
  return (Object.keys(b) as (keyof DadosDaAssinatura)[]).every((campo) => a[campo] === b[campo])
}

function mudanca(
  antes: DadosDaAssinatura,
  depois: DadosDaAssinatura,
  avisos: AvisoDaAssinatura[] = [],
): Mudanca {
  const mudou = !igual(antes, depois)
  return { assinatura: depois, mudou, avisos: mudou ? avisos : [] }
}

/**
 * Assinatura nova, com a vaga reservada até o pagamento (`aguardando_pagamento`). O preço é o do
 * ciclo: o único no mensal, `PRECO_ANUAL_CENTAVOS` no anual.
 */
export function novaReserva(dados: {
  meio: Exclude<MeioDePagamento, 'isenta'>
  agora: Instante
  ciclo?: CicloDaAssinatura
}): DadosDaAssinatura {
  const ciclo = dados.ciclo ?? 'mensal'
  return {
    estado: 'pendente',
    meio: dados.meio,
    ciclo,
    precoCentavos: precoDoCiclo(ciclo, precoDoAssinante()),
    // Marca do antigo preço de fundador: assinatura nova nunca leva (preço único desde 29/11/2026).
    fundador: false,
    iniciadaEm: null,
    periodoAte: null,
    proximaCobrancaEm: null,
    novaTentativaEm: dados.agora + VALIDADE_DA_RESERVA_MS,
    vencidaEm: null,
    canceladaEm: null,
    encerradaEm: null,
  }
}

/**
 * Aplica os prazos vencidos até `agora`, em ordem (uma assinatura parada há semanas atravessa
 * vários estados de uma vez). Idempotente: aplicar duas vezes dá o mesmo resultado.
 */
export function avancarNoTempo(antes: DadosDaAssinatura, agora: Instante): Mudanca {
  let a = antes
  const avisos: AvisoDaAssinatura[] = []
  for (let passo = 0; passo < 5; passo++) {
    const situacao = situacaoDaAssinatura(a)
    if (situacao === 'aguardando_pagamento') {
      if (a.novaTentativaEm === null || a.novaTentativaEm > agora) break
      a = { ...a, estado: 'encerrada', encerradaEm: a.novaTentativaEm, novaTentativaEm: null }
      avisos.push('reserva_expirada')
    } else if (a.estado === 'ativa') {
      // Sem período gravado (assinatura manual) não há vencimento.
      if (a.periodoAte === null || a.periodoAte > agora) break
      if (a.canceladaEm !== null) {
        a = { ...a, estado: 'vencida_leitura', vencidaEm: a.periodoAte, proximaCobrancaEm: null }
        avisos.push('vencida')
      } else {
        // O período acabou sem a confirmação da cobrança: conta como uma tentativa em andamento.
        // No Pix Automático, a Woovi segue tentando por até 7 dias (`toleraAtrasoDoPix`).
        const espera = toleraAtrasoDoPix(a) ? TOLERANCIA_DO_PIX_AUTOMATICO_MS : NOVA_TENTATIVA_MS
        a = { ...a, estado: 'em_tentativa', novaTentativaEm: a.periodoAte + espera }
      }
    } else if (a.estado === 'em_tentativa') {
      // Pix Automático tolerado: vence exatamente 8 dias depois do fim do período, sem margem.
      const limite = toleraAtrasoDoPix(a)
        ? a.periodoAte! + TOLERANCIA_DO_PIX_AUTOMATICO_MS
        : (a.novaTentativaEm ?? a.periodoAte ?? agora) + MARGEM_DA_NOVA_TENTATIVA_MS
      if (limite > agora) break
      a = {
        ...a,
        estado: 'vencida_leitura',
        vencidaEm: limite,
        novaTentativaEm: null,
        proximaCobrancaEm: null,
      }
      avisos.push('vencida')
    } else if (a.estado === 'vencida_leitura') {
      const vencidaEm = a.vencidaEm ?? a.periodoAte ?? agora
      const fim = vencidaEm + LEITURA_DEPOIS_DO_VENCIMENTO_MS
      if (fim > agora) break
      a = {
        ...a,
        estado: 'encerrada',
        vencidaEm,
        encerradaEm: fim,
        proximaCobrancaEm: null,
        // O preço não muda ao encerrar: quem já pagou volta pelo que pagava (decisão do fundador,
        // 30/11/2026; ver `reservarVaga`).
      }
      avisos.push('encerrada')
    } else {
      break
    }
  }
  return mudanca(antes, a, avisos)
}

/**
 * Período que um pagamento cobre. Renovação em dia (ou na nova tentativa) emenda no período
 * anterior, mantendo o dia de cobrança; primeira assinatura ou volta depois de vencer começa no
 * pagamento. No anual, o período é de 12 meses (`somarUmAno`).
 */
export function periodoDoPagamento(
  a: DadosDaAssinatura,
  pagoEm: Instante,
): { periodoDe: Instante; periodoAte: Instante } {
  const emDia =
    a.iniciadaEm !== null &&
    a.periodoAte !== null &&
    (a.estado === 'ativa' || a.estado === 'em_tentativa')
  const periodoDe = emDia ? a.periodoAte! : pagoEm
  const periodoAte = a.ciclo === 'anual' ? somarUmAno(periodoDe) : somarUmMes(periodoDe)
  return { periodoDe, periodoAte }
}

/** Ainda segura a conexão (e a vaga): encerrada há menos de 7 dias do vencimento conta. */
function aindaTemConexao(a: DadosDaAssinatura, agora: Instante): boolean {
  if (a.estado !== 'encerrada') return true
  return a.vencidaEm !== null && agora < a.vencidaEm + REMOCAO_DA_CONEXAO_MS
}

export type ResultadoDoPagamento =
  | ({ resultado: 'aplicado' | 'repetido' } & Mudanca)
  /** Encerrada e sem conexão: a vaga já foi liberada. Precisa reservar de novo (ou reembolsar). */
  | { resultado: 'sem_vaga'; assinatura: DadosDaAssinatura; mudou: false; avisos: [] }

/**
 * Pagamento confirmado pelo provedor, cobrindo até `periodoAte` (ver `periodoDoPagamento`).
 * Idempotente pelo período: um pagamento que não estende o período atual não muda nada.
 */
export function confirmarPagamento(
  antes: DadosDaAssinatura,
  fato: { pagoEm: Instante; periodoAte: Instante; agora: Instante },
): ResultadoDoPagamento {
  const atual = avancarNoTempo(antes, fato.agora).assinatura
  const situacao = situacaoDaAssinatura(atual)
  if (atual.periodoAte !== null && fato.periodoAte <= atual.periodoAte) {
    return { resultado: 'repetido', assinatura: antes, mudou: false, avisos: [] }
  }
  if (situacao === 'encerrada' && !aindaTemConexao(atual, fato.agora)) {
    return { resultado: 'sem_vaga', assinatura: antes, mudou: false, avisos: [] }
  }
  // Pagou depois de vencer, encerrar ou cancelar: voltou a assinar.
  const voltou = situacao === 'vencida_leitura' || situacao === 'encerrada'
  const canceladaEm = voltou || situacao === 'aguardando_pagamento' ? null : atual.canceladaEm
  const depois: DadosDaAssinatura = {
    ...atual,
    estado: 'ativa',
    iniciadaEm: atual.iniciadaEm ?? fato.pagoEm,
    periodoAte: fato.periodoAte,
    proximaCobrancaEm: canceladaEm === null ? fato.periodoAte : null,
    novaTentativaEm: null,
    vencidaEm: null,
    encerradaEm: null,
    canceladaEm,
  }
  const final = avancarNoTempo(depois, fato.agora).assinatura
  return { resultado: 'aplicado', ...mudanca(antes, final) }
}

/**
 * Cobrança recusada pelo provedor. Enquanto houver nova tentativa a fazer no período, a assinatura
 * fica em nova tentativa, com aviso e tudo liberado; recusada a última, vence na hora.
 * `falhasNoPeriodo` conta as recusas do período, com esta. No cartão são três novas tentativas
 * (`ESPERAS_DO_CARTAO_MS`: 1, 3 e 5 dias depois da primeira recusa, a quarta recusa vence); nos
 * outros meios, uma só, um dia depois (a segunda recusa vence). `definitiva`: o provedor já fez as
 * próprias novas tentativas e desistiu (recusa do Pix Automático, que a Woovi só manda depois da
 * última tentativa): vence na hora, sem abrir outra tentativa. Antes do primeiro pagamento, a
 * reserva continua até a validade (o usuário pode tentar outro cartão).
 */
export function falharCobranca(
  antes: DadosDaAssinatura,
  fato: { agora: Instante; falhasNoPeriodo?: number; definitiva?: boolean },
): Mudanca {
  const atual = avancarNoTempo(antes, fato.agora)
  const a = atual.assinatura
  const situacao = situacaoDaAssinatura(a)
  const esperas = a.meio === 'cartao' ? ESPERAS_DO_CARTAO_MS : [NOVA_TENTATIVA_MS]
  const espera = fato.definitiva ? undefined : esperas[Math.max(fato.falhasNoPeriodo ?? 1, 1) - 1]
  if (espera !== undefined && (situacao === 'ativa' || situacao === 'em_tentativa')) {
    const novaTentativaEm = fato.agora + espera
    return mudanca(
      antes,
      {
        ...a,
        estado: 'em_tentativa',
        novaTentativaEm,
        proximaCobrancaEm: a.canceladaEm === null ? novaTentativaEm : null,
      },
      [...atual.avisos, 'cobranca_falhou'],
    )
  }
  if (situacao === 'ativa' || situacao === 'em_tentativa') {
    return mudanca(
      antes,
      {
        ...a,
        estado: 'vencida_leitura',
        vencidaEm: fato.agora,
        novaTentativaEm: null,
        proximaCobrancaEm: null,
      },
      [...atual.avisos, 'vencida'],
    )
  }
  return atual
}

/**
 * Um pagamento que a própria pessoa tentou com a assinatura em nova tentativa ("Pagar agora" ou
 * outro cartão, #547) foi recusado ou desfeito. Não conta como uma das novas tentativas
 * automáticas (decisão do fundador, 08/12/2026): a assinatura não muda de estado nem de prazo, só
 * volta a ficar devida na data que já estava marcada (`registrarCobrancaCriada` tinha tirado a
 * cobrança da lista enquanto esperava o resultado).
 */
export function retomarTentativaAutomatica(antes: DadosDaAssinatura, agora: Instante): Mudanca {
  const atual = avancarNoTempo(antes, agora)
  const a = atual.assinatura
  if (
    a.estado === 'em_tentativa' &&
    a.iniciadaEm !== null &&
    a.canceladaEm === null &&
    a.novaTentativaEm !== null &&
    a.proximaCobrancaEm === null
  ) {
    return mudanca(antes, { ...a, proximaCobrancaEm: a.novaTentativaEm }, atual.avisos)
  }
  return atual
}

/**
 * O usuário (ou o provedor) cancelou. Não há mais cobrança; o acesso segue até o fim do período
 * pago. O preço gravado fica como está: quem cancela e volta paga o mesmo que pagava (decisão do
 * fundador, 30/11/2026). Reserva ainda não paga encerra na hora.
 */
export function cancelar(antes: DadosDaAssinatura, fato: { agora: Instante }): Mudanca {
  const atual = avancarNoTempo(antes, fato.agora)
  const a = atual.assinatura
  const situacao = situacaoDaAssinatura(a)
  if (a.canceladaEm !== null || situacao === 'encerrada') return atual
  const base = {
    ...a,
    canceladaEm: fato.agora,
    proximaCobrancaEm: null,
  }
  if (situacao === 'aguardando_pagamento') {
    return mudanca(antes, {
      ...base,
      estado: 'encerrada',
      novaTentativaEm: null,
      encerradaEm: fato.agora,
    })
  }
  if (situacao === 'em_tentativa') {
    // O período já acabou sem pagamento: cancelar encerra a tentativa e vence agora.
    return mudanca(
      antes,
      { ...base, estado: 'vencida_leitura', vencidaEm: fato.agora, novaTentativaEm: null },
      [...atual.avisos, 'vencida'],
    )
  }
  return mudanca(antes, base, atual.avisos)
}

/**
 * Pagamento estornado (garantia, contestação ou devolução manual feita pelo fundador): o acesso
 * termina na hora e a conexão sai em 7 dias, como em todo vencimento.
 *
 * É o único fato que devolve o preço ao vigente (`PRECO_CENTAVOS`): o dinheiro voltou para a
 * pessoa, então não há "preço que ela já pagava" a manter. Quem volta depois de um estorno assina
 * pelo preço de hoje (decisão do fundador, 30/11/2026). Cancelar e encerrar não mexem no preço.
 * No anual, o preço volta ao do ano (`PRECO_ANUAL_CENTAVOS`).
 */
export function estornar(antes: DadosDaAssinatura, fato: { agora: Instante }): Mudanca {
  const a = avancarNoTempo(antes, fato.agora).assinatura
  if (a.estado === 'encerrada' && a.encerradaEm !== null && a.encerradaEm <= fato.agora) {
    return mudanca(antes, { ...a, canceladaEm: a.canceladaEm ?? fato.agora })
  }
  return mudanca(
    antes,
    {
      ...a,
      estado: 'encerrada',
      vencidaEm: a.vencidaEm ?? fato.agora,
      encerradaEm: fato.agora,
      canceladaEm: a.canceladaEm ?? fato.agora,
      novaTentativaEm: null,
      proximaCobrancaEm: null,
      // Estorno: o pagamento foi devolvido, então o preço volta ao vigente (ver acima).
      precoCentavos: a.ciclo === 'anual' ? PRECO_ANUAL_CENTAVOS : PRECO_CENTAVOS,
    },
    ['encerrada'],
  )
}

// ---------------------------------------------------------------------------------------------
// O que cada situação permite
// ---------------------------------------------------------------------------------------------

/** O mesmo tipo do contrato (`PermissoesDaAssinatura`); o nome curto ficou por compatibilidade. */
export type Permissoes = PermissoesDaAssinatura

const TUDO: Permissoes = {
  podeIniciarEnvios: true,
  botPodeResponder: true,
  podeLerEResponder: true,
  manterConexao: true,
}
const NADA: Permissoes = {
  podeIniciarEnvios: false,
  botPodeResponder: false,
  podeLerEResponder: false,
  manterConexao: false,
}

/**
 * O que o trial dado pelo fundador libera agora. No prazo, tudo. Acabou (pelo prazo ou encerrado
 * no painel), nada: sem carência, a instância no WhatsMiau sai na próxima rodada da cobrança
 * (decisão do fundador, 23/11/2026; instância parada custa).
 */
export function permissoesDoTrial(
  trialAte: Instante | null | undefined,
  agora: Instante,
): Permissoes {
  if (trialAte === null || trialAte === undefined) return NADA
  return agora < trialAte ? TUDO : NADA
}

/** Soma de permissões: vale o que qualquer uma das duas libera. */
function somar(a: Permissoes, b: Permissoes): Permissoes {
  return {
    podeIniciarEnvios: a.podeIniciarEnvios || b.podeIniciarEnvios,
    botPodeResponder: a.botPodeResponder || b.botPodeResponder,
    podeLerEResponder: a.podeLerEResponder || b.podeLerEResponder,
    manterConexao: a.manterConexao || b.manterConexao,
  }
}

/**
 * A resposta única para "o que esta conta pode fazer agora?". O motor, a caixa de conversas, as
 * telas e a rotina de remoção de conexões consultam esta função. A conta do fundador nunca é
 * cobrada e sempre pode tudo. Os prazos vencidos são aplicados aqui mesmo, então o resultado vale
 * ainda que a rotina de prazos não tenha gravado a mudança.
 */
export function permissoesDaAssinatura(
  assinatura: DadosDaAssinatura | null,
  agora: Instante,
  papel: 'cliente' | 'fundador' = 'cliente',
  /** Fim do trial dado pelo fundador (`contas.trial_ate`): soma ao que a assinatura libera. */
  trialAte: Instante | null = null,
): Permissoes {
  if (papel === 'fundador') return TUDO
  return somar(permissoesSoDaAssinatura(assinatura, agora), permissoesDoTrial(trialAte, agora))
}

function permissoesSoDaAssinatura(
  assinatura: DadosDaAssinatura | null,
  agora: Instante,
): Permissoes {
  if (!assinatura) return NADA
  if (assinatura.meio === 'isenta') return TUDO
  const a = avancarNoTempo(assinatura, agora).assinatura
  switch (situacaoDaAssinatura(a)) {
    case 'ativa':
    case 'em_tentativa':
      return TUDO
    case 'vencida_leitura':
      return { ...NADA, podeLerEResponder: true, manterConexao: true }
    case 'encerrada':
      return { ...NADA, manterConexao: aindaTemConexao(a, agora) }
    case 'aguardando_pagamento':
      return NADA
  }
}

/** Quando a conexão deve ser removida, se a assinatura está a caminho disso. */
export function removerConexaoEm(a: DadosDaAssinatura, agora: Instante): Instante | null {
  const atual = avancarNoTempo(a, agora).assinatura
  if (atual.meio === 'isenta' || atual.vencidaEm === null) return null
  if (atual.estado !== 'vencida_leitura' && atual.estado !== 'encerrada') return null
  return atual.vencidaEm + REMOCAO_DA_CONEXAO_MS
}

/**
 * A assinatura ocupa uma das conexões contratadas? Reserva no prazo, ativa, em tentativa, vencida
 * e encerrada que ainda não teve a conexão removida ocupam. A conta do fundador (isenta) não é
 * contada por aqui: ela tem vaga fixa dentro das contratadas (`VAGAS_DO_FUNDADOR`, somada por quem
 * confere a capacidade), tenha ou não uma linha de assinatura. O repositório faz a mesma conta em
 * SQL (`shared/db/repos/assinaturas`).
 */
export function ocupaVaga(a: DadosDaAssinatura, agora: Instante): boolean {
  if (a.meio === 'isenta') return false
  const atual = avancarNoTempo(a, agora).assinatura
  if (atual.estado === 'encerrada') {
    // Reserva que expirou nunca teve conexão.
    if (atual.iniciadaEm === null) return false
    return aindaTemConexao(atual, agora)
  }
  return true
}

/**
 * Pode assinar o anual agora (seção 17)? Só quem não tem assinatura em vigor: primeira assinatura,
 * reserva ainda não paga (troca de ciclo) ou quem volta depois de vencer ou encerrar. Ativa, em
 * nova tentativa ou cancelada ainda no período pago não trocam para o anual agora. A conta isenta
 * (fundador) não assina.
 */
export function podeAssinarOAnual(a: DadosDaAssinatura | null, agora: Instante): boolean {
  if (!a) return true
  if (a.meio === 'isenta') return false
  const situacao = situacaoDaAssinatura(avancarNoTempo(a, agora).assinatura)
  return situacao !== 'ativa' && situacao !== 'em_tentativa'
}

/** Garantia de 7 dias desde o primeiro pagamento. Só registra o direito; o reembolso é manual. */
export function garantia(
  a: DadosDaAssinatura,
  agora: Instante,
): { prazoAte: Instante; vigente: boolean } | null {
  if (a.iniciadaEm === null) return null
  const prazoAte = a.iniciadaEm + GARANTIA_MS
  return { prazoAte, vigente: agora < prazoAte && a.estado !== 'encerrada' }
}
