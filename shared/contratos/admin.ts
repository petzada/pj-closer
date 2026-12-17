// Ações do painel administrativo (só o fundador) e o registro de auditoria delas. Toda ação que
// muda algo numa conta de cliente ou numa regra da plataforma grava uma linha em
// `acoes_administrativas` (tabela global: a auditoria não some quando a conta é apagada).
import type { CicloDaAssinatura } from './assinatura'
import type { IdConta } from './conta'
import type { Instante } from './tempo'

export const TIPOS_DE_ACAO_ADMINISTRATIVA = [
  'pausar_envios',
  'retomar_envios',
  'remover_bloqueio',
  'isentar_conta',
  'remover_isencao',
  'marcar_teste',
  'desmarcar_teste',
  'abrir_vagas_de_fundador',
  'fechar_vagas_de_fundador',
  'reembolsar_conta',
  'conceder_trial',
  'encerrar_trial',
  'revisar_avisos',
  'liberar_oferta',
  'recusar_oferta',
  'registrar_devolucao_do_desconto',
  'registrar_devolucao_de_pix',
  'ligar_receita',
  'desligar_receita',
  'mudar_vendedores_adicionais',
  'liberar_vendedor',
  'remover_vendedor',
  'reembolsar_adicional',
  'ligar_plano_anual',
  'desligar_plano_anual',
  'apagar_empresa',
  'excluir_conta',
  'ligar_planos',
  'desligar_planos',
  'conferir_pix_nao_confirmado',
  'registrar_devolucao_a_mao',
] as const
/**
 * `pausar_envios` / `retomar_envios`: pausa (motivo `administracao`) e retomada dos envios de uma
 * conta. `remover_bloqueio`: tira um número da lista de bloqueio global. `isentar_conta` /
 * `remover_isencao`: acesso sem cobrança para uma conta. `marcar_teste` / `desmarcar_teste`: conta
 * de teste, fora de todos os números do painel. `abrir_vagas_de_fundador` /
 * `fechar_vagas_de_fundador`: reabria ou fechava o lote do preço de fundador, que acabou com o
 * preço único (29/11/2026); nada novo grava esses tipos, ficam para o histórico. `reembolsar_conta`:
 * devolve o último pagamento, para a cobrança e encerra o acesso. `conceder_trial` /
 * `encerrar_trial`: acesso completo sem pagar por um prazo. `revisar_avisos`: os avisos do
 * provedor recebidos até agora saem dos alertas. `liberar_oferta` / `recusar_oferta`: decisão do
 * fundador na revisão de ofertas, que saiu (#210). Nada novo grava esses tipos; ficam só para o
 * histórico de auditoria já gravado continuar legível.
 * `registrar_devolucao_do_desconto`: o fundador devolveu pela Woovi o desconto de permanência de uma
 * parcela do Pix Automático; nada novo grava (a pendência mora na fila única), fica para o histórico.
 * `registrar_devolucao_de_pix`: "Já devolvi" numa devolução parcial de Pix feita à mão (desconto de
 * permanência). Também não passa por `AcaoAdministrativa` (`shared/db/repos/devolucoes`).
 * `ligar_receita` / `desligar_receita`: chave de lançamento das empresas novas
 * (`configuracoes.receita_ligada`); grava `mudarChaveDaReceita`, em `shared/db/repos/receita`.
 * `mudar_vendedores_adicionais`: chave de lançamento do vendedor adicional
 * (`configuracoes.vendedores_adicionais`: `desligado`, `cartao` ou `cartao_e_pix`), com o valor
 * anterior e o novo no detalhe. `liberar_vendedor` / `remover_vendedor`: vaga de vendedor adicional
 * sem cobrança dada ou tirada pelo fundador (fora do MRR). `reembolsar_adicional`: devolve o último
 * pagamento de um vendedor adicional e encerra só ele. Gravam `shared/db/repos/adicionais` e
 * `shared/pagamento/adicionais` (seção 16).
 * `ligar_plano_anual` / `desligar_plano_anual`: chave de lançamento do plano anual
 * (`configuracoes.plano_anual`); grava `mudarChaveDoPlanoAnual`, em `shared/db/repos/assinaturas`.
 * `apagar_empresa`: pedido de apagamento de uma empresa abordada (LGPD), atendido pelo painel; o
 * detalhe guarda o pedido (telefone ou CNPJ), os CNPJs suprimidos, os telefones bloqueados e as
 * contagens do que saiu. Grava `shared/db/repos/admin/apagamento`.
 * `excluir_conta`: o próprio usuário pediu a exclusão da conta na Conta (tema 11 das melhorias do
 * feedback). Sem dado pessoal: `contaAlvo` e `telefone` ficam nulos, e o autor é `usuario`, não o
 * fundador. O detalhe guarda só contagens do que o expurgo apagou.
 * `ligar_planos` / `desligar_planos`: chave de lançamento dos planos Essencial e Completo
 * (`configuracoes.planos`, seção 20); grava `mudarChaveDosPlanos`, em `shared/db/repos/assinaturas`.
 * `conferir_pix_nao_confirmado` / `registrar_devolucao_a_mao`: "Já conferi" numa recorrência do Pix
 * não confirmada e "Já devolvi" num pagamento para devolver à mão, na fila "Para fazer" do painel
 * novo. Gravam `shared/db/repos/admin/marcas-da-fila`, no mesmo lote da marca e só na primeira vez.
 */
export type TipoDeAcaoAdministrativa = (typeof TIPOS_DE_ACAO_ADMINISTRATIVA)[number]

/** Tamanho máximo da justificativa que o fundador escreve ao agir. */
export const TAMANHO_MAXIMO_DA_JUSTIFICATIVA = 500

/** O que o painel pede. A conta e o telefone vêm do pedido; o autor sai sempre da sessão. */
export type AcaoAdministrativa =
  | { tipo: 'pausar_envios'; contaAlvo: IdConta; justificativa?: string }
  | { tipo: 'retomar_envios'; contaAlvo: IdConta; justificativa?: string }
  /** `telefone`: só dígitos, com DDI, como na lista de bloqueio. */
  | { tipo: 'remover_bloqueio'; telefone: string; justificativa?: string }
  | { tipo: 'isentar_conta'; contaAlvo: IdConta; justificativa?: string }
  | { tipo: 'remover_isencao'; contaAlvo: IdConta; justificativa?: string }
  | { tipo: 'marcar_teste'; contaAlvo: IdConta; justificativa?: string }
  | { tipo: 'desmarcar_teste'; contaAlvo: IdConta; justificativa?: string }
  /** `dias`: de 1 a 30. `repetir`: confirma um segundo trial para a mesma conta. */
  | {
      tipo: 'conceder_trial'
      contaAlvo: IdConta
      dias: number
      repetir?: boolean
      justificativa?: string
    }
  | { tipo: 'encerrar_trial'; contaAlvo: IdConta; justificativa?: string }
  | { tipo: 'revisar_avisos'; justificativa?: string }

/**
 * Contexto gravado com a ação, para a auditoria se explicar sozinha. Campos livres além destes são
 * aceitos (a coluna é JSON), mas nunca segredo nem conteúdo de conversa.
 */
export interface DetalheDaAcaoAdministrativa {
  /** Justificativa escrita pelo fundador. */
  justificativa?: string
  /** `remover_bloqueio`: motivo e conta de origem do bloqueio que saiu. */
  motivoDoBloqueio?: string
  origemDoBloqueio?: string | null
  /** `pausar_envios` / `retomar_envios`: como os envios estavam antes da ação. */
  pausaAnterior?: string | null
  /**
   * `pausar_envios`: desde quando valia a pausa anterior. A pausa da administração entra por cima
   * da que existir; a retomada lê estes dois campos para devolver a conta ao estado de antes.
   */
  pausadaDesde?: number | null
  /** `retomar_envios`: a pausa que voltou a valer (`null` = os envios voltaram). */
  pausaDevolvida?: string | null
  [campo: string]: unknown
}

/** Uma linha de `acoes_administrativas`. */
export interface RegistroDeAcaoAdministrativa {
  id: string
  tipo: TipoDeAcaoAdministrativa
  /** Conta afetada (`pausar_envios`, `retomar_envios`). Texto simples: não é chave estrangeira. */
  contaAlvo: string | null
  /** Número afetado (`remover_bloqueio`). */
  telefone: string | null
  detalhe: DetalheDaAcaoAdministrativa | null
  /** Conta do fundador que fez a ação. */
  autor: string
  criadoEm: Instante
}

/**
 * O plano de uma assinatura paga, como o painel mostra na ficha e nas listas (seção 17): "Anual ·
 * R$ 342 · 3x" ou "Mensal · R$ 97". `precoCentavos` é o preço gravado do ciclo (o do ano no anual);
 * `parcelas`, as do último pagamento do anual (sempre 1 no mensal).
 */
export interface PlanoNoPainel {
  ciclo: CicloDaAssinatura
  precoCentavos: number
  parcelas: number
}
