// O plano do PJ Closer e os prazos da assinatura (docs/prd.md, seção 6). Tudo o que é
// valor, prazo ou limite sai daqui: nada disso vem do navegador.
import type { CicloDaAssinatura } from '../contratos/assinatura'
import { DIA_MS, HORA_MS, type Instante } from '../contratos/tempo'

/**
 * Plano único, só mensal: R$ 97 por mês, o mesmo preço para todo mundo (decisão do fundador,
 * 29/11/2026). Acabaram o preço de fundador para os primeiros e o preço cheio de R$ 147.
 *
 * Com a chave `planos` ligada (seções 20 e 21) não é preço de venda: o Essencial é R$ 47,90 e o
 * Completo R$ 97 (`shared/assinatura/planos.ts`). Continua sendo o preço com a chave desligada, a
 * base de algumas ofertas antigas e o teto de leitura do Essencial de quem já assina
 * (`comTetoDoPrecoVigente`), que não muda até a migração da faixa abaixo de R$ 97 (seção 21).
 */
export const PRECO_CENTAVOS = 9_700
/**
 * O preço cheio de antes de 29/11/2026 (R$ 147). Não se vende mais: fica só para reconhecer as
 * assinaturas antigas, que mantêm o preço gravado, e como base dos preços da Black Friday 2026.
 */
export const PRECO_ANTERIOR_CENTAVOS = 14_700
/**
 * Instâncias do plano do WhatsMiau: 500 sob demanda desde 18/11/2026 (paga-se só pelos dias em que
 * a instância existe, R$ 12 por instância). O plano é dividido com outros projetos do fundador, que
 * usam `INSTANCIAS_DE_OUTROS_PROJETOS` delas; o PJ Closer usa o resto. Quando o limite estoura, o
 * WhatsMiau cria a instância "sem dono" e a conexão falha. Só informa o painel: a plataforma não
 * trava por isso (`SEM_LIMITE_DE_CONEXOES`).
 */
export const CONEXOES_CONTRATADAS = 500
/** Instâncias do mesmo plano do WhatsMiau usadas por outros projetos (fora do PJ Closer). */
export const INSTANCIAS_DE_OUTROS_PROJETOS = 2
/**
 * Vagas fixas da conta do fundador dentro das conexões contratadas. A conta dele é isenta e não
 * tem linha em `assinaturas`; a vaga fica reservada sempre, esteja o número dele conectado ou não.
 */
export const VAGAS_DO_FUNDADOR = 1
/** Cancelamento pedido pelo usuário: tudo é apagado 30 dias depois do fim do período pago. */
export const APAGAMENTO_DEPOIS_DO_PERIODO_MS = 30 * DIA_MS

/** Garantia: 7 dias desde o primeiro pagamento. O reembolso é manual (fundador). */
export const GARANTIA_MS = 7 * DIA_MS
/**
 * Falha na cobrança: uma nova tentativa um dia depois. Vale para o Pix sem recorrência, para os
 * vendedores adicionais e para o complemento de sites; o cartão da assinatura segue
 * `ESPERAS_DO_CARTAO_MS`.
 */
export const NOVA_TENTATIVA_MS = DIA_MS
/**
 * Cartão da assinatura (mensal e anual): a espera depois de cada recusa da renovação. São três
 * novas tentativas, 1, 3 e 5 dias depois da primeira recusa; recusada a terceira, a assinatura
 * vence (decisão do fundador, 08/12/2026, #547). Nesse tempo tudo segue liberado.
 */
export const ESPERAS_DO_CARTAO_MS: readonly number[] = [DIA_MS, 2 * DIA_MS, 2 * DIA_MS]
/**
 * Tempo que o resultado da nova tentativa tem para chegar antes de a assinatura vencer sozinha.
 * Uma falha confirmada pelo provedor vence na hora, sem esperar isto.
 */
export const MARGEM_DA_NOVA_TENTATIVA_MS = 2 * HORA_MS
/**
 * Pix Automático: quanto tempo depois do fim do período a assinatura segue em nova tentativa, com
 * acesso e campanha e com o preço mantido, enquanto a Woovi tenta cobrar a parcela (decisão do
 * fundador, 26/11/2026). A política `THREE_RETRIES_7_DAYS` tenta no dia seguinte à data da
 * cobrança, na data intermediária e na expiração (até 7 dias), e a cobrança do dia sai por volta
 * das 12h UTC, que pode ser depois do horário de `periodoAte`: 8 dias cobrem tudo, com folga. A
 * recusa definitiva da Woovi (`PIX_AUTOMATIC_COBR_REJECTED`) e o cancelamento da recorrência
 * vencem na hora, sem esperar isto. O cartão não muda (`NOVA_TENTATIVA_MS`).
 */
export const TOLERANCIA_DO_PIX_AUTOMATICO_MS = 8 * DIA_MS
/** Depois do vencimento: 3 dias para ler e responder conversas. */
export const LEITURA_DEPOIS_DO_VENCIMENTO_MS = 3 * DIA_MS
/** Depois do vencimento: a conexão do WhatsApp é removida em 7 dias. */
export const REMOCAO_DA_CONEXAO_MS = 7 * DIA_MS
/**
 * Quem cancelou e ainda está no período pago: a instância no WhatsMiau sai depois de 3 dias do
 * cancelamento e 3 dias sem uso (decisão do fundador, 27/11/2026). Voltar a usar é conectar de novo
 * em `/numero`, numa instância nova. Sem aviso ao usuário.
 */
export const OCIOSIDADE_DE_QUEM_CANCELOU_MS = 3 * DIA_MS
/**
 * Conexão fora do ar (desconectada, esperando o QR code, criada ou banida) há 7 dias: a instância
 * sai do WhatsMiau, de qualquer conta, paga ou não (decisão do fundador, 27/11/2026). Voltar é
 * conectar de novo em `/numero`. Sem aviso ao usuário.
 */
export const CONEXAO_FORA_DO_AR_MS = 7 * DIA_MS
/**
 * Validade da vaga reservada para quem abriu o pagamento e ainda não pagou. Passado o prazo, a vaga
 * volta para a fila de quem quer assinar.
 */
export const VALIDADE_DA_RESERVA_MS = DIA_MS
/**
 * Pix Automático: até quanto tempo depois de a reserva vencer o pagamento da recorrência daquela
 * reserva ainda ativa com o preço dela. A Woovi aceita a autorização depois da nossa validade de
 * 24 h; sem um teto, um QR code de oferta antiga valeria para sempre. Depois disto, o pagamento
 * segue a regra de sempre (preço de hoje; abaixo dele, valor divergente e devolução).
 */
export const JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS = 3 * DIA_MS

/**
 * Configuração da capacidade. As conexões contratadas mudam conforme o fundador contrata mais no
 * provedor; quem chama pode passar outro número (o padrão é o do lançamento).
 */
export interface ConfiguracaoDoPlano {
  /** Total de conexões contratadas no provedor, contando a da conta do fundador. */
  conexoesContratadas: number
  /** Conexões reservadas à conta do fundador. Sem informar, vale `VAGAS_DO_FUNDADOR`. */
  conexoesDoFundador?: number
}

/**
 * Capacidade que a plataforma aplica: na prática, sem limite. Decisão do fundador (nov/2026): o
 * cadastro, o onboarding e o pagamento nunca travam por falta de conexão no provedor, e liberar
 * mais conexões não pode depender de deploy. Se o provedor recusar criar a conexão, a tela do
 * número mostra o contato do suporte (`SEM_CONEXAO_DISPONIVEL`, em `src/app/api/numero/_lib`).
 * `CONEXOES_CONTRATADAS` continua só como informação para o painel administrativo.
 */
export const SEM_LIMITE_DE_CONEXOES = 1_000_000_000

export const PLANO_PADRAO: ConfiguracaoDoPlano = {
  conexoesContratadas: SEM_LIMITE_DE_CONEXOES,
  conexoesDoFundador: VAGAS_DO_FUNDADOR,
}

/** Conexões que a conta do fundador ocupa, sempre, dentro das contratadas. */
export function conexoesDoFundador(plano: ConfiguracaoDoPlano = PLANO_PADRAO): number {
  return Math.max(0, plano.conexoesDoFundador ?? VAGAS_DO_FUNDADOR)
}

/** Conexões que sobram para os assinantes: as contratadas menos a vaga fixa do fundador. */
export function conexoesParaAssinantes(plano: ConfiguracaoDoPlano = PLANO_PADRAO): number {
  return Math.max(0, plano.conexoesContratadas - conexoesDoFundador(plano))
}

/**
 * Quando os dados de quem pediu o cancelamento são apagados: 30 dias depois do fim do período já
 * pago. Sem período pago pela frente (reserva nunca paga, assinatura já vencida), conta de agora.
 */
export function apagarDadosEm(periodoAte: Instante | null, agora: Instante): Instante {
  return Math.max(periodoAte ?? agora, agora) + APAGAMENTO_DEPOIS_DO_PERIODO_MS
}

/**
 * Teto do preço: nenhuma assinatura cobra acima do preço vigente (decisão do fundador, 29/11/2026).
 * Há assinaturas com R$ 147 gravado (o cancelamento, o estorno e o encerramento gravavam o preço
 * cheio de então), mas nenhum pagamento de R$ 147 foi feito: o preço lido para cobrar, reativar ou
 * mostrar passa sempre por aqui, sem mexer no banco. Preços menores travados (Black Friday,
 * recuperação, fundador) ficam como estão.
 *
 * Só vale no ciclo mensal: no anual o preço gravado é o do ano (`PRECO_ANUAL_CENTAVOS`, seção 17) e
 * passa como está (o teto mensal o rebaixaria para R$ 97).
 */
export function comTetoDoPrecoVigente(
  precoCentavos: number,
  ciclo: CicloDaAssinatura = 'mensal',
): number {
  if (ciclo === 'anual') return precoCentavos
  return Math.min(precoCentavos, PRECO_CENTAVOS)
}

/** Preço de quem assina agora: o preço único, igual para todos. */
export function precoDoAssinante(): number {
  return PRECO_CENTAVOS
}

/**
 * O mesmo dia do mês seguinte, no mesmo horário (UTC). Se o mês seguinte não tem esse dia (31 de
 * janeiro), vale o último dia dele (28 ou 29 de fevereiro).
 */
export function somarUmMes(instante: Instante): Instante {
  const data = new Date(instante)
  const dia = data.getUTCDate()
  const alvo = new Date(instante)
  alvo.setUTCDate(1)
  alvo.setUTCMonth(alvo.getUTCMonth() + 1)
  const ultimoDia = new Date(
    Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0),
  ).getUTCDate()
  alvo.setUTCDate(Math.min(dia, ultimoDia))
  return alvo.getTime()
}
