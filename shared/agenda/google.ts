// Cliente do Google Agenda (RF32, E6.1): o OAuth da agenda do responsável e a leitura dos horários
// ocupados. Roda igual nos dois Workers: a interface troca o código pelo token ao conectar; o motor
// renova o acesso e lê os ocupados. O `fetch` vem por parâmetro, e os testes passam um Google
// simulado (nunca a API real).
//
// O cliente OAuth é o mesmo do login (`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`, decisão do
// fundador de 17/12/2026). O token de renovação nunca vai para log nem para mensagem de erro.
import type { Instante } from '../contratos/tempo'

/** Ler a disponibilidade (horários livres, E6.1) e criar o evento com o Meet (E6.2). */
export const ESCOPOS_DA_AGENDA = [
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.events',
] as const

/** O e-mail da conta Google vem no `id_token` (OpenID). */
const ESCOPOS_DA_IDENTIDADE = ['openid', 'email'] as const

export const ENDERECO_DE_AUTORIZACAO = 'https://accounts.google.com/o/oauth2/v2/auth'
export const ENDERECO_DO_TOKEN = 'https://oauth2.googleapis.com/token'
export const ENDERECO_DA_API_DA_AGENDA = 'https://www.googleapis.com/calendar/v3'
export const ENDERECO_DOS_OCUPADOS = `${ENDERECO_DA_API_DA_AGENDA}/freeBusy`

/** Cada chamada ao Google desiste depois disto (vira falha passageira). */
export const TEMPO_LIMITE_DO_GOOGLE_MS = 10_000

/** A agenda principal da conta Google. */
export const CALENDARIO_PRINCIPAL = 'primary'

export type Buscar = (entrada: string, inicio?: RequestInit) => Promise<Response>

export interface ConfiguracaoDoGoogle {
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
}

/**
 * Falha ao falar com o Google. `revogada`: o Google não aceita mais o acesso (o responsável
 * revogou, trocou a senha ou tirou a permissão da agenda); só reconectando volta. As demais são
 * passageiras ou de configuração e não derrubam a agenda.
 */
export class ErroDaAgendaGoogle extends Error {
  constructor(
    mensagem: string,
    readonly revogada = false,
  ) {
    super(mensagem)
    this.name = 'ErroDaAgendaGoogle'
  }
}

export interface PedidoDeAutorizacao {
  clientId: string
  enderecoDeRetorno: string
  /** Valor aleatório que volta no retorno e é conferido contra o cookie (CSRF). */
  estado: string
  /** PKCE (S256). */
  desafio: string
  /** Sugere a conta Google do login. */
  emailSugerido?: string | null
}

/**
 * Endereço do consentimento do Google. `access_type=offline` e `prompt=consent` garantem o token
 * de renovação também em quem já tinha dado a permissão antes.
 */
export function enderecoDeAutorizacao(pedido: PedidoDeAutorizacao): string {
  const parametros = new URLSearchParams({
    client_id: pedido.clientId,
    redirect_uri: pedido.enderecoDeRetorno,
    response_type: 'code',
    scope: [...ESCOPOS_DA_IDENTIDADE, ...ESCOPOS_DA_AGENDA].join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: pedido.estado,
    code_challenge: pedido.desafio,
    code_challenge_method: 'S256',
  })
  if (pedido.emailSugerido) parametros.set('login_hint', pedido.emailSugerido)
  return `${ENDERECO_DE_AUTORIZACAO}?${parametros}`
}

/** O que a conexão guarda: o token de renovação (cifrado depois), o e-mail e os escopos. */
export interface TokensDaConexao {
  tokenDeRenovacao: string
  email: string | null
  escopos: string[]
}

export interface AcessoRenovado {
  tokenDeAcesso: string
  /** O Google às vezes devolve um token de renovação novo; então ele substitui o antigo. */
  novoTokenDeRenovacao: string | null
}

export interface IntervaloOcupado {
  inicioEm: Instante
  fimEm: Instante
}

/** Evento como o Google devolve (só o que o PJ Closer usa). */
export interface EventoDoGoogle {
  id: string
  /** `cancelled` quando o evento foi apagado. */
  status: string
  /** Link do Meet, quando o evento tem. */
  linkDoMeet: string | null
}

/** O que vai no evento novo (E6.2). */
export interface NovoEventoDoGoogle {
  /** Id escolhido pelo PJ Closer (base32hex): repetir a criação dá 409, nunca um segundo evento. */
  id: string
  titulo: string
  descricao: string
  inicioEm: Instante
  fimEm: Instante
  /** Convidado (o lead), quando o e-mail é conhecido: o Google manda o convite. */
  emailDoConvidado: string | null
  /** `meet`: cria a sala do Meet; os outros vão no campo de local do evento. */
  local: LocalDaReuniao
}

export type LocalDaReuniao =
  { tipo: 'meet' } | { tipo: 'endereco'; texto: string } | { tipo: 'telefone'; texto: string }

export interface ClienteDoGoogle {
  /** O evento com o id dado, ou `null` se não existe. */
  obterEvento(
    tokenDeAcesso: string,
    calendarioId: string,
    eventoId: string,
  ): Promise<EventoDoGoogle | null>
  /** Cria o evento. `ja_existe`: o id já foi usado nesta agenda (repetição). */
  criarEvento(
    tokenDeAcesso: string,
    calendarioId: string,
    novo: NovoEventoDoGoogle,
  ): Promise<EventoDoGoogle | 'ja_existe'>
  trocarCodigo(
    codigo: string,
    enderecoDeRetorno: string,
    verificador: string,
  ): Promise<TokensDaConexao>
  renovarAcesso(tokenDeRenovacao: string): Promise<AcessoRenovado>
  ocupados(
    tokenDeAcesso: string,
    calendarioId: string,
    de: Instante,
    ate: Instante,
  ): Promise<IntervaloOcupado[]>
}

/** Faltam os escopos da agenda no que o Google concedeu? (o consentimento deixa desmarcar). */
export function escoposQueFaltam(concedidos: string[]): string[] {
  return ESCOPOS_DA_AGENDA.filter((escopo) => !concedidos.includes(escopo))
}

/** Lê o e-mail do `id_token`. Veio direto do Google por TLS, então não precisa conferir a assinatura. */
function emailDoIdToken(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null
  const carga = idToken.split('.')[1]
  if (!carga) return null
  try {
    const base64 = carga.replace(/-/g, '+').replace(/_/g, '/')
    const json = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as {
      email?: unknown
    }
    return typeof json.email === 'string' ? json.email : null
  } catch {
    return null
  }
}

async function lerJson(resposta: Response): Promise<Record<string, unknown>> {
  try {
    return ((await resposta.json()) ?? {}) as Record<string, unknown>
  } catch {
    return {}
  }
}

function eventoDoCorpo(corpo: Record<string, unknown>): EventoDoGoogle {
  if (typeof corpo.id !== 'string') throw new ErroDaAgendaGoogle('O Google não devolveu o evento.')
  const pontos = (
    corpo.conferenceData as { entryPoints?: { entryPointType?: string; uri?: string }[] }
  )?.entryPoints
  const video = pontos?.find((p) => p.entryPointType === 'video')?.uri
  return {
    id: corpo.id,
    status: typeof corpo.status === 'string' ? corpo.status : 'confirmed',
    linkDoMeet: typeof corpo.hangoutLink === 'string' ? corpo.hangoutLink : (video ?? null),
  }
}

function enderecoDosEventos(calendarioId: string): string {
  return `${ENDERECO_DA_API_DA_AGENDA}/calendars/${encodeURIComponent(calendarioId)}/events`
}

export function clienteDoGoogle(
  configuracao: ConfiguracaoDoGoogle,
  buscar: Buscar = (entrada, inicio) => fetch(entrada, inicio),
): ClienteDoGoogle {
  function credenciais(): { clientId: string; clientSecret: string } {
    const clientId = configuracao.GOOGLE_CLIENT_ID
    const clientSecret = configuracao.GOOGLE_CLIENT_SECRET
    if (!clientId || !clientSecret) {
      throw new ErroDaAgendaGoogle('GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET não configurados.')
    }
    return { clientId, clientSecret }
  }

  async function pedirToken(campos: Record<string, string>): Promise<Record<string, unknown>> {
    const { clientId, clientSecret } = credenciais()
    const resposta = await buscar(ENDERECO_DO_TOKEN, {
      method: 'POST',
      signal: AbortSignal.timeout(TEMPO_LIMITE_DO_GOOGLE_MS),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ...campos,
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    })
    const corpo = await lerJson(resposta)
    if (!resposta.ok) {
      const erro = typeof corpo.error === 'string' ? corpo.error : `HTTP ${resposta.status}`
      // `invalid_grant`: código ou token de renovação vencido ou revogado.
      throw new ErroDaAgendaGoogle(`O Google recusou o token (${erro}).`, erro === 'invalid_grant')
    }
    return corpo
  }

  return {
    async trocarCodigo(codigo, enderecoDeRetorno, verificador) {
      const corpo = await pedirToken({
        grant_type: 'authorization_code',
        code: codigo,
        redirect_uri: enderecoDeRetorno,
        code_verifier: verificador,
      })
      if (typeof corpo.refresh_token !== 'string' || !corpo.refresh_token) {
        throw new ErroDaAgendaGoogle('O Google não devolveu o token de renovação da agenda.')
      }
      return {
        tokenDeRenovacao: corpo.refresh_token,
        email: emailDoIdToken(corpo.id_token),
        escopos: typeof corpo.scope === 'string' ? corpo.scope.split(' ').filter(Boolean) : [],
      }
    },

    async renovarAcesso(tokenDeRenovacao) {
      const corpo = await pedirToken({
        grant_type: 'refresh_token',
        refresh_token: tokenDeRenovacao,
      })
      if (typeof corpo.access_token !== 'string' || !corpo.access_token) {
        throw new ErroDaAgendaGoogle('O Google não devolveu o acesso à agenda.')
      }
      if (typeof corpo.scope === 'string') {
        const faltam = escoposQueFaltam(corpo.scope.split(' '))
        // O responsável tirou a permissão da agenda: o acesso não serve mais.
        if (faltam.length) throw new ErroDaAgendaGoogle('A permissão da agenda foi retirada.', true)
      }
      return {
        tokenDeAcesso: corpo.access_token,
        novoTokenDeRenovacao:
          typeof corpo.refresh_token === 'string' && corpo.refresh_token
            ? corpo.refresh_token
            : null,
      }
    },

    async obterEvento(tokenDeAcesso, calendarioId, eventoId) {
      const resposta = await buscar(
        `${enderecoDosEventos(calendarioId)}/${encodeURIComponent(eventoId)}`,
        {
          method: 'GET',
          signal: AbortSignal.timeout(TEMPO_LIMITE_DO_GOOGLE_MS),
          headers: { Authorization: `Bearer ${tokenDeAcesso}` },
        },
      )
      if (resposta.status === 404) return null
      if (!resposta.ok) {
        throw new ErroDaAgendaGoogle(
          `O Google recusou a leitura do evento (HTTP ${resposta.status}).`,
          resposta.status === 401,
        )
      }
      return eventoDoCorpo(await lerJson(resposta))
    },

    async criarEvento(tokenDeAcesso, calendarioId, novo) {
      const parametros = new URLSearchParams({
        conferenceDataVersion: '1',
        // Com o lead convidado, o Google manda o convite por e-mail.
        sendUpdates: novo.emailDoConvidado ? 'all' : 'none',
      })
      const corpo: Record<string, unknown> = {
        id: novo.id,
        summary: novo.titulo,
        description: novo.descricao,
        start: { dateTime: new Date(novo.inicioEm).toISOString() },
        end: { dateTime: new Date(novo.fimEm).toISOString() },
        attendees: novo.emailDoConvidado ? [{ email: novo.emailDoConvidado }] : [],
        reminders: { useDefault: true },
      }
      if (novo.local.tipo === 'meet') {
        corpo.conferenceData = {
          // Mesmo pedido na repetição: o Google não cria outra sala.
          createRequest: { requestId: novo.id, conferenceSolutionKey: { type: 'hangoutsMeet' } },
        }
      } else {
        corpo.location = novo.local.texto
      }
      const resposta = await buscar(`${enderecoDosEventos(calendarioId)}?${parametros}`, {
        method: 'POST',
        signal: AbortSignal.timeout(TEMPO_LIMITE_DO_GOOGLE_MS),
        headers: {
          Authorization: `Bearer ${tokenDeAcesso}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(corpo),
      })
      if (resposta.status === 409) return 'ja_existe'
      if (!resposta.ok) {
        throw new ErroDaAgendaGoogle(
          `O Google recusou a criação do evento (HTTP ${resposta.status}).`,
          resposta.status === 401,
        )
      }
      return eventoDoCorpo(await lerJson(resposta))
    },

    async ocupados(tokenDeAcesso, calendarioId, de, ate) {
      const resposta = await buscar(ENDERECO_DOS_OCUPADOS, {
        method: 'POST',
        signal: AbortSignal.timeout(TEMPO_LIMITE_DO_GOOGLE_MS),
        headers: {
          Authorization: `Bearer ${tokenDeAcesso}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timeMin: new Date(de).toISOString(),
          timeMax: new Date(ate).toISOString(),
          items: [{ id: calendarioId }],
        }),
      })
      if (!resposta.ok) {
        // 401 com um acesso recém-renovado: o Google não aceita mais esta conexão.
        throw new ErroDaAgendaGoogle(
          `O Google recusou a leitura da agenda (HTTP ${resposta.status}).`,
          resposta.status === 401,
        )
      }
      const corpo = (await lerJson(resposta)) as {
        calendars?: Record<
          string,
          { busy?: { start: string; end: string }[]; errors?: { reason?: string }[] }
        >
      }
      const calendario = corpo.calendars?.[calendarioId]
      if (!calendario) throw new ErroDaAgendaGoogle('O Google não devolveu a agenda pedida.')
      if (calendario.errors?.length) {
        const motivo = calendario.errors[0]?.reason ?? 'desconhecido'
        throw new ErroDaAgendaGoogle(
          `O Google não leu a agenda (${motivo}).`,
          motivo === 'notFound',
        )
      }
      return (calendario.busy ?? [])
        .map((intervalo) => ({
          inicioEm: Date.parse(intervalo.start),
          fimEm: Date.parse(intervalo.end),
        }))
        .filter(
          (intervalo) =>
            Number.isFinite(intervalo.inicioEm) && intervalo.fimEm > intervalo.inicioEm,
        )
    },
  }
}
