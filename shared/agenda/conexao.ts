// Conexão do Google Agenda do responsável (RF6, RF32; E6.1). As rotas `/api/agenda/conectar` e
// `/api/agenda/retorno` só ligam isto à sessão e aos cookies.
//
// 1. `iniciarConexao`: gera o `state` (contra CSRF) e o verificador do PKCE, que ficam num cookie
//    `HttpOnly` de 10 minutos junto com o retorno e o responsável da sessão, e devolve o endereço
//    do consentimento do Google.
// 2. `concluirConexao`: no retorno, confere o `state` e o responsável contra o cookie, troca o
//    código pelo token, exige os escopos da agenda, cifra o token de renovação
//    (`CHAVE_DE_CIFRAGEM`, uso `agenda`) e grava a agenda viva do responsável (a antiga sai).
//
// O responsável sai sempre da sessão, nunca da URL nem do cookie (o cookie só confere que é o
// mesmo). Qualquer falha devolve a pessoa ao `voltar`, e a tela mostra que não conectou.
import type { D1Database } from '@cloudflare/workers-types'
import { cifrar } from '../contratos/cifragem'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdUsuarioDaConta } from '../contratos/usuarios-da-conta'
import { repositorioDeAgendas, type VisaoDasAgendas } from '../db/repos/agendas/agendas'
import {
  CALENDARIO_PRINCIPAL,
  clienteDoGoogle,
  enderecoDeAutorizacao,
  escoposQueFaltam,
  type ClienteDoGoogle,
} from './google'
import type { AmbienteDaAgenda } from './agenda-dos-responsaveis'

export const COOKIE_DA_CONEXAO = 'pjc_agenda_oauth'
/** Caminho do retorno do Google. Precisa estar cadastrado no cliente OAuth do Google Console. */
export const CAMINHO_DO_RETORNO_DA_AGENDA = '/api/agenda/retorno'
/** O cookie só vai para as rotas da agenda. */
export const CAMINHO_DO_COOKIE = '/api/agenda'
export const VALIDADE_DA_CONEXAO_SEGUNDOS = 10 * 60
/** Para onde volta quem chegou sem um `voltar` válido. */
export const RETORNO_PADRAO = '/inicio'

/** O que fica no cookie entre a ida ao Google e a volta. */
export interface ConexaoEmAndamento {
  estado: string
  verificador: string
  voltar: string
  responsavelId: IdUsuarioDaConta
  iniciadaEm: Instante
}

const BASE_DO_RETORNO = 'https://base.invalid'

/**
 * `voltar` só se for caminho interno; senão, o padrão. Recusa caracteres de controle (o navegador
 * apaga TAB e quebra de linha: `/\t/site` viraria `//site`) e confere a origem depois de o `URL`
 * normalizar o caminho, devolvendo só caminho, busca e âncora.
 */
export function retornoSeguro(voltar: string | null | undefined): string {
  if (!voltar || !voltar.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(voltar)) {
    return RETORNO_PADRAO
  }
  let endereco: URL
  try {
    endereco = new URL(voltar, BASE_DO_RETORNO)
  } catch {
    return RETORNO_PADRAO
  }
  if (endereco.origin !== BASE_DO_RETORNO) return RETORNO_PADRAO
  const caminho = endereco.pathname + endereco.search + endereco.hash
  // A normalização pode gerar `//` no começo (`/.//site`): de novo, outro site.
  if (!caminho.startsWith('/') || caminho.startsWith('//')) return RETORNO_PADRAO
  return caminho
}

function base64url(bytes: Uint8Array): string {
  let binario = ''
  for (const byte of bytes) binario += String.fromCharCode(byte)
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function aleatorio(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** Desafio S256 do PKCE. */
export async function desafioDoVerificador(verificador: string): Promise<string> {
  const resumo = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verificador))
  return base64url(new Uint8Array(resumo))
}

function deBase64url(valor: string): Uint8Array<ArrayBuffer> {
  const base64 = valor.replace(/-/g, '+').replace(/_/g, '/')
  const binario = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  return Uint8Array.from(binario, (c) => c.charCodeAt(0))
}

/**
 * Chave do HMAC do cookie: HKDF-SHA-256 da `CHAVE_DE_CIFRAGEM` com rótulo próprio, separada das
 * subchaves de cifragem (`shared/contratos/cifragem.ts`).
 */
async function chaveDoCookie(chaveMestra: string | undefined): Promise<CryptoKey> {
  if (!chaveMestra) throw new Error('CHAVE_DE_CIFRAGEM não configurada.')
  const mestra = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(atob(chaveMestra), (c) => c.charCodeAt(0)),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: new TextEncoder().encode('pj-closer:cookie-da-agenda'),
    },
    mestra,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify'],
  )
}

/** `<dados>.<hmac>`, os dois em base64url. */
export async function serializarConexao(
  conexao: ConexaoEmAndamento,
  chaveMestra: string | undefined,
): Promise<string> {
  const dados = base64url(new TextEncoder().encode(JSON.stringify(conexao)))
  const assinatura = await crypto.subtle.sign(
    'HMAC',
    await chaveDoCookie(chaveMestra),
    new TextEncoder().encode(dados),
  )
  return `${dados}.${base64url(new Uint8Array(assinatura))}`
}

/** Lê o cookie. `null` se faltar, se a assinatura não conferir ou se o formato for outro. */
export async function lerConexaoEmAndamento(
  valor: string | null | undefined,
  chaveMestra: string | undefined,
): Promise<ConexaoEmAndamento | null> {
  if (!valor) return null
  try {
    const [carga, assinatura, ...resto] = valor.split('.')
    if (!carga || !assinatura || resto.length) return null
    const confere = await crypto.subtle.verify(
      'HMAC',
      await chaveDoCookie(chaveMestra),
      deBase64url(assinatura),
      new TextEncoder().encode(carga),
    )
    if (!confere) return null
    const dados = JSON.parse(
      new TextDecoder().decode(deBase64url(carga)),
    ) as Partial<ConexaoEmAndamento>
    if (
      typeof dados.estado !== 'string' ||
      typeof dados.verificador !== 'string' ||
      typeof dados.voltar !== 'string' ||
      typeof dados.responsavelId !== 'string' ||
      typeof dados.iniciadaEm !== 'number'
    ) {
      return null
    }
    return {
      estado: dados.estado,
      verificador: dados.verificador,
      voltar: retornoSeguro(dados.voltar),
      responsavelId: dados.responsavelId as IdUsuarioDaConta,
      iniciadaEm: dados.iniciadaEm,
    }
  } catch {
    return null
  }
}

/** Cabeçalho `Set-Cookie` da conexão em andamento (vazio e vencido para apagar). */
export function cabecalhoDoCookie(valor: string | null): string {
  const partes = [
    `${COOKIE_DA_CONEXAO}=${valor ?? ''}`,
    `Path=${CAMINHO_DO_COOKIE}`,
    `Max-Age=${valor ? VALIDADE_DA_CONEXAO_SEGUNDOS : 0}`,
    'HttpOnly',
    'Secure',
    // `Lax`: o cookie precisa ir na volta do Google, que é uma navegação vinda de outro site.
    'SameSite=Lax',
  ]
  return partes.join('; ')
}

/** Valor do cookie da conexão no cabeçalho `Cookie` do pedido. */
export function cookieDaConexao(cabecalho: string | null): string | null {
  if (!cabecalho) return null
  for (const parte of cabecalho.split(';')) {
    const [nome, ...resto] = parte.trim().split('=')
    if (nome === COOKIE_DA_CONEXAO) return resto.join('=') || null
  }
  return null
}

export interface PedidoDeInicio {
  clientId: string | undefined
  /** Assina o cookie (HMAC derivado dela). */
  chaveDeCifragem: string | undefined
  enderecoDeRetorno: string
  responsavelId: IdUsuarioDaConta
  voltar: string | null
  emailSugerido?: string | null
  agora: Instante
}

/** Começa a conexão: o endereço do Google e o valor do cookie. */
export async function iniciarConexao(
  pedido: PedidoDeInicio,
): Promise<{ endereco: string; cookie: string }> {
  if (!pedido.clientId) throw new Error('GOOGLE_CLIENT_ID não configurado.')
  const conexao: ConexaoEmAndamento = {
    estado: aleatorio(),
    verificador: aleatorio(48),
    voltar: retornoSeguro(pedido.voltar),
    responsavelId: pedido.responsavelId,
    iniciadaEm: pedido.agora,
  }
  const endereco = enderecoDeAutorizacao({
    clientId: pedido.clientId,
    enderecoDeRetorno: pedido.enderecoDeRetorno,
    estado: conexao.estado,
    desafio: await desafioDoVerificador(conexao.verificador),
    emailSugerido: pedido.emailSugerido,
  })
  return { endereco, cookie: await serializarConexao(conexao, pedido.chaveDeCifragem) }
}

export type MotivoDaRecusa =
  | 'sem_conexao_em_andamento'
  | 'estado_diferente'
  | 'outro_responsavel'
  | 'expirou'
  | 'google_recusou'
  | 'sem_codigo'
  | 'sem_permissao_da_agenda'
  | 'falha_ao_conectar'

export type ResultadoDaConexao =
  | { conectou: true; voltar: string; agendaId: string }
  | { conectou: false; voltar: string; motivo: MotivoDaRecusa; detalhe?: string }

export interface PedidoDeConclusao {
  d1: D1Database
  contaId: IdConta
  /** O responsável da sessão (`usuarios_da_conta.id`) e a visão dele. */
  responsavelId: IdUsuarioDaConta
  visao: VisaoDasAgendas
  ambiente: AmbienteDaAgenda
  /** Padrão: o Google de verdade. Os testes passam um simulado. */
  google?: ClienteDoGoogle
  emAndamento: ConexaoEmAndamento | null
  /** Parâmetros da volta do Google (`code`, `state`, `error`). */
  parametros: URLSearchParams
  enderecoDeRetorno: string
  agora: Instante
}

/** Termina a conexão na volta do Google. Nunca lança: a falha volta como `conectou: false`. */
export async function concluirConexao(pedido: PedidoDeConclusao): Promise<ResultadoDaConexao> {
  const { emAndamento, parametros } = pedido
  const recusa = (motivo: MotivoDaRecusa, detalhe?: string): ResultadoDaConexao => ({
    conectou: false,
    voltar: emAndamento?.voltar ?? RETORNO_PADRAO,
    motivo,
    ...(detalhe ? { detalhe } : {}),
  })

  if (!emAndamento) return recusa('sem_conexao_em_andamento')
  if (parametros.get('state') !== emAndamento.estado) return recusa('estado_diferente')
  if (emAndamento.responsavelId !== pedido.responsavelId) return recusa('outro_responsavel')
  if (pedido.agora - emAndamento.iniciadaEm > VALIDADE_DA_CONEXAO_SEGUNDOS * 1000) {
    return recusa('expirou')
  }
  if (parametros.get('error')) return recusa('google_recusou', parametros.get('error') ?? undefined)
  const codigo = parametros.get('code')
  if (!codigo) return recusa('sem_codigo')

  try {
    const google = pedido.google ?? clienteDoGoogle(pedido.ambiente)
    const tokens = await google.trocarCodigo(
      codigo,
      pedido.enderecoDeRetorno,
      emAndamento.verificador,
    )
    if (escoposQueFaltam(tokens.escopos).length) return recusa('sem_permissao_da_agenda')
    const tokenCifrado = await cifrar(
      tokens.tokenDeRenovacao,
      pedido.ambiente.CHAVE_DE_CIFRAGEM,
      'agenda',
    )
    const agenda = await repositorioDeAgendas(pedido.d1, pedido.contaId, pedido.visao).conectar(
      {
        responsavelId: pedido.responsavelId,
        provedor: 'google',
        email: tokens.email,
        calendarioId: CALENDARIO_PRINCIPAL,
        tokenCifrado,
        escopos: tokens.escopos.join(' '),
      },
      pedido.agora,
    )
    return { conectou: true, voltar: emAndamento.voltar, agendaId: agenda.id }
  } catch (erro) {
    return recusa('falha_ao_conectar', erro instanceof Error ? erro.message : String(erro))
  }
}
