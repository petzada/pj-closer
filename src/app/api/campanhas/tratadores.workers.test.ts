// Rotas de campanhas, sem a sessão: banco em memória.
import { describe, expect, it } from 'vitest'
import { limparNomeParaConversa } from '@shared/agente/nome-da-empresa'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { contaPronta, criarLeads } from '@shared/db/repos/campanhas/testes/apoio'
import { repositorioDeLeads } from '@shared/db/repos/leads/leads'
import { criarAdicional } from '@shared/db/repos/adicionais/testes/apoio'
import { daConta } from '@shared/db/dono'
import { adicionais } from '@shared/db/esquema'
import type { ProximoEnvio } from '@shared/contratos/campanha'
import type { CampanhaComProximoEnvio } from './proximo-envio'
import type { EmpresaDaCampanha, ErroDaApi, ResultadoDeAdicionar } from '../busca/tipos'
import {
  adicionarEmpresas,
  criar,
  detalhar,
  listar,
  listarEmpresas,
  mudarAbordagem,
  mudarEstado,
  mudarReabastecimento,
  removerEmpresa,
  reordenar,
} from './tratadores'

function pedido(corpo: unknown, metodo = 'POST'): Request {
  return new Request('https://pj-closer.teste/api/campanhas', {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}

async function cenario(quantos: number) {
  const conta = await contaPronta()
  const leads = await criarLeads(conta.d1, conta.contaId, quantos)
  return { ctx: { d1: conta.d1, contaId: conta.contaId }, leads }
}

async function campanhasDe(ctx: Parameters<typeof listar>[0]): Promise<CampanhaComProximoEnvio[]> {
  return ((await (await listar(ctx)).json()) as { campanhas: CampanhaComProximoEnvio[] }).campanhas
}

async function criarCampanha(
  ctx: Parameters<typeof listar>[0],
  nome: string,
  leadIds: string[],
): Promise<ResultadoDeAdicionar> {
  const resposta = await criar(pedido({ nome, estilo: 'direto', leadIds }), ctx)
  expect(resposta.status).toBe(201)
  return (await resposta.json()) as ResultadoDeAdicionar
}

describe('POST /api/campanhas com vendedores', () => {
  it('com mais de um vendedor pede a escolha; confere o vendedor contra a conta; mostra a espera', async () => {
    const { ctx, leads } = await cenario(2)
    const adicional = await criarAdicional(ctx.d1, ctx.contaId, { criadoEm: Date.now() })
    const semEscolha = await criar(
      pedido({ nome: 'A', estilo: 'direto', leadIds: [leads[0].id] }),
      ctx,
    )
    expect(semEscolha.status).toBe(400)
    expect(((await semEscolha.json()) as ErroDaApi).codigo).toBe('escolha_o_vendedor')

    const outraConta = await cenario(1)
    const deOutraConta = await criar(
      pedido({
        nome: 'A',
        estilo: 'direto',
        vendedorId: adicional,
        leadIds: [outraConta.leads[0].id],
      }),
      outraConta.ctx,
    )
    expect(deOutraConta.status).toBe(409)
    expect(((await deOutraConta.json()) as ErroDaApi).codigo).toBe('vendedor_indisponivel')

    const resposta = await criar(
      pedido({ nome: 'A', estilo: 'direto', vendedorId: adicional, leadIds: [leads[0].id] }),
      ctx,
    )
    expect(resposta.status).toBe(201)
    await daConta(ctx.d1, ctx.contaId).atualizar(adicionais, { estado: 'vencido' })
    const [campanha] = await campanhasDe(ctx)
    expect(campanha).toMatchObject({
      vendedor: { id: adicional, nome: 'Tráfego pago' },
      espera: 'vendedor_fora_de_vigor',
    })
  })
})

describe('POST /api/campanhas', () => {
  it('cria a campanha e informa quantas entraram e quantas foram ignoradas', async () => {
    const { ctx, leads } = await cenario(4)
    const primeira = await criarCampanha(ctx, ' Salões em Campinas ', [leads[0].id, leads[1].id])
    expect(primeira).toMatchObject({
      nomeDaCampanha: 'Salões em Campinas',
      adicionados: 2,
      ignorados: 0,
    })

    // leads[1] já está em outra campanha: fica de fora e é contado
    const segunda = await criarCampanha(ctx, 'Outra', [leads[1].id, leads[2].id, leads[3].id])
    expect(segunda).toMatchObject({ adicionados: 2, ignorados: 1 })

    const lista = await campanhasDe(ctx)
    expect(lista.map((c) => [c.nome, c.estado, c.andamento.naFila])).toEqual([
      ['Salões em Campinas', 'ativa', 2],
      ['Outra', 'ativa', 2],
    ])
  })

  it('recusa com mensagem para a tela', async () => {
    const { ctx, leads } = await cenario(1)
    const casos: [unknown, number, string][] = [
      [{ nome: ' ', estilo: 'direto', leadIds: [leads[0].id] }, 400, 'Dê um nome à campanha.'],
      [
        { nome: 'A', estilo: 'agressivo', leadIds: [leads[0].id] },
        400,
        'Escolha um estilo de abordagem.',
      ],
      [{ nome: 'A', estilo: 'direto', leadIds: [] }, 400, 'Escolha pelo menos uma empresa.'],
      [{ nome: 'A', estilo: 'direto' }, 400, 'Escolha pelo menos uma empresa.'],
    ]
    for (const [corpo, status, mensagem] of casos) {
      const resposta = await criar(pedido(corpo), ctx)
      expect(resposta.status).toBe(status)
      expect(((await resposta.json()) as ErroDaApi).erro).toBe(mensagem)
    }
    expect(await campanhasDe(ctx)).toEqual([])

    await repositorioDeLeads(ctx.d1, ctx.contaId).marcarAbordado(leads[0].id, Date.now())
    const usadas = await criar(pedido({ nome: 'A', estilo: 'direto', leadIds: [leads[0].id] }), ctx)
    expect(usadas.status).toBe(409)
    const corpo = (await usadas.json()) as ErroDaApi
    expect(corpo.codigo).toBe('todas_usadas')
    expect(corpo.erro).toContain('empresas')
  })

  it('criada pausada a pedido: a lista e o detalhe dizem que a campanha está pausada', async () => {
    const { ctx, leads } = await cenario(2)
    const resposta = await criar(
      pedido({ nome: 'Depois', estilo: 'direto', leadIds: [leads[0].id], inicio: 'pausada' }),
      ctx,
    )
    expect(resposta.status).toBe(201)
    const { campanhaId } = (await resposta.json()) as ResultadoDeAdicionar
    await criarCampanha(ctx, 'Agora', [leads[1].id])
    const pausada: ProximoEnvio = { estimadoEm: null, motivo: 'campanha_pausada' }
    const lista = await campanhasDe(ctx)
    expect(lista.map((c) => [c.nome, c.estado, c.emFoco])).toEqual([
      ['Depois', 'pausada', false],
      ['Agora', 'ativa', true],
    ])
    expect(lista[0].proximoEnvio).toEqual(pausada)
    // A ativa herda a estimativa do vendedor (número recém-conectado: aquecimento).
    expect(lista[1].proximoEnvio.motivo).toBe('aquecimento')
    expect(await (await detalhar(ctx, campanhaId)).json()).toEqual({
      campanhaId,
      proximoEnvio: pausada,
    })

    const outra = await cenario(1)
    expect((await detalhar(outra.ctx, campanhaId)).status).toBe(404)
    const invalido = await criar(
      pedido({ nome: 'X', estilo: 'direto', leadIds: [leads[1].id], inicio: 'amanha' }),
      ctx,
    )
    expect(invalido.status).toBe(400)
  })

  it('não aceita empresa de outra conta', async () => {
    const dona = await cenario(1)
    const outra = await cenario(1)
    const resposta = await criar(
      pedido({ nome: 'Alheia', estilo: 'direto', leadIds: [dona.leads[0].id] }),
      outra.ctx,
    )
    expect(resposta.status).toBe(409)
    expect(await campanhasDe(outra.ctx)).toEqual([])
  })
})

describe('POST /api/campanhas/[id]/leads', () => {
  it('adiciona a uma campanha existente e conta as ignoradas', async () => {
    const { ctx, leads } = await cenario(3)
    const { campanhaId } = await criarCampanha(ctx, 'Base', [leads[0].id])

    const resposta = await adicionarEmpresas(
      pedido({ leadIds: [leads[0].id, leads[1].id, leads[2].id] }),
      ctx,
      campanhaId,
    )
    expect(resposta.status).toBe(200)
    expect(await resposta.json()).toMatchObject({
      campanhaId,
      nomeDaCampanha: 'Base',
      adicionados: 2,
      ignorados: 1,
    })

    const repetido = await adicionarEmpresas(pedido({ leadIds: [leads[1].id] }), ctx, campanhaId)
    expect(repetido.status).toBe(409)
    expect(((await repetido.json()) as ErroDaApi).codigo).toBe('todas_usadas')
  })

  it('campanha inexistente, arquivada ou de outra conta responde 404', async () => {
    const { ctx, leads } = await cenario(2)
    const { campanhaId } = await criarCampanha(ctx, 'Vai arquivar', [leads[0].id])
    await mudarEstado(pedido({ acao: 'arquivar' }, 'PATCH'), ctx, campanhaId)
    const outra = await cenario(1)

    const tentativas = [
      adicionarEmpresas(pedido({ leadIds: [leads[1].id] }), ctx, 'nao-existe'),
      adicionarEmpresas(pedido({ leadIds: [leads[1].id] }), ctx, campanhaId),
      adicionarEmpresas(pedido({ leadIds: [outra.leads[0].id] }), outra.ctx, campanhaId),
    ]
    for (const resposta of await Promise.all(tentativas)) expect(resposta.status).toBe(404)
  })
})

describe('ordem, pausa e arquivo', () => {
  it('reordena e devolve a lista na ordem nova', async () => {
    const { ctx, leads } = await cenario(3)
    const a = await criarCampanha(ctx, 'A', [leads[0].id])
    const b = await criarCampanha(ctx, 'B', [leads[1].id])
    const c = await criarCampanha(ctx, 'C', [leads[2].id])

    const resposta = await reordenar(
      pedido({ ids: [c.campanhaId, a.campanhaId, b.campanhaId] }, 'PUT'),
      ctx,
    )
    expect(resposta.status).toBe(200)
    const { campanhas } = (await resposta.json()) as { campanhas: CampanhaComProximoEnvio[] }
    expect(campanhas.map((x) => x.nome)).toEqual(['C', 'A', 'B'])
    expect((await campanhasDe(ctx)).map((x) => x.nome)).toEqual(['C', 'A', 'B'])

    expect((await reordenar(pedido({ ids: ['de-outra-conta'] }, 'PUT'), ctx)).status).toBe(404)
    expect((await reordenar(pedido({ ids: [] }, 'PUT'), ctx)).status).toBe(400)
  })

  it('pausa, retoma e arquiva; ação sem efeito responde 409', async () => {
    const { ctx, leads } = await cenario(1)
    const { campanhaId } = await criarCampanha(ctx, 'Ciclo', [leads[0].id])
    const mudar = (acao: string) => mudarEstado(pedido({ acao }, 'PATCH'), ctx, campanhaId)

    expect((await mudar('retomar')).status).toBe(409)
    expect((await mudar('pausar')).status).toBe(200)
    expect((await campanhasDe(ctx))[0].estado).toBe('pausada')
    expect((await mudar('pausar')).status).toBe(409)
    expect((await mudar('retomar')).status).toBe(200)
    expect((await campanhasDe(ctx))[0].estado).toBe('ativa')

    expect((await mudar('apagar')).status).toBe(400)
    const arquivada = await mudar('arquivar')
    expect(arquivada.status).toBe(200)
    expect(
      ((await arquivada.json()) as { campanhas: CampanhaComProximoEnvio[] }).campanhas,
    ).toEqual([])
    expect((await mudar('arquivar')).status).toBe(409)

    const outra = await cenario(0)
    const alheia = await mudarEstado(pedido({ acao: 'pausar' }, 'PATCH'), outra.ctx, campanhaId)
    expect(alheia.status).toBe(404)
  })
})

describe('empresas da campanha', () => {
  it('lista sem telefone e tira da fila só quem ainda não foi abordado', async () => {
    const { ctx, leads } = await cenario(2)
    const { campanhaId } = await criarCampanha(ctx, 'Lista', [leads[0].id, leads[1].id])

    const resposta = await listarEmpresas(ctx, campanhaId)
    const { empresas } = (await resposta.json()) as { empresas: EmpresaDaCampanha[] }
    expect(empresas.map((e) => [e.leadId, e.estado])).toEqual([
      [leads[0].id, 'pendente'],
      [leads[1].id, 'pendente'],
    ])
    // O nome que vai na conversa: sem nome gravado, a limpeza por regra; editado, o do usuário.
    expect(empresas[0].nomeNaConversa).toBe(limparNomeParaConversa(leads[0].nome, leads[0].cidade))
    await repositorioDeLeads(ctx.d1, ctx.contaId).editarNomeNaConversa(leads[1].id, 'Bela', 1)
    const comNome = (await (await listarEmpresas(ctx, campanhaId)).json()) as {
      empresas: EmpresaDaCampanha[]
    }
    expect(comNome.empresas[1].nomeNaConversa).toBe('Bela')
    const texto = JSON.stringify(empresas)
    expect(texto).not.toContain('telefone')
    expect(texto).not.toContain(leads[0].telefone)

    expect((await removerEmpresa(ctx, campanhaId, leads[0].id)).status).toBe(200)
    const repetida = await removerEmpresa(ctx, campanhaId, leads[0].id)
    expect(repetida.status).toBe(409)
    expect(((await repetida.json()) as ErroDaApi).codigo).toBe('fora_da_fila')

    const depois = (await (await listarEmpresas(ctx, campanhaId)).json()) as {
      empresas: EmpresaDaCampanha[]
    }
    expect(depois.empresas.map((e) => e.leadId)).toEqual([leads[1].id])
  })

  it('outra conta não vê nem mexe nas empresas da campanha', async () => {
    const { ctx, leads } = await cenario(1)
    const { campanhaId } = await criarCampanha(ctx, 'Minha', [leads[0].id])
    const outra = await cenario(0)

    expect((await listarEmpresas(outra.ctx, campanhaId)).status).toBe(404)
    expect((await removerEmpresa(outra.ctx, campanhaId, leads[0].id)).status).toBe(409)
    expect((await campanhasDe(ctx))[0].andamento.naFila).toBe(1)
  })
})

describe('campanhas em foco', () => {
  it('as duas primeiras entram em foco; pôr a terceira pede quem sai', async () => {
    const { ctx, leads } = await cenario(3)
    const a = await criarCampanha(ctx, 'A', [leads[0].id])
    await criarCampanha(ctx, 'B', [leads[1].id])
    const c = await criarCampanha(ctx, 'C', [leads[2].id])
    expect((await campanhasDe(ctx)).map((x) => [x.nome, x.emFoco])).toEqual([
      ['A', true],
      ['B', true],
      ['C', false],
    ])

    const focar = (corpo: unknown) => mudarEstado(pedido(corpo, 'PATCH'), ctx, c.campanhaId)
    const semVaga = await focar({ acao: 'focar' })
    expect(semVaga.status).toBe(409)
    expect(((await semVaga.json()) as ErroDaApi).codigo).toBe('sem_vaga')

    const trocou = await focar({ acao: 'focar', tirar: a.campanhaId })
    expect(trocou.status).toBe(200)
    const { campanhas } = (await trocou.json()) as { campanhas: CampanhaComProximoEnvio[] }
    expect(campanhas.map((x) => [x.nome, x.emFoco])).toEqual([
      ['A', false],
      ['B', true],
      ['C', true],
    ])
  })
})

describe('mensagem escrita pelo usuário', () => {
  const MENSAGEM = '{saudacao}! Faço sites para {empresa} a partir de R$ 800. Posso mostrar?'

  it('cria a campanha com a mensagem limpa e a lista mostra que ela é do usuário', async () => {
    const { ctx, leads } = await cenario(1)
    const resposta = await criar(
      pedido({
        nome: 'Própria',
        estilo: 'direto',
        abordagemPropria: { modo: 'variar', versoes: [` ${MENSAGEM} `, '', MENSAGEM] },
        leadIds: [leads[0].id],
      }),
      ctx,
    )
    expect(resposta.status).toBe(201)
    const [campanha] = await campanhasDe(ctx)
    expect(campanha).toMatchObject({ nome: 'Própria', mensagemPropria: true })
    const gravada = await repositorioDeCampanhas(ctx.d1, ctx.contaId).obter(campanha.id)
    expect(gravada?.abordagemPropria).toEqual({ modo: 'variar', versoes: [MENSAGEM] })
  })

  it('recusa mensagem com link, com a explicação para a tela', async () => {
    const { ctx, leads } = await cenario(1)
    const resposta = await criar(
      pedido({
        nome: 'Com link',
        estilo: 'direto',
        abordagemPropria: { modo: 'exato', versoes: ['Veja www.anasites.exemplo.com.br'] },
        leadIds: [leads[0].id],
      }),
      ctx,
    )
    expect(resposta.status).toBe(400)
    expect(((await resposta.json()) as ErroDaApi).erro).toMatch(/link/)
    expect(await campanhasDe(ctx)).toEqual([])
  })

  it('troca a abordagem de uma campanha e volta para a IA', async () => {
    const { ctx, leads } = await cenario(1)
    const { campanhaId } = await criarCampanha(ctx, 'Troca', [leads[0].id])
    const trocar = (corpo: unknown) => mudarAbordagem(pedido(corpo, 'PUT'), ctx, campanhaId)

    const comMensagem = await trocar({
      estilo: 'formal',
      abordagemPropria: { modo: 'exato', versoes: [MENSAGEM] },
    })
    expect(comMensagem.status).toBe(200)
    const repo = repositorioDeCampanhas(ctx.d1, ctx.contaId)
    expect(await repo.obter(campanhaId)).toMatchObject({
      estilo: 'formal',
      abordagemPropria: { modo: 'exato', versoes: [MENSAGEM] },
    })

    const invalida = await trocar({
      estilo: 'formal',
      abordagemPropria: { modo: 'exato', versoes: ['Oi {telefone}'] },
    })
    expect(invalida.status).toBe(400)

    expect((await trocar({ estilo: 'direto', abordagemPropria: null })).status).toBe(200)
    expect(await repo.obter(campanhaId)).toMatchObject({ estilo: 'direto', abordagemPropria: null })

    const outra = await mudarAbordagem(
      pedido({ estilo: 'direto', abordagemPropria: null }, 'PUT'),
      ctx,
      'nao-existe',
    )
    expect(outra.status).toBe(404)
  })
})

describe('busca automática (#675)', () => {
  it('nasce ligada na campanha de busca, desliga e religa; outra conta e campanha sem cidade não', async () => {
    const { ctx, leads } = await cenario(2)
    const resposta = await criar(
      pedido({
        nome: 'Salões',
        estilo: 'direto',
        nicho: 'Salão',
        cidade: 'Campinas',
        leadIds: [leads[0].id],
      }),
      ctx,
    )
    const { campanhaId } = (await resposta.json()) as ResultadoDeAdicionar
    const repo = repositorioDeCampanhas(ctx.d1, ctx.contaId)
    expect((await repo.obter(campanhaId))?.reabastecer).toBe(true)

    expect(
      (await mudarReabastecimento(pedido({ ligado: false }, 'PUT'), ctx, campanhaId)).status,
    ).toBe(200)
    expect((await repo.obter(campanhaId))?.reabastecer).toBe(false)

    const outra = await cenario(0)
    const alheia = await mudarReabastecimento(
      pedido({ ligado: true }, 'PUT'),
      outra.ctx,
      campanhaId,
    )
    expect(alheia.status).toBe(404)
    expect((await repo.obter(campanhaId))?.reabastecer).toBe(false)

    const semCidade = await criarCampanha(ctx, 'Sem cidade', [leads[1].id])
    expect((await repo.obter(semCidade.campanhaId))?.reabastecer).toBe(false)
    const recusada = await mudarReabastecimento(
      pedido({ ligado: true }, 'PUT'),
      ctx,
      semCidade.campanhaId,
    )
    expect(recusada.status).toBe(409)
  })
})
