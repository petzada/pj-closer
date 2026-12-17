// Quem chega a cada rota de /api/conversas e /api/funil, com a sessão de verdade e o banco em
// memória (só o login é simulado). O que importa aqui são os 3 dias depois do vencimento da
// assinatura: ler, responder, marcar "fechado" ou "perdido" e anotar continuam valendo; devolver ao
// bot, colocar no fluxo e o quadro do funil exigem assinatura ativa.
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { DIA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas, contas } from '@shared/db/esquema'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'

const simulado = vi.hoisted(() => ({ usuario: null as string | null }))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NAO_ENCONTRADO')
  },
  redirect: (destino: string) => {
    throw new Error(`REDIRECIONADO:${destino}`)
  },
}))
vi.mock('@/lib/ambiente', async () => {
  const { env } = await import('cloudflare:workers')
  return { ambiente: () => env }
})
vi.mock('@/lib/auth', () => ({
  obterAuth: () => ({
    api: {
      getSession: async () =>
        simulado.usuario
          ? {
              user: {
                id: simulado.usuario,
                name: 'Pessoa de teste',
                email: `${simulado.usuario}@teste.invalid`,
                image: null,
              },
            }
          : null,
    },
  }),
}))

import { POST as anotar } from './[id]/anotacoes/route'
import { POST as devolver } from './[id]/devolver/route'
import { POST as fechar } from './[id]/fechado/route'
import { POST as colocarNoFluxo } from './[id]/fluxo/route'
import { POST as marcarLida } from './[id]/lida/route'
import { POST as responder } from './[id]/mensagens/route'
import { POST as perder } from './[id]/perdido/route'
import { GET as abrir } from './[id]/route'
import { GET as listar } from './route'
import { GET as quadro } from '../funil/route'

const CONVERSA = 'conversa-que-nao-existe'

/** Conta pronta, com a assinatura paga (`ativa`) ou vencida ontem (`vencida`, nos 3 dias). */
async function entrarComo(assinatura: 'ativa' | 'vencida'): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const agora = Date.now()
  const contaId = await criarContaDeTeste(d1, assinatura)
  await daConta(d1, contaId).atualizar(contas, { onboardingEtapa: 'concluido' })
  const aceites = repositorioDeAceites(d1, contaId)
  for (const { tipo, versao } of EXIGENCIAS_DOS_TERMOS) await aceites.registrar(tipo, versao, agora)

  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora })
  const idNoProvedor = `cobranca-${contaId}`
  await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: 14_700,
    pagoEm: agora,
    agora,
  })
  if (assinatura === 'vencida') {
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'vencida_leitura',
      periodoAte: agora - 2 * DIA_MS,
      vencidaEm: agora - DIA_MS,
      proximaCobrancaEm: null,
    })
  }
  simulado.usuario = contaId
  return contaId
}

const comId = { params: Promise.resolve({ id: CONVERSA }) }
const pedido = (corpo?: unknown) =>
  new Request('https://pj-closer.teste/api/conversas', {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })

/** Status de cada rota. A conversa não existe: quem passa pela guarda responde 404 (ou 200). */
async function statusDasRotas() {
  const respostas = {
    listar: await listar(pedido(), {}),
    abrir: await abrir(pedido(), comId),
    lida: await marcarLida(pedido({}), comId),
    responder: await responder(pedido({ texto: 'Olá' }), comId),
    fechado: await fechar(pedido({}), comId),
    perdido: await perder(pedido({}), comId),
    anotacoes: await anotar(pedido({ texto: 'Prefere de manhã.' }), comId),
    devolver: await devolver(pedido({}), comId),
    fluxo: await colocarNoFluxo(pedido({}), comId),
    quadro: await quadro(pedido(), {}),
  }
  const status = {} as Record<keyof typeof respostas, number>
  for (const [nome, resposta] of Object.entries(respostas))
    status[nome as keyof typeof respostas] = resposta.status
  return { status, respostas }
}

describe('acesso às rotas de conversas', () => {
  it('assinatura ativa: todas passam pela guarda', async () => {
    await entrarComo('ativa')
    const { status } = await statusDasRotas()
    expect(status).toEqual({
      listar: 200,
      abrir: 404,
      lida: 404,
      responder: 404,
      fechado: 404,
      perdido: 404,
      anotacoes: 404,
      devolver: 404,
      fluxo: 404,
      quadro: 200,
    })
  })

  it('nos 3 dias depois do vencimento: lê, responde, marca fechado ou perdido e anota', async () => {
    await entrarComo('vencida')
    const { status, respostas } = await statusDasRotas()
    expect(status).toEqual({
      listar: 200,
      abrir: 404,
      lida: 404,
      responder: 404,
      fechado: 404,
      perdido: 404,
      anotacoes: 404,
      // Devolver ao bot, colocar no fluxo e o quadro do funil exigem assinatura ativa.
      devolver: 402,
      fluxo: 402,
      quadro: 402,
    })
    for (const nome of ['devolver', 'fluxo', 'quadro'] as const)
      expect(await respostas[nome].json()).toMatchObject({ destino: '/assinar' })
  })

  it('sem login, nenhuma responde', async () => {
    simulado.usuario = null
    const { status } = await statusDasRotas()
    expect(new Set(Object.values(status))).toEqual(new Set([401]))
  })
})
