// Rotas de busca, sem a sessão: banco em memória, Google Maps e WhatsApp simulados.
import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import { ErroDoProvedor } from '@shared/contratos/whatsapp'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { contaPronta, criarLeads } from '@shared/db/repos/campanhas/testes/apoio'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { repositorioDeLeads } from '@shared/db/repos/leads/leads'
import { semearReceita } from '@shared/db/repos/receita/testes/semear'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  fetchSimulado,
  provedorSimulado,
  respostaDoMaps,
  type LugarSimulado,
} from '@shared/places/testes/dubles'
import { eq } from 'drizzle-orm'
import { criarAdicional } from '@shared/db/repos/adicionais/testes/apoio'
import { daConta } from '@shared/db/dono'
import { leads } from '@shared/db/esquema'
import { instanciaConectada } from './servico'
import { editarNome, fazerBusca, listarBuscasAnteriores, reabrir } from './tratadores'
import type {
  BuscaAnterior,
  BuscaNaTela,
  BuscasAnterioresNaTela,
  ErroDaApi,
  NomeEditado,
} from './tipos'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

// Números próprios deste arquivo: o cache de verificação e as reservas são globais.
let serie = 70_000_000
function celular(): { exibido: string; banco: string } {
  serie += 1
  const oito = String(serie)
  return { exibido: `+55 11 9${oito.slice(0, 4)}-${oito.slice(4)}`, banco: `55119${oito}` }
}

function fixo(): { exibido: string; banco: string } {
  serie += 1
  const sete = String(serie).slice(-7)
  return { exibido: `+55 11 4${sete.slice(0, 3)}-${sete.slice(3)}`, banco: `55114${sete}` }
}

function pedido(corpo: unknown): Request {
  return new Request('https://pj-closer.teste/api/busca', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })
}

// Municípios próprios deste arquivo, no banco da Receita em memória.
let municipios = 71_000
async function municipio(nome: string, uf = 'SP'): Promise<string> {
  municipios += 1
  const codigo = String(municipios)
  await semearReceita(env.RECEITA, {
    municipios: [{ codigo, nome, uf, nomeNormalizado: nome.toLowerCase() }],
  })
  return codigo
}

/** Pedido de busca com a cidade escolhida na lista (o município é semeado na hora). */
async function pedidoEm(nicho: string, cidade: string, uf = 'SP'): Promise<Request> {
  return pedido({ nicho, municipio: await municipio(cidade, uf) })
}

/** O `textQuery` que foi ao Google na chamada pedida. */
function textoEnviado(chamadas: { init: RequestInit }[], i = 0): string {
  return (JSON.parse(String(chamadas[i]?.init.body)) as { textQuery: string }).textQuery
}

function dependencias(lugares: LugarSimulado[], comWhatsapp: string[], status = 200) {
  const maps = fetchSimulado(respostaDoMaps(lugares), status)
  const whatsapp = provedorSimulado(new Set(comWhatsapp))
  return {
    maps,
    whatsapp,
    deps: {
      provedor: whatsapp.provedor,
      receita: env.RECEITA,
      chaveDoMaps: 'chave-de-teste',
      fetch: maps.fetch,
    },
  }
}

describe('POST /api/busca', () => {
  it('devolve as empresas das mais avaliadas para as menos, com site ou sem, e sem telefone', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const [a, b, c, d, f] = [celular(), celular(), celular(), celular(), fixo()]
    const { deps, maps, whatsapp } = dependencias(
      [
        {
          id: 'sem-1',
          nome: 'Barbearia A',
          categoria: 'Barbearia',
          telefone: a.exibido,
          avaliacoes: 40,
        },
        {
          id: 'rede-1',
          nome: 'Barbearia B',
          telefone: b.exibido,
          site: 'https://instagram.com/b',
          avaliacoes: 5,
        },
        {
          id: 'site-1',
          nome: 'Barbearia C',
          telefone: c.exibido,
          site: 'https://c.com.br',
          avaliacoes: 90,
        },
        { id: 'sem-2', nome: 'Sem WhatsApp', telefone: d.exibido },
        { id: 'sem-3', nome: 'Só fixo', telefone: f.exibido },
      ],
      [a.banco, b.banco, c.banco],
    )

    const codigo = await municipio('Santo André')
    const resposta = await fazerBusca(
      pedido({ nicho: ' barbearia ', municipio: codigo }),
      { d1, contaId },
      deps,
    )
    expect(resposta.status).toBe(200)
    const corpo = (await resposta.json()) as BuscaNaTela

    expect(maps.chamadas).toHaveLength(1)
    // O Google recebe "nicho em Cidade, UF" (R7.5).
    expect(textoEnviado(maps.chamadas)).toBe('barbearia em Santo André, SP')
    // Sem filtro de site: quem tem site também é conferido; o fixo também.
    expect(whatsapp.chamadas).toEqual([
      { instancia, numeros: [a.banco, b.banco, c.banco, d.banco, f.banco] },
    ])
    expect(corpo).toMatchObject({
      nicho: 'barbearia',
      cidade: 'Santo André',
      reaberta: false,
      resultadosBrutos: 5,
      incompleta: false,
      verificacao: 'ok',
      semSite: false,
      funil: {
        comSite: 0,
        noFiltro: 5,
        semTelefone: 0,
        indisponiveis: 0,
        semWhatsapp: 2,
        naoConfirmadas: 0,
      },
    })
    expect(corpo).not.toHaveProperty('brutos')
    expect(corpo.empresas.map((e) => [e.nome, e.usada, e.whatsappConfirmado])).toEqual([
      ['Barbearia C', false, true],
      ['Barbearia A', false, true],
      ['Barbearia B', false, true],
    ])

    // A busca guarda o município, para a "última cidade" das duas buscas.
    const gravada = await repositorioDeLeads(d1, contaId).obterBusca(corpo.buscaId)
    expect(gravada).toMatchObject({
      fonte: 'google',
      cidade: 'Santo André',
      semSite: false,
      filtros: { fonte: 'google', municipio: codigo, semSite: false },
    })
    expect(corpo.empresas[1]).toMatchObject({
      categoria: 'Barbearia',
      cidade: 'Santo André',
      avaliacoes: 40,
    })
    const texto = JSON.stringify(corpo)
    expect(texto).not.toContain(a.banco)
    expect(texto).not.toContain('telefone')
    expect(texto).not.toContain('chave-de-teste')
  })

  it('"Só empresas sem site" tira quem tem site, gasta igual e fica guardada para a próxima', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const [a, b, c] = [celular(), celular(), celular()]
    const { deps, maps, whatsapp } = dependencias(
      [
        { id: 'f-sem', nome: 'Sem site', telefone: a.exibido, avaliacoes: 3 },
        {
          id: 'f-rede',
          nome: 'Só Instagram',
          telefone: b.exibido,
          site: 'https://instagram.com/b',
          avaliacoes: 5,
        },
        {
          id: 'f-site',
          nome: 'Com site',
          telefone: c.exibido,
          site: 'https://c.com.br',
          avaliacoes: 90,
        },
      ],
      [a.banco, b.banco, c.banco],
    )
    const repo = repositorioDeLeads(d1, contaId)
    const antes = await repo.contarBuscas(0, Date.now() + 1)
    const codigo = await municipio('Diadema')
    const resposta = await fazerBusca(
      pedido({ nicho: 'barbearia', municipio: codigo, semSite: true }),
      { d1, contaId },
      deps,
    )
    expect(resposta.status).toBe(200)
    const corpo = (await resposta.json()) as BuscaNaTela

    // A mesma chamada ao Google; quem tem site nem vai para a conferência de WhatsApp.
    expect(maps.chamadas).toHaveLength(1)
    expect(whatsapp.chamadas).toEqual([{ instancia, numeros: [a.banco, b.banco] }])
    expect(corpo.empresas.map((e) => e.nome)).toEqual(['Só Instagram', 'Sem site'])
    expect(corpo).toMatchObject({
      semSite: true,
      resultadosBrutos: 3,
      funil: { comSite: 1, noFiltro: 2 },
    })
    // A cota conta a busca como qualquer outra.
    expect(await repo.contarBuscas(0, Date.now() + 1)).toBe(antes + 1)
    expect(await repo.obterBusca(corpo.buscaId)).toMatchObject({
      semSite: true,
      chamadasAoMaps: 1,
      filtros: { fonte: 'google', municipio: codigo, semSite: true },
    })
    // A próxima busca abre com a opção marcada.
    expect(await repo.semSiteNaUltimaBusca()).toBe(true)

    // O limite: todas com site. A busca vem vazia, gasta igual e diz quantas ficaram de fora.
    const soComSite = dependencias(
      [
        {
          id: 'f-site-2',
          nome: 'Com site 2',
          telefone: celular().exibido,
          site: 'https://d.com.br',
        },
      ],
      [],
    )
    const vazia = (await (
      await fazerBusca(
        pedido({ nicho: 'barbearia', municipio: codigo, semSite: true }),
        { d1, contaId },
        soComSite.deps,
      )
    ).json()) as BuscaNaTela
    expect(vazia.empresas).toEqual([])
    expect(vazia.funil).toMatchObject({ comSite: 1, noFiltro: 0 })
    expect(soComSite.whatsapp.chamadas).toEqual([])
    expect(await repo.contarBuscas(0, Date.now() + 1)).toBe(antes + 2)
  })

  it('cidades de mesmo nome não se confundem: a UF vai junto para o Google', async () => {
    const { d1, contaId } = await contaPronta()
    const { deps, maps } = dependencias([], [])
    const resposta = await fazerBusca(
      await pedidoEm('padaria', 'Bom Jesus', 'PI'),
      { d1, contaId },
      deps,
    )
    expect(resposta.status).toBe(200)
    expect(textoEnviado(maps.chamadas)).toBe('padaria em Bom Jesus, PI')
  })

  it('cidade fora da lista é recusada antes da cota e do Google', async () => {
    const { d1, contaId } = await contaPronta()
    const { deps, maps } = dependencias([], [])
    const resposta = await fazerBusca(
      pedido({ nicho: 'padaria', municipio: '99999999' }),
      { d1, contaId },
      deps,
    )
    expect(resposta.status).toBe(400)
    expect(((await resposta.json()) as ErroDaApi).erro).toContain('Escolha a cidade na lista')
    expect(maps.chamadas).toHaveLength(0)
    expect(await repositorioDeLeads(d1, contaId).contarBuscas(0, Date.now() + 1)).toBe(0)
  })

  it('marca como usada a empresa que já está em campanha', async () => {
    const { d1, contaId } = await contaPronta()
    const [a, b] = [celular(), celular()]
    const lugares = [
      { id: 'u-1', nome: 'Já na fila', telefone: a.exibido, avaliacoes: 9 },
      { id: 'u-2', nome: 'Livre', telefone: b.exibido, avaliacoes: 1 },
    ]
    const primeira = dependencias(lugares, [a.banco, b.banco])
    const corpo1 = (await (
      await fazerBusca(await pedidoEm('pet shop', 'Diadema'), { d1, contaId }, primeira.deps)
    ).json()) as BuscaNaTela
    await repositorioDeCampanhas(d1, contaId).criar(
      { nome: 'Pet', estilo: 'direto', leadIds: [corpo1.empresas[0].id] },
      Date.now(),
    )

    const segunda = dependencias(lugares, [a.banco, b.banco])
    const corpo2 = (await (
      await fazerBusca(await pedidoEm('pet shop', 'Diadema'), { d1, contaId }, segunda.deps)
    ).json()) as BuscaNaTela
    expect(corpo2.empresas.map((e) => [e.nome, e.usada])).toEqual([
      ['Já na fila', true],
      ['Livre', false],
    ])
    // os dois números já estavam no cache: nenhuma consulta nova ao WhatsApp
    expect(segunda.whatsapp.chamadas).toEqual([])
  })

  it('sem número conectado não roda e não gasta chamada ao Google', async () => {
    const d1 = bancoDeTeste()
    const semNumero = await criarContaDeTeste(d1, 'busca-sem-numero')
    const aguardando = await criarContaDeTeste(d1, 'busca-aguardando')
    await repositorioDeConexoes(d1, aguardando, vendedorPrincipalDa(aguardando)).registrar(
      { instancia: 'inst-qr' },
      Date.now(),
    )

    for (const contaId of [semNumero, aguardando]) {
      const { deps, maps } = dependencias([{ id: 'n-1', telefone: celular().exibido }], [])
      const resposta = await fazerBusca(
        await pedidoEm('barbearia', 'Santos'),
        { d1, contaId },
        deps,
      )
      expect(resposta.status).toBe(409)
      const corpo = (await resposta.json()) as ErroDaApi
      expect(corpo.codigo).toBe('sem_conexao')
      expect(corpo.erro).toContain('Conecte o seu número')
      expect(maps.chamadas).toHaveLength(0)
    }
  })

  it('recusa pedido inválido com mensagem para a tela', async () => {
    const { d1, contaId } = await contaPronta()
    const { deps, maps } = dependencias([], [])
    const casos: [unknown, string][] = [
      [{ nicho: '', municipio: '7107' }, 'Diga que tipo de empresa você procura.'],
      [{ nicho: 'barbearia' }, 'Escolha a cidade na lista.'],
      // O texto da cidade não vale mais: só o código do município escolhido na lista.
      [{ nicho: 'barbearia', cidade: 'Santos' }, 'Escolha a cidade na lista.'],
      [{ nicho: 'barbearia', municipio: 'Santos / SP' }, 'Escolha a cidade na lista.'],
      ['{não é json', 'Não entendemos o pedido. Atualize a página e tente de novo.'],
    ]
    for (const [corpo, mensagem] of casos) {
      const resposta = await fazerBusca(pedido(corpo), { d1, contaId }, deps)
      expect(resposta.status).toBe(400)
      expect(((await resposta.json()) as ErroDaApi).erro).toBe(mensagem)
    }
    expect(maps.chamadas).toHaveLength(0)
  })

  it('traduz as falhas do Google Maps e do WhatsApp sem expor detalhe técnico', async () => {
    const { d1, contaId } = await contaPronta()

    const semChave = dependencias([], [])
    const r1 = await fazerBusca(
      await pedidoEm('barbearia', 'Santos'),
      { d1, contaId },
      { ...semChave.deps, chaveDoMaps: undefined },
    )
    expect(r1.status).toBe(502)
    const c1 = (await r1.json()) as ErroDaApi
    expect(c1.codigo).toBe('maps')
    expect(c1.erro).not.toContain('GOOGLE_MAPS_API_KEY')

    const limite = dependencias([], [], 429)
    const r2 = await fazerBusca(await pedidoEm('barbearia', 'Santos'), { d1, contaId }, limite.deps)
    expect(r2.status).toBe(429)
    expect(((await r2.json()) as ErroDaApi).erro).toContain('Muitas buscas')
  })

  it('falha do WhatsApp não zera a busca: as empresas vêm como "WhatsApp não confirmado"', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { d1, contaId } = await contaPronta()
      const comLugar = dependencias(
        [{ id: 'w-1', nome: 'Por confirmar', telefone: celular().exibido }],
        [],
      )
      const resposta = await fazerBusca(
        await pedidoEm('barbearia', 'Santos'),
        { d1, contaId },
        {
          ...comLugar.deps,
          provedor: {
            verificarNumeros: async () => {
              throw new ErroDoProvedor('indisponivel', 'HTTP 503 do provedor', true, 503)
            },
          },
        },
      )
      expect(resposta.status).toBe(200)
      const corpo = (await resposta.json()) as BuscaNaTela
      expect(corpo.verificacao).toBe('falhou')
      expect(corpo.empresas.map((e) => [e.nome, e.usada, e.whatsappConfirmado])).toEqual([
        ['Por confirmar', false, false],
      ])
      // Só o número isolado: os UUIDs da resposta podem conter "503" por acaso (ex.: ...be503).
      expect(JSON.stringify(corpo)).not.toMatch(/503/)

      // pode ser posta em campanha
      const criada = await repositorioDeCampanhas(d1, contaId).criar(
        { nome: 'Por confirmar', estilo: 'direto', leadIds: [corpo.empresas[0].id] },
        Date.now(),
      )
      expect(criada.adicionados).toBe(1)
    } finally {
      erros.mockRestore()
    }
  })
})

describe('empresa sem WhatsApp', () => {
  it('é descartada: não aparece, não é gravada e não deixa busca para reabrir (issue #279)', async () => {
    const { d1, contaId } = await contaPronta()
    const numeros = [fixo(), fixo()]
    const lugares = numeros.map((n, i) => ({
      id: `sem-zap-${n.banco}`,
      nome: `Oficina ${i + 1}`,
      categoria: 'Oficina mecânica',
      telefone: n.exibido,
      avaliacoes: 2 - i,
    }))
    const { deps } = dependencias(lugares, [])
    const busca = (await (
      await fazerBusca(await pedidoEm('oficina', 'Mauá'), { d1, contaId }, deps)
    ).json()) as BuscaNaTela
    expect(busca.empresas).toEqual([])
    expect(busca.funil).toMatchObject({ noFiltro: 2, semWhatsapp: 2 })
    expect(busca).not.toHaveProperty('paraContatoManual')
    expect(
      await repositorioDeLeads(d1, contaId).porLugares(lugares.map((lugar) => lugar.id)),
    ).toEqual([])
    const anteriores = (await (await listarBuscasAnteriores({ d1, contaId })).json()) as {
      buscas: BuscaAnterior[]
    }
    expect(anteriores.buscas).toEqual([])
  })
})

describe('buscas anteriores', () => {
  it('lista só buscas com empresas não usadas e reabre sem as usadas', async () => {
    const { d1, contaId } = await contaPronta()
    const usados = await criarLeads(d1, contaId, 2, { prefixo: 'Usada' })
    const livres = await criarLeads(d1, contaId, 3, { prefixo: 'Livre' })
    const campanhas = repositorioDeCampanhas(d1, contaId)
    await campanhas.criar(
      { nome: 'Tudo', estilo: 'direto', leadIds: [...usados.map((l) => l.id), livres[0].id] },
      Date.now(),
    )
    await repositorioDeLeads(d1, contaId).marcarAbordado(livres[1].id, Date.now())

    const lista = await listarBuscasAnteriores({ d1, contaId })
    const { buscas } = (await lista.json()) as { buscas: BuscaAnterior[] }
    expect(buscas).toHaveLength(1)
    expect(buscas[0]).toMatchObject({
      buscaId: livres[0].buscaId,
      nicho: 'salão',
      cidade: 'Campinas',
      naoUsadas: 1,
    })

    const reaberta = await reabrir({ d1, contaId }, buscas[0].buscaId)
    expect(reaberta.status).toBe(200)
    const corpo = (await reaberta.json()) as BuscaNaTela
    expect(corpo).toMatchObject({ reaberta: true, resultadosBrutos: 3 })
    expect(corpo.empresas.map((e) => e.id)).toEqual([livres[2].id])
    expect(JSON.stringify(corpo)).not.toContain(livres[2].telefone)
  })

  it('empresa tirada da fila volta a aparecer', async () => {
    const { d1, contaId } = await contaPronta()
    const [lead] = await criarLeads(d1, contaId, 1)
    const campanhas = repositorioDeCampanhas(d1, contaId)
    const { campanha } = await campanhas.criar(
      { nome: 'Uma', estilo: 'direto', leadIds: [lead.id] },
      Date.now(),
    )
    const antes = (await (await listarBuscasAnteriores({ d1, contaId })).json()) as {
      buscas: BuscaAnterior[]
    }
    expect(antes.buscas).toEqual([])

    await campanhas.removerLeadDaFila(campanha.id, lead.id)
    const depois = (await (await listarBuscasAnteriores({ d1, contaId })).json()) as {
      buscas: BuscaAnterior[]
    }
    expect(depois.buscas.map((b) => b.naoUsadas)).toEqual([1])
  })

  it('não mostra nem reabre busca de outra conta', async () => {
    const dona = await contaPronta()
    const [lead] = await criarLeads(dona.d1, dona.contaId, 1)
    const outra = await contaPronta()

    const lista = (await (
      await listarBuscasAnteriores({ d1: outra.d1, contaId: outra.contaId })
    ).json()) as { buscas: BuscaAnterior[] }
    expect(lista.buscas).toEqual([])

    const resposta = await reabrir({ d1: outra.d1, contaId: outra.contaId }, lead.buscaId ?? '')
    expect(resposta.status).toBe(404)
  })
})

describe('busca com vendedores', () => {
  it('aceita qualquer vendedor conectado e mostra a empresa com o vendedor dono (mesmo CNPJ)', async () => {
    const { d1, contaId } = await contaPronta()
    const principal = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    await principal.registrarEstado({ estado: 'desconectada' }, Date.now())
    expect(await instanciaConectada(d1, contaId)).toBeNull()
    // Até o contract da V1, o índice antigo aceita uma conexão viva por conta: o principal fica
    // sem número.
    await principal.marcarRemovida((await principal.obterAtiva())!.id, Date.now())
    const adicional = await criarAdicional(d1, contaId, { criadoEm: Date.now(), nome: 'Marketing' })
    const doAdicional = repositorioDeConexoes(d1, contaId, adicional)
    await doAdicional.registrar({ instancia: `pj-closer-${contaId}-2` }, Date.now())
    await doAdicional.registrarEstado({ estado: 'conectada' }, Date.now())
    expect(await instanciaConectada(d1, contaId)).toBe(`pj-closer-${contaId}-2`)

    const [abordada, mesmaEmpresa] = await criarLeads(d1, contaId, 2)
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(leads, { cnpj: '11222333000181' })
    await escopo.atualizar(
      leads,
      { abordadoEm: Date.now(), vendedorId: adicional },
      eq(leads.id, abordada.id),
    )
    const reaberta = (await (
      await reabrir({ d1, contaId }, abordada.buscaId ?? '')
    ).json()) as BuscaNaTela
    expect(reaberta.empresas.map((e) => [e.id, e.comVendedor])).toEqual([
      [mesmaEmpresa.id, { id: adicional, nome: 'Marketing' }],
    ])
  })
})

describe('nome da empresa e padrão do "sem site" (temas 2 e 9)', () => {
  function pedidoDeNome(nome: unknown): Request {
    return new Request('https://pj-closer.teste/api/busca/empresas/x/nome', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome }),
    })
  }

  it('edita o nome da empresa da conta, recusa link e não acha empresa de outra conta', async () => {
    const { d1, contaId } = await contaPronta()
    const outra = await contaPronta()
    const [lead] = await criarLeads(d1, contaId, 1, { prefixo: 'Barbearia' })

    const recusa = await editarNome(
      pedidoDeNome('www.patron.exemplo.com'),
      { d1, contaId },
      lead!.id,
    )
    expect(recusa.status).toBe(400)
    const alheia = await editarNome(pedidoDeNome('Patron'), outra, lead!.id)
    expect(alheia.status).toBe(404)

    const resposta = await editarNome(
      pedidoDeNome('  Barbearia  El Patron '),
      { d1, contaId },
      lead!.id,
    )
    expect(resposta.status).toBe(200)
    expect((await resposta.json()) as NomeEditado).toEqual({
      id: lead!.id,
      nomeNaConversa: 'Barbearia El Patron',
      nomeEditado: true,
    })
  })

  it('a primeira busca abre com "sem site" ligado só para quem vende site', async () => {
    const { d1, contaId } = await contaPronta()
    const padrao = async () =>
      ((await (await listarBuscasAnteriores({ d1, contaId })).json()) as BuscasAnterioresNaTela)
        .semSitePadrao
    // O perfil de teste cria sites.
    expect(await padrao()).toBe(true)
    await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).salvarTrilha(
      'outra',
      Date.now(),
    )
    expect(await padrao()).toBe(false)
  })
})
