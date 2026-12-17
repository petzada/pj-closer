// O que as rotas de busca e de campanhas devolvem para as telas. Só tipos: pode ser importado por
// componente de navegador. O telefone do lead nunca sai do servidor.
import type {
  ClassificacaoDeSite,
  SituacaoDaVerificacao,
  VereditoDaTriagem,
} from '@shared/contratos/busca'
import type { EstadoDaCampanha, EstadoDoEnvio } from '@shared/contratos/campanha'
import type { EstagioDoFunil } from '@shared/contratos/funil'
import type { SituacaoDaCota } from '@shared/cotas/busca'
import type { SituacaoDoEstoque } from '@shared/cotas/estoque'
import type { SituacaoDaTriagem } from '@shared/places/busca'

/** Vendedor da conta, como as telas o mostram. */
export interface VendedorNaTela {
  id: string
  nome: string
}

/**
 * Uma empresa na lista da busca. Os campos da onda 2 das melhorias do feedback (nome para conversa,
 * nota, triagem) saem sempre preenchidos do servidor; são opcionais no tipo só para os dublês das
 * telas, que a task das telas da busca atualiza.
 */
export interface EmpresaDaBusca {
  id: string
  /** Nome como o Google informa (`leads.nome`). */
  nome: string
  /**
   * Nome como se fala na conversa (tema 9): o editado pelo usuário, o da IA ou, sem nenhum dos dois,
   * a limpeza por regra. É o campo que a tela deixa editar.
   */
  nomeNaConversa?: string
  /** O usuário já editou o nome (a IA não mexe mais nele). */
  nomeEditado?: boolean
  categoria: string | null
  cidade: string | null
  /**
   * Situação do site, para o selo (tema 2, item 4): `sem_site`, `so_rede_social` ou `com_site`. A
   * opção "Só empresas sem site" filtra antes.
   */
  grupo: ClassificacaoDeSite
  avaliacoes: number
  /** Nota média no Google (1 a 5), ou `null` sem avaliação. */
  nota?: number | null
  /**
   * Veredito da triagem de nicho (tema 2, item 1). `fora_do_ramo` vai para o grupo "Não parecem do
   * ramo", desmarcada; `do_ramo` e `sem_triagem` vêm marcadas.
   */
  triagem?: VereditoDaTriagem
  /** Motivo curto da triagem, ou `null`. */
  motivoDaTriagem?: string | null
  /** Já foi abordada ou já está em alguma campanha da conta: não pode ser escolhida de novo. */
  usada: boolean
  /**
   * Vendedor dono da empresa (seção 16): já abordada por ele, ou a mesma empresa (CNPJ) com outro
   * telefone. A tela mostra "Com o vendedor <nome>" e não deixa escolher para outro vendedor.
   * `null`: sem dono.
   */
  comVendedor?: VendedorNaTela | null
  /**
   * `false` quando a conferência de WhatsApp falhou na busca: a empresa pode ser escolhida, e o
   * PJ Closer confere o número de novo antes de mandar a primeira mensagem.
   */
  whatsappConfirmado: boolean
}

/** Por onde as empresas saíram numa busca nova, para a tela explicar uma busca vazia. */
export interface FunilNaTela {
  /** Com site próprio, tiradas pela opção "Só empresas sem site". */
  comSite: number
  /** Empresas consideradas (fora as repetidas no Google e as tiradas por terem site). */
  noFiltro: number
  semTelefone: number
  /** Já em contato com outro usuário ou que pediram para não receber mensagens. */
  indisponiveis: number
  semWhatsapp: number
  naoConfirmadas: number
}

/**
 * Resumo da seleção (tema 2, item 5), contando só as empresas que podem ser escolhidas (não usadas):
 * `prontas` vêm marcadas (`do_ramo` ou `sem_triagem`); `separadas` são as `fora_do_ramo`, com o
 * motivo de cada uma em `EmpresaDaBusca.motivoDaTriagem`.
 */
export interface ResumoDaBusca {
  prontas: number
  separadas: number
}

/** Resultado de uma busca (nova ou reaberta) pronto para a tela. */
export interface BuscaNaTela {
  buscaId: string
  nicho: string
  cidade: string
  /** `true` quando a busca foi reaberta da lista de buscas anteriores (não custou nada). */
  reaberta: boolean
  /**
   * Opção "Só empresas sem site" (issue #398): só vieram quem não tem site e quem só tem rede
   * social. A lista não agrupa por site; a opção só tira quem tem site próprio.
   */
  semSite: boolean
  /** Do mais avaliado para o menos. */
  empresas: EmpresaDaBusca[]
  /** Empresas abertas que o Google Maps devolveu, antes de qualquer filtro. */
  resultadosBrutos: number
  /** Uma página do Google falhou e a busca seguiu com as anteriores. */
  incompleta: boolean
  /**
   * Como foi a conferência de WhatsApp. Fora de `ok`, as empresas aparecem como "WhatsApp não
   * confirmado" em vez de sumirem.
   */
  verificacao: SituacaoDaVerificacao
  /** Só em busca nova. `null` na busca reaberta. */
  funil: FunilNaTela | null
  resumo?: ResumoDaBusca
  /**
   * Como foi a triagem da IA nesta busca (`feita`, `falhou` ou `sem_ia`). `null` na busca
   * reaberta: os vereditos gravados valem.
   */
  triagem?: SituacaoDaTriagem | null
  /** Uso da cota do mês depois desta busca. Só em busca nova. */
  cota?: SituacaoDaCota
}

/** `GET /api/busca`: as buscas já feitas e o estoque de leads, que diz se a busca nova trava. */
export interface BuscasAnterioresNaTela {
  buscas: BuscaAnterior[]
  estoque: SituacaoDoEstoque
  /**
   * Como a opção "Só empresas sem site" abre na busca nova (tema 2, item 3): a última escolha da
   * conta ou, se nunca escolheu, ligada para quem vende site, landing page ou presença online.
   */
  semSitePadrao?: boolean
}

/** `PATCH /api/busca/empresas/[id]/nome`: o nome para conversa gravado. */
export interface NomeEditado {
  id: string
  nomeNaConversa: string
  nomeEditado: true
}

/** Uma busca do Google já feita, com o que ainda dá para aproveitar dela. */
export interface BuscaAnterior {
  buscaId: string
  nicho: string
  cidade: string
  feitaEm: number
  /** Empresas desta busca que ainda não foram abordadas nem estão em campanha. */
  naoUsadas: number
}

export interface AndamentoNaTela {
  naFila: number
  abordados: number
  responderam: number
  interessadas: number
  fechadas: number
  perdidas: number
}

/**
 * Por que a campanha espera sem envio, mesmo ativa: o vendedor dela está fora de vigor (adicional
 * vencido, encerrado ou ainda sem pagamento). Quem para o envio é o motor; a tela só explica.
 */
export type EsperaDaCampanha = 'vendedor_fora_de_vigor'

export interface CampanhaNaTela {
  id: string
  /** Toda campanha pertence a um vendedor (seção 16). */
  vendedor: VendedorNaTela
  /** `null`: segue o estado de sempre. */
  espera: EsperaDaCampanha | null
  nome: string
  estilo: string
  /** A primeira mensagem sai do texto escrito pelo usuário, não do estilo. */
  mensagemPropria: boolean
  estado: EstadoDaCampanha
  andamento: AndamentoNaTela
  /** Em foco (até 2 por vendedor): recebe as abordagens novas, alternada com a outra em foco. */
  emFoco: boolean
  /** Quando entrou em foco sozinha (uma vaga abriu). A tela avisa por alguns dias. */
  focoAutomaticoEm: number | null
}

export interface EmpresaDaCampanha {
  leadId: string
  nome: string
  /** O nome que vai na conversa (tema 9): é o que a tela mostra e o que o usuário pode editar. */
  nomeNaConversa: string
  categoria: string | null
  cidade: string | null
  estado: EstadoDoEnvio
  motivoDoCancelamento: string | null
  enviadoEm: number | null
  conversaId: string | null
  estagio: EstagioDoFunil | null
  /** O usuário salvou a mensagem desta empresa na fila (selo "Mensagem sua"). */
  mensagemEditada: boolean
}

/** Quantas empresas entraram na fila e quantas ficaram de fora por já terem sido usadas. */
export interface ResultadoDeAdicionar {
  campanhaId: string
  nomeDaCampanha: string
  adicionados: number
  ignorados: number
}

/** Corpo de toda resposta de erro das rotas: mensagem pronta para a tela. */
export interface ErroDaApi {
  erro: string
  codigo?: string
}
