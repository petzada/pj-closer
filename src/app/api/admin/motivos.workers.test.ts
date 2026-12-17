// Motivo do cliente no reembolso do painel e a consulta dos motivos de saída, contra o D1 em
// memória. Nenhum provedor real é chamado: o reembolso é "só registrar" (já devolvido no provedor)
// ou fala com uma AbacatePay de mentira.
import { describe, expect, it } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeMotivos, type ContagemDeMotivos } from '@shared/db/repos/motivos/motivos'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { CAMPO_DA_CHAVE } from '@shared/pagamento/abacatepay/cartao'
import { ErroDaAbacatePay, type ApiDaAbacatePay } from '@shared/pagamento/abacatepay/cliente'
import { motivosDeSaida, reembolso, type DependenciasDoReembolso } from './tratadores'

const AGORA = Date.UTC(2026, 10, 20, 15, 0, 0)

function semProvedor(): never {
  throw new Error('o teste não chama provedor')
}

async function pagante(idNoProvedor = `cobranca-motivo-${crypto.randomUUID().slice(0, 8)}`) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'motivo-reembolso')
  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora: AGORA })
  const aberta = await repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor,
    agora: AGORA,
  })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: AGORA,
    agora: AGORA,
  })
  const deps: DependenciasDoReembolso = {
    d1,
    agora: AGORA + 1,
    autor: 'fundador-dos-testes' as IdConta,
    abacatepay: semProvedor,
    woovi: semProvedor,
    whatsapp: () => ({ removerConexao: async () => {} }) as unknown as ProvedorWhatsApp,
  }
  return { d1, contaId, deps, idNoProvedor }
}

const pedido = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/admin/contas/x/reembolso', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })

describe('reembolso: motivo do cliente', () => {
  it('grava só o código do motivo escolhido (a justificativa do fundador não vai junto)', async () => {
    const { d1, contaId, deps } = await pagante()
    const resposta = await reembolso(
      pedido({
        devolverNoProvedor: false,
        motivoDoCliente: 'poucas_respostas',
        justificativa: 'Cliente disse que ninguém respondeu',
      }),
      deps,
      contaId,
    )
    expect(resposta.status).toBe(200)
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([
      expect.objectContaining({
        origem: 'reembolso',
        motivo: 'poucas_respostas',
        comentario: null,
      }),
    ])
  })

  it('sem motivo (ou com um desconhecido), o reembolso sai igual e nada é gravado', async () => {
    const { d1, contaId, deps } = await pagante()
    const resposta = await reembolso(
      pedido({ devolverNoProvedor: false, motivoDoCliente: 'inventado', justificativa: 'nota' }),
      deps,
      contaId,
    )
    expect(resposta.status).toBe(200)
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([])
  })
})

describe('reembolso: recusa da AbacatePay', () => {
  // a AbacatePay não estorna no cartão venda já liquidada e responde 400.
  it('venda já liquidada responde 409 (não 502) com a orientação do Pix pelo painel', async () => {
    const { contaId, deps, idNoProvedor } = await pagante(
      `cartao:motivo:adesao:${crypto.randomUUID()}`,
    )
    const api: Pick<ApiDaAbacatePay, 'listarCobrancas' | 'reembolsarCobranca'> = {
      listarCobrancas: async () => ({
        cobrancas: [
          {
            id: 'card_liquidada',
            amount: 9700,
            status: 'PAID',
            devMode: true,
            metadata: { [CAMPO_DA_CHAVE]: idNoProvedor },
            createdAt: new Date(AGORA).toISOString(),
          },
        ],
        proxima: null,
        ultima: true,
      }),
      reembolsarCobranca: async () => {
        throw new ErroDaAbacatePay(
          'Não é possível reembolsar pelo cartão porque essa venda já foi liquidada. Faça um Pix para o comprador final.',
          400,
        )
      },
    }
    const resposta = await reembolso(
      pedido({ devolverNoProvedor: true }),
      { ...deps, abacatepay: () => api as ApiDaAbacatePay },
      contaId,
    )
    expect(resposta.status).toBe(409)
    const corpo = (await resposta.json()) as { erro: string; motivo: string }
    expect(corpo.motivo).toBe('recusado_pelo_provedor')
    expect(corpo.erro).toMatch(/Pix pelo painel da AbacatePay/)
  })
})

describe('GET /api/admin/motivos-de-saida', () => {
  it('conta os motivos do período e traz os comentários', async () => {
    const d1 = bancoDeTeste()
    const agora = 8_000_000_000_000
    const conta = await criarContaDeTeste(d1, 'motivo-consulta')
    await repositorioDeMotivos(d1, conta).registrar({
      origem: 'cancelamento',
      motivo: 'outra_ferramenta',
      comentario: 'achei outra',
      agora: agora - 1_000,
    })
    const resposta = await motivosDeSaida(
      new Request('https://pj-closer.teste/api/admin/motivos-de-saida?dias=1'),
      { d1, agora },
    )
    expect(resposta.status).toBe(200)
    const corpo = (await resposta.json()) as ContagemDeMotivos
    expect(corpo.desde).toBe(agora - 86_400_000)
    expect(corpo.totais).toContainEqual({
      origem: 'cancelamento',
      motivo: 'outra_ferramenta',
      total: 1,
    })
    expect(corpo.comentarios[0]).toMatchObject({ comentario: 'achei outra' })
    expect(JSON.stringify(corpo)).not.toContain(conta)
  })

  it('período inválido volta ao padrão de 30 dias', async () => {
    const agora = 8_000_000_000_000
    const resposta = await motivosDeSaida(
      new Request('https://pj-closer.teste/api/admin/motivos-de-saida?dias=abc'),
      { d1: bancoDeTeste(), agora },
    )
    expect(((await resposta.json()) as { desde: number }).desde).toBe(agora - 30 * 86_400_000)
  })
})
