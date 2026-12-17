// Lista de chaves públicas dos avisos (webhooks) da Woovi, para a troca de chave não derrubar os
// avisos. https://developers.woovi.com/docs/webhook/seguranca/webhook-public-keys (lida em
// 18/11/2026):
// - `GET /api/v1/webhook/public-keys`, sem autenticação ("Não é preciso autenticação").
// - Resposta: `{ "public_keys": [{ "key_identifier", "is_current", "key" }] }`, com `key` em PEM.
// - Durante uma troca, a chave antiga e a nova são publicadas juntas: "Aceite qualquer chave da
//   lista ao verificar" (aceitar só a `is_current` recria o problema da chave fixa).
// - A resposta vale 1 hora (`Cache-Control: public, max-age=3600`); não se busca a cada aviso. A
//   Woovi sugere seguir com a lista que já se tinha quando a atualização falha.
//
// Como o PJ Closer usa: a chave do ambiente (`WOOVI_WEBHOOK_PUBLIC_KEY`) é conferida primeiro e basta
// na operação normal. Só quando ela não valida a assinatura a lista é consultada. Nunca se aceita
// aviso sem assinatura válida. Se a busca falhar (rede, resposta estranha), vale só a chave do
// ambiente: a lista anterior não é reaproveitada (decisão mais restrita que a sugestão da Woovi), e
// a Woovi reenvia o aviso recusado.
import { avisoAutentico, bytesDaAssinatura, derDaChavePublica } from './assinatura-do-aviso'
import { WOOVI_URL_PADRAO, comoRegistro, texto } from './cliente'

/** Validade da lista em memória (a mesma do `max-age` da resposta). */
export const VALIDADE_DAS_CHAVES_MS = 60 * 60_000
/**
 * Depois de uma busca que falhou, só se tenta de novo passado este tempo: avisos forjados em série
 * não viram uma chamada à Woovi cada um.
 */
export const ESPERA_APOS_FALHA_MS = 60_000
/** O aviso espera pela lista: o tempo-limite é curto para a Woovi não desistir da entrega. */
const TEMPO_LIMITE_MS = 3_000
/** A lista real tem uma ou duas chaves de poucas centenas de bytes. */
const TAMANHO_MAXIMO_DA_RESPOSTA = 64 * 1024
const MAXIMO_DE_CHAVES = 10

export interface ListaDeChaves {
  /** `WOOVI_API_URL`; sem ela, a API de produção. */
  urlBase?: string
  /** Só para testes: os testes nunca chamam a Woovi de verdade. */
  buscar?: typeof fetch
}

interface Guardado {
  urlBase: string
  /** Vazia depois de uma busca que falhou. */
  chaves: string[]
  /** Não buscar de novo antes disto. */
  proximaBuscaEm: number
}

// Memória do isolate: some quando o Worker é reciclado, e cada isolate tem a sua. Só guarda o
// resultado pronto, nunca a busca em andamento: nos Workers, a promessa aberta por um pedido não
// pode ser esperada por outro (se o primeiro é cancelado, ela nunca termina). Dois avisos que
// chegam juntos com a memória vazia fazem uma busca cada um.
let guardado: Guardado | null = null

/** Só para testes: a memória do módulo atravessa os testes do mesmo arquivo. */
export function esquecerChavesDaWoovi(): void {
  guardado = null
}

/** Lê a resposta da Woovi. Só entram chaves que a Web Crypto vai conseguir importar. */
export function lerListaDeChaves(corpo: unknown): string[] {
  const lista = comoRegistro(corpo)?.public_keys
  if (!Array.isArray(lista)) return []
  const chaves: string[] = []
  for (const item of lista) {
    const chave = texto(comoRegistro(item)?.key)
    if (chave && derDaChavePublica(chave) && !chaves.includes(chave)) chaves.push(chave)
    if (chaves.length >= MAXIMO_DE_CHAVES) break
  }
  return chaves
}

async function buscarLista(urlBase: string, buscar: typeof fetch): Promise<string[]> {
  const resposta = await buscar(`${urlBase}/api/v1/webhook/public-keys`, {
    method: 'GET',
    headers: { accept: 'application/json' },
    // A lista decide quem assina os avisos: não se segue redirecionamento para outro endereço. O
    // runtime dos Workers não aceita `redirect: 'error'`; com `manual`, o 3xx chega aqui e é
    // recusado logo abaixo, como qualquer resposta que não seja 2xx.
    redirect: 'manual',
    signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
  })
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
  const bruto = await resposta.text()
  if (bruto.length > TAMANHO_MAXIMO_DA_RESPOSTA) throw new Error('resposta grande demais')
  const chaves = lerListaDeChaves(JSON.parse(bruto))
  if (chaves.length === 0) throw new Error('lista sem chave utilizável')
  return chaves
}

/**
 * As chaves da lista da Woovi, da memória ou buscadas agora. Nunca lança: sem lista devolve `[]`
 * (vale só a chave do ambiente).
 */
export async function chavesPublicasDaWoovi(
  lista: ListaDeChaves,
  agora: number,
): Promise<string[]> {
  const urlBase = (lista.urlBase?.trim() || WOOVI_URL_PADRAO).replace(/\/+$/, '')
  if (guardado && guardado.urlBase === urlBase && agora < guardado.proximaBuscaEm) {
    return guardado.chaves
  }
  try {
    const chaves = await buscarLista(urlBase, lista.buscar ?? fetch)
    guardado = { urlBase, chaves, proximaBuscaEm: agora + VALIDADE_DAS_CHAVES_MS }
    return chaves
  } catch (erro) {
    console.error('chaves públicas da Woovi: a busca falhou', {
      erro: erro instanceof Error ? erro.message.slice(0, 200) : 'desconhecido',
    })
    // Sem lista: vale só a chave do ambiente, e a próxima busca espera um minuto.
    guardado = { urlBase, chaves: [], proximaBuscaEm: agora + ESPERA_APOS_FALHA_MS }
    return []
  }
}

/** Quem validou a assinatura do aviso. `null`: ninguém (o aviso é recusado). */
export type OrigemDaChave = 'ambiente' | 'lista'

/**
 * Confere a assinatura com a chave do ambiente e, se ela não validar, com as chaves da lista da
 * Woovi. Falha fechada: sem assinatura, sem chave do ambiente ou sem nenhuma chave que valide, o
 * aviso é recusado. A lista só é consultada para assinatura que tem cara de assinatura (Base64 de
 * um bloco RSA): pedido sem assinatura não faz o PJ Closer chamar a Woovi.
 */
export async function conferirAssinaturaDoAviso(
  corpoBruto: string,
  assinatura: string | null | undefined,
  chaveDoAmbiente: string | null | undefined,
  /** Sem isto, vale só a chave do ambiente. */
  lista: ListaDeChaves | undefined,
  agora: number,
): Promise<OrigemDaChave | null> {
  if (!chaveDoAmbiente?.trim()) return null
  if (await avisoAutentico(corpoBruto, assinatura, chaveDoAmbiente)) return 'ambiente'
  if (!lista) return null
  const bytes = bytesDaAssinatura(assinatura)
  // Assinatura RSA tem o tamanho da chave: 128 bytes (1024 bits) ou mais.
  if (!bytes || bytes.length < 128 || bytes.length > 1024) return null
  for (const chave of await chavesPublicasDaWoovi(lista, agora)) {
    if (await avisoAutentico(corpoBruto, assinatura, chave)) return 'lista'
  }
  return null
}
