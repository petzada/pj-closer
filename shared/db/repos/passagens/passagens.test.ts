import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import type { IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { daConta } from '../../dono'
import { conversas, leads, usuariosDaConta } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  descreverEspera,
  idDaPassagem,
  passagensComLembretePendente,
  repositorioDePassagens,
} from './passagens'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const HORA = 3_600_000

async function criarConversa(
  d1: D1Database,
  contaId: IdConta,
  dados: { nome?: string | null; telefone?: string } = {},
): Promise<string> {
  const escopo = daConta(d1, contaId)
  const telefone = dados.telefone ?? `55119${Math.floor(Math.random() * 1e8)}`
  let leadId: string | null = null
  if (dados.nome !== null) {
    leadId = crypto.randomUUID()
    await escopo.inserir(leads, {
      id: leadId,
      lugarId: `lugar-${leadId}`,
      nome: dados.nome ?? 'Padaria Pão Quente',
      telefone,
      criadoEm: 1,
    })
  }
  const conversaId = crypto.randomUUID()
  await escopo.inserir(conversas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: conversaId,
    leadId,
    telefone,
    nomeDoContato: 'Seu Zé',
    estagio: 'interessado',
    // Como o módulo de conversas deixa a conversa ao publicar `passagem.pedida`.
    falando: 'usuario',
    precisaDoUsuario: true,
    criadoEm: 1,
    atualizadoEm: 1,
  })
  return conversaId
}

const pedido = (conversaId: string) => ({
  conversaId,
  motivo: 'interesse' as const,
  resumo: 'Quer um orçamento de site com cardápio.',
})

describe('repositorioDePassagens', () => {
  it('registra uma vez só, mesmo com o evento repetido', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)

    const primeira = await repo.registrar(pedido(conversaId), 1_000)
    const segunda = await repo.registrar(pedido(conversaId), 2_000)
    expect(primeira?.nova).toBe(true)
    expect(segunda?.nova).toBe(false)
    expect(segunda?.passagem.id).toBe(primeira?.passagem.id)
    expect(primeira?.passagem.id).toBe(await idDaPassagem(conta, pedido(conversaId)))
    expect(await repo.contarPendentes()).toBe(1)
  })

  it('não abre segunda passagem na conversa que já tem uma com o usuário', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    const primeira = await repo.registrar(pedido(conversaId), 1_000)
    const outra = await repo.registrar(
      { conversaId, motivo: 'imagem', resumo: 'Mandou uma foto.' },
      2_000,
    )
    expect(outra).toMatchObject({ nova: false, passagem: { id: primeira?.passagem.id } })
    expect(await repo.contarPendentes()).toBe(1)
  })

  it('não registra passagem de conversa que não existe na conta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    expect(await repositorioDePassagens(d1, conta).registrar(pedido('nao-existe'), 1)).toBeNull()
  })

  it('assumir tira de "precisa de você agora" sem devolver ao bot', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    await repo.registrar(pedido(conversaId), 1_000)

    const assumida = await repo.assumir(conversaId, 5_000)
    expect(assumida).toMatchObject({ estado: 'assumida', assumidaEm: 5_000 })
    expect(await repo.assumir(conversaId, 6_000)).toBeNull()
    expect(await repo.contarPendentes()).toBe(0)
    expect(await repo.daConversa(conversaId)).toMatchObject({ estado: 'assumida' })
    const conversa = await daConta(d1, conta).primeiro(conversas, eq(conversas.id, conversaId))
    expect(conversa).toMatchObject({ falando: 'usuario', precisaDoUsuario: false })
  })

  it('devolver encerra a passagem; depois a conversa aceita passagem nova', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    await repo.registrar(pedido(conversaId), 1_000)
    await repo.assumir(conversaId, 2_000)

    expect(await repo.devolver(conversaId, 3_000)).toMatchObject({
      estado: 'devolvida',
      devolvidaEm: 3_000,
    })
    expect(await repo.devolver(conversaId, 4_000)).toBeNull()
    expect(await repo.daConversa(conversaId)).toBeNull()

    const nova = await repo.registrar(
      { conversaId, motivo: 'teto_de_mensagens', resumo: 'Conversa longa.' },
      9_000,
    )
    expect(nova?.nova).toBe(true)
  })

  it('com o responsável, filtra as conversas dele antes do limite (RF2)', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const responsavelId = `resp-${conta}` as IdUsuarioDaConta
    await daConta(d1, conta).inserir(usuariosDaConta, {
      id: responsavelId,
      papel: 'responsavel',
      email: `resp-${conta}@exemplo.invalid`,
      estado: 'ativo',
      criadoEm: 1,
      atualizadoEm: 1,
    })
    const deOutro = await criarConversa(d1, conta)
    const dele = await criarConversa(d1, conta)
    await daConta(d1, conta).atualizar(conversas, { responsavelId }, eq(conversas.id, dele))
    const repo = repositorioDePassagens(d1, conta)
    await repo.registrar(pedido(deOutro), 1_000)
    await repo.registrar(pedido(dele), 2_000)

    // Com limite 1, a mais antiga (de outro) tomaria a vaga se o filtro viesse depois.
    const lista = await repo.listarPendentes(3_000, 1, responsavelId)
    expect(lista.map((p) => p.conversaId)).toEqual([dele])
  })

  it('encerrar tira a passagem da lista', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    await repo.registrar(pedido(conversaId), 1_000)
    expect(await repo.encerrar(conversaId, 2_000)).toMatchObject({ estado: 'encerrada' })
    expect(await repo.contarPendentes()).toBe(0)
  })

  it('lista as pendentes com empresa, motivo, resumo e há quanto tempo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const comLead = await criarConversa(d1, conta, { nome: 'Oficina do Beto' })
    const semLead = await criarConversa(d1, conta, { nome: null })
    const repo = repositorioDePassagens(d1, conta)
    await repo.registrar(pedido(comLead), 1_000)
    await repo.registrar({ conversaId: semLead, motivo: 'imagem', resumo: 'Foto.' }, 2_000)

    const lista = await repo.listarPendentes(1_000 + 2 * HORA)
    expect(lista).toEqual([
      expect.objectContaining({
        conversaId: comLead,
        empresa: 'Oficina do Beto',
        motivo: 'interesse',
        resumo: 'Quer um orçamento de site com cardápio.',
        esperandoHaMs: 2 * HORA,
        avisoEnviado: false,
      }),
      expect.objectContaining({ conversaId: semLead, empresa: 'Seu Zé', motivo: 'imagem' }),
    ])
  })

  it('reservas: só a primeira marca; liberar desfaz; o aviso ao lead vira mensagem do sistema', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    const registrada = await repo.registrar(pedido(conversaId), 1_000)
    const id = registrada!.passagem.id

    expect(await repo.reservarAvisoAoUsuario(id, 2_000)).toBe(true)
    expect(await repo.reservarAvisoAoUsuario(id, 2_001)).toBe(false)
    await repo.liberarAvisoAoUsuario(id, 2_000)
    expect(await repo.reservarAvisoAoUsuario(id, 2_002)).toBe(true)

    expect(await repo.reservarLembrete(id, 'lembrete_dia_seguinte', 3_000)).toBe(true)
    expect(await repo.obter(id)).toMatchObject({
      lembrete2hEm: 3_000,
      lembreteDiaSeguinteEm: 3_000,
    })
    expect(await repo.reservarLembrete(id, 'lembrete_2h', 3_001)).toBe(false)
  })

  it('a rotina de lembretes enxerga só passagens abertas com lembrete por enviar', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const aberta = await criarConversa(d1, conta)
    const assumida = await criarConversa(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    const a = await repo.registrar(pedido(aberta), 1_000)
    const b = await repo.registrar(pedido(assumida), 1_000)
    await repo.assumir(assumida, 2_000)

    const ids = (await passagensComLembretePendente(d1, 10_000)).map((p) => p.id)
    expect(ids).toContain(a!.passagem.id)
    expect(ids).not.toContain(b!.passagem.id)
  })

  it('a conversa manda: mensagem humana, devolução ou encerramento tiram da lista e acertam a passagem', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const escopo = daConta(d1, conta)
    const repo = repositorioDePassagens(d1, conta)
    const casos = [
      { mudanca: { precisaDoUsuario: false }, estado: 'assumida' },
      { mudanca: { precisaDoUsuario: false, falando: 'bot' as const }, estado: 'devolvida' },
      { mudanca: { encerradaEm: 5_000, precisaDoUsuario: false }, estado: 'encerrada' },
    ]
    for (const caso of casos) {
      const conversaId = await criarConversa(d1, conta)
      const registrada = await repo.registrar(pedido(conversaId), 1_000)
      expect(await repo.contarPendentes()).toBe(1)
      await escopo.atualizar(conversas, caso.mudanca, eq(conversas.id, conversaId))
      expect(await repo.listarPendentes(2_000)).toEqual([])
      expect(await repo.contarPendentes()).toBe(0)
      const acertada = await repo.sincronizarComAConversa(registrada!.passagem.id, 6_000)
      expect(acertada?.estado).toBe(caso.estado)
    }
  })

  it('descreve a espera', () => {
    expect(descreverEspera(30_000)).toBe('1 min')
    expect(descreverEspera(25 * 60_000)).toBe('25 min')
    expect(descreverEspera(2 * HORA + 1)).toBe('2 h')
    expect(descreverEspera(25 * HORA)).toBe('1 dia')
    expect(descreverEspera(72 * HORA)).toBe('3 dias')
  })
})

describe('ficha e resumo (tema 8)', () => {
  it('grava o resumo uma vez e devolve a ficha do lead com o resumo da passagem', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conversaId = await criarConversa(d1, conta)
    const semLead = await criarConversa(d1, conta, { nome: null })
    const escopo = daConta(d1, conta)
    const [conversa] = await escopo.selecionar(conversas, eq(conversas.id, conversaId))
    await escopo.atualizar(
      leads,
      {
        categoria: 'Padaria',
        nota: 4.7,
        avaliacoes: 85,
        siteUrl: 'https://paoquente.exemplo.com.br',
        mapsUrl: 'https://maps.google.com/?cid=1',
      },
      eq(leads.id, conversa.leadId!),
    )
    const repo = repositorioDePassagens(d1, conta)
    const { passagem } = (await repo.registrar(pedido(conversaId), 1_000))!

    expect(await repo.gravarResumoDoLead(passagem.id, 'Linha 1\nLinha 2\nLinha 3', 2_000)).toBe(
      true,
    )
    // Evento repetido: o primeiro resumo fica.
    expect(await repo.gravarResumoDoLead(passagem.id, 'Outro', 3_000)).toBe(false)

    expect(await repo.fichasEResumos([semLead, conversaId, 'nao-existe'])).toEqual([
      { conversaId: semLead, ficha: null, resumoDoLead: null },
      {
        conversaId,
        ficha: {
          ramo: 'Padaria',
          nota: 4.7,
          avaliacoes: 85,
          siteUrl: 'https://paoquente.exemplo.com.br',
          mapsUrl: 'https://maps.google.com/?cid=1',
        },
        resumoDoLead: 'Linha 1\nLinha 2\nLinha 3',
      },
    ])
  })
})

testarIsolamento('passagens', {
  async semear(d1, contaA) {
    const conversaId = await criarConversa(d1, contaA)
    const registrada = await repositorioDePassagens(d1, contaA).registrar(pedido(conversaId), 1_000)
    return { conversaId, passagemId: registrada!.passagem.id }
  },
  tentativas: {
    'ler a passagem de A': (d1, contaB, { passagemId }) =>
      repositorioDePassagens(d1, contaB).obter(passagemId),
    'ler a passagem pela conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDePassagens(d1, contaB).daConversa(conversaId),
    'listar as pendentes de A': (d1, contaB) =>
      repositorioDePassagens(d1, contaB).listarPendentes(Date.now()),
    'contar as pendentes de A': (d1, contaB) =>
      repositorioDePassagens(d1, contaB).contarPendentes(),
    'registrar passagem na conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDePassagens(d1, contaB).registrar(pedido(conversaId), 2_000),
    'ler a conversa e o histórico de A': async (d1, contaB, { conversaId }) => {
      const repo = repositorioDePassagens(d1, contaB)
      return (await repo.conversaELead(conversaId)) ?? (await repo.historico(conversaId))
    },
    'assumir a conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDePassagens(d1, contaB).assumir(conversaId, 3_000),
    'devolver a conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDePassagens(d1, contaB).devolver(conversaId, 3_000),
    'encerrar a passagem de A': (d1, contaB, { conversaId }) =>
      repositorioDePassagens(d1, contaB).encerrar(conversaId, 3_000),
    'reservar os avisos e lembretes de A': async (d1, contaB, { passagemId }) => {
      const repo = repositorioDePassagens(d1, contaB)
      return (
        (await repo.reservarAvisoAoLead(passagemId, 4_000)) ||
        (await repo.reservarAvisoAoUsuario(passagemId, 4_000)) ||
        (await repo.reservarLembrete(passagemId, 'lembrete_dia_seguinte', 4_000))
      )
    },
    'acertar a passagem de A': (d1, contaB, { passagemId }) =>
      repositorioDePassagens(d1, contaB).sincronizarComAConversa(passagemId, 6_000),
    'gravar o resumo na passagem de A': (d1, contaB, { passagemId }) =>
      repositorioDePassagens(d1, contaB).gravarResumoDoLead(passagemId, 'Resumo de B', 7_000),
    'ler a ficha e o resumo de A': async (d1, contaB, { conversaId }) => {
      const repo = repositorioDePassagens(d1, contaB)
      return (await repo.fichaEResumo(conversaId)) ?? (await repo.fichasEResumos([conversaId]))
    },
  },
})
