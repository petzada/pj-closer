// A rota de decisão da aprovação com a sessão de verdade e o banco em memória (só o login é
// simulado): o id da proposta tem ":" e chega codificado na URL.
import { describe, expect, it, vi } from 'vitest'
import { chaveDaAprovacao } from '@shared/agente/aprovacao'
import type { IdConta } from '@shared/contratos/conta'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { daConta } from '@shared/db/dono'
import { contas } from '@shared/db/esquema'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAprovacao } from '@shared/db/repos/aprovacao/aprovacao'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { abordar, prepararCenario, T0 } from '@shared/db/repos/conversas/testes/apoio'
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

import { POST as decidir } from './aprovacao/[aprovacaoId]/route'

/** Conta pronta e com assinatura ativa, com uma resposta do agente esperando o gestor. */
async function contaComPendente() {
  const cenario = await prepararCenario()
  const { d1, contaId } = cenario
  const agora = Date.now()
  await daConta(d1, contaId).atualizar(contas, { onboardingEtapa: 'concluido' })
  const aceites = repositorioDeAceites(d1, contaId)
  for (const { tipo, versao } of EXIGENCIAS_DOS_TERMOS) await aceites.registrar(tipo, versao, agora)
  const assinaturas = repositorioDeAssinaturas(d1, contaId)
  await assinaturas.reservarVaga({ meio: 'cartao', agora })
  const idNoProvedor = `cobranca-${contaId}`
  await assinaturas.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
  await assinaturas.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: 14_700,
    pagoEm: agora,
    agora,
  })
  const conversa = await abordar(cenario)
  const proposta = await repositorioDeAprovacao(d1, contaId).propor(
    vendedorPrincipalDa(contaId),
    conversa.id,
    'Oi! Posso te contar como funciona?',
    T0,
    chaveDaAprovacao('resposta', `${contaId}-rota`),
  )
  simulado.usuario = contaId
  return { d1, contaId: contaId as IdConta, proposta }
}

const pedido = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/agente/aprovacao/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  })

describe('POST /api/agente/aprovacao/<id>', () => {
  it('aceita o id codificado na URL e grava a decisão', async () => {
    const { d1, contaId, proposta } = await contaComPendente()
    expect(proposta.id).toContain(':')
    const resposta = await decidir(pedido({ decisao: 'aprovada' }), {
      params: Promise.resolve({ aprovacaoId: encodeURIComponent(proposta.id) }),
    })
    expect(resposta.status).toBe(200)
    expect((await repositorioDeAprovacao(d1, contaId).obter(proposta.id))?.estado).toBe('aprovada')
  })

  it('id com codificação inválida não quebra a rota: responde que não achou', async () => {
    await contaComPendente()
    const resposta = await decidir(pedido({ decisao: 'aprovada' }), {
      params: Promise.resolve({ aprovacaoId: 'aprovar%3A%E0%A4%A' }),
    })
    expect(resposta.status).toBe(404)
  })
})
