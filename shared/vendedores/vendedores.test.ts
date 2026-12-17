// Vendedores adicionais no banco (decisões, seção 16): a trava "uma empresa, um vendedor", o fim do
// adicional (regras 3 a 6), a instância parada de quem cancelou (regra 1) e o aviso de capacidade
// (regra 10).
import { eq, isNotNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { OCIOSIDADE_DE_QUEM_CANCELOU_MS } from '../assinatura/plano'
import type { IdConta } from '../contratos/conta'
import { DIA_MS } from '../contratos/tempo'
import { vendedorPrincipalDa } from '../contratos/vendedor'
import { daConta, global } from '../db/dono'
import { avisosAoFundador, campanhas, conexoes, conversas, leads } from '../db/esquema'
import { instanciasVivas } from '../db/repos/conexoes/conexoes'
import { conexoesOciosasDeAdicionalCancelado } from '../db/repos/conexoes/paradas'
import { repositorioDeLeads } from '../db/repos/leads/leads'
import {
  repositorioDeEncerramento,
  vendedoresParaEncerrar,
} from '../db/repos/vendedores/encerramento'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../db/testes/isolamento'
import { avisarCapacidadeDasInstancias } from '../../motor/src/manutencao/vendedores'
import { encerrarVendedorAdicional } from './encerramento'
import { situacaoDoVendedor } from './vigencia'
import { conectarVendedor, criarAdicional } from './testes/apoio'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)

async function semearLeads(contaId: IdConta, telefones: string[]) {
  const repo = repositorioDeLeads(bancoDeTeste(), contaId)
  const buscaId = await repo.registrarBusca(
    { nicho: 'barbearia', cidade: 'Campinas', semSite: true },
    AGORA,
  )
  return repo.concluirBusca(
    buscaId,
    {
      resultadosBrutos: telefones.length,
      resultadosAproveitaveis: telefones.length,
      numerosVerificados: 0,
    },
    telefones.map((telefone, i) => ({
      lugarId: `lugar-${telefone}`,
      nome: `Empresa ${telefone}`,
      telefone,
      categoria: 'Barbearia',
      cidade: 'Campinas',
      temSite: false,
      classificacaoDeSite: 'sem_site' as const,
      avaliacoes: 0,
      prioridade: i,
    })),
    AGORA,
  )
}

describe('uma empresa, um vendedor', () => {
  it('o primeiro vendedor que reivindica fica com a empresa (e com o mesmo CNPJ)', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const principal = vendedorPrincipalDa(contaId)
    const adicional = await criarAdicional(d1, contaId)
    const [empresa, filial] = await semearLeads(contaId, ['5519900000001', '5519900000002'])
    await daConta(d1, contaId).atualizar(leads, { cnpj: '12345678000199' }, isNotNull(leads.id))
    const repo = repositorioDeLeads(d1, contaId)

    expect(await repo.reivindicarDono(empresa.id, principal)).toBe('novo')
    expect(await repo.reivindicarDono(empresa.id, principal)).toBe('mesmo')
    expect(await repo.reivindicarDono(empresa.id, adicional)).toBe('outro')
    // A filial com o mesmo CNPJ, ainda sem dono, também é do principal.
    expect(await repo.reivindicarDono(filial.id, adicional)).toBe('outro')

    // Abordagem que não saiu solta a empresa; abordada, ela fica.
    await repo.soltarDono(empresa.id, principal)
    expect(await repo.reivindicarDono(filial.id, adicional)).toBe('novo')
    await repo.marcarAbordado(filial.id, AGORA, adicional)
    await repo.soltarDono(filial.id, adicional)
    expect(await repo.reivindicarDono(filial.id, principal)).toBe('outro')
  })

  it('duas empresas do mesmo CNPJ reivindicadas ao mesmo tempo ficam com um vendedor só', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const adicional = await criarAdicional(d1, contaId)
    const [empresa, filial] = await semearLeads(contaId, ['5519900000003', '5519900000004'])
    await daConta(d1, contaId).atualizar(leads, { cnpj: '12345678000188' }, isNotNull(leads.id))
    const repo = repositorioDeLeads(d1, contaId)

    const resultados = await Promise.all([
      repo.reivindicarDono(empresa.id, vendedorPrincipalDa(contaId)),
      repo.reivindicarDono(filial.id, adicional),
    ])
    expect(resultados.sort()).toEqual(['novo', 'outro'])
  })
})

describe('fim do vendedor adicional (regra 6)', () => {
  it('provedor fora: fica encerrado e pendente; na volta, sai tudo menos o histórico', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const vendedorId = await criarAdicional(d1, contaId, {
      vaga: { estado: 'encerrado', encerradoEm: AGORA - DIA_MS },
    })
    await conectarVendedor(d1, contaId, vendedorId, {
      instancia: 'inst-fim',
      numero: '5511999990001',
    })
    const escopo = daConta(d1, contaId)
    await escopo.inserir(campanhas, {
      id: 'campanha-fim',
      vendedorId,
      nome: 'Do adicional',
      estilo: 'direto',
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    for (const [id, abordadoEm] of [
      ['sem-abordagem', null],
      ['abordada', AGORA],
    ] as const) {
      await escopo.inserir(conversas, {
        id,
        vendedorId,
        telefone: `55119${id.length}`,
        origem: 'bot',
        abordadoEm,
        criadoEm: AGORA,
        atualizadoEm: AGORA,
      })
    }
    expect(await vendedoresParaEncerrar(d1, AGORA)).toContainEqual({ contaId, vendedorId })

    const removidas: string[] = []
    const falhar = async () => {
      throw new Error('WhatsMiau fora')
    }
    expect(await encerrarVendedorAdicional(d1, contaId, vendedorId, falhar, AGORA)).toBe('pendente')
    expect(await repositorioDeVendedores(d1, contaId).obter(vendedorId)).toMatchObject({
      estado: 'encerrado',
      apagadoEm: null,
    })
    expect(await escopo.primeiro(conexoes, eq(conexoes.vendedorId, vendedorId))).toMatchObject({
      removidaEm: null,
    })
    expect(await vendedoresParaEncerrar(d1, AGORA)).toContainEqual({ contaId, vendedorId })

    const remover = async (instancia: string) => {
      removidas.push(instancia)
    }
    expect(await encerrarVendedorAdicional(d1, contaId, vendedorId, remover, AGORA + 1)).toBe(
      'apagado',
    )
    expect(removidas).toEqual(['inst-fim'])
    expect(await escopo.primeiro(conexoes, eq(conexoes.vendedorId, vendedorId))).toMatchObject({
      removidaEm: AGORA + 1,
    })
    expect(await escopo.primeiro(campanhas, eq(campanhas.id, 'campanha-fim'))).toMatchObject({
      estado: 'arquivada',
    })
    const restantes = await escopo.selecionar(conversas, eq(conversas.vendedorId, vendedorId))
    expect(restantes.map((c) => c.id)).toEqual(['abordada'])
    expect(await repositorioDeVendedores(d1, contaId).obter(vendedorId)).toMatchObject({
      apagadoEm: AGORA + 1,
    })
    expect(await vendedoresParaEncerrar(d1, AGORA + 2)).not.toContainEqual({ contaId, vendedorId })

    // Repetição: nada sai de novo no provedor; o principal nunca é encerrado.
    await encerrarVendedorAdicional(d1, contaId, vendedorId, remover, AGORA + 2)
    expect(removidas).toEqual(['inst-fim'])
    expect(
      await encerrarVendedorAdicional(d1, contaId, vendedorPrincipalDa(contaId), remover, AGORA),
    ).toBe('ignorado')
  })
})

describe('instância parada do adicional cancelado (regra 1)', () => {
  it('sai depois de 3 dias do cancelamento sem uso do vendedor; a do principal fica', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const canceladoEm = AGORA - OCIOSIDADE_DE_QUEM_CANCELOU_MS
    const vendedorId = await criarAdicional(d1, contaId, {
      vaga: { canceladoEm, periodoAte: AGORA + 10 * DIA_MS },
    })
    const antiga = AGORA - 10 * DIA_MS
    const doAdicional = await conectarVendedor(d1, contaId, vendedorId, {
      instancia: 'inst-cancelado',
      agora: antiga,
    })
    const doPrincipal = await conectarVendedor(d1, contaId, vendedorPrincipalDa(contaId), {
      instancia: 'inst-principal',
      agora: antiga,
    })

    const paradas = (await conexoesOciosasDeAdicionalCancelado(d1, AGORA)).map((c) => c.conexaoId)
    expect(paradas).toContain(doAdicional)
    expect(paradas).not.toContain(doPrincipal)
    // Um dia antes dos 3 dias, ainda não.
    const cedo = await conexoesOciosasDeAdicionalCancelado(d1, AGORA - DIA_MS)
    expect(cedo.map((c) => c.conexaoId)).not.toContain(doAdicional)
  })
})

describe('capacidade das instâncias (regra 10)', () => {
  it('avisa o fundador uma vez por dia quando faltam 5 instâncias para o limite', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    await conectarVendedor(d1, contaId, vendedorPrincipalDa(contaId), { instancia: 'inst-cap' })
    const vivas = await instanciasVivas(d1)

    expect(await avisarCapacidadeDasInstancias(d1, AGORA, vivas + 6)).toBe(false)
    expect(await avisarCapacidadeDasInstancias(d1, AGORA, vivas + 5)).toBe(true)
    expect(await avisarCapacidadeDasInstancias(d1, AGORA + 60_000, vivas + 5)).toBe(false)
    const avisos = await global(d1).selecionar(avisosAoFundador)
    expect(avisos.filter((a) => a.chave.startsWith('instancias:capacidade:'))).toHaveLength(1)
  })
})

testarIsolamento('fim do vendedor adicional', {
  async semear(d1, contaA) {
    const vendedorId = await criarAdicional(d1, contaA)
    await daConta(d1, contaA).inserir(campanhas, {
      id: crypto.randomUUID(),
      vendedorId,
      nome: 'De A',
      estilo: 'direto',
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    return { vendedorId }
  },
  tentativas: {
    'encerrar o vendedor de A': (d1, contaB, { vendedorId }) =>
      repositorioDeEncerramento(d1, contaB, vendedorId).marcarEncerrado(AGORA),
    'listar as campanhas do vendedor de A': (d1, contaB, { vendedorId }) =>
      repositorioDeEncerramento(d1, contaB, vendedorId).campanhasParaArquivar(),
    'apagar o perfil e as conversas do vendedor de A': (d1, contaB, { vendedorId }) =>
      repositorioDeEncerramento(d1, contaB, vendedorId).apagarPerfilEConversasSemAbordagem(),
    'apagar o vendedor de A': (d1, contaB, { vendedorId }) =>
      repositorioDeEncerramento(d1, contaB, vendedorId).marcarApagado(AGORA),
    'encerrar de ponta a ponta o vendedor de A': (d1, contaB, { vendedorId }) =>
      encerrarVendedorAdicional(d1, contaB, vendedorId, async () => {}, AGORA).then((r) =>
        r === 'ignorado' ? null : r,
      ),
  },
})

describe('vigor do adicional na hora (regra 4)', () => {
  it('cancelado com o período vencido para na hora, antes de a cobrança gravar o fim', async () => {
    const contaId = await criarContaDeTeste()
    const vendedorId = await criarAdicional(bancoDeTeste(), contaId, {
      vaga: { estado: 'ativo', periodoAte: AGORA - 1, canceladoEm: AGORA - DIA_MS },
    })
    const antes = await situacaoDoVendedor(bancoDeTeste(), contaId, vendedorId, AGORA - 2)
    expect(antes.pode).toBe(true)
    expect(await situacaoDoVendedor(bancoDeTeste(), contaId, vendedorId, AGORA)).toMatchObject({
      pode: false,
      motivo: 'adicional_fora_de_vigor',
    })
  })
})
