// Google simulado no nível do `fetch` (token, troca do código e ocupados): exercita o cliente de
// verdade (`../google`) sem nunca chamar a API real.
import type { Instante } from '../../contratos/tempo'
import {
  ENDERECO_DA_API_DA_AGENDA,
  ENDERECO_DO_TOKEN,
  ENDERECO_DOS_OCUPADOS,
  ESCOPOS_DA_AGENDA,
  clienteDoGoogle,
  type Buscar,
  type ClienteDoGoogle,
} from '../google'

/** Chave de cifragem fictícia (32 bytes em base64), só para testes. */
export const CHAVE_DE_TESTE = btoa('chave-de-cifragem-so-para-teste!')

export const AMBIENTE_DE_TESTE = {
  GOOGLE_CLIENT_ID: 'cliente-de-teste',
  GOOGLE_CLIENT_SECRET: 'segredo-de-teste',
  CHAVE_DE_CIFRAGEM: CHAVE_DE_TESTE,
}

export interface ContaGoogleSimulada {
  ocupados?: { inicioEm: Instante; fimEm: Instante }[]
  /** O Google não aceita mais o token de renovação (`invalid_grant`). */
  revogada?: boolean
  /** Na renovação, devolve este token de renovação novo. */
  novoTokenDeRenovacao?: string
  /** Escopos devolvidos na renovação (padrão: os da agenda). */
  escopos?: string
}

export interface CodigoSimulado {
  tokenDeRenovacao: string
  email: string
  escopos?: string
}

function idTokenCom(email: string): string {
  const carga = btoa(JSON.stringify({ email })).replace(/=+$/, '')
  return `cabecalho.${carga}.assinatura`
}

function respostaDoEvento(evento: EventoSimulado) {
  return {
    id: evento.corpo.id,
    status: evento.status,
    ...(evento.corpo.conferenceData
      ? { hangoutLink: `https://meet.google.com/sim-${evento.corpo.id.slice(3, 9)}` }
      : {}),
  }
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })

/** Evento guardado no Google simulado (o corpo como o cliente mandou). */
export interface EventoSimulado {
  tokenDeRenovacao: string
  calendarioId: string
  corpo: {
    id: string
    summary: string
    description: string
    start: { dateTime: string }
    end: { dateTime: string }
    attendees: { email: string }[]
    location?: string
    conferenceData?: { createRequest: { requestId: string } }
  }
  enviarConvites: string | null
  status: 'confirmed' | 'cancelled'
}

export function googleSimulado() {
  const contas = new Map<string, ContaGoogleSimulada>()
  const eventos = new Map<string, EventoSimulado>()
  let respostasPerdidas = 0
  const codigos = new Map<string, CodigoSimulado>()
  const pedidos: { endereco: string; corpo: string }[] = []
  let fora = false

  const buscar: Buscar = async (endereco, inicio) => {
    const corpo = String(inicio?.body ?? '')
    pedidos.push({ endereco, corpo })
    if (fora) return json({ error: 'backendError' }, 503)

    if (endereco === ENDERECO_DO_TOKEN) {
      const campos = new URLSearchParams(corpo)
      if (campos.get('client_id') !== 'cliente-de-teste') {
        return json({ error: 'invalid_client' }, 401)
      }
      if (campos.get('grant_type') === 'authorization_code') {
        const codigo = codigos.get(campos.get('code') ?? '')
        if (!codigo || !campos.get('code_verifier')) return json({ error: 'invalid_grant' }, 400)
        return json({
          access_token: `acesso-${codigo.tokenDeRenovacao}`,
          refresh_token: codigo.tokenDeRenovacao,
          id_token: idTokenCom(codigo.email),
          scope: codigo.escopos ?? ['openid', 'email', ...ESCOPOS_DA_AGENDA].join(' '),
        })
      }
      const renovacao = campos.get('refresh_token') ?? ''
      const conta = contas.get(renovacao)
      if (!conta || conta.revogada) return json({ error: 'invalid_grant' }, 400)
      return json({
        access_token: `acesso-${renovacao}`,
        scope: conta.escopos ?? ESCOPOS_DA_AGENDA.join(' '),
        ...(conta.novoTokenDeRenovacao ? { refresh_token: conta.novoTokenDeRenovacao } : {}),
      })
    }

    const autorizacao = new Headers(inicio?.headers).get('Authorization') ?? ''
    const renovacao = autorizacao.replace('Bearer acesso-', '')
    const conta = contas.get(renovacao)

    const doEvento = endereco.match(/\/calendars\/([^/]+)\/events(?:\/([^?]+))?/)
    if (endereco.startsWith(ENDERECO_DA_API_DA_AGENDA) && doEvento) {
      if (!conta) return json({ error: 'unauthorized' }, 401)
      const calendarioId = decodeURIComponent(doEvento[1])
      if (inicio?.method === 'GET') {
        const guardado = eventos.get(`${calendarioId}/${decodeURIComponent(doEvento[2] ?? '')}`)
        if (!guardado || guardado.tokenDeRenovacao !== renovacao) return json({}, 404)
        return json(respostaDoEvento(guardado))
      }
      const pedido = JSON.parse(corpo) as EventoSimulado['corpo']
      const chave = `${calendarioId}/${pedido.id}`
      if (eventos.has(chave)) return json({ error: { code: 409 } }, 409)
      const guardado: EventoSimulado = {
        tokenDeRenovacao: renovacao,
        calendarioId,
        corpo: pedido,
        enviarConvites: new URL(endereco).searchParams.get('sendUpdates'),
        status: 'confirmed',
      }
      eventos.set(chave, guardado)
      // O Google criou, mas a resposta não chegou (rede, tempo limite).
      if (respostasPerdidas > 0) {
        respostasPerdidas -= 1
        return json({ error: 'backendError' }, 503)
      }
      return json(respostaDoEvento(guardado))
    }

    if (endereco === ENDERECO_DOS_OCUPADOS) {
      if (!conta) return json({ error: 'unauthorized' }, 401)
      const pedido = JSON.parse(corpo) as { items: { id: string }[] }
      const id = pedido.items[0].id
      return json({
        calendars: {
          [id]: {
            busy: [
              ...(conta.ocupados ?? []).map((o) => ({
                start: new Date(o.inicioEm).toISOString(),
                end: new Date(o.fimEm).toISOString(),
              })),
              // Os eventos criados ocupam a agenda, como no Google.
              ...[...eventos.values()]
                .filter((e) => e.tokenDeRenovacao === renovacao && e.status === 'confirmed')
                .map((e) => ({ start: e.corpo.start.dateTime, end: e.corpo.end.dateTime })),
            ],
          },
        },
      })
    }
    return json({ error: 'not_found' }, 404)
  }

  return {
    buscar,
    pedidos,
    contas,
    codigos,
    eventos,
    /** As próximas `n` criações de evento gravam no Google, mas a resposta se perde (503). */
    perderRespostasDaCriacao(n: number) {
      respostasPerdidas = n
    },
    /** Todo pedido ao Google responde 503 enquanto `true`. */
    ficarFora(valor: boolean) {
      fora = valor
    },
    cliente(): ClienteDoGoogle {
      return clienteDoGoogle(AMBIENTE_DE_TESTE, buscar)
    },
  }
}
