// GET /api/funil pelo que ela faz (`quadro.ts`): banco em memória do ambiente de testes e
// provedor simulado. Nada aqui chama API real.
import { describe, expect, it } from 'vitest'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { criarLeads } from '@shared/db/repos/campanhas/testes/apoio'
import { repositorioDeConversas } from '@shared/db/repos/conversas/conversas'
import {
  T0,
  abordar,
  celularNovo,
  prepararCenario,
  provedorSimulado,
} from '@shared/db/repos/conversas/testes/apoio'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import type { RespostaDoQuadro } from '@/app/(app)/conversas/tipos'
import type { Dependencias, Resultado } from '../conversas/servico'
import { montarQuadroDoFunil } from './quadro'

const MIN = 60_000

async function bancada() {
  const cenario = await prepararCenario()
  const provedor = provedorSimulado()
  const deps: Dependencias = {
    d1: cenario.d1,
    contaId: cenario.contaId,
    provedor: () => provedor,
    fila: { async send() {} },
    agora: T0 + 10 * MIN,
  }
  return { cenario, deps }
}

function certo(resultado: Resultado<RespostaDoQuadro>): RespostaDoQuadro {
  expect(resultado.status).toBe(200)
  return resultado.corpo as RespostaDoQuadro
}

describe('GET /api/funil', () => {
  it('"Na fila" mostra as empresas das campanhas que ainda esperam a primeira mensagem', async () => {
    const { cenario, deps } = await bancada()
    const campanhas = repositorioDeCampanhas(cenario.d1, cenario.contaId)
    const { campanha } = await campanhas.criar(
      { nome: 'Padarias de SP', estilo: 'direto', leadIds: [cenario.lead.id] },
      T0,
    )

    const { colunas } = certo(await montarQuadroDoFunil(deps))
    expect(colunas[0]).toMatchObject({ estagio: 'na_fila', total: 1, conversas: [] })
    expect(colunas[0].naFila).toEqual([
      {
        leadId: cenario.lead.id,
        empresa: 'Padaria do Zé',
        cidade: 'São Paulo',
        categoria: 'Padaria',
        campanha: 'Padarias de SP',
        campanhaPausada: false,
      },
    ])
    expect(colunas.slice(1).every((c) => c.naFila === undefined)).toBe(true)

    await campanhas.pausar(campanha.id, T0 + MIN)
    const pausada = certo(await montarQuadroDoFunil(deps))
    expect(pausada.colunas[0].naFila?.[0]).toMatchObject({ campanhaPausada: true })
  })

  it('a fila sai na ordem do envio: campanhas ativas antes das pausadas', async () => {
    const { cenario, deps } = await bancada()
    const campanhas = repositorioDeCampanhas(cenario.d1, cenario.contaId)
    const leads = await criarLeads(cenario.d1, cenario.contaId, 3)
    const primeira = await campanhas.criar(
      { nome: 'Primeira', estilo: 'direto', leadIds: [leads[0].id, leads[1].id] },
      T0,
    )
    await campanhas.criar({ nome: 'Segunda', estilo: 'formal', leadIds: [leads[2].id] }, T0 + 1)
    await campanhas.pausar(primeira.campanha.id, T0 + 2)

    const { colunas } = certo(await montarQuadroDoFunil(deps))
    expect(colunas[0].total).toBe(3)
    expect(colunas[0].naFila?.map((e) => [e.empresa, e.campanha, e.campanhaPausada])).toEqual([
      [leads[2].nome, 'Segunda', false],
      [leads[0].nome, 'Primeira', true],
      [leads[1].nome, 'Primeira', true],
    ])
  })

  it('agrupa as conversas da conta nas seis colunas, com o total de cada uma', async () => {
    const { cenario, deps } = await bancada()
    const conversa = await abordar(cenario)
    const telefone = celularNovo()
    await repositorioDeConversas(cenario.d1, cenario.contaId).abrirConversaExterna(
      { telefone, jid: `${telefone}@s.whatsapp.net`, nome: 'Fulano' },
      T0 + MIN,
    )

    const { colunas } = certo(await montarQuadroDoFunil(deps))
    expect(colunas.map((c) => [c.estagio, c.total, c.conversas.map((x) => x.id)])).toEqual([
      ['na_fila', 0, []],
      ['abordado', 1, [conversa.id]],
      ['respondeu', 0, []],
      ['interessado', 0, []],
      ['fechado', 0, []],
      ['perdido', 0, []],
    ])
    expect(colunas[1].conversas[0].empresa).toBe('Padaria do Zé')
    // O cartão traz a ficha da empresa (tema 8): o que o lead tiver, lido junto com o quadro.
    expect(colunas[1].conversas[0].ficha).toEqual({
      ramo: 'Padaria',
      nota: null,
      avaliacoes: 40,
      siteUrl: null,
      mapsUrl: null,
    })
  })

  it('o quadro e a fila de outra conta ficam vazios', async () => {
    const { cenario, deps } = await bancada()
    await abordar(cenario)
    const leads = await criarLeads(cenario.d1, cenario.contaId, 1)
    await repositorioDeCampanhas(cenario.d1, cenario.contaId).criar(
      { nome: 'Salões', estilo: 'direto', leadIds: [leads[0].id] },
      T0,
    )
    expect(certo(await montarQuadroDoFunil(deps)).colunas[0].total).toBe(1)
    const outraConta = await criarContaDeTeste(bancoDeTeste(), 'intrusa')
    const { colunas } = certo(await montarQuadroDoFunil({ ...deps, contaId: outraConta }))
    expect(colunas.every((c) => c.total === 0 && c.conversas.length === 0)).toBe(true)
    expect(colunas[0].naFila).toEqual([])
  })
})
