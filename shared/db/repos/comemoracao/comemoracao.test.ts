import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, HORA_MS } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import { conversas, leads, mensagens } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeContas } from '../contas/contas'
import { repositorioDeVendedores } from '../vendedores/vendedores'
import { diasDeEsforco, emUmaLinha, repositorioDeComemoracao } from './comemoracao'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const INICIO = Date.UTC(2026, 10, 20, 12, 0)
const novoId = () => crypto.randomUUID()
let sequencia = 0

interface Conversa {
  abordadoEm: number
  respondeuEm?: number | null
  nome?: string
  categoria?: string | null
  cidade?: string | null
  resposta?: { tipo: 'texto' | 'audio' | 'imagem'; texto?: string; transcricao?: string }
  estagio?: 'abordado' | 'respondeu' | 'interessado'
  precisaDoUsuario?: boolean
  origem?: 'bot' | 'externa'
}

async function conversa(contaId: IdConta, dados: Conversa) {
  const escopo = daConta(bancoDeTeste(), contaId)
  sequencia += 1
  const leadId = novoId()
  const telefone = `55119${String(sequencia).padStart(8, '0')}`
  await escopo.inserir(leads, {
    id: leadId,
    lugarId: `lugar-${novoId()}`,
    nome: dados.nome ?? `Empresa ${sequencia}`,
    telefone,
    categoria: dados.categoria === undefined ? 'Manicure' : dados.categoria,
    cidade: dados.cidade === undefined ? 'Campinas' : dados.cidade,
    criadoEm: INICIO,
  })
  const id = novoId()
  const respondeu = dados.respondeuEm ?? null
  await escopo.inserir(conversas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id,
    leadId,
    telefone,
    origem: dados.origem ?? 'bot',
    estagio: dados.estagio ?? (respondeu ? 'respondeu' : 'abordado'),
    abordadoEm: dados.abordadoEm,
    respondeuEm: respondeu,
    interessadoEm: dados.estagio === 'interessado' ? respondeu : null,
    precisaDoUsuario: dados.precisaDoUsuario ?? false,
    criadoEm: dados.abordadoEm,
    atualizadoEm: dados.abordadoEm,
  })
  await escopo.inserir(mensagens, {
    id: novoId(),
    conversaId: id,
    autor: 'bot',
    estado: 'enviada',
    texto: 'Oi, tudo bem?',
    criadoEm: dados.abordadoEm,
  })
  if (dados.resposta && respondeu) {
    await escopo.inserir(mensagens, {
      id: novoId(),
      conversaId: id,
      autor: 'lead',
      tipo: dados.resposta.tipo,
      estado: 'recebida',
      texto: dados.resposta.texto ?? null,
      transcricao: dados.resposta.transcricao ?? null,
      criadoEm: respondeu,
    })
  }
  return id
}

describe('comemoração da primeira resposta', () => {
  it('sem resposta, nada; com a primeira, o esforço conta desde a primeira abordagem', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'comemora')
    const repo = repositorioDeComemoracao(d1, contaId)
    await conversa(contaId, { abordadoEm: INICIO })
    expect(await repo.pendente()).toBeNull()

    for (let i = 1; i < 22; i++) await conversa(contaId, { abordadoEm: INICIO + i * 2 * HORA_MS })
    const primeira = await conversa(contaId, {
      abordadoEm: INICIO + 3 * DIA_MS,
      respondeuEm: INICIO + 3 * DIA_MS + 5 * HORA_MS,
      nome: 'Studio  Bela   Unha',
      resposta: { tipo: 'texto', texto: 'Oi!\nQuanto fica um site com agendamento online?' },
    })
    // Abordada depois da primeira resposta: não entra no esforço.
    await conversa(contaId, { abordadoEm: INICIO + 4 * DIA_MS })
    // Conversa externa com resposta não conta.
    await conversa(contaId, {
      abordadoEm: INICIO - DIA_MS,
      respondeuEm: INICIO,
      origem: 'externa',
    })

    expect(await repo.pendente()).toEqual({
      vendedorId: contaId,
      vendedor: null,
      conversaId: primeira,
      empresa: 'Studio Bela Unha',
      onde: 'Manicure · Campinas',
      resposta: 'Oi! Quanto fica um site com agendamento online?',
      respondeuEm: INICIO + 3 * DIA_MS + 5 * HORA_MS,
      abordadas: 23,
      dias: 4,
      precisaDeVoce: false,
      comInteresse: false,
      responderam: 1,
      outras: [],
    })

    // Vista uma vez, não volta; marcar de novo não muda a data.
    const contasRepo = repositorioDeContas(d1, contaId)
    expect(await contasRepo.marcarComemoracaoVista(INICIO + 5 * DIA_MS)).toBe(true)
    expect(await contasRepo.marcarComemoracaoVista(INICIO + 6 * DIA_MS)).toBe(false)
    expect((await repositorioDeVendedores(d1, contaId).principal())?.comemoracaoVistaEm).toBe(
      INICIO + 5 * DIA_MS,
    )
    expect(await repo.pendente()).toBeNull()
  })

  it('interesse, conversa com você, áudio transcrito e as outras que responderam', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'comemora')
    await conversa(contaId, {
      abordadoEm: INICIO,
      respondeuEm: INICIO + HORA_MS,
      nome: 'Pet Shop Patinhas',
      categoria: null,
      estagio: 'interessado',
      precisaDoUsuario: true,
      resposta: { tipo: 'audio', transcricao: 'Tenho interesse sim' },
    })
    await conversa(contaId, { abordadoEm: INICIO, respondeuEm: INICIO + 2 * HORA_MS, nome: 'B' })
    await conversa(contaId, { abordadoEm: INICIO, respondeuEm: INICIO + 3 * HORA_MS, nome: 'C' })
    await conversa(contaId, { abordadoEm: INICIO, respondeuEm: INICIO + 4 * HORA_MS, nome: 'D' })

    expect(await repositorioDeComemoracao(d1, contaId).pendente()).toMatchObject({
      empresa: 'Pet Shop Patinhas',
      onde: 'Campinas',
      resposta: 'Tenho interesse sim',
      abordadas: 4,
      dias: 1,
      precisaDeVoce: true,
      comInteresse: true,
      responderam: 4,
      outras: ['B', 'C'],
    })
  })

  it('resposta em imagem fica sem texto', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'comemora')
    await conversa(contaId, {
      abordadoEm: INICIO,
      respondeuEm: INICIO + HORA_MS,
      resposta: { tipo: 'imagem' },
    })
    expect((await repositorioDeComemoracao(d1, contaId).pendente())?.resposta).toBeNull()
  })

  it('dias de esforço e texto em uma linha', () => {
    expect(diasDeEsforco(null, INICIO)).toBe(1)
    expect(diasDeEsforco(INICIO, INICIO + HORA_MS)).toBe(1)
    expect(diasDeEsforco(INICIO, INICIO + DIA_MS + 1)).toBe(2)
    expect(emUmaLinha('a'.repeat(300)).length).toBe(220)
    expect(emUmaLinha('a'.repeat(300)).endsWith('…')).toBe(true)
  })
})

testarIsolamento('comemoração da primeira resposta', {
  async semear(_d1, contaA) {
    await conversa(contaA, {
      abordadoEm: INICIO,
      respondeuEm: INICIO + HORA_MS,
      resposta: { tipo: 'texto', texto: 'SEGREDO-DE-A' },
    })
    return null
  },
  tentativas: {
    'ver a comemoração de A': (d1, contaB) => repositorioDeComemoracao(d1, contaB).pendente(),
    'marcar a comemoração de A como vista': async (d1, contaB) => {
      await repositorioDeContas(d1, contaB).marcarComemoracaoVista(INICIO)
      return null
    },
  },
})
