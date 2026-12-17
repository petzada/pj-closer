import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import { buscas, campanhas, conversas, filaDeEnvio } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { leadsSemNomeNaFila, mesEmBrasilia, repositorioDeLeads, type NovoLead } from './leads'
import { cacheDeVerificacao, VALIDADE_DA_VERIFICACAO_MS } from './verificacoes'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)

function lead(telefone: string, extra: Partial<NovoLead> = {}): NovoLead {
  return {
    lugarId: `lugar-${telefone}`,
    nome: `Empresa ${telefone}`,
    telefone,
    categoria: 'Barbearia',
    cidade: 'Campinas',
    temSite: false,
    classificacaoDeSite: 'sem_site',
    avaliacoes: 0,
    prioridade: 0,
    ...extra,
  }
}

async function semearBusca(contaId: IdConta, telefones: string[], agora = AGORA) {
  const repo = repositorioDeLeads(bancoDeTeste(), contaId)
  const buscaId = await repo.registrarBusca(
    { nicho: 'barbearia', cidade: 'Campinas', semSite: true },
    agora,
  )
  const leads = await repo.concluirBusca(
    buscaId,
    {
      resultadosBrutos: telefones.length,
      resultadosAproveitaveis: telefones.length,
      numerosVerificados: 0,
    },
    telefones.map((t, i) => lead(t, { prioridade: i })),
    agora,
  )
  return { buscaId, leads }
}

describe('mesEmBrasilia', () => {
  it('usa o mês de Brasília (UTC-3), não o de UTC', () => {
    // 1º de dezembro às 01:00 UTC ainda é 30 de novembro às 22:00 em Brasília
    const { inicio, fim } = mesEmBrasilia(Date.UTC(2026, 11, 1, 1, 0, 0))
    expect(inicio).toBe(Date.UTC(2026, 10, 1, 3, 0, 0))
    expect(fim).toBe(Date.UTC(2026, 11, 1, 3, 0, 0))
  })

  it('vira o ano em dezembro', () => {
    const { inicio, fim } = mesEmBrasilia(Date.UTC(2026, 11, 15))
    expect(inicio).toBe(Date.UTC(2026, 11, 1, 3))
    expect(fim).toBe(Date.UTC(2027, 0, 1, 3))
  })
})

describe('repositorioDeLeads', () => {
  it('conta as buscas da conta no mês corrente', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const pedido = { nicho: 'x', cidade: 'y', semSite: true }
    await repo.registrarBusca(pedido, Date.UTC(2026, 9, 31, 12)) // outubro
    await repo.registrarBusca(pedido, Date.UTC(2026, 10, 1, 2)) // 31/10 23h em Brasília
    await repo.registrarBusca(pedido, Date.UTC(2026, 10, 1, 3)) // 1º/11 0h em Brasília
    await repo.registrarBusca(pedido, AGORA)
    expect(await repo.contarBuscasNoMes(AGORA)).toBe(2)
    expect(await repo.contarBuscas(0, Number.MAX_SAFE_INTEGER)).toBe(4)
  })

  it('grava leads com as contagens e devolve por prioridade; lista e marca abordagem uma vez', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { buscaId, leads } = await semearBusca(contaId, ['5511900000001', '5511900000002'])
    expect(leads.map((l) => l.telefone)).toEqual(['5511900000002', '5511900000001'])

    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    expect((await repo.listarDaBusca(buscaId)).map((l) => l.telefone)).toEqual([
      '5511900000002',
      '5511900000001',
    ])
    expect(await repo.obterBusca(buscaId)).toMatchObject({ resultadosAproveitaveis: 2 })

    const [primeiro] = leads
    expect(await repo.marcarAbordado(primeiro!.id, AGORA + 1)).toBe(true)
    expect(await repo.marcarAbordado(primeiro!.id, AGORA + 2)).toBe(false)
    expect((await repo.obter(primeiro!.id))?.abordadoEm).toBe(AGORA + 1)
    expect((await repo.listar({ soNaoAbordados: true })).map((l) => l.telefone)).toEqual([
      '5511900000001',
    ])
    expect(await repo.obterPorTelefone('5511900000001')).toMatchObject({
      telefone: '5511900000001',
    })
    expect((await repo.obterVarios(leads.map((l) => l.id))).length).toBe(2)
  })

  it('aguenta uma busca cheia (20 leads) sem passar o limite de parâmetros do D1', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const telefones = Array.from(
      { length: 20 },
      (_, i) => `55119100000${String(i).padStart(2, '0')}`,
    )
    const { leads } = await semearBusca(contaId, telefones)
    expect(leads).toHaveLength(20)
  })
})

/** Põe o lead na fila de envio de uma campanha nova da conta. */
async function porNaFila(contaId: IdConta, leadId: string) {
  const escopo = daConta(bancoDeTeste(), contaId)
  const campanhaId = crypto.randomUUID()
  await escopo.inserir(campanhas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: campanhaId,
    nome: 'Campanha',
    estilo: 'direto',
    criadoEm: AGORA,
    atualizadoEm: AGORA,
  })
  await escopo.inserir(filaDeEnvio, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: crypto.randomUUID(),
    campanhaId,
    leadId,
    criadoEm: AGORA,
  })
}

async function abrirConversa(
  contaId: IdConta,
  dados: { leadId?: string; telefone?: string; origem?: 'bot' | 'externa' },
) {
  await daConta(bancoDeTeste(), contaId).inserir(conversas, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: crypto.randomUUID(),
    leadId: dados.leadId ?? null,
    telefone: dados.telefone ?? null,
    origem: dados.origem ?? 'bot',
    criadoEm: AGORA,
    atualizadoEm: AGORA,
  })
}

describe('leads livres', () => {
  it('lead na fila, com conversa (pelo lead ou pelo telefone), já abordado ou excluído deixa de ser livre', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const { buscaId, leads } = await semearBusca(contaId, [
      '5511940000001',
      '5511940000002',
      '5511940000003',
      '5511940000004',
      '5511940000005',
      '5511940000006',
    ])
    const porTelefone = new Map(leads.map((l) => [l.telefone, l]))
    await porNaFila(contaId, porTelefone.get('5511940000001')!.id)
    await abrirConversa(contaId, { leadId: porTelefone.get('5511940000002')!.id })
    // Escreveu por conta própria antes de ser encontrada na busca: a conversa não aponta o lead.
    await abrirConversa(contaId, { telefone: '5511940000003', origem: 'externa' })
    await repo.marcarAbordado(porTelefone.get('5511940000004')!.id, AGORA)
    // Excluída na conta (tema 1): não volta ao reabrir a busca.
    await repositorioDeOcultos(bancoDeTeste(), contaId).ocultar(
      { telefone: '5511940000006', lugarId: null, nome: 'Empresa 6' },
      AGORA,
    )

    expect((await repo.listarLivresDaBusca(buscaId)).map((l) => l.telefone)).toEqual([
      '5511940000005',
    ])
    expect(await repo.listarBuscasComLeadsLivres(10)).toEqual([
      { buscaId, nicho: 'barbearia', cidade: 'Campinas', feitaEm: AGORA, livres: 1 },
    ])

    await porNaFila(contaId, porTelefone.get('5511940000005')!.id)
    expect(await repo.listarLivresDaBusca(buscaId)).toEqual([])
    expect(await repo.listarBuscasComLeadsLivres(10)).toEqual([])
  })

  it('lista as buscas da mais recente para a mais antiga, respeita o limite e ordena os livres', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const antiga = await semearBusca(contaId, ['5511950000001', '5511950000002'], AGORA - DIA_MS)
    const nova = await semearBusca(contaId, ['5511950000003'], AGORA)

    const todas = await repo.listarBuscasComLeadsLivres(10)
    expect(todas.map((b) => [b.buscaId, b.livres])).toEqual([
      [nova.buscaId, 1],
      [antiga.buscaId, 2],
    ])
    expect((await repo.listarBuscasComLeadsLivres(1)).map((b) => b.buscaId)).toEqual([nova.buscaId])
    expect((await repo.listarLivresDaBusca(antiga.buscaId)).map((l) => l.telefone)).toEqual([
      '5511950000002',
      '5511950000001',
    ])
  })

  it('ordena as listas por porte, do jeito de calcularPrioridade, com a prioridade gravada só desempatando', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const buscaId = await repo.registrarBusca(
      { nicho: 'barbearia', cidade: 'Campinas', semSite: false },
      AGORA,
    )
    const gravados = await repo.concluirBusca(
      buscaId,
      { resultadosBrutos: 5, resultadosAproveitaveis: 5, numerosVerificados: 0 },
      [
        // Lead antigo: a prioridade gravada é de outra regra e não decide a ordem.
        lead('5511951000001', { avaliacoes: 2, prioridade: 2_000_002 }),
        lead('5511951000002', { avaliacoes: 800, prioridade: 800 }),
        lead('5511951000003', { avaliacoes: 80, prioridade: 80 }),
        lead('5511951000004', { avaliacoes: 80, prioridade: 81 }),
        lead('5511951000005', { avaliacoes: 300, prioridade: 0 }),
      ],
      AGORA,
    )
    const esperado = [
      '5511951000005',
      '5511951000004',
      '5511951000003',
      '5511951000001',
      '5511951000002',
    ]
    expect(gravados.map((l) => l.telefone)).toEqual(esperado)
    expect((await repo.listarLivresDaBusca(buscaId)).map((l) => l.telefone)).toEqual(esperado)
    expect((await repo.listarDaBusca(buscaId)).map((l) => l.telefone)).toEqual(esperado)
    expect((await repo.listar()).map((l) => l.telefone)).toEqual(esperado)
  })

  it('a lista de buscas anteriores é só do Google: as da Receita ficam de fora', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const google = await semearBusca(contaId, ['5511952000001'])
    const daReceita = await semearBusca(contaId, ['5511952000002'], AGORA + 1)
    await daConta(bancoDeTeste(), contaId).atualizar(
      buscas,
      { fonte: 'receita', chamadasAoMaps: 0 },
      eq(buscas.id, daReceita.buscaId),
    )
    expect((await repo.listarBuscasComLeadsLivres(10)).map((b) => b.buscaId)).toEqual([
      google.buscaId,
    ])
  })

  it('grava o município escolhido nos filtros da busca do Google', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const reservada = await repo.reservarBusca(
      { nicho: 'barbearia', cidade: 'Campinas', semSite: false },
      AGORA,
      null,
    )
    await repo.acertarReserva(reservada!, {
      nicho: 'barbearia',
      cidade: 'Campinas',
      semSite: false,
      chamadasAoMaps: 1,
      filtros: { fonte: 'google', municipio: '6291' },
    })
    expect(await repo.obterBusca(reservada!)).toMatchObject({
      fonte: 'google',
      chamadasAoMaps: 1,
      filtros: { fonte: 'google', municipio: '6291' },
    })
  })

  it('fila e conversa de outra conta não tiram a liberdade do lead (mesmo telefone)', async () => {
    const contaA = await criarContaDeTeste(bancoDeTeste())
    const contaB = await criarContaDeTeste(bancoDeTeste())
    const telefone = '5511960000001'
    const deA = await semearBusca(contaA, [telefone])
    const deB = await semearBusca(contaB, [telefone])
    await porNaFila(contaB, deB.leads[0]!.id)
    await abrirConversa(contaB, { leadId: deB.leads[0]!.id, telefone })

    const repoA = repositorioDeLeads(bancoDeTeste(), contaA)
    expect((await repoA.listarLivresDaBusca(deA.buscaId)).map((l) => l.telefone)).toEqual([
      telefone,
    ])
    expect((await repoA.listarBuscasComLeadsLivres(10)).map((b) => b.livres)).toEqual([1])
    expect(await repositorioDeLeads(bancoDeTeste(), contaB).listarBuscasComLeadsLivres(10)).toEqual(
      [],
    )
  })
})

describe('cacheDeVerificacao', () => {
  it('vale por 30 dias e guarda resultado positivo e negativo', async () => {
    const cache = cacheDeVerificacao(bancoDeTeste())
    await cache.gravar(
      [
        { telefone: '5511920000001', temWhatsapp: true, jid: '5511920000001@s.whatsapp.net' },
        { telefone: '5511920000002', temWhatsapp: false, jid: null },
      ],
      AGORA,
    )
    const dentro = await cache.validas(
      ['5511920000001', '5511920000002', '5511920000003'],
      AGORA + 29 * DIA_MS,
    )
    expect(dentro.get('5511920000001')).toMatchObject({ temWhatsapp: true })
    expect(dentro.get('5511920000002')).toMatchObject({ temWhatsapp: false })
    expect(dentro.has('5511920000003')).toBe(false)

    const vencido = await cache.validas(['5511920000001'], AGORA + VALIDADE_DA_VERIFICACAO_MS)
    expect(vencido.size).toBe(0)
  })

  it('renova o resultado, mas não troca um mais novo por um mais velho', async () => {
    const cache = cacheDeVerificacao(bancoDeTeste())
    const telefone = '5511920000010'
    await cache.gravar([{ telefone, temWhatsapp: false, jid: null }], AGORA)
    await cache.gravar([{ telefone, temWhatsapp: true, jid: null }], AGORA + DIA_MS)
    await cache.gravar([{ telefone, temWhatsapp: false, jid: null }], AGORA - DIA_MS)
    expect((await cache.validas([telefone], AGORA + DIA_MS)).get(telefone)).toEqual({
      temWhatsapp: true,
      jid: null,
      verificadoEm: AGORA + DIA_MS,
    })
  })
})

describe('estado do WhatsApp e contato manual', () => {
  async function semear(contaId: IdConta) {
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const buscaId = await repo.registrarBusca(
      { nicho: 'oficina', cidade: 'Campinas', semSite: true },
      AGORA,
    )
    const gravados = await repo.concluirBusca(
      buscaId,
      {
        resultadosBrutos: 3,
        resultadosAproveitaveis: 2,
        numerosVerificados: 3,
        verificacao: 'falhou',
      },
      [
        lead('5519940000001', { prioridade: 3 }),
        lead('5519940000002', { prioridade: 2, whatsapp: 'nao_confirmado' }),
        lead('551934000003', {
          prioridade: 1,
          whatsapp: 'sem_whatsapp',
          telefoneDoGoogle: '+55 19 3400-0003',
        }),
      ],
      AGORA,
    )
    const [confirmado, porConfirmar, manual] = gravados
    return { repo, buscaId, confirmado, porConfirmar, manual }
  }

  it('o padrão é confirmado e do Google; a busca guarda como foi a verificação', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { repo, buscaId, confirmado, porConfirmar, manual } = await semear(contaId)
    expect(confirmado).toMatchObject({
      whatsapp: 'confirmado',
      origemDoTelefone: 'google',
      telefoneDoGoogle: null,
    })
    expect(porConfirmar.whatsapp).toBe('nao_confirmado')
    expect(manual).toMatchObject({ whatsapp: 'sem_whatsapp', telefoneDoGoogle: '+55 19 3400-0003' })
    expect((await repo.obterBusca(buscaId))?.verificacao).toBe('falhou')
    // busca registrada sem dizer nada continua 'ok'
    const outra = await repo.registrarBusca({ nicho: 'x', cidade: 'y', semSite: true }, AGORA)
    expect((await repo.obterBusca(outra))?.verificacao).toBe('ok')
  })

  it('sem WhatsApp nunca é livre; confirmado e por confirmar são', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { repo, buscaId, confirmado, porConfirmar, manual } = await semear(contaId)
    expect((await repo.listarLivresDaBusca(buscaId)).map((l) => l.id)).toEqual([
      confirmado.id,
      porConfirmar.id,
    ])
    expect((await repo.listarBuscasComLeadsLivres(10))[0]?.livres).toBe(2)
    expect(await repo.livresEntre([confirmado.id, porConfirmar.id, manual.id])).toEqual(
      new Set([confirmado.id, porConfirmar.id]),
    )
    expect((await repo.porLugares([manual.lugarId, 'outro-lugar'])).map((l) => l.id)).toEqual([
      manual.id,
    ])
  })

  it('livresEntre tira quem já foi abordado', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { repo, confirmado, porConfirmar } = await semear(contaId)
    await repo.marcarAbordado(confirmado.id, AGORA)
    expect(await repo.livresEntre([confirmado.id, porConfirmar.id])).toEqual(
      new Set([porConfirmar.id]),
    )
  })

  it('registrarConferencia só mexe em lead por confirmar', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { repo, confirmado, porConfirmar } = await semear(contaId)
    expect(await repo.registrarConferencia(confirmado.id, 'sem_whatsapp')).toBe(false)
    expect(await repo.registrarConferencia(porConfirmar.id, 'sem_whatsapp')).toBe(true)
    expect((await repo.obter(porConfirmar.id))?.whatsapp).toBe('sem_whatsapp')
    expect((await repo.obter(confirmado.id))?.whatsapp).toBe('confirmado')
  })

  it('busca nova só melhora o que se sabe do WhatsApp de um lead que a conta já tinha', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { repo, buscaId, confirmado, porConfirmar, manual } = await semear(contaId)
    const contagem = { resultadosBrutos: 3, resultadosAproveitaveis: 0, numerosVerificados: 0 }
    await repo.concluirBusca(
      buscaId,
      contagem,
      [
        // falha de verificação não rebaixa quem estava confirmado
        lead(confirmado.telefone, { whatsapp: 'nao_confirmado' }),
        // negativo legítimo tira de "por confirmar"
        lead(porConfirmar.telefone, { whatsapp: 'sem_whatsapp' }),
        // confirmação tira da lista manual
        lead(manual.telefone, { whatsapp: 'confirmado' }),
      ],
      AGORA + 1,
    )
    expect((await repo.obter(confirmado.id))?.whatsapp).toBe('confirmado')
    expect((await repo.obter(porConfirmar.id))?.whatsapp).toBe('sem_whatsapp')
    expect((await repo.obter(manual.id))?.whatsapp).toBe('confirmado')
    // negativo novo não rebaixa quem já estava confirmado
    await repo.concluirBusca(
      buscaId,
      contagem,
      [lead(confirmado.telefone, { whatsapp: 'sem_whatsapp' })],
      AGORA + 2,
    )
    expect((await repo.obter(confirmado.id))?.whatsapp).toBe('confirmado')
  })
})

testarIsolamento('leads e uso de busca', {
  async semear(_d1, contaA) {
    const { buscaId, leads } = await semearBusca(contaA, ['5511930000001'])
    const repo = repositorioDeLeads(bancoDeTeste(), contaA)
    const [manual, porConfirmar] = await repo.concluirBusca(
      buscaId,
      { resultadosBrutos: 4, resultadosAproveitaveis: 2, numerosVerificados: 0 },
      [
        lead('551134000002', { whatsapp: 'sem_whatsapp', prioridade: 2 }),
        lead('5511930000003', { whatsapp: 'nao_confirmado', prioridade: 1 }),
        lead('551134000004', { whatsapp: 'sem_whatsapp', prioridade: 0 }),
      ],
      AGORA,
    )
    return {
      buscaId,
      leadId: leads[0]!.id,
      telefone: leads[0]!.telefone,
      lugarDoManual: manual!.lugarId,
      porConfirmarId: porConfirmar!.id,
    }
  },
  tentativas: {
    'saber quais leads de A estão livres': async (d1, contaB, { leadId, porConfirmarId }) => [
      ...(await repositorioDeLeads(d1, contaB).livresEntre([leadId, porConfirmarId])),
    ],
    'ler leads de A pelo lugar': (d1, contaB, { lugarDoManual }) =>
      repositorioDeLeads(d1, contaB).porLugares([lugarDoManual]),
    'registrar a conferência de um lead de A': (d1, contaB, { porConfirmarId }) =>
      repositorioDeLeads(d1, contaB).registrarConferencia(porConfirmarId, 'sem_whatsapp'),
    'listar os leads de A': (d1, contaB) => repositorioDeLeads(d1, contaB).listar(),
    'ler um lead de A pelo id': (d1, contaB, { leadId }) =>
      repositorioDeLeads(d1, contaB).obter(leadId),
    'ler leads de A por vários ids': (d1, contaB, { leadId }) =>
      repositorioDeLeads(d1, contaB).obterVarios([leadId]),
    'ler um lead de A pelo telefone': (d1, contaB, { telefone }) =>
      repositorioDeLeads(d1, contaB).obterPorTelefone(telefone),
    'listar os leads da busca de A': (d1, contaB, { buscaId }) =>
      repositorioDeLeads(d1, contaB).listarDaBusca(buscaId),
    'listar os leads livres da busca de A': (d1, contaB, { buscaId }) =>
      repositorioDeLeads(d1, contaB).listarLivresDaBusca(buscaId),
    'listar as buscas de A com leads livres': (d1, contaB) =>
      repositorioDeLeads(d1, contaB).listarBuscasComLeadsLivres(10),
    'ler a busca de A': (d1, contaB, { buscaId }) =>
      repositorioDeLeads(d1, contaB).obterBusca(buscaId),
    'contar as buscas de A': (d1, contaB) =>
      repositorioDeLeads(d1, contaB).contarBuscas(0, Number.MAX_SAFE_INTEGER),
    'marcar o lead de A como abordado': (d1, contaB, { leadId }) =>
      repositorioDeLeads(d1, contaB).marcarAbordado(leadId, AGORA),
    'alterar as contagens e pendurar leads na busca de A': (d1, contaB, { buscaId, telefone }) =>
      repositorioDeLeads(d1, contaB).concluirBusca(
        buscaId,
        { resultadosBrutos: 99, resultadosAproveitaveis: 99, numerosVerificados: 99 },
        [lead(telefone, { nome: 'Invasor' })],
        AGORA,
      ),
  },
})

describe('triagem e nome para conversa (temas 2, 8 e 9)', () => {
  it('grava veredito e ficha, mas o nome da IA nunca passa por cima do editado pelo usuário', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    const {
      leads: [editado, novo],
    } = await semearBusca(contaId, ['5511988800001', '5511988800002'])
    await repo.editarNomeNaConversa(editado!.id, 'Patron', AGORA)
    const ia = { nomeNaConversa: 'Barbearia El Patron', generoDoNome: 'a' as const }
    await repo.gravarTriagem([
      { id: editado!.id, triagem: 'do_ramo', motivoDaTriagem: 'Barbearia', ...ia },
      {
        id: novo!.id,
        triagem: 'fora_do_ramo',
        motivoDaTriagem: 'Salão de eventos',
        ...ia,
        siteUrl: 'https://patron.exemplo.com.br/',
        mapsUrl: 'https://maps.google.com/?cid=1',
      },
    ])
    expect(await repo.obter(editado!.id)).toMatchObject({
      triagem: 'do_ramo',
      nomeNaConversa: 'Patron',
      generoDoNome: null,
      nomeEditadoEm: AGORA,
    })
    expect(await repo.obter(novo!.id)).toMatchObject({
      triagem: 'fora_do_ramo',
      motivoDaTriagem: 'Salão de eventos',
      nomeNaConversa: 'Barbearia El Patron',
      generoDoNome: 'a',
      siteUrl: 'https://patron.exemplo.com.br/',
      mapsUrl: 'https://maps.google.com/?cid=1',
    })
  })

  it('editar o nome de empresa de outra conta não muda nada', async () => {
    const [dona, outra] = [
      await criarContaDeTeste(bancoDeTeste()),
      await criarContaDeTeste(bancoDeTeste()),
    ]
    const {
      leads: [alvo],
    } = await semearBusca(dona, ['5511988800003'])
    expect(
      await repositorioDeLeads(bancoDeTeste(), outra).editarNomeNaConversa(alvo!.id, 'X', AGORA),
    ).toBeNull()
    expect(await repositorioDeLeads(bancoDeTeste(), dona).obter(alvo!.id)).toMatchObject({
      nomeNaConversa: null,
      nomeEditadoEm: null,
    })
  })

  it('a escolha do "sem site" é nula até a primeira busca do Google com ela', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    expect(await repo.escolhaDeSemSiteNaUltimaBusca()).toBeNull()
    await repo.registrarBusca(
      { nicho: 'x', cidade: 'y', semSite: false, filtros: { fonte: 'google', semSite: false } },
      AGORA,
    )
    expect(await repo.escolhaDeSemSiteNaUltimaBusca()).toBe(false)
  })

  it('a rotina lê só lead com abordagem pendente, sem nome e nunca editado, de todas as contas', async () => {
    const [a, b] = [
      await criarContaDeTeste(bancoDeTeste()),
      await criarContaDeTeste(bancoDeTeste()),
    ]
    const {
      leads: [naFila, editado, comNome, foraDaFila],
    } = await semearBusca(a, ['5511988800011', '5511988800012', '5511988800013', '5511988800014'])
    const {
      leads: [daOutra],
    } = await semearBusca(b, ['5511988800015'])
    for (const lead of [naFila, editado, comNome]) await porNaFila(a, lead!.id)
    await porNaFila(b, daOutra!.id)
    const repoA = repositorioDeLeads(bancoDeTeste(), a)
    await repoA.editarNomeNaConversa(editado!.id, 'Editado', AGORA)
    await repoA.gravarNomesDaIa([{ id: comNome!.id, nomeNaConversa: 'Da IA', generoDoNome: null }])
    // Repetir não muda o que já foi gravado.
    await repoA.gravarNomesDaIa([{ id: comNome!.id, nomeNaConversa: 'Outro', generoDoNome: 'o' }])
    expect((await repoA.obter(comNome!.id))?.nomeNaConversa).toBe('Da IA')

    const ids = (await leadsSemNomeNaFila(bancoDeTeste(), 200, AGORA)).map((lead) => lead.id)
    expect(ids).toEqual(expect.arrayContaining([naFila!.id, daOutra!.id]))
    expect(ids).not.toContain(editado!.id)
    expect(ids).not.toContain(comNome!.id)
    expect(ids).not.toContain(foraDaFila!.id)
  })
})
