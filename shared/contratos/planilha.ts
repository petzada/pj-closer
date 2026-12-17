// Importar e exportar planilha (decisões do fundador, 08/12/2026,
// `docs/prd.md`, tema 7). Contrato comum das tasks 3.1 (rota e travas da
// importação), 3.2 (telas da importação) e 3.3 (exportação).
//
// A planilha (`.csv` ou `.xlsx`) é lida só no navegador: o `.csv` sem dependência, o `.xlsx` pelo
// `read-excel-file` (entrada `read-excel-file/browser`, carregada sob demanda com `import()`), nunca
// no Worker. O servidor recebe as linhas já separadas (`PedidoDeImportacao`) e valida tudo de novo:
// o arquivo é dado não confiável e o navegador pode mentir.
import type { InicioDaCampanha } from './campanha'
import { PREFIXO_DO_LUGAR_DA_RECEITA } from './receita'

// ---------------------------------------------------------------------------------------------
// Origem do lead importado (tema 7, item 7)
// ---------------------------------------------------------------------------------------------

/** `lugar_id` do lead importado: `planilha:<telefone>` (só dígitos, com DDI). */
export const PREFIXO_DO_LUGAR_DA_PLANILHA = 'planilha:'
export function lugarIdDaPlanilha(telefone: string): string {
  return `${PREFIXO_DO_LUGAR_DA_PLANILHA}${telefone}`
}

/**
 * O `lugar_id` é um id de lugar do Google Maps? Não para os sintéticos da Receita (`receita:`) e da
 * planilha (`planilha:`). Quem monta link ou pede detalhe ao Google confere antes.
 */
export function ehLugarDoGoogle(lugarId: string | null | undefined): lugarId is string {
  return (
    !!lugarId &&
    !lugarId.startsWith(PREFIXO_DO_LUGAR_DA_RECEITA) &&
    !lugarId.startsWith(PREFIXO_DO_LUGAR_DA_PLANILHA)
  )
}

// ---------------------------------------------------------------------------------------------
// Importação: arquivo, colunas e tetos (tema 7, itens 3 e 5)
// ---------------------------------------------------------------------------------------------

/** Extensões aceitas (o navegador confere também o conteúdo: `.xlsx` é um zip). */
export const EXTENSOES_DA_PLANILHA = ['.csv', '.xlsx'] as const
export type ExtensaoDaPlanilha = (typeof EXTENSOES_DA_PLANILHA)[number]

/** Tamanho máximo do arquivo lido no navegador (5 MB): 500 linhas cabem com folga. */
export const TAMANHO_MAXIMO_DO_ARQUIVO_DA_PLANILHA = 5 * 1024 * 1024

/** Empresas por planilha (linhas com dados, sem o cabeçalho). Acima disso, a tela recusa. */
export const MAXIMO_DE_EMPRESAS_POR_PLANILHA = 500

/**
 * Empresas importadas esperando envio por conta (itens `pendente` da fila em campanhas de
 * `planilha`). Acima disso, a tela pede para esperar a fila andar ou contratar outro vendedor.
 */
export const MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA = 1000

/** Colunas que o usuário liga às da planilha. Obrigatórias: `nome` e `telefone`. */
export const COLUNAS_DA_IMPORTACAO = ['nome', 'telefone', 'cidade', 'ramo', 'observacao'] as const
export type ColunaDaImportacao = (typeof COLUNAS_DA_IMPORTACAO)[number]
export const COLUNAS_OBRIGATORIAS_DA_IMPORTACAO: readonly ColunaDaImportacao[] = [
  'nome',
  'telefone',
]

export const NOME_DA_COLUNA_DA_IMPORTACAO: Record<ColunaDaImportacao, string> = {
  nome: 'Nome',
  telefone: 'Telefone',
  cidade: 'Cidade',
  ramo: 'Ramo',
  observacao: 'Observação',
}

/**
 * Cabeçalhos que sugerem cada coluna (comparados sem acento, sem caixa e sem espaço nas pontas). O
 * usuário confirma a sugestão antes de importar.
 */
export const CABECALHOS_SUGERIDOS: Record<ColunaDaImportacao, readonly string[]> = {
  nome: ['nome', 'empresa', 'nome da empresa', 'razao social', 'nome fantasia', 'cliente'],
  telefone: ['telefone', 'whatsapp', 'celular', 'fone', 'tel', 'numero', 'contato'],
  cidade: ['cidade', 'municipio', 'localidade'],
  ramo: ['ramo', 'nicho', 'segmento', 'atividade', 'categoria', 'setor'],
  observacao: ['observacao', 'observacoes', 'obs', 'anotacao', 'anotacoes', 'nota', 'notas'],
}

/**
 * Tamanho máximo de cada campo, em caracteres, depois de tirar os espaços das pontas. O telefone é
 * o texto cru da planilha, antes da normalização (`shared/places/telefone.ts`).
 */
export const LIMITES_DA_IMPORTACAO: Record<ColunaDaImportacao, number> = {
  nome: 120,
  telefone: 40,
  cidade: 80,
  ramo: 80,
  observacao: 500,
}

/** Uma linha da planilha como o navegador manda (campos já cortados nos limites). */
export interface LinhaDaPlanilha {
  /** Número da linha na planilha (1 = cabeçalho), para o resumo apontar onde está o problema. */
  linha: number
  nome: string
  telefone: string
  cidade?: string | null
  ramo?: string | null
  observacao?: string | null
}

/** `POST` da importação: a planilha inteira vira uma campanha própria (tema 7, item 2). */
export interface PedidoDeImportacao {
  /** Vendedor da campanha (conferido contra a conta da sessão). */
  vendedorId: string
  /** Nome da campanha (o padrão sugerido pela tela é o nome do arquivo). */
  nomeDaCampanha: string
  /** Estilo da abordagem, como na campanha de busca. */
  estilo: string
  inicio: InicioDaCampanha
  /** Até `MAXIMO_DE_EMPRESAS_POR_PLANILHA` linhas. */
  linhas: LinhaDaPlanilha[]
  /**
   * Aceite da primeira importação (`aceites`, tipo `importacao_de_planilha`). Obrigatório enquanto a
   * conta não tiver o aceite gravado na versão em vigor; depois, ignorado.
   */
  aceite?: boolean
}

/**
 * Por que uma linha ficou de fora (tema 7, item 6). Sem expor a trava de outra conta:
 * - `telefone_invalido`: não vira número de celular brasileiro;
 * - `repetida`: repetida dentro da planilha ou já existente na conta (`leads_conta_telefone_uq`);
 * - `indisponivel`: bloqueio global, reserva de outra conta, empresa oculta da conta ou número de
 *   vendedor (o resumo não diz qual).
 */
export const GRUPOS_FORA_DA_IMPORTACAO = ['telefone_invalido', 'repetida', 'indisponivel'] as const
export type GrupoForaDaImportacao = (typeof GRUPOS_FORA_DA_IMPORTACAO)[number]

export const NOME_DO_GRUPO_FORA_DA_IMPORTACAO: Record<GrupoForaDaImportacao, string> = {
  telefone_invalido: 'Telefone inválido',
  repetida: 'Repetida',
  indisponivel: 'Indisponível',
}

/** Resumo devolvido pela importação: quantas entraram e quantas ficaram de fora, por grupo. */
export interface ResumoDaImportacao {
  /** Campanha criada; `null` se nenhuma linha entrou (nada é criado). */
  campanhaId: string | null
  entraram: number
  foraPorGrupo: Record<GrupoForaDaImportacao, number>
  /** Linhas de fora (número da linha e grupo), para a tela listar. */
  linhasDeFora: { linha: number; grupo: GrupoForaDaImportacao }[]
  /**
   * Só quando nada entrou porque estas empresas já estão numa campanha de planilha criada há poucos
   * minutos (o reenvio da mesma lista depois de um erro de rede): a campanha, para a tela levar até
   * ela em vez de dizer que nenhuma entrou.
   */
  campanhaJaImportada?: string
}

/** Por que a importação inteira foi recusada (nada entra). */
export const RECUSAS_DA_IMPORTACAO = [
  /** Mais de `MAXIMO_DE_EMPRESAS_POR_PLANILHA` linhas. */
  'planilha_grande_demais',
  /** A conta passaria de `MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA` importadas esperando envio. */
  'fila_de_importadas_cheia',
  /** Primeira importação sem o aceite. */
  'falta_o_aceite',
  /** Nenhuma linha com nome e telefone. */
  'planilha_vazia',
] as const
export type RecusaDaImportacao = (typeof RECUSAS_DA_IMPORTACAO)[number]

// ---------------------------------------------------------------------------------------------
// Exportação: "Funil e conversas" (tema 7, item 9)
// ---------------------------------------------------------------------------------------------

/**
 * Colunas do `.csv` exportado, nesta ordem, das empresas que o usuário abordou (respeitando o filtro
 * e o vendedor escolhidos na tela). Fila da campanha, resultado das buscas e texto das mensagens
 * não são exportados.
 */
export const COLUNAS_DA_EXPORTACAO = [
  'nome',
  'telefone',
  'cidade',
  'ramo',
  'campanha',
  'estagio',
  'abordado_em',
  'ultima_mensagem_em',
  'valor_fechado',
  'fatos_do_lead',
] as const
export type ColunaDaExportacao = (typeof COLUNAS_DA_EXPORTACAO)[number]

/** Cabeçalho de cada coluna no arquivo. */
export const CABECALHO_DA_EXPORTACAO: Record<ColunaDaExportacao, string> = {
  nome: 'Nome',
  telefone: 'Telefone',
  cidade: 'Cidade',
  ramo: 'Tipo de empresa',
  campanha: 'Campanha',
  estagio: 'Estágio',
  abordado_em: 'Abordada em',
  ultima_mensagem_em: 'Última mensagem em',
  valor_fechado: 'Valor fechado (R$)',
  fatos_do_lead: 'O que a empresa contou',
}

/**
 * Formato do arquivo: separador `;` (o Excel em português abre direto), UTF-8 com BOM, datas
 * `DD/MM/AAAA HH:MM` de Brasília, valor em reais com vírgula, fatos do lead separados por ` | `.
 * Célula que começa com `=`, `+`, `-` ou `@` ganha um `'` na frente (sem fórmula vinda de dado do
 * lead).
 */
export const SEPARADOR_DA_EXPORTACAO = ';'
export const SEPARADOR_DOS_FATOS_NA_EXPORTACAO = ' | '
