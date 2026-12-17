// Regras puras do recorte mensal da Receita (docs/prd.md, RF2; decisões R2.6,
// R2.7, R3.1, R3.4 e R1.7 de docs/prd.md).
//
// Cada regra existe duas vezes, lado a lado: a função em TypeScript (testada em `regras.test.ts`
// contra `casos.ts`) e a macro do DuckDB (`MACROS_DO_DUCKDB`), que é a que roda no processamento
// da VPS. As duas usam as mesmas constantes e os mesmos padrões, e o job da VPS roda
// `scripts/receita/conferir-sql.ts` antes de processar: as macros passam pelos mesmos casos, e o
// job para se alguma divergir.
//
// Este arquivo não importa nada em tempo de execução (só tipos): o script da VPS o carrega direto
// com o Node (`--experimental-strip-types`), sem instalar dependências.

/** Situação cadastral ativa no arquivo de Estabelecimentos. */
export const SITUACAO_ATIVA = '02'
/** Identificador de matriz no arquivo de Estabelecimentos (R2.7). */
export const MATRIZ = '1'
/** Campanha eleitoral: aberturas que não são negócio (R2.6). */
export const CNAE_EXCLUIDO = '9492800'
/** Empresário individual: o único com nome do titular (R1.7, R3.5). */
export const NATUREZA_EMPRESARIO_INDIVIDUAL = '2135'
/** Telefone em tantas empresas ativas ou mais é de contador e sai da base (R3.4). */
export const MINIMO_DE_EMPRESAS_DO_CONTADOR = 5
/** Janela do recorte de produção (R1.6) e do de dev (R1.9). */
export const JANELA_DE_PRODUCAO_DIAS = 365
export const JANELA_DE_DEV_DIAS = 92
/** O recorte de dev é só deste estado (R1.9). */
export const UF_DE_DEV = 'SP'

const DIA_MS = 24 * 60 * 60 * 1000

// Padrões compartilhados pelas duas formas (sintaxe comum ao RE2 do DuckDB e ao JavaScript).
const PADRAO_DE_CPF = '[0-9]{3}[.]?[0-9]{3}[.]?[0-9]{3}-?[0-9]{2}'
const PADRAO_DE_PALAVRA = '^\\p{L}{2,}$'
/** Tudo que não é letra nem espaço: dígitos, pontos, barras (o MEI vem como `12.345.678 NOME`). */
const PADRAO_DE_NAO_LETRA = '[^\\p{L}\\s]'

function soDigitosSemZeroAEsquerda(texto: string | null | undefined): string {
  return (texto ?? '').replace(/[^0-9]/g, '').replace(/^0+/, '')
}

function numeroNormalizado(x: string): string | null {
  if (x === '' || x.replaceAll(x[0], '') === '') return null
  if (x.length === 8 && x[0] >= '2' && x[0] <= '5') return x
  if (x.length === 8 && x[0] >= '6' && x[0] <= '9') return `9${x}`
  if (x.length === 9 && x[0] === '9') return x
  return null
}

/**
 * DDD e número da Receita para o telefone com DDI 55, só dígitos (R3.1). O número de 8 dígitos que
 * começa em 6 a 9 é celular sem o nono dígito e ganha o 9; o que começa em 2 a 5 é fixo. Número
 * com todos os dígitos iguais, DDD fora de 11 a 99 (sem zero) ou tamanho estranho: inválido.
 */
export function normalizarTelefone(
  ddd: string | null | undefined,
  numero: string | null | undefined,
): string | null {
  const d = soDigitosSemZeroAEsquerda(ddd)
  const n = numeroNormalizado(soDigitosSemZeroAEsquerda(numero))
  if (!/^[1-9]{2}$/.test(d) || n === null) return null
  return `55${d}${n}`
}

/** Celular: 55 + DDD + 9 dígitos. */
export function eCelular(telefone: string | null | undefined): boolean {
  return telefone?.length === 13
}

/**
 * Telefones que ficam, depois de tirar os de contador: o primeiro existente vai para o 1, e o 2
 * só fica se for diferente dele.
 */
export function telefonesFinais(
  a: string | null,
  b: string | null,
): [string | null, string | null] {
  const primeiro = a ?? b
  const segundo = a !== null && b !== null && b !== a ? b : null
  return [primeiro, segundo]
}

/** Natureza do grupo 2 (entidades empresariais), o que já tira órgão público, associação etc. */
export function naturezaEmpresarial(natureza: string | null | undefined): boolean {
  return /^2[0-9]{3}$/.test(natureza ?? '')
}

/** CNAE principal de 7 dígitos, menos o de campanha eleitoral. */
export function cnaeAceito(cnae: string | null | undefined): boolean {
  return /^[0-9]{7}$/.test(cnae ?? '') && cnae !== CNAE_EXCLUIDO
}

/** `AAAAMMDD` da Receita para a meia-noite UTC do dia, em ms. `00000000` e datas inválidas: null. */
export function dataDaReceita(texto: string | null | undefined): number | null {
  const m = /^([0-9]{4})([0-9]{2})([0-9]{2})$/.exec(texto ?? '')
  if (!m) return null
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const ms = Date.UTC(ano, mes - 1, dia)
  const data = new Date(ms)
  if (ano < 1 || data.getUTCFullYear() !== ano || data.getUTCMonth() !== mes - 1) return null
  if (data.getUTCDate() !== dia) return null
  return ms
}

/**
 * MEI na data de referência, pelo arquivo Simples (R2.5): com data de opção válida, vale a data
 * (optou até a referência e não foi excluído até ela); sem data, vale a marca `S`.
 */
export function eMei(
  opcao: string | null | undefined,
  dataDeOpcao: string | null | undefined,
  dataDeExclusao: string | null | undefined,
  referencia: number,
): boolean {
  const optou = dataDaReceita(dataDeOpcao)
  if (optou === null) return (opcao ?? '') === 'S'
  const excluido = dataDaReceita(dataDeExclusao)
  return optou <= referencia && (excluido === null || excluido > referencia)
}

/** Porte do contrato (`PORTES_DA_RECEITA`): MEI vale sobre o código de porte das Empresas. */
export function porteDaReceita(
  codigo: string | null | undefined,
  mei: boolean,
): 'mei' | 'micro' | 'pequena' | 'demais' {
  if (mei) return 'mei'
  if (codigo === '01') return 'micro'
  if (codigo === '03') return 'pequena'
  return 'demais'
}

/** Razão social sem o CPF que o MEI e o empresário individual levam no nome (R1.7). */
export function razaoSocialSemCpf(razao: string, natureza: string): string {
  if (natureza !== NATUREZA_EMPRESARIO_INDIVIDUAL) return razao.trim()
  return razao.replace(new RegExp(PADRAO_DE_CPF, 'g'), ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Primeiro nome do titular, só do empresário individual (natureza 213-5, que inclui o MEI): a
 * primeira palavra da razão social sem números nem pontuação (o MEI traz o CNPJ básico na frente,
 * `12.345.678 MARIA DA SILVA`), com duas letras ou mais e a inicial maiúscula (R1.7).
 */
export function primeiroNomeDoTitular(
  razao: string | null | undefined,
  natureza: string | null | undefined,
): string | null {
  if (natureza !== NATUREZA_EMPRESARIO_INDIVIDUAL) return null
  const palavra = (razao ?? '')
    .replace(new RegExp(PADRAO_DE_NAO_LETRA, 'gu'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')[0]
  if (!new RegExp(PADRAO_DE_PALAVRA, 'u').test(palavra)) return null
  return palavra.slice(0, 1).toUpperCase() + palavra.slice(1).toLowerCase()
}

/** Nome minúsculo e sem acentos, para a busca por prefixo (`municipios.nome_normalizado`). */
export function nomeNormalizado(nome: string): string {
  return nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

const PALAVRAS_MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', "d'"])

/** `SAO JOAO DEL REI` para `Sao Joao Del Rei`: a exibição quando o IBGE não traz o nome. */
export function nomeParaExibir(nome: string): string {
  return nome
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((p, i) =>
      i > 0 && PALAVRAS_MINUSCULAS.has(p) ? p : p.slice(0, 1).toUpperCase() + p.slice(1),
    )
    .join(' ')
}

/** Início da janela (inclusive), em ms, para uma referência (meia-noite UTC) e dias. */
export function inicioDaJanela(referencia: number, dias: number): number {
  return referencia - dias * DIA_MS
}

/**
 * As mesmas regras em macros do DuckDB. `rf_data` devolve DATE; a referência entra como DATE.
 * Mantenha cada macro ao lado da função equivalente acima ao mudar uma regra.
 */
export const MACROS_DO_DUCKDB = `
CREATE OR REPLACE MACRO rf_digitos(s) AS ltrim(regexp_replace(coalesce(s, ''), '[^0-9]', '', 'g'), '0');
CREATE OR REPLACE MACRO rf_numero(x) AS CASE
  WHEN x = '' OR replace(x, left(x, 1), '') = '' THEN NULL
  WHEN length(x) = 8 AND left(x, 1) BETWEEN '2' AND '5' THEN x
  WHEN length(x) = 8 AND left(x, 1) BETWEEN '6' AND '9' THEN '9' || x
  WHEN length(x) = 9 AND left(x, 1) = '9' THEN x
END;
CREATE OR REPLACE MACRO rf_telefone(ddd, numero) AS CASE
  WHEN regexp_full_match(rf_digitos(ddd), '[1-9]{2}') AND rf_numero(rf_digitos(numero)) IS NOT NULL
  THEN '55' || rf_digitos(ddd) || rf_numero(rf_digitos(numero))
END;
CREATE OR REPLACE MACRO rf_celular(t) AS coalesce(length(t) = 13, false);
CREATE OR REPLACE MACRO rf_telefone_1(a, b) AS coalesce(a, b);
CREATE OR REPLACE MACRO rf_telefone_2(a, b) AS CASE WHEN a IS NOT NULL AND b IS NOT NULL AND b <> a THEN b END;
CREATE OR REPLACE MACRO rf_natureza_empresarial(n) AS regexp_full_match(coalesce(n, ''), '2[0-9]{3}');
CREATE OR REPLACE MACRO rf_cnae_aceito(c) AS regexp_full_match(coalesce(c, ''), '[0-9]{7}') AND c <> '${CNAE_EXCLUIDO}';
CREATE OR REPLACE MACRO rf_data(s) AS CASE
  WHEN regexp_full_match(coalesce(s, ''), '[0-9]{8}') THEN try_strptime(s, '%Y%m%d')::DATE
END;
CREATE OR REPLACE MACRO rf_epoch_ms(d) AS epoch_ms(d::TIMESTAMP);
CREATE OR REPLACE MACRO rf_mei(opcao, data_opcao, data_exclusao, referencia) AS CASE
  WHEN rf_data(data_opcao) IS NULL THEN coalesce(opcao, '') = 'S'
  ELSE rf_data(data_opcao) <= referencia
    AND (rf_data(data_exclusao) IS NULL OR rf_data(data_exclusao) > referencia)
END;
CREATE OR REPLACE MACRO rf_porte(codigo, mei) AS CASE
  WHEN mei THEN 'mei' WHEN codigo = '01' THEN 'micro' WHEN codigo = '03' THEN 'pequena' ELSE 'demais'
END;
CREATE OR REPLACE MACRO rf_razao_social(razao, natureza) AS CASE
  WHEN natureza = '${NATUREZA_EMPRESARIO_INDIVIDUAL}'
  THEN trim(regexp_replace(regexp_replace(razao, '${PADRAO_DE_CPF}', ' ', 'g'), '\\s+', ' ', 'g'))
  ELSE trim(razao)
END;
CREATE OR REPLACE MACRO rf_primeira_palavra(razao) AS
  split_part(trim(regexp_replace(regexp_replace(coalesce(razao, ''), '${PADRAO_DE_NAO_LETRA}', ' ', 'g'), '\\s+', ' ', 'g')), ' ', 1);
CREATE OR REPLACE MACRO rf_primeiro_nome(razao, natureza) AS CASE
  WHEN natureza = '${NATUREZA_EMPRESARIO_INDIVIDUAL}'
    AND regexp_matches(rf_primeira_palavra(razao), '${PADRAO_DE_PALAVRA}')
  THEN upper(left(rf_primeira_palavra(razao), 1)) || lower(substr(rf_primeira_palavra(razao), 2))
END;
`
