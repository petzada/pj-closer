// Agente: identidade, cadência, qualificação e ICP (RF4, RF5, RF9, RF15, RF18, RF19, RF27).
// Dono: E4 (Agentes e número); o ICP é preenchido pelo E2 (onboarding) e lido pelo E3 (busca).
// O agente é a tabela herdada `vendedores` (M0.3).
import type { PorteDaReceita } from './receita'
import type { Instante } from './tempo'
import type { IdUsuarioDaConta } from './usuarios-da-conta'
import type { IdVendedor } from './vendedor'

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

/** Veredito do modelo sobre a resposta a uma pergunta de qualificação (RF27). */
export const VEREDITOS_DA_QUALIFICACAO = ['pendente', 'passou', 'nao_passou'] as const
export type VereditoDaQualificacao = (typeof VEREDITOS_DA_QUALIFICACAO)[number]

/**
 * Resposta do lead a uma pergunta de qualificação, como fica gravada na conversa
 * (`conversas.qualificacao`), na ordem das perguntas do perfil. `resposta` nula: ainda sem resposta.
 */
export interface RespostaDeQualificacao {
  resposta: string | null
  veredito: VereditoDaQualificacao
}

/** Opção de Simples Nacional no ICP. O MEI é um porte (`mei` em `PorteDaReceita`). */
export const SIMPLES_NO_ICP = ['qualquer', 'optante', 'nao_optante'] as const
export type SimplesNoIcp = (typeof SIMPLES_NO_ICP)[number]

export const MATRIZ_OU_FILIAL_NO_ICP = ['qualquer', 'matriz', 'filial'] as const
export type MatrizOuFilialNoIcp = (typeof MATRIZ_OU_FILIAL_NO_ICP)[number]

/** Presença de site (dado do Maps ou da leitura do site). */
export const SITE_NO_ICP = ['qualquer', 'com_site', 'sem_site'] as const
export type SiteNoIcp = (typeof SITE_NO_ICP)[number]

/**
 * Região do ICP (RF9). Vale a união: UFs inteiras, municípios e um raio em volta de um município.
 * O CEP digitado vira município na tela e nunca é gravado (herdado, R6.3c).
 */
export interface RegiaoDoIcp {
  /** Siglas (`SP`). */
  ufs: string[]
  /** Códigos de município da Receita (`municipios.codigo`, não é o do IBGE). */
  municipios: string[]
  /** Raio em quilômetros em volta do município central. `null`: sem raio. */
  raio: { municipio: string; km: number } | null
}

/**
 * ICP do agente (RF4, RF5, RF9), gravado em `perfis_dos_vendedores.icp`. O E2 monta (proposta da
 * IA corrigida pela pessoa), o E3 traduz em busca na Receita, no Maps e no site.
 *
 * `null` em limite numérico: sem limite. Lista vazia em `cnaes` ou `portes` não é aceita pela
 * tela (a busca precisa de ao menos um). Mudar o formato pede `versao` nova: o JSON já gravado
 * continua valendo até ser regravado.
 */
export interface IcpDoAgente {
  versao: 1
  /** CNAEs principais, só dígitos (`6920601`). A tela sugere a partir do setor. */
  cnaes: string[]
  regiao: RegiaoDoIcp
  /** Portes incluídos. MEI fica fora por padrão (RF9). */
  portes: PorteDaReceita[]
  /** Idade da empresa, em meses, desde a abertura. */
  idadeMinimaMeses: number | null
  idadeMaximaMeses: number | null
  /** Capital social em centavos. */
  capitalMinimoCentavos: number | null
  capitalMaximoCentavos: number | null
  simples: SimplesNoIcp
  matrizOuFilial: MatrizOuFilialNoIcp
  site: SiteNoIcp
  /** Nota mínima no Google Maps (1 a 5). Empresa sem ficha no Maps passa quando é `null`. */
  notaMinimaNoMaps: number | null
  /** Avaliações mínimas no Google Maps. */
  avaliacoesMinimasNoMaps: number | null
}

/** O registro do aceite do número principal de um agente (RF16, D2.2, D4.2). */
export interface AceiteDoNumeroPrincipal {
  vendedorId: IdVendedor
  /** Quem aceitou: a linha do gestor em `usuarios_da_conta`. */
  usuarioId: IdUsuarioDaConta
  versao: string
  /** O texto mostrado no aceite, por extenso. */
  texto: string
  aceitoEm: Instante
}

/**
 * Onde os aceites do número principal ficam (`aceites`, tipo `numero_principal`, por agente). A
 * implementação nasce presa à conta: `registroDeAceitesDoNumeroPrincipal` em
 * `shared/db/repos/aceites/numero-principal.ts`.
 */
export interface RegistroDeAceitesDoNumeroPrincipal {
  /**
   * Grava o aceite. Repetir com o mesmo agente e a mesma versão devolve o primeiro, sem mudar a
   * data nem o usuário.
   */
  registrar(aceite: AceiteDoNumeroPrincipal): Promise<AceiteDoNumeroPrincipal>
  /** O aceite mais recente do agente, ou `null`. */
  doAgente(vendedorId: IdVendedor): Promise<AceiteDoNumeroPrincipal | null>
}
