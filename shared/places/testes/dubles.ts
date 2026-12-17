// Dublês para os testes da busca: resposta simulada da Places API e provedor de WhatsApp simulado.
// Nenhum teste chama o Google nem o WhatsMiau.
import type { NumeroVerificado, ProvedorWhatsApp } from '../../contratos/whatsapp'

export interface LugarSimulado {
  id: string
  nome?: string
  categoria?: string
  telefone?: string
  site?: string
  avaliacoes?: number
  situacao?: string
}

export function respostaDoMaps(lugares: LugarSimulado[]): unknown {
  return {
    places: lugares.map((l) => ({
      id: l.id,
      displayName: { text: l.nome ?? `Empresa ${l.id}`, languageCode: 'pt-BR' },
      ...(l.categoria
        ? { primaryTypeDisplayName: { text: l.categoria, languageCode: 'pt-BR' } }
        : {}),
      businessStatus: l.situacao ?? 'OPERATIONAL',
      ...(l.telefone ? { internationalPhoneNumber: l.telefone } : {}),
      ...(l.site ? { websiteUri: l.site } : {}),
      ...(l.avaliacoes !== undefined ? { userRatingCount: l.avaliacoes } : {}),
    })),
  }
}

export interface FetchSimulado {
  fetch: typeof fetch
  chamadas: { url: string; init: RequestInit }[]
}

export function fetchSimulado(corpo: unknown, status = 200): FetchSimulado {
  const chamadas: FetchSimulado['chamadas'] = []
  const falso = async (url: RequestInfo | URL, init?: RequestInit) => {
    chamadas.push({ url: String(url), init: init ?? {} })
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return { fetch: falso as typeof fetch, chamadas }
}

/**
 * `fetch` que devolve uma resposta por chamada, na ordem (páginas do Text Search). Um item
 * `{ status, corpo }` simula erro HTTP; depois do último item, repete o último.
 */
export function fetchPaginado(respostas: unknown[]): FetchSimulado {
  const chamadas: FetchSimulado['chamadas'] = []
  const falso = async (url: RequestInfo | URL, init?: RequestInit) => {
    chamadas.push({ url: String(url), init: init ?? {} })
    const item = respostas[Math.min(chamadas.length, respostas.length) - 1]
    const comStatus =
      item !== null && typeof item === 'object' && 'status' in item && 'corpo' in item
        ? (item as { status: number; corpo: unknown })
        : { status: 200, corpo: item }
    return new Response(JSON.stringify(comStatus.corpo), {
      status: comStatus.status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return { fetch: falso as typeof fetch, chamadas }
}

export interface ProvedorSimulado {
  provedor: ProvedorWhatsApp
  chamadas: { instancia: string; numeros: string[] }[]
}

/**
 * Provedor que só sabe verificar números. `comWhatsapp` diz quais números têm WhatsApp;
 * `responder` permite mudar o formato da resposta (por exemplo, número sem o nono dígito).
 */
export function provedorSimulado(
  comWhatsapp: Set<string>,
  responder?: (numero: string) => NumeroVerificado | null,
): ProvedorSimulado {
  const chamadas: ProvedorSimulado['chamadas'] = []
  const naoUsar = () => {
    throw new Error('não deveria ser chamado na busca')
  }
  const provedor: ProvedorWhatsApp = {
    nome: 'whatsmiau',
    criarConexao: naoUsar,
    removerConexao: naoUsar,
    obterQr: naoUsar,
    estadoDaConexao: naoUsar,
    enviarTexto: naoUsar,
    enviarPresenca: naoUsar,
    normalizarAviso: naoUsar,
    baixarMidia: naoUsar,
    async verificarNumeros(instancia, numeros) {
      chamadas.push({ instancia, numeros: [...numeros] })
      return numeros.flatMap((numero) => {
        if (responder) {
          const resposta = responder(numero)
          return resposta ? [resposta] : []
        }
        const tem = comWhatsapp.has(numero)
        return [{ numero, temWhatsApp: tem, jid: tem ? `${numero}@s.whatsapp.net` : null }]
      })
    },
  }
  return { provedor, chamadas }
}
