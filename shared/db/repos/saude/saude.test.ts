import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import { conversas, estadosDeEnvioDosVendedores, eventosDeSaude } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { vendedoresParaAvaliar, repositorioDeSaude, resumoDeSaude } from './saude'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const AGORA = Date.parse('2026-11-11T13:00:00Z')

let telefone = 0

async function fato(
  d1: D1Database,
  contaId: IdConta,
  instante: number,
  desfecho: 'nada' | 'resposta' | 'recusa' | 'ambos' = 'nada',
) {
  const escopo = daConta(d1, contaId)
  const conversaId = crypto.randomUUID()
  telefone += 1
  await escopo.inserir(conversas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: conversaId,
    telefone: `55219${String(telefone).padStart(8, '0')}`,
    criadoEm: instante,
    atualizadoEm: instante,
  })
  await escopo.inserir(eventosDeSaude, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: crypto.randomUUID(),
    conversaId,
    tipo: 'abordagem',
    criadoEm: instante,
  })
  if (desfecho === 'resposta' || desfecho === 'ambos')
    await escopo.inserir(eventosDeSaude, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: `resposta:${conversaId}`,
      conversaId,
      tipo: 'resposta',
      criadoEm: instante + 1,
    })
  if (desfecho === 'recusa' || desfecho === 'ambos')
    await escopo.inserir(eventosDeSaude, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: `recusa:${conversaId}`,
      conversaId,
      tipo: 'recusa',
      criadoEm: instante + 2,
    })
}

async function contaComEstado(d1: D1Database, apelido = 'saude') {
  const contaId = await criarContaDeTeste(d1, apelido)
  await daConta(d1, contaId).inserir(estadosDeEnvioDosVendedores, {
    vendedorId: vendedorPrincipalDa(contaId),
    faseDaRampa: 2,
    faseDesde: AGORA - 3 * DIA_MS,
    atualizadoEm: AGORA,
  })
  return contaId
}

describe('repositorioDeSaude', () => {
  it('desfechos em ordem cronológica: recusa desconta a resposta da mesma conversa', async () => {
    const d1 = bancoDeTeste()
    const contaId = await contaComEstado(d1)
    await fato(d1, contaId, AGORA - 4000, 'resposta')
    await fato(d1, contaId, AGORA - 3000, 'ambos')
    await fato(d1, contaId, AGORA - 2000, 'recusa')
    await fato(d1, contaId, AGORA - 1000)

    const repo = repositorioDeSaude(d1, contaId, vendedorPrincipalDa(contaId))
    const desfechos = await repo.desfechosRecentes(null)
    expect(desfechos.every((d) => typeof d.conversaId === 'string')).toBe(true)
    expect(desfechos.map(({ respondeu, recusou }) => ({ respondeu, recusou }))).toEqual([
      { respondeu: true, recusou: false },
      { respondeu: false, recusou: true },
      { respondeu: false, recusou: true },
      { respondeu: false, recusou: false },
    ])
    expect(await repo.desfechosRecentes(AGORA - 2500)).toHaveLength(2)
    expect(await repo.desfechosRecentes(null, 2)).toHaveLength(2)
  })

  it('aplica a pausa uma vez só e respeita a pausa do usuário', async () => {
    const d1 = bancoDeTeste()
    const contaId = await contaComEstado(d1)
    const repo = repositorioDeSaude(d1, contaId, vendedorPrincipalDa(contaId))
    expect(await repo.aplicarPausa('silencio', 8, AGORA)).toMatchObject({ limiteReduzido: 8 })
    expect(await repo.aplicarPausa('recusas', 4, AGORA + 1)).toBeNull()
    expect(await repo.eventos('pausa')).toHaveLength(1)
    expect(await repo.inicioDaContagem()).toBe(AGORA)

    const outra = await contaComEstado(d1)
    await daConta(d1, outra).atualizar(estadosDeEnvioDosVendedores, {
      pausado: true,
      motivoDaPausa: 'usuario',
      pausadoEm: AGORA,
    })
    expect(
      await repositorioDeSaude(d1, outra, vendedorPrincipalDa(outra)).aplicarPausa(
        'recusas',
        4,
        AGORA,
      ),
    ).toBeNull()
  })

  it('sobe de fase só a partir da fase lida e sem limite reduzido', async () => {
    const d1 = bancoDeTeste()
    const contaId = await contaComEstado(d1)
    const repo = repositorioDeSaude(d1, contaId, vendedorPrincipalDa(contaId))
    expect(await repo.subirFase(2, 2, AGORA)).toBe(false)
    expect(await repo.subirFase(1, 2, AGORA)).toBe(false)
    expect(await repo.subirFase(2, 3, AGORA)).toBe(true)
    expect(await repo.subirFase(2, 3, AGORA)).toBe(false)
    expect((await repo.obterEstado())?.faseDaRampa).toBe(3)
  })
})

describe('resumoDeSaude', () => {
  it('taxas da semana, pausa com fim previsto, limite atual e próxima fase', async () => {
    const d1 = bancoDeTeste()
    const contaId = await contaComEstado(d1)
    await fato(d1, contaId, AGORA - 8 * DIA_MS, 'recusa') // fora da semana
    await fato(d1, contaId, AGORA - DIA_MS, 'resposta')
    await fato(d1, contaId, AGORA - DIA_MS, 'ambos')
    await fato(d1, contaId, AGORA - DIA_MS)
    await fato(d1, contaId, AGORA - DIA_MS)
    await repositorioDeSaude(d1, contaId, vendedorPrincipalDa(contaId)).aplicarPausa(
      'recusas',
      8,
      AGORA,
    )

    const resumo = await resumoDeSaude(d1, contaId, vendedorPrincipalDa(contaId), AGORA + 1000)
    expect(resumo).toEqual({
      semana: { abordagens: 4, respostas: 1, recusas: 1 },
      taxaDeRecusa: 0.25,
      taxaDeResposta: 0.25,
      saudavel: false,
      pausa: { motivo: 'recusas', desde: AGORA, fimPrevisto: AGORA + DIA_MS },
      limiteAtual: 8,
      emRecuperacao: true,
    })
  })

  it('conta sem nada: limite de 30, sem taxas e sem pausa', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'vazia')
    expect(await resumoDeSaude(d1, contaId, vendedorPrincipalDa(contaId), AGORA)).toMatchObject({
      semana: { abordagens: 0, respostas: 0, recusas: 0 },
      taxaDeRecusa: null,
      taxaDeResposta: null,
      pausa: null,
      limiteAtual: 30,
    })
  })

  it('a rotina enxerga as contas com estado de envio', async () => {
    const d1 = bancoDeTeste()
    const contaId = await contaComEstado(d1)
    expect((await vendedoresParaAvaliar(d1)).map((v) => v.contaId)).toContain(contaId)
  })
})

testarIsolamento('saúde do número', {
  async semear(d1, contaA) {
    await daConta(d1, contaA).inserir(estadosDeEnvioDosVendedores, {
      vendedorId: vendedorPrincipalDa(contaA),
      faseDaRampa: 2,
      faseDesde: AGORA - 10 * DIA_MS,
      limiteReduzido: 6,
      atualizadoEm: AGORA,
    })
    await fato(d1, contaA, AGORA - 1000, 'recusa')
    await fato(d1, contaA, AGORA - 500, 'resposta')
    await repositorioDeSaude(d1, contaA, vendedorPrincipalDa(contaA)).registrarEvento({
      id: `reconexao:a:${contaA}`,
      tipo: 'reconexao',
      detalhe: { numero: '5511911112222', numeroNovo: true },
      criadoEm: AGORA - 2000,
    })
    const [pausa] = await daConta(d1, contaA).selecionar(eventosDeSaude)
    return { umEvento: pausa.id }
  },
  tentativas: {
    'ler o resumo de saúde de A': async (d1, contaB) => {
      const resumo = await resumoDeSaude(d1, contaB, vendedorPrincipalDa(contaB), AGORA)
      return resumo.semana.abordagens + resumo.semana.recusas + resumo.semana.respostas
    },
    'ler os desfechos de A': (d1, contaB) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).desfechosRecentes(null),
    'ler o estado de envio de A': (d1, contaB) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).obterEstado(),
    'ler o último número de A': (d1, contaB) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).ultimaReconexao(),
    'ver um evento de A pelo identificador': (d1, contaB, a) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).eventoExiste(a.umEvento),
    'pausar A': (d1, contaB) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).aplicarPausa('recusas', 3, AGORA),
    'subir a fase de A': (d1, contaB) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).subirFase(2, 3, AGORA),
    'mexer no limite reduzido de A': (d1, contaB) =>
      repositorioDeSaude(d1, contaB, vendedorPrincipalDa(contaB)).ajustarLimiteReduzido(
        6,
        7,
        AGORA,
      ),
  },
})
