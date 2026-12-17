// Prospecção pela base da Receita Federal (empresas recém-abertas). Decisões em
// `docs/prd.md` (R1 a R8) e escopo em `docs/prd.md`.
//
// Este arquivo é o contrato comum das tasks RF2 a RF10: valores fechados, filtros da busca e os
// pedidos e respostas das rotas `/api/cidades/**` e `/api/receita/**`. Quem implementa uma rota
// segue estes tipos; quem consome (as telas) confia neles.
import type { EstadoDoWhatsapp, SituacaoDaVerificacao } from './busca'
import type { Instante } from './tempo'

// ---------------------------------------------------------------------------------------------
// Valores fechados
// ---------------------------------------------------------------------------------------------

export const ORIGENS_DO_LEAD = ['google', 'receita', 'planilha', 'inbound', 'site'] as const
/**
 * De onde veio o lead (`leads.origem`, R4.4). Uma campanha de busca pode misturar Google e Receita.
 * `planilha`: importado pelo usuário (melhorias do feedback, tema 7, item 7), com `lugar_id`
 * sintético `planilha:<telefone>` (`lugarIdDaPlanilha` em `./planilha`) e `origem_do_telefone =
 * 'usuario'`; sem ficha do Google Maps e sem triagem de nicho.
 * `inbound`: quem chamou o WhatsApp da empresa (RF23). `site`: achado pela leitura do site da
 * empresa (RF8). O detalhe de cada dado do lead fica em `leads.origens_do_dado` (RF59, `./base`).
 */
export type OrigemDoLead = (typeof ORIGENS_DO_LEAD)[number]

export const FONTES_DA_BUSCA = ['google', 'receita'] as const
/** Fonte de uma busca (`buscas.fonte`). Cada fonte tem a sua cota de 100 buscas por mês (R4.2). */
export type FonteDaBusca = (typeof FONTES_DA_BUSCA)[number]

export const PORTES_DA_RECEITA = ['mei', 'micro', 'pequena', 'demais'] as const
/**
 * Porte da empresa (R2.8), como fica em `empresas.porte` do banco da Receita e em `leads.porte`.
 * `mei` vem da opção pelo MEI no arquivo Simples (vale sobre o porte declarado); os outros vêm do
 * código de porte do arquivo Empresas: 01 micro, 03 pequena, 05 e 00 (não informado) demais.
 */
export type PorteDaReceita = (typeof PORTES_DA_RECEITA)[number]

export const NOME_DO_PORTE: Record<PorteDaReceita, string> = {
  mei: 'MEI',
  micro: 'Microempresa',
  pequena: 'Pequena empresa',
  demais: 'Demais portes',
}

export const JANELAS_DE_ABERTURA = [30, 90, 180, 365] as const
/** Há quantos dias, no máximo, a empresa abriu (R2.4). */
export type JanelaDeAbertura = (typeof JANELAS_DE_ABERTURA)[number]
export const JANELA_PADRAO: JanelaDeAbertura = 90
/** Janela da prévia do onboarding (RF5). */
export const JANELA_DA_PREVIA: JanelaDeAbertura = 90

/** Até quantas atividades (CNAEs principais) uma busca usa (R6.4). */
export const MAXIMO_DE_CNAES_POR_BUSCA = 6
/** Empresas lidas da base por busca e levadas à verificação de WhatsApp (R2.9). */
export const EMPRESAS_POR_BUSCA_DA_RECEITA = 60
/** Buscas da Receita por mês, separadas das do Google (R4.2). A busca vazia não conta (R6.2). */
export const COTA_MENSAL_DA_RECEITA = 100
/** Retenção de `empresas_vistas` (R6.1). */
export const RETENCAO_DAS_EMPRESAS_VISTAS_DIAS = 30

/** `lugar_id` do lead da Receita: `receita:<cnpj>` (o Google usa o id do lugar). */
export const PREFIXO_DO_LUGAR_DA_RECEITA = 'receita:'
export function lugarIdDaReceita(cnpj: string): string {
  return `${PREFIXO_DO_LUGAR_DA_RECEITA}${cnpj}`
}

/**
 * Chave de lançamento em `configuracoes` (R7.9, R8.4). Valor `ligada` mostra a tela, a opção no
 * onboarding e o anúncio; qualquer outro valor (ou a chave ausente) esconde. Nasce `desligada`.
 * A carga mensal, a busca do Google e as rotas de `/api/cidades` não dependem dela.
 */
export const CHAVE_RECEITA_LIGADA = 'receita_ligada'
export const VALORES_DA_CHAVE_RECEITA = ['ligada', 'desligada'] as const
export type ValorDaChaveReceita = (typeof VALORES_DA_CHAVE_RECEITA)[number]

export const RESULTADOS_DA_CARGA = ['em_andamento', 'ok', 'recusada', 'falhou'] as const
/**
 * Resultado de uma carga mensal (`cargas.resultado` no banco da Receita):
 * - `em_andamento`: começou e ainda não terminou (ou o job caiu no meio);
 * - `ok`: a tabela nova entrou no lugar da antiga;
 * - `recusada`: o volume veio com menos da metade do mês anterior; a base anterior continua;
 * - `falhou`: erro na carga; a base anterior continua.
 */
export type ResultadoDaCarga = (typeof RESULTADOS_DA_CARGA)[number]

// ---------------------------------------------------------------------------------------------
// Filtros guardados em `buscas.filtros`
// ---------------------------------------------------------------------------------------------

/** Filtros de uma busca da Receita. Bastam para refazê-la ("próximas 60", R7.3). */
export interface FiltrosDaReceita {
  fonte: 'receita'
  /** Até 6 CNAEs principais, só dígitos (`4781400`). */
  cnaes: string[]
  /** Código do município da Receita (`municipios.codigo`). */
  municipio: string
  janelaDias: JanelaDeAbertura
  /** Portes incluídos. Lista vazia não é aceita: a tela exige ao menos um. */
  portes: PorteDaReceita[]
}

/** Filtros de uma busca do Google (RF10). Guardam a cidade escolhida no autocompletar. */
export interface FiltrosDoGoogle {
  fonte: 'google'
  /** Código do município da Receita, quando a cidade veio do autocompletar. */
  municipio?: string
  /** Opção "Só empresas sem site" (issue #398). Ausente nas buscas de antes dela: desligada. */
  semSite?: boolean
  /** Busca feita pelo reabastecimento automático da fila (#675), não pela pessoa. */
  automatica?: true
}

/** O JSON de `buscas.filtros`. `null` nas buscas antigas do Google. */
export type FiltrosDaBusca = FiltrosDaReceita | FiltrosDoGoogle

// ---------------------------------------------------------------------------------------------
// Rotas de `/api/cidades/**` (neutras: servem às duas buscas e não dependem da chave)
// ---------------------------------------------------------------------------------------------

/** Um município da tabela `municipios` do banco da Receita. */
export interface Municipio {
  /** Código da Receita (não é o do IBGE). */
  codigo: string
  /** Nome para exibir, com acentos (`Santo André`). */
  nome: string
  /** Sigla da UF (`SP`). */
  uf: string
}

/** `GET /api/cidades?q=<texto>`: autocompletar de cidade e UF. Até 10 itens. */
export interface RespostaDasCidades {
  cidades: Municipio[]
}

/**
 * `GET /api/cidades/cep?cep=<8 dígitos>`: o CEP vira cidade (BrasilAPI, depois ViaCEP). O CEP
 * nunca é gravado (R6.3c). Com os dois serviços fora, `encontrado: false` e a tela pede a cidade.
 */
export type RespostaDoCep = { encontrado: true; cidade: Municipio } | { encontrado: false }

/** `GET /api/cidades/ultima`: a cidade da última busca da conta, de qualquer fonte (R6.3d). */
export interface RespostaDaUltimaCidade {
  cidade: Municipio | null
}

// ---------------------------------------------------------------------------------------------
// Rotas de `/api/receita/**` (respondem 404 com a chave desligada)
// ---------------------------------------------------------------------------------------------

/** Uma atividade econômica (CNAE) da tabela `cnaes`. */
export interface Atividade {
  /** Só dígitos (`4781400`). */
  cnae: string
  /** Descrição em português da Receita (`Comércio varejista de artigos do vestuário...`). */
  descricao: string
}

/** `POST /api/receita/sugestao`: do nicho em texto livre para até 6 CNAEs com empresas (R2.1). */
export interface PedidoDeSugestao {
  nicho: string
}
/** Com a IA fora, `atividades` vem vazia e a tela deixa escolher na lista (`/api/receita/cnaes`). */
export interface RespostaDaSugestao {
  atividades: Atividade[]
}

/** `GET /api/receita/cnaes?q=<texto>`: busca na lista de CNAEs, para a escolha manual. Até 20. */
export interface RespostaDosCnaes {
  atividades: Atividade[]
}

/**
 * `POST /api/receita/contagem`: contagem ao vivo das etapas (R7.2). Só leitura: não gasta cota,
 * não verifica WhatsApp e só tira os CNPJs suprimidos (R8.6). Sem `municipio`, só o Brasil.
 */
export interface PedidoDeContagem {
  cnaes: string[]
  municipio?: string
  /** Sem portes, todos. */
  portes?: PorteDaReceita[]
}

export interface ContagemPorJanela {
  janelaDias: JanelaDeAbertura
  /** Empresas abertas na janela, com os portes pedidos. */
  total: number
  /** Dessas, quantas têm celular. */
  comCelular: number
}

export interface CidadeComEmpresas {
  cidade: Municipio
  /** Empresas do ramo abertas no último ano, com os portes pedidos. */
  total: number
}

export interface RespostaDaContagem {
  /** Empresas do ramo abertas no último ano no Brasil (todos os portes). */
  brasil: number
  /** O mesmo no município; `null` sem município. */
  municipio: number | null
  /** Por janela (30, 90, 180, 365), no município e com os portes; `null` sem município. */
  porJanela: ContagemPorJanela[] | null
  /**
   * As 3 cidades do mesmo estado com mais empresas do ramo, só quando o município tem zero (R8.5).
   * Vazia nos outros casos.
   */
  cidadesSugeridas: CidadeComEmpresas[]
  /** Mês da carga em uso (`AAAA-MM`), para a tela dizer de quando é a base. */
  mesDaBase: string | null
}

/** Uso da cota da Receita no mês. */
export interface CotaDaReceita {
  usadas: number
  limite: number
  /** Conta do fundador: sem trava (`limite` continua informado). */
  ilimitada: boolean
}

/**
 * `POST /api/receita/busca`: a busca de verdade. Gasta 1 da cota se achar ao menos uma empresa,
 * verifica o WhatsApp e grava os leads. Ou vem com os filtros novos, ou com `repetirDe` (o id de
 * uma busca anterior da conta, para as "próximas 60" sem passar pelas etapas).
 */
export type PedidoDeBuscaDaReceita =
  { nicho: string; filtros: FiltrosDaReceita } | { repetirDe: string }

/** Uma empresa do resultado. Só aparecem as com WhatsApp ou com a verificação falha. */
export interface EmpresaDaReceita {
  leadId: string
  cnpj: string
  /** Nome exibido (R6.5): fantasia; sem ela, razão social limpa; MEI sem fantasia com "(MEI)". */
  nome: string
  /** Descrição do CNAE principal. */
  categoria: string
  porte: PorteDaReceita
  abertaEm: Instante
  bairro: string | null
  /** O número que ficou (com WhatsApp; com os dois, o celular). */
  telefone: string
  whatsapp: Extract<EstadoDoWhatsapp, 'confirmado' | 'nao_confirmado'>
  /** O telefone já era lead da conta (R3.8): o lead existente foi enriquecido. */
  jaEraLead: boolean
  /**
   * Vendedor dono da empresa (seção 16): já abordada por ele, ou o mesmo CNPJ com outro telefone. A
   * tela mostra "Com o vendedor <nome>" e não deixa escolher para outro vendedor. Ausente ou `null`:
   * sem dono.
   */
  comVendedor?: { id: string; nome: string } | null
}

export interface RespostaDaBuscaDaReceita {
  buscaId: string
  nicho: string
  filtros: FiltrosDaReceita
  cidade: Municipio
  empresas: EmpresaDaReceita[]
  /** Empresas lidas da base nesta busca (até 60). */
  lidas: number
  /** Dessas, quantas foram descartadas por não ter WhatsApp em nenhum número. */
  descartadasSemWhatsapp: number
  verificacao: SituacaoDaVerificacao
  /** A busca contou na cota (achou ao menos uma empresa). */
  contouNaCota: boolean
  cota: CotaDaReceita
}

/** Erros da busca e das rotas da Receita, no corpo de uma resposta 4xx. */
export const ERROS_DA_RECEITA = [
  'desligada',
  'cota_esgotada',
  'trava_de_estoque',
  'filtros_invalidos',
  'busca_nao_encontrada',
  'sem_conexao',
] as const
export type ErroDaReceita = (typeof ERROS_DA_RECEITA)[number]
export interface RespostaDeErroDaReceita {
  erro: ErroDaReceita
  /** Texto pronto para a tela, em português. */
  mensagem: string
}

/** Uma busca anterior da Receita, para a entrada (mockup 01). */
export interface BuscaAnteriorDaReceita {
  id: string
  nicho: string
  filtros: FiltrosDaReceita
  cidade: Municipio
  /** Empresas com WhatsApp que a busca trouxe. */
  empresas: number
  criadoEm: Instante
}

/** `GET /api/receita/buscas`: a entrada da tela, com a cota e as buscas anteriores. */
export interface RespostaDasBuscasDaReceita {
  cota: CotaDaReceita
  buscas: BuscaAnteriorDaReceita[]
}

/** `GET /api/receita/buscas/<id>`: "Ver empresas" de uma busca anterior (leads ainda da conta). */
export interface RespostaDasEmpresasDaBusca {
  busca: BuscaAnteriorDaReceita
  empresas: EmpresaDaReceita[]
}

export const MOTIVOS_DA_SUPRESSAO = ['pedido_de_parar', 'pedido_de_apagamento'] as const
/**
 * Por que um CNPJ entrou em `cnpjs_suprimidos` (R5.4, R5.5): o lead pediu para parar na conversa
 * (automático, RF7) ou o titular pediu o apagamento (à mão, `docs/supressao-cnpj.md`).
 */
export type MotivoDaSupressao = (typeof MOTIVOS_DA_SUPRESSAO)[number]
