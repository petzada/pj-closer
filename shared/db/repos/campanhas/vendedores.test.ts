// Campanhas por vendedor (seção 16): fila com o vendedor da campanha, foco e prioridade por
// vendedor, "uma empresa, um vendedor" (inclusive pelo CNPJ) e troca antes da primeira abordagem.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { adicionais, filaDeEnvio, leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { criarAdicional } from '../adicionais/testes/apoio'
import { repositorioDeLeads } from '../leads/leads'
import { ErroDeCampanha, repositorioDeCampanhas } from './campanhas'
import { criarLeads } from './testes/apoio'

const T0 = Date.UTC(2026, 11, 9, 13, 0, 0)

async function contaComDoisVendedores(quantos: number) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'vendedores')
  const adicional = await criarAdicional(d1, contaId, { criadoEm: T0 })
  const criados = await criarLeads(d1, contaId, quantos)
  return {
    d1,
    contaId,
    principal: vendedorPrincipalDa(contaId),
    adicional,
    ids: criados.map((lead) => lead.id),
    repo: repositorioDeCampanhas(d1, contaId),
  }
}

describe('campanhas por vendedor', () => {
  it('a fila leva o vendedor da campanha; foco e prioridade são de cada vendedor', async () => {
    const { d1, contaId, adicional, ids, repo } = await contaComDoisVendedores(6)
    const criar = (nome: string, vendedorId: typeof adicional | undefined, leadIds: string[]) =>
      repo.criar({ nome, estilo: 'direto', vendedorId, leadIds }, T0)
    const p1 = await criar('P1', undefined, [ids[0]!])
    const p2 = await criar('P2', undefined, [ids[1]!])
    const p3 = await criar('P3', undefined, [ids[2]!])
    const a1 = await criar('A1', adicional, [ids[3]!])
    const a2 = await criar('A2', adicional, [ids[4]!])

    expect([p1, p2, p3, a1, a2].map((c) => c.campanha.prioridade)).toEqual([0, 1, 2, 0, 1])
    const foco = Object.fromEntries((await repo.listar()).map((c) => [c.nome, c.emFoco]))
    expect(foco).toEqual({ P1: true, P2: true, P3: false, A1: true, A2: true })
    const [item] = await daConta(d1, contaId).selecionar(
      filaDeEnvio,
      eq(filaDeEnvio.leadId, ids[3]!),
    )
    expect(item?.vendedorId).toBe(adicional)

    // Com as 2 vagas do vendedor ocupadas, só sai uma do mesmo vendedor.
    expect(await repo.focar(p3.campanha.id, a1.campanha.id, T0)).toBe('escolha_quem_sai')
    expect(await repo.focar(p3.campanha.id, p1.campanha.id, T0)).toBe('ok')
    // A ordem é por vendedor: a campanha de outro vendedor na lista é ignorada.
    expect(await repo.definirPrioridade([p3.campanha.id, a2.campanha.id, p1.campanha.id], T0)).toBe(
      2,
    )
    const ordem = (await repo.listar({ vendedorId: vendedorPrincipalDa(contaId) })).map(
      (c) => c.nome,
    )
    expect(ordem).toEqual(['P3', 'P1', 'P2'])
  })

  it('empresa de outro vendedor fica de fora, inclusive a do mesmo CNPJ com outro telefone', async () => {
    const { d1, contaId, adicional, ids, repo } = await contaComDoisVendedores(3)
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(leads, { cnpj: '12345678000190' }, eq(leads.id, ids[0]!))
    await escopo.atualizar(leads, { cnpj: '12345678000190' }, eq(leads.id, ids[1]!))
    await repositorioDeLeads(d1, contaId).marcarAbordado(ids[0]!, T0)
    await escopo.atualizar(leads, { vendedorId: adicional }, eq(leads.id, ids[0]!))

    const donos = await repositorioDeLeads(d1, contaId).donosEntre(ids)
    expect(Object.fromEntries(donos)).toEqual({ [ids[0]!]: adicional, [ids[1]!]: adicional })

    const doPrincipal = await repo.criar({ nome: 'P', estilo: 'direto', leadIds: ids }, T0)
    expect(doPrincipal).toMatchObject({ adicionados: 1, ignorados: 2 })
    // Para o vendedor dono, a mesma empresa com outro telefone pode entrar.
    const doDono = await repo.criar(
      { nome: 'A', estilo: 'direto', vendedorId: adicional, leadIds: [ids[1]!] },
      T0,
    )
    expect(doDono.adicionados).toBe(1)
  })

  it('antes da primeira abordagem a empresa troca de campanha e de vendedor; depois, não', async () => {
    const { d1, contaId, adicional, ids, repo } = await contaComDoisVendedores(2)
    const { campanha: daPrincipal } = await repo.criar(
      { nome: 'P', estilo: 'direto', leadIds: ids },
      T0,
    )
    await repositorioDeLeads(d1, contaId).marcarAbordado(ids[0]!, T0)
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      { estado: 'enviado', enviadoEm: T0 },
      eq(filaDeEnvio.leadId, ids[0]!),
    )

    // Sem `mover`, a empresa que espera em outra campanha é ignorada.
    await expect(
      repo.criar({ nome: 'A', estilo: 'direto', vendedorId: adicional, leadIds: ids }, T0),
    ).rejects.toThrow(ErroDeCampanha)
    const movida = await repo.criar(
      { nome: 'A', estilo: 'direto', vendedorId: adicional, leadIds: ids, mover: true },
      T0,
    )
    expect(movida).toMatchObject({ adicionados: 1, ignorados: 1 })
    const itens = await daConta(d1, contaId).selecionar(filaDeEnvio)
    const porLead = Object.fromEntries(itens.map((i) => [i.leadId, [i.campanhaId, i.vendedorId]]))
    expect(porLead[ids[0]!]).toEqual([daPrincipal.id, vendedorPrincipalDa(contaId)])
    expect(porLead[ids[1]!]).toEqual([movida.campanha.id, adicional])
  })

  it('vendedor com a vaga vencida não recebe empresas', async () => {
    const { d1, contaId, adicional, ids, repo } = await contaComDoisVendedores(1)
    await daConta(d1, contaId).atualizar(adicionais, { estado: 'vencido' })
    await expect(
      repo.criar({ nome: 'A', estilo: 'direto', vendedorId: adicional, leadIds: ids }, T0),
    ).rejects.toThrow(/não pode receber/)
  })
})

testarIsolamento('dono das empresas', {
  async semear(d1, contaA) {
    const [lead] = await criarLeads(d1, contaA, 1)
    await repositorioDeLeads(d1, contaA).marcarAbordado(lead!.id, T0)
    return { leadId: lead!.id }
  },
  tentativas: {
    'ler o dono da empresa de A': async (d1, contaB, { leadId }) =>
      (await repositorioDeLeads(d1, contaB).donosEntre([leadId])).size,
    'contar a fila de A por vendedor': async (d1, contaB) =>
      (await repositorioDeCampanhas(d1, contaB).contarNaFilaPorVendedor()).size,
  },
})
