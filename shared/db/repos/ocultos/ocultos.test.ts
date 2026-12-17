import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta, global } from '../../dono'
import { bloqueios, conversas, empresasOcultas, filaDeEnvio } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeCampanhas } from '../campanhas/campanhas'
import { repositorioDeEnvio } from '../campanhas/envio'
import { celularNovo, criarLeads } from '../campanhas/testes/apoio'
import { repositorioDeConversas } from '../conversas/conversas'
import { repositorioDeBloqueios } from '../protecao/protecao'
import { excluirEmpresa } from './excluir'
import { repositorioDeOcultos } from './ocultos'

const T0 = Date.UTC(2026, 11, 8, 13)

describe('ocultos da conta', () => {
  it('ocultar é idempotente e completa a chave que faltava', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'ocultos')
    const repo = repositorioDeOcultos(d1, contaId)
    const telefone = celularNovo()

    const primeira = await repo.ocultar({ telefone, lugarId: null, nome: 'Salão' }, T0)
    const segunda = await repo.ocultar({ telefone, lugarId: 'lugar-1', nome: 'Salão' }, T0 + 1)

    expect(segunda.id).toBe(primeira.id)
    expect(segunda).toMatchObject({ telefone, lugarId: 'lugar-1', criadoEm: T0 + 1 })
    expect(await daConta(d1, contaId).contar(empresasOcultas)).toBe(1)
    expect(await repo.estaOculta({ lugarId: 'lugar-1' })).toBe(true)
  })

  it('filtrarCandidatos tira os ocultos pelo telefone (em qualquer formato) ou pelo lugar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'ocultos')
    const repo = repositorioDeOcultos(d1, contaId)
    const porTelefone = celularNovo()
    await repo.ocultar({ telefone: porTelefone, lugarId: null, nome: 'A' }, T0)
    await repo.ocultar({ telefone: null, lugarId: 'lugar-oculto', nome: 'B' }, T0)

    const candidatos = [
      { nome: 'A', telefone: `+${porTelefone.slice(0, 2)} ${porTelefone.slice(2)}`, lugarId: 'x' },
      { nome: 'B', telefone: celularNovo(), lugarId: 'lugar-oculto' },
      { nome: 'C', telefone: celularNovo(), lugarId: 'lugar-livre' },
      { nome: 'D', telefone: null, lugarId: null },
    ]
    expect((await repo.filtrarCandidatos(candidatos)).map((c) => c.nome)).toEqual(['C', 'D'])
  })
})

describe('excluirEmpresa', () => {
  it('oculta, tira da fila, encerra a conversa e o bot fica fora; o lead que volta a escrever reaparece', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'excluir')
    const [abordado, naFila] = await criarLeads(d1, contaId, 2)
    const campanhas = repositorioDeCampanhas(d1, contaId)
    const { campanha } = await campanhas.criar(
      { nome: 'Salões', estilo: 'direto', leadIds: [abordado.id, naFila.id] },
      T0,
    )
    // O primeiro já foi abordado e tem a retomada na fila.
    const conversasDaConta = repositorioDeConversas(d1, contaId)
    const conversa = await conversasDaConta.abrirConversaDoBot(
      { leadId: abordado.id, campanhaId: campanha.id, telefone: abordado.telefone },
      T0,
    )
    await conversasDaConta.registrarEnvioDoBot(
      conversa.id,
      { texto: 'Olá!', idProvedor: 'MSG-1', iniciadaPeloBot: true },
      T0,
    )
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(
      filaDeEnvio,
      { estado: 'enviado', enviadoEm: T0 },
      eq(filaDeEnvio.leadId, abordado.id),
    )
    await escopo.inserir(filaDeEnvio, {
      id: crypto.randomUUID(),
      vendedorId: vendedorPrincipalDa(contaId),
      campanhaId: campanha.id,
      leadId: abordado.id,
      conversaId: conversa.id,
      tipo: 'retomada_1',
      estado: 'pendente',
      naoAntesDe: T0 + 1000,
      criadoEm: T0,
    })
    const bloqueiosAntes = await global(d1).selecionar(bloqueios)

    const resultado = await excluirEmpresa(d1, contaId, { conversaId: conversa.id }, T0 + 10)
    expect(resultado).toMatchObject({ itensTirados: 1, conversasEncerradas: 1 })
    const deNovo = await excluirEmpresa(d1, contaId, { conversaId: conversa.id }, T0 + 20)
    expect(deNovo).toMatchObject({ itensTirados: 0, conversasEncerradas: 0 })
    expect(await excluirEmpresa(d1, contaId, { leadId: naFila.id }, T0 + 30)).toMatchObject({
      itensTirados: 1,
    })

    const retomada = await escopo.primeiro(
      filaDeEnvio,
      and(eq(filaDeEnvio.leadId, abordado.id), eq(filaDeEnvio.tipo, 'retomada_1')),
    )
    expect(retomada).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'conversa_encerrada',
    })
    const encerrada = (await conversasDaConta.obter(conversa.id))!
    expect(encerrada).toMatchObject({
      encerradaEm: T0 + 10,
      motivoDoEncerramento: 'excluida',
      falando: 'usuario',
    })
    // O histórico fica e o bloqueio global nunca muda.
    expect(await conversasDaConta.mensagensDaConversa(conversa.id)).toHaveLength(1)
    expect(await global(d1).selecionar(bloqueios)).toEqual(bloqueiosAntes)
    expect(await repositorioDeBloqueios(d1).estaBloqueado(abordado.telefone)).toBe(false)

    // Some das listas e não volta para campanha nenhuma.
    expect(await conversasDaConta.listar()).toEqual([])
    expect(await conversasDaConta.contarPorEstagio()).toEqual({})
    expect(await campanhas.listarLeads(campanha.id)).toEqual([])
    expect(await campanhas.listarNaFila(10)).toEqual([])
    expect(await campanhas.adicionarLeads(campanha.id, [naFila.id], T0 + 40)).toMatchObject({
      adicionados: 0,
    })

    // O lead escreve depois: a conversa aparece, ainda encerrada (sem automação).
    await conversasDaConta.registrarRecebida(
      conversa.id,
      {
        idProvedor: 'MSG-2',
        tipo: 'texto',
        texto: 'Oi, ainda tem?',
        midia: null,
        horarioProvedor: T0 + 60_000,
      },
      T0 + 60_000,
    )
    const [voltou] = await conversasDaConta.listar()
    expect(voltou).toMatchObject({ id: conversa.id, motivoDoEncerramento: 'excluida' })
  })

  it('devolve null para lead ou conversa de outra conta', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'excluir-a')
    const contaB = await criarContaDeTeste(d1, 'excluir-b')
    const [lead] = await criarLeads(d1, contaA, 1)
    expect(await excluirEmpresa(d1, contaB, { leadId: lead.id }, T0)).toBeNull()
    expect(await daConta(d1, contaB).contar(empresasOcultas)).toBe(0)
  })
})

describe('motor: item de empresa oculta', () => {
  it('proximoDaFila descarta o item sem enviar e passa ao seguinte', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'descarte')
    const [oculto, livre] = await criarLeads(d1, contaId, 2)
    await repositorioDeCampanhas(d1, contaId).criar(
      { nome: 'Salões', estilo: 'direto', leadIds: [oculto.id, livre.id] },
      T0,
    )
    // Oculta direto (sem a exclusão), como se o item tivesse entrado na fila depois.
    await repositorioDeOcultos(d1, contaId).ocultar(
      { telefone: null, lugarId: oculto.lugarId, nome: oculto.nome },
      T0,
    )
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))

    expect((await envio.proximoDaFila(T0))?.lead.id).toBe(livre.id)
    expect((await envio.proximoDaFila(T0))?.lead.id).toBe(livre.id)
    const escopo = daConta(d1, contaId)
    expect(await escopo.primeiro(filaDeEnvio, eq(filaDeEnvio.leadId, oculto.id))).toBeNull()
    expect(await escopo.contar(conversas)).toBe(0)
  })
})

testarIsolamento('empresas_ocultas', {
  async semear(d1, contaA) {
    const telefone = celularNovo()
    const [lead] = await criarLeads(d1, contaA, 1)
    await repositorioDeOcultos(d1, contaA).ocultar(
      { telefone, lugarId: 'lugar-de-a', nome: 'Empresa de A' },
      T0,
    )
    return { telefone, leadId: lead.id }
  },
  tentativas: {
    'ler os ocultos de A': async (d1, contaB) => repositorioDeOcultos(d1, contaB).listar(),
    'saber se a empresa de A está oculta': async (d1, contaB, { telefone }) =>
      repositorioDeOcultos(d1, contaB).estaOculta({ telefone, lugarId: 'lugar-de-a' }),
    'filtrar candidatos pelos ocultos de A': async (d1, contaB, { telefone }) => {
      const sobra = await repositorioDeOcultos(d1, contaB).filtrarCandidatos([
        { telefone, lugarId: 'lugar-de-a' },
      ])
      return sobra.length === 0
    },
    'excluir a empresa de A': async (d1, contaB, { leadId }) =>
      excluirEmpresa(d1, contaB, { leadId }, T0),
  },
})
