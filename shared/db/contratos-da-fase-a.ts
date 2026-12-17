// Valores fechados e formatos JSON das tabelas da fase A (M0.3, PRD seção 9).
//
// DUBLÊ: o lugar destes tipos é `shared/contratos/`, que a M0.3 não pode tocar. A M0.4 (contratos)
// leva cada lista para o arquivo de contrato do seu domínio (desfecho, aprovação, garantia, roleta,
// agenda...) e este arquivo passa a só reexportar de lá, até sair. Fora de `shared/db/`, importe
// daqui só enquanto a M0.4 não chega.
//
// Como no resto do esquema, nenhum destes valores vira `check` no banco: acrescentar um valor é só
// mudar a lista (sem migration).
import type { IdConta } from '../contratos/conta'

// ---------------------------------------------------------------------------------------------
// Conta, usuários e papéis (RF1, RF2, RF3)
// ---------------------------------------------------------------------------------------------

/** Identificador de `usuarios_da_conta.id`. O gestor dono da conta tem o mesmo id da conta. */
export type IdUsuarioDaConta = string & { readonly __marca: 'IdUsuarioDaConta' }

/** Marca um texto como identificador de usuário da conta. Use só com valor do banco ou conferido. */
export function idUsuarioDaConta(valor: string): IdUsuarioDaConta {
  if (!valor) throw new Error('Identificador de usuário da conta vazio.')
  return valor as IdUsuarioDaConta
}

/** O usuário que nasceu com a conta (o gestor que a criou) tem o mesmo id da conta. */
export function gestorPrincipalDa(contaId: IdConta): IdUsuarioDaConta {
  return idUsuarioDaConta(contaId)
}

/** `gestor` configura e vê tudo; `responsavel` vê e conduz só o que é dele (RF2). */
export const PAPEIS_NA_CONTA = ['gestor', 'responsavel'] as const
export type PapelNaConta = (typeof PAPEIS_NA_CONTA)[number]

/** `convidado`: convite enviado, sem login ainda (RF3). `removido`: fica como histórico. */
export const ESTADOS_DO_USUARIO_DA_CONTA = ['convidado', 'ativo', 'removido'] as const
export type EstadoDoUsuarioDaConta = (typeof ESTADOS_DO_USUARIO_DA_CONTA)[number]

// ---------------------------------------------------------------------------------------------
// Agente, identidade e cadência (RF15, RF16, RF18, RF19, RF27, RF28)
// ---------------------------------------------------------------------------------------------

/** Como o agente se apresenta (RF18). Nos dois, nunca afirma ser humano. */
export const IDENTIDADES_DO_AGENTE = ['pessoa_da_empresa', 'assistente'] as const
export type IdentidadeDoAgente = (typeof IDENTIDADES_DO_AGENTE)[number]

/** Canal de um passo da cadência. Fase A: só WhatsApp; e-mail e ligação entram na fase B. */
export const CANAIS_DA_CADENCIA = ['whatsapp'] as const
export type CanalDaCadencia = (typeof CANAIS_DA_CADENCIA)[number]

/** Abertura e até 2 retomadas na fase A (RF19). */
export const TIPOS_DE_PASSO_DA_CADENCIA = ['abertura', 'retomada'] as const
export type TipoDePassoDaCadencia = (typeof TIPOS_DE_PASSO_DA_CADENCIA)[number]

/**
 * Pergunta de qualificação (RF27) e o critério de corte, em texto. `null`: segue com qualquer
 * resposta.
 */
export interface PerguntaDeQualificacao {
  pergunta: string
  corte: string | null
}

/**
 * ICP do agente (RF4, RF5, RF9): filtros da Receita, do Maps e do site. Formato aberto até o E3
 * fechar os filtros novos; a M0.4 ou o E3.1 trocam por um tipo fechado.
 */
export type IcpDoAgente = Record<string, unknown>

// ---------------------------------------------------------------------------------------------
// Base de empresas (RF10, RF11, RF12, RF13, RF59)
// ---------------------------------------------------------------------------------------------

/** De onde veio cada dado do lead (RF59). Um lead pode juntar mais de uma origem. */
export const ORIGENS_DO_DADO = ['receita', 'maps', 'site', 'importacao', 'inbound'] as const
export type OrigemDoDado = (typeof ORIGENS_DO_DADO)[number]

/**
 * Validação do lead antes de contar na cota (RF12). Só `valida` consome cota; `invalida`, `inativa`
 * e `contador` nunca. `pendente`: ainda não conferido.
 */
export const ESTADOS_DA_VALIDACAO = [
  'pendente',
  'valida',
  'invalida',
  'inativa',
  'contador',
] as const
export type EstadoDaValidacao = (typeof ESTADOS_DA_VALIDACAO)[number]

/** Por que a empresa está oculta na conta: excluída à mão, ou cliente atual importado (RF13). */
export const MOTIVOS_DA_EMPRESA_OCULTA = ['excluida', 'cliente_da_conta'] as const
export type MotivoDaEmpresaOculta = (typeof MOTIVOS_DA_EMPRESA_OCULTA)[number]

// ---------------------------------------------------------------------------------------------
// Agenda e desfechos (RF32 a RF34, RF39 a RF41, RF75)
// ---------------------------------------------------------------------------------------------

/** Fase A: Google. Outlook na fase C. */
export const PROVEDORES_DE_AGENDA = ['google'] as const
export type ProvedorDeAgenda = (typeof PROVEDORES_DE_AGENDA)[number]

/** `expirada`: o provedor recusou o token; o responsável reconecta. */
export const ESTADOS_DA_AGENDA = ['conectada', 'expirada', 'removida'] as const
export type EstadoDaAgenda = (typeof ESTADOS_DA_AGENDA)[number]

/** Fase A: reunião. Orçamento na fase B, venda no chat na C. */
export const TIPOS_DE_DESFECHO = ['reuniao'] as const
export type TipoDeDesfecho = (typeof TIPOS_DE_DESFECHO)[number]

/**
 * Ciclo da reunião até a hora marcada. `sem_responsavel`: a roleta não achou ninguém (RF39).
 * `encerrado`: já tem resultado.
 */
export const ESTADOS_DO_DESFECHO = [
  'marcado',
  'confirmado',
  'remarcado',
  'cancelado',
  'sem_responsavel',
  'encerrado',
] as const
export type EstadoDoDesfecho = (typeof ESTADOS_DO_DESFECHO)[number]

/**
 * Estados em que o desfecho ainda está aberto: no máximo um aberto por conversa (índice único
 * parcial `desfechos_conversa_aberto_uq`). Para remarcar, a anterior sai de aberta no mesmo lote.
 */
export const ESTADOS_ABERTOS_DO_DESFECHO = [
  'marcado',
  'confirmado',
  'remarcado',
  'sem_responsavel',
] as const satisfies readonly EstadoDoDesfecho[]

/** O que o responsável marca depois da reunião (RF41). */
export const RESULTADOS_DO_DESFECHO = [
  'aconteceu',
  'nao_apareceu',
  'reuniao_ruim',
  'proposta',
  'fechou',
  'perdeu',
] as const
export type ResultadoDoDesfecho = (typeof RESULTADOS_DO_DESFECHO)[number]

/** Motivo obrigatório da reunião ruim (RF75). Reunião ruim não conta no painel nem na garantia. */
export const MOTIVOS_DA_REUNIAO_RUIM = [
  'nao_decide',
  'fora_do_perfil',
  'sem_necessidade',
  'sem_orcamento',
  'outro',
] as const
export type MotivoDaReuniaoRuim = (typeof MOTIVOS_DA_REUNIAO_RUIM)[number]

// ---------------------------------------------------------------------------------------------
// Conversa (RF23, RF29)
// ---------------------------------------------------------------------------------------------

/** Resposta do agente esperando o gestor nas 20 primeiras conversas (RF29). */
export const ESTADOS_DA_APROVACAO = [
  'pendente',
  'aprovada',
  'editada',
  'recusada',
  'expirada',
] as const
export type EstadoDaAprovacao = (typeof ESTADOS_DA_APROVACAO)[number]

/** Fase A: só WhatsApp (RF23). Chat no site e formulário na B, Instagram na C. */
export const CANAIS_DE_INBOUND = ['whatsapp'] as const
export type CanalDeInbound = (typeof CANAIS_DE_INBOUND)[number]

/** `ignorada`: contato suprimido, bloqueado ou fora do que o agente atende. */
export const ESTADOS_DA_ENTRADA_INBOUND = ['recebida', 'respondida', 'ignorada'] as const
export type EstadoDaEntradaInbound = (typeof ESTADOS_DA_ENTRADA_INBOUND)[number]

// ---------------------------------------------------------------------------------------------
// Onboarding (RF4, RF65)
// ---------------------------------------------------------------------------------------------

/** Uma fala da conversa simulada. Nada disso é enviado (RF65). */
export interface FalaSimulada {
  autor: 'agente' | 'lead'
  texto: string
}

/** O que tem teto por IP e por dia antes do pagamento (RF4, seção 8). */
export const ITENS_DE_USO_POR_IP = ['leitura_de_site', 'redacao', 'simulacao'] as const
export type ItemDeUsoPorIp = (typeof ITENS_DE_USO_POR_IP)[number]

// ---------------------------------------------------------------------------------------------
// Resultado e comercial (RF48, RF54)
// ---------------------------------------------------------------------------------------------

/** Eventos que o webhook da conta recebe (RF48). */
export const EVENTOS_DO_WEBHOOK = ['desfecho_criado', 'resultado_marcado'] as const
export type EventoDoWebhook = (typeof EVENTOS_DO_WEBHOOK)[number]

/** `desistiu`: passou do teto de novas tentativas. */
export const ESTADOS_DA_ENTREGA_DE_WEBHOOK = ['pendente', 'entregue', 'falhou', 'desistiu'] as const
export type EstadoDaEntregaDeWebhook = (typeof ESTADOS_DA_ENTREGA_DE_WEBHOOK)[number]

/** Retrato das condições da garantia (RF54), regravado a cada conferência. */
export interface CondicoesDaGarantia {
  icpAprovado: boolean
  /** Número conectado o mês inteiro, salvo queda avisada. */
  numeroConectado: boolean
  agendaConectada: boolean
  /** Empresas abordadas no mês (a condição pede ao menos 300). */
  abordadas: number
}

/**
 * Garantia do 1º mês (RF54). `em_andamento`: mês correndo. `com_reuniao`: teve reunião boa (sem
 * direito). `sem_condicoes`: não cumpriu as condições. `cumprida`: cumpriu e chegou ao fim sem
 * reunião boa (pode pedir). `pedida`, `devolvida`: o pedido e a devolução manual do fundador.
 * `fora_do_prazo`: cumpriu e não pediu em 7 dias.
 */
export const ESTADOS_DA_GARANTIA = [
  'em_andamento',
  'com_reuniao',
  'sem_condicoes',
  'cumprida',
  'pedida',
  'devolvida',
  'fora_do_prazo',
] as const
export type EstadoDaGarantia = (typeof ESTADOS_DA_GARANTIA)[number]

// ---------------------------------------------------------------------------------------------
// LGPD (RF60)
// ---------------------------------------------------------------------------------------------

/** Pedido da página pública de remoção: o bloqueio vale na hora; a confirmação, em até 48 h. */
export const ESTADOS_DO_PEDIDO_DE_REMOCAO = ['recebido', 'confirmado'] as const
export type EstadoDoPedidoDeRemocao = (typeof ESTADOS_DO_PEDIDO_DE_REMOCAO)[number]
