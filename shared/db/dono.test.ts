import { desc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../contratos/conta'
import { vendedorPrincipalDa } from '../contratos/vendedor'
import { daConta, entreContas, global } from './dono'
import { bloqueios, campanhas, leads, reservas } from './esquema'
import { bancoDeTeste, criarContaDeTeste } from './testes/isolamento'

const lead = (id: string, telefone: string) => ({
  id,
  lugarId: `lugar-${id}`,
  nome: `Empresa ${id}`,
  telefone,
  criadoEm: Date.now(),
})

describe('daConta', () => {
  it('insere sempre na conta do escopo e só lê as linhas dela', async () => {
    const d1 = bancoDeTeste()
    const [a, b] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    await daConta(d1, a).inserir(leads, [lead('a1', '5511911110001'), lead('a2', '5511911110002')])
    await daConta(d1, b).inserir(leads, lead('b1', '5511911110001'))

    const deA = await daConta(d1, a).selecionar(leads).orderBy(desc(leads.id)).limit(10)
    expect(deA.map((linha) => linha.id)).toEqual(['a2', 'a1'])
    expect(deA.every((linha) => linha.contaId === a)).toBe(true)
    expect(await daConta(d1, b).contar(leads)).toBe(1)
    expect(await daConta(d1, b).primeiro(leads, eq(leads.id, 'a1'))).toBeNull()
  })

  it('ignora uma conta forçada nos valores da inserção e da alteração', async () => {
    const d1 = bancoDeTeste()
    const [a, b] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const forcado = { ...lead('f1', '5511922220001'), contaId: b } as ReturnType<typeof lead>
    await daConta(d1, a).inserir(leads, forcado)
    expect((await daConta(d1, a).primeiro(leads, eq(leads.id, 'f1')))?.contaId).toBe(a)

    await daConta(d1, a).atualizar(
      leads,
      { nome: 'Novo', contaId: b } as { nome: string },
      eq(leads.id, 'f1'),
    )
    const depois = await daConta(d1, a).primeiro(leads, eq(leads.id, 'f1'))
    expect(depois?.nome).toBe('Novo')
    expect(depois?.contaId).toBe(a)
  })

  it('alteração e remoção não alcançam linhas de outra conta, nem sem filtro', async () => {
    const d1 = bancoDeTeste()
    const [a, b] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    await daConta(d1, a).inserir(leads, lead('x1', '5511933330001'))

    await daConta(d1, b).atualizar(leads, { nome: 'Invadido' }, eq(leads.id, 'x1'))
    await daConta(d1, b).atualizar(leads, { nome: 'Invadido' })
    await daConta(d1, b).apagar(leads, eq(leads.id, 'x1'))
    await daConta(d1, b).apagar(leads)

    expect((await daConta(d1, a).primeiro(leads, eq(leads.id, 'x1')))?.nome).toBe('Empresa x1')
  })

  it('aceita onConflictDoNothing e returning, e o lote é atômico', async () => {
    const d1 = bancoDeTeste()
    const a = await criarContaDeTeste(d1)
    const escopo = daConta(d1, a)
    const primeira = await escopo
      .inserir(leads, lead('c1', '5511944440001'))
      .onConflictDoNothing()
      .returning()
    const repetida = await escopo
      .inserir(leads, lead('c2', '5511944440001'))
      .onConflictDoNothing()
      .returning()
    expect(primeira).toHaveLength(1)
    expect(repetida).toHaveLength(0)

    const agora = Date.now()
    const campanha = {
      id: 'camp-lote',
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      nome: 'Padarias',
      estilo: 'direto',
      criadoEm: agora,
      atualizadoEm: agora,
    }
    await expect(
      escopo.lote([
        escopo.inserir(campanhas, campanha),
        // viola a unicidade de (conta, telefone): o lote inteiro é desfeito
        escopo.inserir(leads, lead('c3', '5511944440001')),
      ]),
    ).rejects.toThrow()
    expect(await escopo.contar(campanhas, eq(campanhas.id, 'camp-lote'))).toBe(0)
  })

  it('recusa escopo sem conta', () => {
    expect(() => daConta(bancoDeTeste(), '' as IdConta)).toThrow()
  })
})

describe('global e entreContas', () => {
  it('global lê e grava tabelas sem dono; a unicidade da reserva impede a segunda conta', async () => {
    const d1 = bancoDeTeste()
    const [a, b] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const agora = Date.now()
    await global(d1).inserir(bloqueios, {
      telefone: '5511955550001',
      motivo: 'recusa',
      origemConta: a,
      criadoEm: agora,
    })
    expect(
      (await global(d1).primeiro(bloqueios, eq(bloqueios.telefone, '5511955550001')))?.motivo,
    ).toBe('recusa')

    const reservar = (conta: IdConta) =>
      global(d1)
        .inserir(reservas, {
          telefone: '5511955550002',
          reservadaPor: conta,
          reservadaEm: agora,
          expiraEm: agora + 1,
        })
        .onConflictDoNothing()
        .returning()
    expect(await reservar(a)).toHaveLength(1)
    expect(await reservar(b)).toHaveLength(0)
    expect(
      (await global(d1).primeiro(reservas, eq(reservas.telefone, '5511955550002')))?.reservadaPor,
    ).toBe(a)
  })

  it('entreContas enxerga todas as contas e exige motivo', async () => {
    const d1 = bancoDeTeste()
    const [a, b] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    await daConta(d1, a).inserir(leads, lead('e1', '5511966660001'))
    await daConta(d1, b).inserir(leads, lead('e2', '5511966660002'))

    const todos = await entreContas(d1, 'teste').selecionar(leads)
    expect(todos.map((linha) => linha.id)).toEqual(expect.arrayContaining(['e1', 'e2']))
    expect(() => entreContas(d1, ' ')).toThrow()
  })
})
