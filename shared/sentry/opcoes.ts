// Opções do Sentry e limpeza do que sai para ele. O PJ Closer lida com telefone, nome de empresa,
// conversa de WhatsApp, e-mail e pagamento: só o erro em si sai daqui (tipo, mensagem mascarada e
// pilha), sem corpo de pedido, cabeçalho, cookie, consulta da URL nem migalhas de execução.
import type { CloudflareOptions, ErrorEvent } from '@sentry/cloudflare'

/** Tamanho máximo de qualquer texto enviado. */
export const CORTE_DE_TEXTO = 500

// Falha de consulta do drizzle ("Failed query: ..." e, na linha seguinte, "params: a,b,c"): os
// parâmetros são os valores gravados ou procurados (nome, empresa, texto digitado). Vai a
// consulta, nunca os valores.
const PARAMETROS_DA_CONSULTA = /(\bparams: )[\s\S]*$/
const SEGREDO_DO_AVISO = /(\/avisos\/[^/\s?#"'<>]+\/)[^/\s?#"'<>]+/g
const CONSULTA_DA_URL = /((?:https?:\/\/|\/)[^\s?"'<>]*)\?[^\s"'<>]*/g
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
// CPF e CNPJ com pontuação ("123.456.789-09", "12.345.678/0001-90"). Sem pontuação, os 11 ou 14
// algarismos já caem na regra do telefone.
const CPF_OU_CNPJ =
  /(?<![\d.])(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})(?!\d)/g
// Telefone escrito com pontuação ou espaços: "(11) 91234-5678", "+55 11 91234-5678",
// "11 91234 5678", "(11) 9 1234-5678", "011 91234-5678". Não começa no meio de um número nem
// depois de "algarismo + ponto" (decimal).
const TELEFONE_FORMATADO =
  /(?<!\d\.)(?<!\d)(?:\+?55[\s.-]?)?\(?0?\d{2}\)?[\s.-]?(?:\d[\s.-]?)?\d{4}[\s.-]?\d{4}(?!\d)/g
// Celular sem DDD, com o hífen: "91234-5678", "9 1234-5678".
const CELULAR_SEM_DDD = /(?<![\d.])9[\s.]?\d{4}-\d{4}(?!\d)/g
// 10 algarismos ou mais seguidos: telefone com DDD, com ou sem DDI (e, de sobra, qualquer número
// longo), menos a parte decimal de um número ("0.1234567890123").
const TELEFONE = /(?<!\d\.)(?<!\d)\d{10,}/g

/**
 * Tira de um texto o que não pode sair: os parâmetros de consulta ao banco, o segredo do caminho `/avisos/<provedor>/<segredo>`, a
 * consulta das URLs (pode trazer chave de API), e-mails, CPF e CNPJ e telefones. Corta o que passar do limite.
 */
/** Ambiente no Sentry: o `AMBIENTE` do Worker (só `dev` hoje) ou `production`. */
export function nomeDoAmbiente(ambiente: string | undefined | null): string {
  return ambiente?.trim() === 'dev' ? 'dev' : 'production'
}

export function mascarar(texto: string): string {
  const limpo = texto
    .replace(PARAMETROS_DA_CONSULTA, '$1[omitidos]')
    .replace(SEGREDO_DO_AVISO, '$1[segredo]')
    .replace(CONSULTA_DA_URL, '$1')
    .replace(EMAIL, '[email]')
    .replace(CPF_OU_CNPJ, '[documento]')
    .replace(TELEFONE_FORMATADO, '[telefone]')
    .replace(CELULAR_SEM_DDD, '[telefone]')
    .replace(TELEFONE, '[telefone]')
  return limpo.length > CORTE_DE_TEXTO ? `${limpo.slice(0, CORTE_DE_TEXTO)}…` : limpo
}

// Identificadores e metadados do próprio Sentry: mascarar quebraria o evento (um id em hexadecimal
// pode ter 10 dígitos seguidos). A pilha só tem nome de arquivo e de função, e
// `sdkProcessingMetadata` é uso interno do SDK (não é enviado; dele sai o cabeçalho do envelope).
const INTACTOS = new Set([
  'sdkProcessingMetadata',
  'event_id',
  'trace_id',
  'span_id',
  'parent_span_id',
  'sdk',
  'debug_meta',
  'stacktrace',
  'release',
  'environment',
  'platform',
  'level',
])
const PROFUNDIDADE_MAXIMA = 8

function limpar(valor: unknown, profundidade = 0): unknown {
  if (typeof valor === 'string') return mascarar(valor)
  if (valor === null || typeof valor !== 'object') return valor
  if (profundidade >= PROFUNDIDADE_MAXIMA) return '[cortado]'
  if (Array.isArray(valor)) return valor.map((item) => limpar(item, profundidade + 1))
  // Só objeto simples é percorrido: instância de classe (do SDK) segue como está.
  const prototipo = Object.getPrototypeOf(valor)
  if (prototipo !== Object.prototype && prototipo !== null) return valor
  const saida: Record<string, unknown> = {}
  for (const [chave, item] of Object.entries(valor))
    saida[chave] = INTACTOS.has(chave) ? item : limpar(item, profundidade + 1)
  return saida
}

/**
 * `beforeSend`: devolve o evento só com o que pode sair. Se a limpeza falhar, o evento não é
 * enviado (`null`): melhor perder um erro do que mandar dado sem máscara.
 */
export function limparEvento(evento: ErrorEvent): ErrorEvent | null {
  try {
    const limpo = limpar(evento) as ErrorEvent
    // Do pedido ficam só o método e o endereço já mascarado: nada de corpo, cabeçalho ou cookie.
    if (limpo.request) limpo.request = { method: limpo.request.method, url: limpo.request.url }
    // Identificação só pela etiqueta `conta` (id), nunca por usuário, IP, e-mail ou nome.
    delete limpo.user
    delete limpo.breadcrumbs
    return limpo
  } catch {
    return null
  }
}

/**
 * Opções de um Worker. Sem DSN (testes, desenvolvimento, PR) o Sentry fica desligado. Só erros:
 * sem migalhas, sem cabeçalho de rastreio nas chamadas a terceiros e com o rastreio desligado de
 * verdade. Na versão 11 do SDK o rastreio liga quando `tracesSampleRate` ou `tracesSampler` estão
 * definidos, mesmo com 0 (aí cada invocação e cada consulta ao D1 criam spans não amostrados);
 * desligar é deixar os dois indefinidos.
 * A versão (`release`) o SDK tira sozinho do recurso `CF_VERSION_METADATA`, quando existe.
 */
export function opcoesDoSentry(dsn: string | undefined, ambiente?: string): CloudflareOptions {
  const destino = dsn?.trim()
  if (!destino) return { enabled: false }
  return {
    dsn: destino,
    // `AMBIENTE` do wrangler (`dev` no ambiente de desenvolvimento); sem ele, produção.
    environment: nomeDoAmbiente(ambiente),
    tracesSampleRate: undefined,
    tracesSampler: undefined,
    maxBreadcrumbs: 0,
    tracePropagationTargets: [],
    // Substitui o antigo `sendDefaultPii: false` (a opção não existe mais na versão 11 do SDK).
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    // `Console` guardaria os `console.error` (com dados de cliente) e `Fetch` os endereços chamados.
    integrations: (padrao) =>
      padrao.filter((integracao) => integracao.name !== 'Console' && integracao.name !== 'Fetch'),
    beforeBreadcrumb: () => null,
    beforeSend: limparEvento,
  }
}
