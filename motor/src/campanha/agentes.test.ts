// O ciclo da campanha com a vaga do plano (E4.1, RF15): o agente além das vagas não pausa; só
// termina as conversas que abriu (decisão do fundador; o envio está em `numeros.test.ts`). Nada fala
// com WhatsApp nem IA.
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import { repositorioDeAgentes } from '../../../shared/agentes/agentes'
import type { EscolhaDaDescida, VagasDaConta } from '../../../shared/agentes/vigencia'
import type { IdConta } from '../../../shared/contratos/conta'
import { acordarEnvio, repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { processarConta, type DependenciasDaCampanha } from './conta'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)

function dependencias(
  d1: D1Database,
  vagasDeAgentes?: VagasDaConta,
  escolhaDaDescida?: EscolhaDaDescida,
): DependenciasDaCampanha {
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
    ...(escolhaDaDescida ? { escolhaDaDescida } : {}),
  }
}

async function agenteAtivo(d1: D1Database, contaId: IdConta, criadoEm = AGORA - 1) {
  const resultado = await repositorioDeAgentes(d1, contaId).criar({
    nome: 'SST',
    vagas: 5,
    agora: criadoEm,
  })
  if (resultado.resultado !== 'criado') throw new Error('o agente devia caber')
  await repositorioDeVendedores(d1, contaId).ativar(resultado.agente.id, AGORA - 1)
  await acordarEnvio(d1, contaId, resultado.agente.id, AGORA - 1)
  return resultado.agente.id
}

describe('campanha do agente com a vaga do plano', () => {
  it('além das vagas (o dublê até o E9.1): não pausa e segue para terminar as conversas', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agenteId = await agenteAtivo(d1, contaId)

    // Segue o caminho do envio (aqui para na falta do número), sem a pausa de antes.
    expect(await processarConta(dependencias(d1), contaId, agenteId)).toEqual({
      resultado: 'sem_numero',
    })
    const estado = await repositorioDeEnvio(d1, contaId, agenteId).obterEstado()
    expect(estado?.pausado).toBe(false)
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

describe('descida de plano com a escolha do gestor', () => {
  it('o escolhido mais novo segue; o mais antigo não escolhido só termina as conversas', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const antigo = await agenteAtivo(d1, contaId, AGORA - 10)
    const novo = await agenteAtivo(d1, contaId, AGORA - 5)
    // Plano com duas vagas: o principal e um agente. O gestor escolheu manter o mais novo.
    const deps = dependencias(
      d1,
      async () => 2,
      async () => [novo],
    )

    // Os dois seguem o caminho do envio (param na falta do número); quem fica de fora só retoma.
    expect(await processarConta(deps, contaId, antigo)).toEqual({ resultado: 'sem_numero' })
    expect(await processarConta(deps, contaId, novo)).toEqual({ resultado: 'sem_numero' })
    expect((await repositorioDeEnvio(d1, contaId, antigo).obterEstado())?.pausado).toBe(false)
  })
})
