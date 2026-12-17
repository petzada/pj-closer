import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import type { LinhaDaPlanilha } from '../../../contratos/planilha'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { aceites, campanhas, filaDeEnvio, leads } from '../../esquema'
import { testarIsolamento } from '../../testes/isolamento'
import { celularNovo, contaPronta, criarLeads } from '../campanhas/testes/apoio'
import { numerosDosVendedoresDaConta } from '../conexoes/conexoes'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../protecao/protecao'
import { repositorioDeImportacao, type ImportacaoPedida } from './importacao'

const AGORA = Date.now()
const VERSAO = '2026-12-08'

function pedido(contaId: IdConta, linhas: LinhaDaPlanilha[], aceite = true): ImportacaoPedida {
  return {
    vendedorId: vendedorPrincipalDa(contaId),
    nomeDaCampanha: 'Clientes antigos.xlsx',
    estilo: 'direto',
    abordagemPropria: null,
    inicio: 'agora',
    linhas,
    aceite,
    versaoDoAceite: VERSAO,
  }
}

describe('importar planilha', () => {
  it('cria a campanha de planilha com os leads aptos e separa os de fora por grupo', async () => {
    const { d1, contaId } = await contaPronta()
    const [jaNaConta] = await criarLeads(d1, contaId, 1)
    const [numeroDoVendedor] = await numerosDosVendedoresDaConta(d1, contaId)
    const outraConta = await contaPronta()
    const [bloqueado, reservado, oculto, apto] = [1, 2, 3, 4].map(() => celularNovo())
    await repositorioDeBloqueios(d1).bloquear(bloqueado, 'recusa', outraConta.contaId, AGORA)
    await repositorioDeReservas(d1).reservar(reservado, outraConta.contaId, AGORA)
    await repositorioDeOcultos(d1, contaId).ocultar(
      { telefone: oculto, lugarId: null, nome: 'Oculta' },
      AGORA,
    )

    const resultado = await repositorioDeImportacao(d1, contaId).importar(
      pedido(contaId, [
        {
          linha: 2,
          nome: 'Barbearia do Zé',
          telefone: apto,
          cidade: 'Campinas',
          ramo: 'barbearia',
          observacao: 'Indicação do João.',
        },
        { linha: 3, nome: 'Sem número', telefone: 'não tem' },
        { linha: 4, nome: 'Repetida', telefone: apto },
        { linha: 5, nome: 'Já na conta', telefone: jaNaConta.telefone },
        { linha: 6, nome: 'Bloqueada', telefone: bloqueado },
        { linha: 7, nome: 'Reservada', telefone: reservado },
        { linha: 8, nome: 'Oculta', telefone: oculto },
        { linha: 9, nome: 'Vendedor', telefone: numeroDoVendedor.numero },
      ]),
      AGORA,
    )

    expect(resultado.recusa).toBeUndefined()
    if (resultado.recusa) return
    const { resumo } = resultado
    expect(resumo.entraram).toBe(1)
    expect(resumo.foraPorGrupo).toEqual({ telefone_invalido: 1, repetida: 2, indisponivel: 4 })
    expect(resumo.linhasDeFora.map((l) => l.linha)).toEqual([3, 4, 5, 6, 7, 8, 9])

    const escopo = daConta(d1, contaId)
    const campanha = await escopo.primeiro(campanhas, eq(campanhas.id, resumo.campanhaId ?? ''))
    expect(campanha).toMatchObject({ origem: 'planilha', estado: 'ativa', estilo: 'direto' })
    const lead = await escopo.primeiro(leads, eq(leads.telefone, apto))
    expect(lead).toMatchObject({
      origem: 'planilha',
      lugarId: `planilha:${apto}`,
      origemDoTelefone: 'usuario',
      whatsapp: 'nao_confirmado',
      nichoDaBusca: 'barbearia',
      cidade: 'Campinas',
      observacaoDaPlanilha: 'Indicação do João.',
      triagem: 'do_ramo',
      nomeNaConversa: null,
      abordadoEm: null,
    })
    expect(await escopo.contar(filaDeEnvio, eq(filaDeEnvio.leadId, lead?.id ?? ''))).toBe(1)
    expect(await repositorioDeImportacao(d1, contaId).importadasEsperando()).toBe(1)
  })

  it('pede o aceite só na primeira importação e o grava uma vez', async () => {
    const { d1, contaId } = await contaPronta()
    const repo = repositorioDeImportacao(d1, contaId)
    const linha = (n: number): LinhaDaPlanilha => ({
      linha: 2,
      nome: `E${n}`,
      telefone: celularNovo(),
    })

    expect(await repo.importar(pedido(contaId, [linha(1)], false), AGORA)).toEqual({
      recusa: 'falta_o_aceite',
    })
    expect(await repo.aceitou(VERSAO)).toBe(false)
    expect((await repo.importar(pedido(contaId, [linha(2)], true), AGORA)).recusa).toBeUndefined()
    expect(await repo.aceitou(VERSAO)).toBe(true)
    expect(
      (await repo.importar(pedido(contaId, [linha(3)], false), AGORA + 1)).recusa,
    ).toBeUndefined()
    expect(await daConta(d1, contaId).contar(aceites)).toBe(1)
  })

  it('recusa a planilha vazia e a que passa do teto por planilha, sem gravar nada', async () => {
    const { d1, contaId } = await contaPronta()
    const repo = repositorioDeImportacao(d1, contaId)
    expect(await repo.importar(pedido(contaId, []), AGORA)).toEqual({ recusa: 'planilha_vazia' })
    const grande = Array.from({ length: 501 }, (_, i) => ({
      linha: i + 2,
      nome: `E${i}`,
      telefone: celularNovo(),
    }))
    expect(await repo.importar(pedido(contaId, grande), AGORA)).toEqual({
      recusa: 'planilha_grande_demais',
    })
    expect(await daConta(d1, contaId).contar(campanhas)).toBe(0)
  })
})

function linhas(quantas: number, inicio = 2): LinhaDaPlanilha[] {
  return Array.from({ length: quantas }, (_, i) => ({
    linha: inicio + i,
    nome: `Empresa ${inicio + i}`,
    telefone: celularNovo(),
  }))
}

describe('importar planilha: falha no meio, reenvio e teto', () => {
  it('a criação da campanha falhou: os leads gravados são apagados e o reenvio entra inteiro', async () => {
    const { d1, contaId } = await contaPronta()
    const repo = repositorioDeImportacao(d1, contaId)
    const planilha = linhas(3)
    await expect(
      repo.importar({ ...pedido(contaId, planilha), estilo: 'nao_existe' }, AGORA),
    ).rejects.toThrow()
    expect(await daConta(d1, contaId).contar(leads)).toBe(0)
    expect(await daConta(d1, contaId).contar(campanhas)).toBe(0)

    const resultado = await repo.importar(pedido(contaId, planilha), AGORA + 1)
    expect(resultado.recusa).toBeUndefined()
    if (resultado.recusa) return
    expect(resultado.resumo.entraram).toBe(3)
  })

  it('lead de planilha nunca abordado e sem fila (sobra de importação) é reaproveitado', async () => {
    const { d1, contaId } = await contaPronta()
    const sobra = celularNovo()
    await daConta(d1, contaId).inserir(leads, {
      id: crypto.randomUUID(),
      lugarId: `planilha:${sobra}`,
      nome: 'Sobra',
      telefone: sobra,
      prioridade: 1,
      whatsapp: 'nao_confirmado',
      origemDoTelefone: 'usuario',
      origem: 'planilha',
      triagem: 'do_ramo',
      criadoEm: AGORA - 60_000,
    })
    const resultado = await repositorioDeImportacao(d1, contaId).importar(
      pedido(contaId, [{ linha: 2, nome: 'Sobra de novo', telefone: sobra, ramo: 'padaria' }]),
      AGORA,
    )
    expect(resultado.recusa).toBeUndefined()
    if (resultado.recusa) return
    expect(resultado.resumo).toMatchObject({ entraram: 1, foraPorGrupo: { repetida: 0 } })
    const lead = await daConta(d1, contaId).primeiro(leads, eq(leads.telefone, sobra))
    expect(lead).toMatchObject({ nome: 'Sobra de novo', nichoDaBusca: 'padaria' })
    expect(await daConta(d1, contaId).contar(leads)).toBe(1)
  })

  it('reenvio da mesma lista logo depois: aponta a campanha que já entrou', async () => {
    const { d1, contaId } = await contaPronta()
    const repo = repositorioDeImportacao(d1, contaId)
    const planilha = linhas(2)
    const primeira = await repo.importar(pedido(contaId, planilha), AGORA)
    if (primeira.recusa) throw new Error(primeira.recusa)

    const reenvio = await repo.importar(pedido(contaId, planilha), AGORA + 60_000)
    if (reenvio.recusa) throw new Error(reenvio.recusa)
    expect(reenvio.resumo).toMatchObject({
      campanhaId: null,
      entraram: 0,
      campanhaJaImportada: primeira.resumo.campanhaId,
    })

    // Bem depois, a mesma lista é só "repetida".
    const tarde = await repo.importar(pedido(contaId, planilha), AGORA + 60 * 60_000)
    if (tarde.recusa) throw new Error(tarde.recusa)
    expect(tarde.resumo.campanhaJaImportada).toBeUndefined()
  })

  it('500 linhas entram (consultas em partes) e duas importações juntas não passam do teto', async () => {
    const { d1, contaId } = await contaPronta()
    const repo = repositorioDeImportacao(d1, contaId)
    const cheia = await repo.importar(pedido(contaId, linhas(500)), AGORA)
    if (cheia.recusa) throw new Error(cheia.recusa)
    expect(cheia.resumo.entraram).toBe(500)

    const [a, b] = await Promise.all([
      repo.importar(pedido(contaId, linhas(300, 1000)), AGORA + 1),
      repo.importar(pedido(contaId, linhas(300, 2000)), AGORA + 1),
    ])
    expect([a, b].filter((r) => r.recusa === 'fila_de_importadas_cheia').length).toBeGreaterThan(0)
    expect(await repo.importadasEsperando()).toBeLessThanOrEqual(1000)
    // A recusada não deixa campanha nem leads para trás.
    const aceitas = [a, b].filter((r) => !r.recusa).length
    expect(await daConta(d1, contaId).contar(campanhas)).toBe(1 + aceitas)
    expect(await daConta(d1, contaId).contar(leads)).toBe(500 + aceitas * 300)
  })
})

testarIsolamento('importação de planilha', {
  async semear(d1, contaA) {
    await repositorioDeImportacao(d1, contaA).importar(
      pedido(contaA, [{ linha: 2, nome: 'Empresa de A', telefone: celularNovo() }]),
      AGORA,
    )
    return null
  },
  tentativas: {
    'ver o aceite de A': async (d1, contaB) => repositorioDeImportacao(d1, contaB).aceitou(VERSAO),
    'contar as importadas de A': (d1, contaB) =>
      repositorioDeImportacao(d1, contaB).importadasEsperando(),
  },
})
