import { describe, expect, it, vi } from 'vitest'
import type { ModeloDeIA, PedidoDeGeracao } from '../../../shared/contratos/ia'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { contaPronta, criarLeads } from '../../../shared/db/repos/campanhas/testes/apoio'
import { ESPERA_DA_NOVA_TRIAGEM_MS, repositorioDeLeads } from '../../../shared/db/repos/leads/leads'
import { rotinaDaTriagem, TETO_POR_RODADA } from '.'

/** IA de mentira: devolve, para cada linha "N. Nome (Categoria)", o nome e o gênero "o". */
function modeloQueEcoa(): ModeloDeIA & { chamadas: number } {
  const modelo = {
    id: 'haiku' as const,
    chamadas: 0,
    async gerar(pedido: PedidoDeGeracao) {
      modelo.chamadas += 1
      const empresas = [
        ...pedido.mensagens[0]!.texto.matchAll(/^(\d+)\. (.+?)(?: \(.*\))?$/gm),
      ].map(([, n, nome]) => ({ n: Number(n), nome, genero: 'o' }))
      return {
        texto: '',
        json: { empresas },
        uso: { tokensEntrada: 1, tokensSaida: 1 },
        modeloExato: 'teste',
        motivoDeParada: 'fim' as const,
      }
    },
  }
  return modelo
}

async function contaComFila(quantas: number, prefixo = 'Barbearia Bela') {
  const { d1, contaId } = await contaPronta()
  const leads = await criarLeads(d1, contaId, quantas, { prefixo })
  await repositorioDeCampanhas(d1, contaId).criar(
    { nome: 'Fila', estilo: 'direto', leadIds: leads.map((lead) => lead.id) },
    Date.now(),
  )
  return { d1, contaId, leads }
}

describe('rotina da triagem (nomes das empresas já na fila)', () => {
  it('dá nome e gênero às empresas da fila, por conta, e repetir não muda nada', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const a = await contaComFila(3)
    const b = await contaComFila(2)
    const modelo = modeloQueEcoa()

    const primeira = await rotinaDaTriagem({ d1: a.d1, modelo: () => modelo })
    expect(primeira.lotesQueFalharam).toBe(0)
    expect(primeira.tratadas).toBeGreaterThanOrEqual(5)
    expect(primeira.tratadas).toBeLessThanOrEqual(TETO_POR_RODADA)
    for (const { d1, contaId, leads } of [a, b]) {
      const gravados = await repositorioDeLeads(d1, contaId).obterVarios(leads.map((l) => l.id))
      for (const lead of gravados) {
        expect(lead).toMatchObject({ nomeNaConversa: lead.nome, generoDoNome: 'o' })
      }
    }

    const segunda = await rotinaDaTriagem({ d1: a.d1, modelo: () => modelo })
    expect(segunda.tratadas).toBe(0)
  })

  it('IA que falha não grava e deixa as empresas para a próxima rodada', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { d1, contaId, leads } = await contaComFila(2)
    const quebrado: ModeloDeIA = {
      id: 'haiku',
      gerar: async () => {
        throw new Error('fora do ar')
      },
    }
    const resumo = await rotinaDaTriagem({ d1, modelo: () => quebrado })
    expect(resumo.tratadas).toBe(0)
    expect(resumo.lotesQueFalharam).toBeGreaterThan(0)
    expect((await repositorioDeLeads(d1, contaId).obter(leads[0]!.id))?.nomeNaConversa).toBeNull()
    erro.mockRestore()
  })

  it('empresa que a IA responde sem nome não volta à IA, salvo uma vez depois de 24 h', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const { d1, contaId, leads } = await contaComFila(2, 'Lugar Sem Nome Certo')
    // IA de mentira que responde todas as empresas, mas sem nome que sirva. Conta só as chamadas
    // com as empresas deste caso.
    let chamadas = 0
    const semNome: ModeloDeIA = {
      id: 'haiku',
      async gerar(pedido: PedidoDeGeracao) {
        const texto = pedido.mensagens[0]!.texto
        if (texto.includes('Lugar Sem Nome Certo')) chamadas += 1
        const empresas = [...texto.matchAll(/^(\d+)\. /gm)].map(([, n]) => ({
          n: Number(n),
          nome: null,
        }))
        return {
          texto: '',
          json: { empresas },
          uso: { tokensEntrada: 1, tokensSaida: 1 },
          modeloExato: 'teste',
          motivoDeParada: 'fim' as const,
        }
      },
    }
    const agora = Date.now()
    const rodar = (quando: number) => rotinaDaTriagem({ d1, agora: quando, modelo: () => semNome })

    await rodar(agora)
    expect(chamadas).toBe(1)
    // A rodada seguinte (e a repetição da mesma) não chama a IA de novo.
    await rodar(agora + 5 * 60_000)
    await rodar(agora + 5 * 60_000)
    expect(chamadas).toBe(1)
    // Uma única nova tentativa depois de 24 h; depois, nunca mais.
    await rodar(agora + ESPERA_DA_NOVA_TRIAGEM_MS)
    expect(chamadas).toBe(2)
    await rodar(agora + 3 * ESPERA_DA_NOVA_TRIAGEM_MS)
    expect(chamadas).toBe(2)
    for (const lead of await repositorioDeLeads(d1, contaId).obterVarios(leads.map((l) => l.id))) {
      expect(lead).toMatchObject({ nomeNaConversa: null, triagemTentativas: 2 })
    }
  })
})
