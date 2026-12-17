// Estados de assinatura, de pagamento e tipos de aceite. A máquina de estados é da T15
// (`shared/assinatura`).
import { PLANOS_DA_FASE_A } from './checkout'

export const ESTADOS_DA_ASSINATURA = [
  'pendente',
  'ativa',
  'em_tentativa',
  'vencida_leitura',
  'encerrada',
] as const
/**
 * `pendente`: assinatura criada, com a vaga reservada, aguardando o primeiro pagamento; nada
 * liberado. (Linhas gravadas antes da TS7 guardam essa situação como `em_tentativa` sem
 * `iniciadaEm`; o código aceita as duas formas.)
 * `ativa`: tudo liberado. `em_tentativa`: a cobrança falhou e há uma nova tentativa marcada
 * (no cartão são três, 1, 3 e 5 dias depois da primeira recusa; no Pix Automático, a Woovi tenta por até 7 dias e tudo segue liberado por 8).
 * `vencida_leitura`: campanha pausada; o usuário ainda lê e responde por 3 dias. `encerrada`: sem
 * acesso; a conexão é removida 7 dias depois do vencimento.
 */
export type EstadoDaAssinatura = (typeof ESTADOS_DA_ASSINATURA)[number]

export const MEIOS_DE_PAGAMENTO = ['cartao', 'pix_automatico', 'isenta'] as const
/** `isenta`: conta do fundador, sem cobrança. */
export type MeioDePagamento = (typeof MEIOS_DE_PAGAMENTO)[number]

/**
 * Ciclo da assinatura (decisões, seção 17). `mensal`: como sempre. `anual`: R$ 342 por 12 meses,
 * só no cartão, em 1x a 3x (`shared/assinatura/anual.ts`). Linhas sem ciclo gravado são mensais.
 */
export const CICLOS_DA_ASSINATURA = ['mensal', 'anual'] as const
export type CicloDaAssinatura = (typeof CICLOS_DA_ASSINATURA)[number]

/** Parcelas do anual no cartão. O mensal sempre vai em 1. */
export const PARCELAS_DO_ANUAL = [1, 2, 3] as const
export type ParcelasDoAnual = (typeof PARCELAS_DO_ANUAL)[number]

/**
 * O que a tela `/assinar` manda na adesão no cartão: o ciclo e as parcelas (sempre 1 no mensal).
 * Valor e total nunca vêm daqui: saem do servidor (`totalDoAnual`, preço gravado).
 */
export interface EscolhaDoPlano {
  ciclo: CicloDaAssinatura
  parcelas: ParcelasDoAnual
  /**
   * Plano (seção 20). Ausente é `inicial`; `crescimento` só com a chave `configuracoes.planos`
   * ligada.
   */
  plano?: PlanoDaAssinatura
}

/**
 * Chave de lançamento do plano anual (`configuracoes.plano_anual`, decisões, seção 17,
 * "Lançamento"). Desligada (o padrão), nada mostra nem vende o anual.
 */
export const CHAVE_DO_PLANO_ANUAL = 'plano_anual'
export const VALORES_DA_CHAVE_DO_PLANO_ANUAL = ['desligado', 'ligado'] as const
export type ValorDaChaveDoPlanoAnual = (typeof VALORES_DA_CHAVE_DO_PLANO_ANUAL)[number]

/**
 * Plano da assinatura: os planos da fase A (RF50, `PLANOS_DA_FASE_A` em `./checkout`), desde a S1
 * (#104). Preços e capacidades em `shared/assinatura/planos-da-fase-a.ts` (E9.1).
 *
 * Herança do Garimpo: a subida no meio do ciclo e a descida no fim do período (seção 20,
 * `shared/assinatura/planos.ts`) continuam valendo só entre `inicial` (o antigo `essencial`) e
 * `crescimento` (o antigo `completo`), com os preços herdados, até o E9 refazer a troca de plano.
 * Linhas gravadas antes da S1 ainda podem trazer `essencial` ou `completo` (o padrão da coluna no
 * banco continua `essencial`): `lerPlanoGravado` traduz na leitura.
 */
export const PLANOS_DA_ASSINATURA = PLANOS_DA_FASE_A
export type PlanoDaAssinatura = (typeof PLANOS_DA_ASSINATURA)[number]

/** Valores gravados antes da S1 (#104), com o plano da fase A que correspondem. */
export const PLANOS_HERDADOS: Record<string, PlanoDaAssinatura> = {
  essencial: 'inicial',
  completo: 'crescimento',
}

/**
 * O plano de um valor lido do banco: os da fase A passam; os herdados viram o correspondente;
 * qualquer outro (inclusive nulo) é `inicial`.
 */
export function lerPlanoGravado(valor: unknown): PlanoDaAssinatura {
  if (typeof valor !== 'string') return 'inicial'
  if ((PLANOS_DA_ASSINATURA as readonly string[]).includes(valor)) {
    return valor as PlanoDaAssinatura
  }
  return PLANOS_HERDADOS[valor] ?? 'inicial'
}

/**
 * O valor gravado no banco para um plano. Até o contract que reescrever os planos gravados, `inicial`
 * e `crescimento` continuam gravados com os nomes herdados (`essencial`, `completo`): assim, se o app
 * for revertido para antes da S1 (#104), ele ainda lê todas as linhas. `escala` não tem herdado e é
 * gravado como está (o app antigo não o conhece; só o checkout da fase A grava `escala`).
 */
export function gravarPlano(plano: PlanoDaAssinatura): string {
  if (plano === 'inicial') return 'essencial'
  if (plano === 'crescimento') return 'completo'
  return plano
}

/**
 * Chave de lançamento dos dois planos (`configuracoes.planos`, seção 20). Desligada (o padrão),
 * todo mundo é tratado como antes da seção 20: o plano gravado não muda cota nem sites.
 */
export const CHAVE_DOS_PLANOS = 'planos'
export const VALORES_DA_CHAVE_DOS_PLANOS = ['desligado', 'ligado'] as const
export type ValorDaChaveDosPlanos = (typeof VALORES_DA_CHAVE_DOS_PLANOS)[number]

export const PROVEDORES_DE_PAGAMENTO = ['abacatepay', 'woovi'] as const
export type ProvedorDePagamento = (typeof PROVEDORES_DE_PAGAMENTO)[number]

export const ESTADOS_DO_PAGAMENTO = ['pendente', 'pago', 'falhou', 'reembolsado'] as const
export type EstadoDoPagamento = (typeof ESTADOS_DO_PAGAMENTO)[number]

/**
 * O que um pagamento da assinatura cobra (`pagamentos.tipo`). `mensalidade`: o período (adesão,
 * renovação, nova tentativa; todas as linhas de antes da seção 20). `subida_de_plano`: a diferença
 * proporcional paga na hora para subir ao Completo (seção 20). A subida não cobre período, não é
 * preço de quem volta nem receita de mensalidade, e nunca conta como primeira compra.
 * `debito_em_dobro`: Pix pago para um período que já estava pago (migração da faixa, seção 21),
 * gravado sem período para o fundador devolver; não cobre nada nem conta como mensalidade.
 */
export const TIPOS_DE_PAGAMENTO = ['mensalidade', 'subida_de_plano', 'debito_em_dobro'] as const
export type TipoDePagamento = (typeof TIPOS_DE_PAGAMENTO)[number]

/** O que a conta pode fazer agora. Quem decide é a T15; o motor e as telas só consultam. */
export interface PermissoesDaAssinatura {
  /** O bot pode iniciar mensagens (abordagens e retomadas). */
  podeIniciarEnvios: boolean
  /** O bot pode responder quem escreveu. */
  botPodeResponder: boolean
  /** O usuário pode ler as conversas e responder. */
  podeLerEResponder: boolean
  /** A conexão do WhatsApp deve continuar existindo no provedor. */
  manterConexao: boolean
}

export const TIPOS_DE_ACEITE = [
  'risco_de_banimento',
  'responsabilidade_pela_oferta',
  'termos',
  'privacidade',
  /**
   * Responsabilidade pelo conteúdo dos sites (decisões, seção 19, "Segurança e responsabilidade"):
   * gravada junto com o primeiro site, na versão do texto em vigor.
   */
  'responsabilidade_pelos_sites',
  /**
   * "Tenho direito de contatar estas empresas e respondo pela origem da lista" (melhorias do
   * feedback, tema 7, item 8): gravado só na primeira importação de planilha da conta, na versão do
   * texto em vigor (`src/content/legal/versoes.ts`).
   */
  'importacao_de_planilha',
  /**
   * Aceite do preço novo do Essencial mensal (R$ 47,90) por quem pagava menos que R$ 97 (decisões,
   * seção 21, migração da faixa). Não é obrigatório: sem ele, segue o preço de antes.
   */
  'preco_novo',
  /** O aviso do Completo de cortesia (seção 21) foi visto. Não é aceite de texto: só a marca. */
  'aviso_do_completo_de_cortesia',
  /**
   * Aceite do risco de usar o número principal da empresa num agente (RF16): por agente, com o
   * usuário e o texto mostrado (`aceites.vendedor_id`, `usuario_id`, `texto`).
   */
  'numero_principal',
] as const
export type TipoDeAceite = (typeof TIPOS_DE_ACEITE)[number]

/**
 * Passos da tela `/assinar` que a própria tela registra (`passos_do_pagamento`), para saber onde
 * quem não pagou parou. Um registro por conta e passo, com quantas vezes aconteceu.
 */
export const PASSOS_DO_PAGAMENTO = [
  /** O servidor entregou a página (antes do navegador carregar). Sem `visitou` depois: a tela quebrou. */
  'pagina_servida',
  'visitou',
  'escolheu_pix',
  'escolheu_cartao',
  'meio_indisponivel',
  // Pix Automático
  'pix_formulario',
  'pix_campos_invalidos',
  'pix_enviou',
  'pix_recusado',
  'pix_codigo',
  'pix_copiou',
  'pix_abriu_qr',
  'pix_conferiu',
  'pix_trocou_de_meio',
  // Cartão
  /**
   * Tocou na aba "Cartão" da tela de pagamento (#676). Com a aba, `escolheu_cartao` e
   * `cartao_formulario` também saem de quem só espiou: só olhou = este passo sem `cartao_digitou`.
   */
  'cartao_aba',
  'cartao_formulario',
  /**
   * Começou a preencher o cartão (#676): pôs o foco num campo do formulário (o quadro da
   * AbacatePay, o CPF ou o celular). Uma vez por formulário aberto.
   */
  'cartao_digitou',
  /**
   * Tentou pagar (#676): tudo preenchido, logo antes de trocar o cartão pelo token na AbacatePay
   * (antes da verificação do banco). É o par do `pix_enviou`. Uma vez por clique.
   */
  'cartao_tentou',
  'cartao_quadro_pronto',
  'cartao_quadro_falhou',
  'cartao_campos_invalidos',
  'cartao_token_falhou',
  'cartao_enviou',
  'cartao_recusado',
  'cartao_valor_mudou',
  'cartao_processando',
  // Os dois meios
  'voltou',
  'confirmado',
  /** Fechou ou saiu da página sem pagar. `detalhe`: a etapa em que estava. */
  'saiu',
] as const
export type PassoDoPagamento = (typeof PASSOS_DO_PAGAMENTO)[number]

/**
 * Por que o cliente saiu (`motivos_de_saida`): perguntado ao cancelar (tela da conta) e ao fazer o
 * reembolso que ele pediu (painel administrativo). A pergunta é opcional; pular não bloqueia nada.
 */
export const MOTIVOS_DE_SAIDA = [
  'preco',
  'poucas_respostas',
  'dificil_de_usar',
  'problema_no_whatsapp',
  'sem_tempo',
  'outra_ferramenta',
  'outro',
] as const
export type MotivoDeSaida = (typeof MOTIVOS_DE_SAIDA)[number]

/** Os motivos como o cliente lê, na ordem em que aparecem. */
export const ROTULOS_DOS_MOTIVOS_DE_SAIDA: Record<MotivoDeSaida, string> = {
  preco: 'Ficou caro para mim',
  poucas_respostas: 'Poucos clientes responderam',
  dificil_de_usar: 'Achei difícil de usar',
  problema_no_whatsapp: 'Problema com o meu WhatsApp',
  sem_tempo: 'Não tenho tempo para atender agora',
  outra_ferramenta: 'Vou usar outra ferramenta',
  outro: 'Outro motivo',
}

/**
 * Onde o motivo foi perguntado. `permanencia`: a pessoa ia cancelar e aceitou a oferta de desconto
 * para ficar (o motivo vale do mesmo jeito, mas ela não saiu).
 */
export const ORIGENS_DO_MOTIVO_DE_SAIDA = ['cancelamento', 'reembolso', 'permanencia'] as const
export type OrigemDoMotivoDeSaida = (typeof ORIGENS_DO_MOTIVO_DE_SAIDA)[number]

/**
 * Cada uma das 2 mensalidades com desconto da oferta de permanência (`descontos_de_permanencia`):
 * - `prevista`: ainda não cobrada. No cartão, a cobrança aberta com o desconto fica ligada a ela;
 * - `aplicada`: o cartão pagou a mensalidade com o desconto, ou o Pix Automático cobrou o valor
 *   cheio e a devolução do desconto está na fila única `devolucoes_de_pix`;
 * - `cancelada`: não vale mais (cancelamento, estorno, reembolso, ou o prazo passou).
 */
export const ESTADOS_DO_DESCONTO_DE_PERMANENCIA = ['prevista', 'aplicada', 'cancelada'] as const
export type EstadoDoDescontoDePermanencia = (typeof ESTADOS_DO_DESCONTO_DE_PERMANENCIA)[number]

/** Tamanho máximo do comentário livre. O que passar é cortado, nunca recusado. */
export const TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA = 500
