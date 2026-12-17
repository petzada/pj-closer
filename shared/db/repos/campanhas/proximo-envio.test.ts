import { describe, expect, it } from 'vitest'
import { HORA_MS } from '../../../contratos/tempo'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { CARENCIA_DA_QUEDA_MS } from '../../../regras/proximo-envio'
import { repositorioDeConexoes } from '../conexoes/conexoes'
import { repositorioDeCampanhas } from './campanhas'
import { proximoEnvioDaCampanhaNaConta, proximosEnviosDasCampanhas } from './proximo-envio'
import { contaPronta, criarLeads } from './testes/apoio'

// Terça-feira, 14h de Brasília: dentro da janela padrão.
const T0 = Date.UTC(2026, 10, 10, 17, 0, 0)

describe('próximo envio das campanhas', () => {
  it('lê por vendedor: a em foco herda a estimativa; pausada e fora de foco têm o motivo delas', async () => {
    const { d1, contaId } = await contaPronta({ agora: T0 })
    const leads = await criarLeads(d1, contaId, 4)
    const repo = repositorioDeCampanhas(d1, contaId)
    const criar = (nome: string, i: number, inicio?: 'pausada') =>
      repo.criar({ nome, estilo: 'direto', leadIds: [leads[i].id], inicio }, T0)
    const a = (await criar('A', 0)).campanha
    await criar('B', 1)
    const c = (await criar('C', 2)).campanha
    const d = (await criar('D', 3, 'pausada')).campanha

    const lista = (await repo.listar()).map((campanha) => ({
      ...campanha,
      naFila: campanha.andamento.naFila,
    }))
    const proximos = await proximosEnviosDasCampanhas(d1, contaId, lista, T0)
    // O número acabou de conectar: espera a carência.
    expect(proximos.get(a.id)?.motivo).toBe('aquecimento')
    expect(proximos.get(a.id)?.estimadoEm).toBeGreaterThanOrEqual(T0 + HORA_MS)
    expect(proximos.get(c.id)).toEqual({ estimadoEm: null, motivo: 'fora_de_foco' })
    expect(proximos.get(d.id)).toEqual({ estimadoEm: null, motivo: 'campanha_pausada' })

    // O número caiu: na carência (queda de segundos) a estimativa segue; passada ela, a campanha
    // em foco mostra a queda.
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).registrarEstado(
      { estado: 'desconectada' },
      T0 + 1,
    )
    expect(
      (await proximoEnvioDaCampanhaNaConta(d1, contaId, a.id, T0 + 2))?.estimadoEm,
    ).not.toBeNull()
    expect(
      await proximoEnvioDaCampanhaNaConta(d1, contaId, a.id, T0 + 1 + CARENCIA_DA_QUEDA_MS),
    ).toEqual({ estimadoEm: null, motivo: 'desconectado' })

    // Campanha de outra conta não é encontrada.
    const outra = await contaPronta({ agora: T0 })
    expect(await proximoEnvioDaCampanhaNaConta(outra.d1, outra.contaId, a.id, T0)).toBeNull()
  })
})
