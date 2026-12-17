import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import { comMascaragem } from './modelos'
import { avaliarRetornoAposRecusa, lerSaidaDoRetorno } from './retorno'
import { modeloSimulado } from './testes/modelo-simulado'

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites e sistemas de agendamento para salões.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: null,
}
const LEAD: LeadParaOAgente = { nome: 'Salão Bela', categoria: null, cidade: null, temSite: false }
const DIA = 24 * 60 * 60_000
const T = Date.UTC(2026, 9, 1, 13, 0)

function historico(...novas: (string | null)[]): MensagemDoHistorico[] {
  const base: MensagemDoHistorico[] = [
    { id: '1', autor: 'bot', tipo: 'texto', texto: 'Oi! Aqui é a Ana.', criadoEm: T },
    { id: '2', autor: 'lead', tipo: 'texto', texto: 'não tenho interesse', criadoEm: T + 60_000 },
    { id: '3', autor: 'bot', tipo: 'texto', texto: 'Tudo bem, desculpe.', criadoEm: T + 120_000 },
  ]
  return [
    ...base,
    ...novas.map((texto, i) => ({
      id: `n${i}`,
      autor: 'lead' as const,
      tipo: texto === null ? ('imagem' as const) : ('texto' as const),
      texto,
      criadoEm: T + 30 * DIA + i,
    })),
  ]
}

describe('avaliarRetornoAposRecusa', () => {
  it('reabre só com a decisão estruturada do modelo, e manda o histórico com datas', async () => {
    const modelo = modeloSimulado([{ json: { reabrir: true, motivo: 'Quer um site.' } }])
    const retorno = await avaliarRetornoAposRecusa(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      historico: historico('mudei de ideia, quanto fica um site?'),
      agora: T + 30 * DIA + 60_000,
    })
    expect(retorno).toMatchObject({ reabrir: true, motivo: 'Quer um site.', modelo: 'haiku' })
    const [pedido] = modelo.pedidos
    expect(pedido.esquemaJson).toMatchObject({ required: ['reabrir', 'motivo'] })
    expect(pedido.sistema).toMatch(/Na dúvida, false/)
    expect(pedido.mensagens.at(-1)?.texto).toMatch(/^\[31\/10\/2026 10:00\] mudei de ideia/)
    expect(pedido.mensagens.at(-1)?.texto).toMatch(/agora é sábado, 31\/10\/2026 10:01/)
  })

  it('não reabre quando o modelo diz que não', async () => {
    const retorno = await avaliarRetornoAposRecusa(
      modeloSimulado([{ json: { reabrir: false, motivo: 'Só cumprimentou.' } }]),
      { perfil: PERFIL, lead: LEAD, historico: historico('oi') },
    )
    expect(retorno.reabrir).toBe(false)
  })

  it('na dúvida, não reabre: saída fora do formato duas vezes', async () => {
    const modelo = modeloSimulado([
      { texto: 'talvez', json: undefined },
      { json: { reabrir: 'sim' } },
    ])
    const retorno = await avaliarRetornoAposRecusa(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      historico: historico('quero site'),
    })
    expect(retorno.reabrir).toBe(false)
    expect(modelo.pedidos).toHaveLength(2)
    expect(retorno.uso.tokensEntrada).toBe(200)
  })

  it('sem texto novo (só imagem), não reabre nem chama o modelo', async () => {
    const modelo = modeloSimulado([])
    const retorno = await avaliarRetornoAposRecusa(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      historico: historico(null),
    })
    expect(retorno.reabrir).toBe(false)
    expect(modelo.pedidos).toHaveLength(0)
  })

  it('lê a saída estruturada', () => {
    expect(lerSaidaDoRetorno({ reabrir: true, motivo: 'x' })).toEqual({
      reabrir: true,
      motivo: 'x',
    })
    expect(lerSaidaDoRetorno({ reabrir: 'true' })).toBeNull()
    expect(lerSaidaDoRetorno(null)).toBeNull()
  })
})

describe('comMascaragem', () => {
  it('mascara toda mensagem antes de chegar ao provedor', async () => {
    const simulado = modeloSimulado(['ok'])
    await comMascaragem(simulado).gerar({
      sistema: 'x',
      mensagens: [{ papel: 'usuario', texto: 'senha: abc123 e cartão 4111 1111 1111 1111' }],
      maxTokens: 10,
    })
    expect(simulado.pedidos[0].mensagens[0].texto).toBe(
      'senha: [senha oculta] e cartão [cartão oculto]',
    )
  })
})
