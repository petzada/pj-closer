// Rotas da importação de planilha, sem a sessão: banco em memória.
import { describe, expect, it } from 'vitest'
import type { ResumoDaImportacao } from '@shared/contratos/planilha'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { celularNovo, contaPronta } from '@shared/db/repos/campanhas/testes/apoio'
import { listar } from '../campanhas/tratadores'
import type { CampanhaComProximoEnvio } from '../campanhas/proximo-envio'
import {
  importar,
  situacao,
  type CorpoDaImportacao,
  type RecusaNaResposta,
  type SituacaoDaImportacao,
} from './tratadores'

function pedido(corpo: unknown): Request {
  return new Request('https://pj-closer.teste/api/importacao', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}

describe('POST /api/importacao', () => {
  it('recusa sem o aceite e grande demais; importa e a listagem traz a origem', async () => {
    const { d1, contaId } = await contaPronta()
    const ctx = { d1, contaId }
    const corpo = (linhas: number, aceite?: boolean): CorpoDaImportacao => ({
      vendedorId: vendedorPrincipalDa(contaId),
      nomeDaCampanha: 'Lista da feira',
      estilo: 'direto',
      inicio: 'pausada',
      aceite,
      linhas: Array.from({ length: linhas }, (_, i) => ({
        linha: i + 2,
        nome: `Empresa ${i}`,
        telefone: celularNovo(),
      })),
    })

    const semAceite = await importar(pedido(corpo(1)), ctx)
    expect(semAceite.status).toBe(409)
    expect(((await semAceite.json()) as RecusaNaResposta).codigo).toBe('falta_o_aceite')

    const grande = await importar(pedido(corpo(501, true)), ctx)
    expect(grande.status).toBe(413)
    expect(((await grande.json()) as RecusaNaResposta).codigo).toBe('planilha_grande_demais')

    const outroVendedor = await importar(pedido({ ...corpo(1, true), vendedorId: 'x' }), ctx)
    expect(outroVendedor.status).toBe(409)

    const criada = await importar(pedido(corpo(2, true)), ctx)
    expect(criada.status).toBe(201)
    const resumo = (await criada.json()) as ResumoDaImportacao
    expect(resumo.entraram).toBe(2)

    const lista = (await (await listar(ctx)).json()) as { campanhas: CampanhaComProximoEnvio[] }
    expect(lista.campanhas).toEqual([
      expect.objectContaining({ id: resumo.campanhaId, origem: 'planilha', estado: 'pausada' }),
    ])

    const lida = (await (await situacao(ctx)).json()) as SituacaoDaImportacao
    expect(lida).toMatchObject({ aceitou: true, esperando: 2, maximoPorPlanilha: 500 })
  })

  it('recusa do esquema sai em linguagem de gente, nunca a mensagem do zod', async () => {
    const { d1, contaId } = await contaPronta()
    const base = {
      vendedorId: vendedorPrincipalDa(contaId),
      nomeDaCampanha: 'Lista',
      estilo: 'direto',
      aceite: true,
    }
    const erroDe = async (linhas: unknown[]) => {
      const resposta = await importar(pedido({ ...base, linhas }), { d1, contaId })
      expect(resposta.status).toBe(400)
      return ((await resposta.json()) as { erro: string }).erro
    }
    expect(await erroDe([{ linha: 1_000_001, nome: 'E', telefone: '11999998888' }])).toMatch(
      /depois da linha 1\.000\.000/,
    )
    expect(await erroDe([{ linha: 2, nome: 'E', telefone: 11999998888 }])).toMatch(
      /Não entendemos uma das linhas/,
    )
    expect(await erroDe(['texto solto'])).toMatch(/Não entendemos uma das linhas/)
    expect(await erroDe([{ linha: 2, nome: 'E', telefone: '1', ramo: 'r'.repeat(81) }])).toBe(
      'Há um tipo de empresa longo demais.',
    )
  })
})
