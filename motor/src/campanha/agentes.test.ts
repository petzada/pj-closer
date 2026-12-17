// O ciclo da campanha com a vaga do plano (E4.1, RF15): o agente além das vagas pausa só ele,
// revisto pelo agendador; dentro das vagas segue para o envio. Nada fala com WhatsApp nem IA.
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import { repositorioDeAgentes } from '../../../shared/agentes/agentes'
import type { VagasDaConta } from '../../../shared/agentes/vigencia'
import type { IdConta } from '../../../shared/contratos/conta'
import { acordarEnvio, repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { processarConta, REVISAO_DA_PAUSA_MS, type DependenciasDaCampanha } from './conta'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)

function dependencias(d1: D1Database, vagasDeAgentes?: VagasDaConta): DependenciasDaCampanha {
  return {
    d1,
    provedor: {
      enviarTexto: async () => {
        throw new Error('o teste não envia')
      },
      verificarNumeros: async () => {
        throw new Error('o teste não confere números')
      },
    },
    modelo: () => {
      throw new Error('o teste não chama a IA')
    },
    relogio: () => AGORA,
    aleatorio: () => 0,
    ...(vagasDeAgentes ? { vagasDeAgentes } : {}),
  }
}

async function agenteAtivo(d1: D1Database, contaId: IdConta) {
  const resultado = await repositorioDeAgentes(d1, contaId).criar({
    nome: 'SST',
    vagas: 5,
    agora: AGORA - 1,
  })
  if (resultado.resultado !== 'criado') throw new Error('o agente devia caber')
  await repositorioDeVendedores(d1, contaId).ativar(resultado.agente.id, AGORA - 1)
  await acordarEnvio(d1, contaId, resultado.agente.id, AGORA - 1)
  return resultado.agente.id
}

describe('campanha do agente com a vaga do plano', () => {
  it('além das vagas (o dublê até o E9.1): pausa só este agente, revista pelo agendador', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agenteId = await agenteAtivo(d1, contaId)

    expect(await processarConta(dependencias(d1), contaId, agenteId)).toEqual({
      resultado: 'pausada',
      motivo: 'vendedor_fora_de_vigor',
    })
    const estado = await repositorioDeEnvio(d1, contaId, agenteId).obterEstado()
    expect(estado).toMatchObject({ pausado: true, motivoDaPausa: 'vendedor_fora_de_vigor' })
    expect(estado?.proximoEnvioEm).toBe(AGORA + REVISAO_DA_PAUSA_MS)
  })

  it('dentro das vagas: não pausa e segue para o envio (aqui, sem número conectado)', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agenteId = await agenteAtivo(d1, contaId)

    const resultado = await processarConta(
      dependencias(d1, async () => 2),
      contaId,
      agenteId,
    )
    // Passou da vigência e parou só na falta do número: o agente segue o caminho do envio.
    expect(resultado).toEqual({ resultado: 'sem_numero' })
    const estado = await repositorioDeEnvio(d1, contaId, agenteId).obterEstado()
    expect(estado?.pausado).toBe(false)
  })
})
