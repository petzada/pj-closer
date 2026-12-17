// Base de empresas (RF5, RF10, RF11, RF12, RF13, RF59, RF64). Dono: E3 (Base e busca).
//
// Interface E3 → E2: `BuscaDeEmpresas` dá ao onboarding o total do ICP e a amostra (RF5) e a
// parcela com WhatsApp verificado (RF64). Dublê para teste: `buscaDeEmpresasDeTeste` em
// `./dubles`.
import type { IcpDoAgente } from './agentes'
import type { PorteDaReceita } from './receita'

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

/** Uma empresa da amostra do ICP (RF5, RF65). Só o que a tela e a simulação precisam. */
export interface EmpresaDaAmostra {
  /** Só dígitos, 14. */
  cnpj: string
  /** Nome para a conversa (fantasia, ou a razão social limpa). */
  nome: string
  razaoSocial: string
  cnae: string
  /** Descrição do CNAE principal. */
  atividade: string
  porte: PorteDaReceita
  municipio: string
  uf: string
  /** Nome do sócio-administrador do QSA (RF10). `null` quando não há. */
  decisor: string | null
  site: string | null
  /** `true` com o WhatsApp verificado; `false` sem WhatsApp; `null` ainda não conferido. */
  whatsappVerificado: boolean | null
  origens: OrigemDoDado[]
}

/** O que a busca devolve para o ICP. Não consome cota nem grava leads. */
export interface AmostraDoIcp {
  /** Empresas no ICP, já sem as suprimidas e as ocultas da conta. */
  total: number
  /** Até o tamanho pedido. */
  empresas: EmpresaDaAmostra[]
  /**
   * Parcela da amostra com WhatsApp verificado (0 a 1), base da estimativa do RF64. `null` com a
   * amostra vazia ou sem nenhuma verificação.
   */
  parcelaComWhatsapp: number | null
}

/**
 * Interface E3 → E2 (RF5, RF64). A implementação nasce presa a uma conta (tira as empresas ocultas
 * dela e as suprimidas de todas).
 */
export interface BuscaDeEmpresas {
  /** Total do ICP e uma amostra de até `tamanho` empresas. Repetir com o mesmo ICP é seguro. */
  amostra(icp: IcpDoAgente, tamanho: number): Promise<AmostraDoIcp>
}
