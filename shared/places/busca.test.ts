import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { IdConta } from '../contratos/conta'
import type { ModeloDeIA } from '../contratos/ia'
import { DIA_MS } from '../contratos/tempo'
import { ErroDoProvedor } from '../contratos/whatsapp'
import { repositorioDeLeads } from '../db/repos/leads/leads'
import { cacheDeVerificacao } from '../db/repos/leads/verificacoes'
import { repositorioDeOcultos } from '../db/repos/ocultos/ocultos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../db/repos/protecao/protecao'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { buscarLeads, ErroDaBusca, type PedidoDeBusca } from './busca'
import { ErroDoMaps } from './places'
import {
  fetchPaginado,
  fetchSimulado,
  provedorSimulado,
  respostaDoMaps,
  type LugarSimulado,
} from './testes/dubles'
import { calcularPrioridade } from './prioridade'

const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)

// Cada teste usa números próprios: o cache e as tabelas globais são compartilhados no arquivo.
let serie = 10_000_000
function celular(): { exibido: string; banco: string } {
  serie += 1
  const oito = String(serie).padStart(8, '0').slice(-8)
  return { exibido: `+55 11 9${oito.slice(0, 4)}-${oito.slice(4)}`, banco: `55119${oito}` }
}

function fixo(): { exibido: string; banco: string } {
  serie += 1
  const sete = String(serie).padStart(7, '0').slice(-7)
  return { exibido: `+55 11 3${sete.slice(0, 3)}-${sete.slice(3)}`, banco: `55113${sete}` }
}

function range(de: number, ate: number): number[] {
  return Array.from({ length: ate - de }, (_, i) => de + i)
}

interface Cenario {
  contaId: IdConta
  lugares: LugarSimulado[]
  comWhatsapp: Set<string>
  pedido?: Partial<PedidoDeBusca>
  instancia?: string | null
  agora?: number
}

async function rodar(cenario: Cenario) {
  const maps = fetchSimulado(respostaDoMaps(cenario.lugares))
  const whatsapp = provedorSimulado(cenario.comWhatsapp)
  const resultado = await buscarLeads(
    {
      d1: bancoDeTeste(),
      contaId: cenario.contaId,
      provedor: whatsapp.provedor,
      instancia: cenario.instancia === undefined ? 'instancia-da-conta' : cenario.instancia,
      chaveDoMaps: 'chave-de-teste',
      fetch: maps.fetch,
      agora: () => cenario.agora ?? AGORA,
    },
    { nicho: 'barbearia', cidade: 'São Paulo', ...cenario.pedido },
  )
  return { resultado, maps, whatsapp }
}

describe('buscarLeads', () => {
  it('devolve os telefones com WhatsApp, das mais avaliadas para as menos, e grava o mínimo do lead', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const [a, b, c, d, e] = [celular(), celular(), celular(), celular(), celular()]
    const { resultado, maps, whatsapp } = await rodar({
      contaId,
      lugares: [
        {
          id: 'poucas',
          nome: 'Poucas Avaliações',
          categoria: 'Barbearia',
          telefone: a.exibido,
          avaliacoes: 3,
        },
        {
          id: 'muitas',
          nome: 'Barbearia Muitas Avaliações - Corte e Barba | São Paulo',
          categoria: 'Barbearia',
          telefone: b.exibido,
          avaliacoes: 90,
        },
        { id: 'site', telefone: c.exibido, site: 'https://site.com.br', avaliacoes: 500 },
        { id: 'sem-zap', telefone: d.exibido },
        { id: 'fixo', telefone: '+55 11 3456-7890' },
        { id: 'sem-telefone' },
        { id: 'fechada', telefone: e.exibido, situacao: 'CLOSED_PERMANENTLY' },
      ],
      comWhatsapp: new Set([a.banco, b.banco, c.banco]),
    })

    expect(maps.chamadas).toHaveLength(1)
    // um único lote no provedor, com todos os telefones (celular e fixo), pela conexão da conta
    expect(whatsapp.chamadas).toEqual([
      {
        instancia: 'instancia-da-conta',
        numeros: [a.banco, b.banco, c.banco, d.banco, '551134567890'],
      },
    ])
    // ordem por porte: de 5 a 300 avaliações, depois menos de 5, depois mais de 300
    expect(resultado.leads.map((l) => l.lugarId)).toEqual(['muitas', 'poucas', 'site'])
    expect(resultado.leads[0]).toMatchObject({
      contaId,
      buscaId: resultado.buscaId,
      lugarId: 'muitas',
      // O nome do Google fica como veio e o nicho buscado é gravado; nome para conversa e gênero
      // ficam nulos, para a IA preencher (temas 9 e 2 das melhorias do feedback).
      nome: 'Barbearia Muitas Avaliações - Corte e Barba | São Paulo',
      nomeNaConversa: null,
      generoDoNome: null,
      nichoDaBusca: 'barbearia',
      telefone: b.banco,
      categoria: 'Barbearia',
      cidade: 'São Paulo',
      temSite: false,
      avaliacoes: 90,
      prioridade: calcularPrioridade({ avaliacoes: 90 }),
      abordadoEm: null,
    })
    // a classificação de site continua gravada no lead, como contexto para a IA
    expect(resultado.leads[2]).toMatchObject({ classificacaoDeSite: 'com_site', temSite: true })
    expect(resultado.leads.every((l) => l.whatsapp === 'confirmado')).toBe(true)
    // sem WhatsApp em nenhum número: descartadas, sem gravar (issue #279)
    expect(await repositorioDeLeads(d1, contaId).porLugares(['fixo', 'sem-zap'])).toEqual([])
    expect(resultado.resultadosBrutos).toBe(6)
    expect(resultado.numerosVerificados).toBe(5)
    expect(resultado.verificacao).toBe('ok')
    expect(resultado.funil).toEqual({
      comSite: 0,
      noFiltro: 6,
      semTelefone: 1,
      indisponiveis: 0,
      semWhatsapp: 2,
      naoConfirmadas: 0,
    })
    expect(resultado).not.toHaveProperty('totais')

    const repo = repositorioDeLeads(bancoDeTeste(), contaId)
    expect(await repo.obterBusca(resultado.buscaId)).toMatchObject({
      nicho: 'barbearia',
      cidade: 'São Paulo',
      fonte: 'google',
      semSite: false,
      filtros: { fonte: 'google' },
      resultadosBrutos: 6,
      resultadosAproveitaveis: 3,
      numerosVerificados: 5,
      verificacao: 'ok',
    })
    expect(await repo.contarBuscasNoMes(AGORA)).toBe(1)
  })

  it('com a UF, o Google recebe "nicho em Cidade, UF" e a busca guarda o município', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { resultado, maps } = await rodar({
      contaId,
      lugares: [],
      comWhatsapp: new Set(),
      pedido: { cidade: 'Santo André', uf: 'sp', municipio: '7107' },
    })
    const corpo = JSON.parse(String(maps.chamadas[0]?.init.body)) as { textQuery: string }
    expect(corpo.textQuery).toBe('barbearia em Santo André, SP')
    expect(
      await repositorioDeLeads(bancoDeTeste(), contaId).obterBusca(resultado.buscaId),
    ).toMatchObject({ cidade: 'Santo André', filtros: { fonte: 'google', municipio: '7107' } })
  })

  it('sem filtro de site: sem site, só rede social e com site entram juntos, por porte', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const [a, b, c, d] = [celular(), celular(), celular(), celular()]
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [
        { id: 'insta', telefone: a.exibido, site: 'https://instagram.com/x', avaliacoes: 900 },
        { id: 'sem', telefone: b.exibido, avaliacoes: 1 },
        { id: 'proprio', telefone: c.exibido, site: 'https://x.com.br', avaliacoes: 50 },
        { id: 'bio', telefone: d.exibido, site: 'https://linktr.ee/x', avaliacoes: 5 },
      ],
      comWhatsapp: new Set([a.banco, b.banco, c.banco, d.banco]),
    })
    expect(whatsapp.chamadas[0]?.numeros).toEqual([a.banco, b.banco, c.banco, d.banco])
    expect(resultado.leads.map((l) => [l.lugarId, l.classificacaoDeSite])).toEqual([
      ['proprio', 'com_site'],
      ['bio', 'so_rede_social'],
      ['sem', 'sem_site'],
      ['insta', 'so_rede_social'],
    ])
    expect(resultado.chamadasAoMaps).toBe(1)
  })

  it('pagina até 60, não repete lugar e registra as chamadas e os totais por grupo na busca', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const numeros = Array.from({ length: 50 }, () => celular())
    const lugar = (i: number): LugarSimulado => ({
      id: `l${i}`,
      telefone: numeros[i].exibido,
      ...(i % 5 === 0 ? { site: 'https://wa.me/55' } : {}),
      ...(i % 5 === 1 ? { site: `https://empresa${i}.com.br` } : {}),
      avaliacoes: i,
    })
    const paginas = [
      { ...(respostaDoMaps(range(0, 20).map(lugar)) as object), nextPageToken: 't2' },
      // a segunda página repete os lugares l18 e l19
      { ...(respostaDoMaps(range(18, 38).map(lugar)) as object), nextPageToken: 't3' },
      respostaDoMaps(range(38, 50).map(lugar)),
    ]
    const maps = fetchPaginado(paginas)
    const whatsapp = provedorSimulado(new Set(numeros.map((n) => n.banco)))
    const resultado = await buscarLeads(
      {
        d1: bancoDeTeste(),
        contaId,
        provedor: whatsapp.provedor,
        instancia: 'i',
        chaveDoMaps: 'k',
        fetch: maps.fetch,
        agora: () => AGORA,
      },
      { nicho: 'clínica de estética', cidade: 'Santo André' },
    )
    expect(maps.chamadas).toHaveLength(3)
    expect(whatsapp.chamadas).toHaveLength(1)
    expect(resultado.resultadosBrutos).toBe(50)
    expect(resultado.chamadasAoMaps).toBe(3)
    // todos os 50, do mais avaliado para o menos, sem separar por site
    expect(resultado.leads).toHaveLength(50)
    expect(resultado.leads.map((l) => l.avaliacoes)).toEqual(range(0, 50).reverse())

    // Os totais por grupo continuam gravados na busca (o painel lê), mas a tela não mostra.
    expect(
      await repositorioDeLeads(bancoDeTeste(), contaId).obterBusca(resultado.buscaId),
    ).toMatchObject({
      chamadasAoMaps: 3,
      resultadosBrutos: 50,
      resultadosSemSite: 30,
      resultadosSoRedeSocial: 10,
      resultadosAproveitaveis: 50,
    })
  })

  it('celular de outro país fica de fora mesmo com dígitos de celular brasileiro', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [{ id: 'fora', telefone: '+1 11 98765-4321' }],
      comWhatsapp: new Set(),
    })
    expect(whatsapp.chamadas).toHaveLength(0)
    expect(resultado.leads).toEqual([])
  })

  it('bloqueio gravado sem o nono dígito (como vem do WhatsApp) também exclui da busca', async () => {
    const d1 = bancoDeTeste()
    const [conta, outra] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const [a, b] = [celular(), celular()]
    await repositorioDeBloqueios(d1).bloquear(`5511${a.banco.slice(-8)}`, 'recusa', outra, AGORA)
    await repositorioDeReservas(d1).reservar(`+55 (11) ${b.banco.slice(4)}`, outra, AGORA)
    const { whatsapp, resultado } = await rodar({
      contaId: conta,
      lugares: [
        { id: 'a', telefone: a.exibido },
        { id: 'b', telefone: b.exibido },
      ],
      comWhatsapp: new Set([a.banco, b.banco]),
    })
    expect(whatsapp.chamadas).toHaveLength(0)
    expect(resultado.leads).toEqual([])
  })

  it('usa o cache global de 30 dias: número verificado por outra conta não é consultado de novo', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const [a, b] = [celular(), celular()]
    const lugares = [
      { id: 'a', telefone: a.exibido },
      { id: 'b', telefone: b.exibido },
    ]
    const comWhatsapp = new Set([a.banco])

    const primeira = await rodar({ contaId: contaA, lugares, comWhatsapp })
    expect(primeira.whatsapp.chamadas).toHaveLength(1)

    const segunda = await rodar({
      contaId: contaB,
      lugares,
      comWhatsapp,
      agora: AGORA + 29 * DIA_MS,
    })
    expect(segunda.whatsapp.chamadas).toHaveLength(0)
    expect(segunda.resultado.numerosVerificados).toBe(0)
    expect(segunda.resultado.leads.map((l) => l.lugarId)).toEqual(['a'])

    // passou dos 30 dias: consulta de novo, num lote só
    const terceira = await rodar({
      contaId: contaB,
      lugares,
      comWhatsapp,
      agora: AGORA + 31 * DIA_MS,
    })
    expect(terceira.whatsapp.chamadas).toEqual([
      { instancia: 'instancia-da-conta', numeros: [a.banco, b.banco] },
    ])
  })

  it('consulta só o que falta no cache', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const [a, b] = [celular(), celular()]
    await cacheDeVerificacao(d1).gravar(
      [{ telefone: a.banco, temWhatsapp: true, jid: null }],
      AGORA,
    )
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [
        { id: 'a', telefone: a.exibido },
        { id: 'b', telefone: b.exibido },
      ],
      comWhatsapp: new Set([b.banco]),
    })
    expect(whatsapp.chamadas).toEqual([{ instancia: 'instancia-da-conta', numeros: [b.banco] }])
    expect(resultado.leads.map((l) => l.lugarId).sort()).toEqual(['a', 'b'])
  })

  it('exclui bloqueados, reservados por outra conta e fechados; mantém a reserva da própria conta', async () => {
    const d1 = bancoDeTeste()
    const [conta, outra] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const [bloqueado, deOutra, minha, fechadoPorMim, vencida] = [
      celular(),
      celular(),
      celular(),
      celular(),
      celular(),
    ]
    const reservas = repositorioDeReservas(d1)
    await repositorioDeBloqueios(d1).bloquear(bloqueado.banco, 'recusa', outra, AGORA)
    await reservas.reservar(deOutra.banco, outra, AGORA - DIA_MS)
    await reservas.reservar(minha.banco, conta, AGORA - DIA_MS)
    await reservas.reservar(fechadoPorMim.banco, conta, AGORA - DIA_MS)
    await reservas.fechar(fechadoPorMim.banco, conta, AGORA - DIA_MS)
    await reservas.reservar(vencida.banco, outra, AGORA - 8 * DIA_MS)

    const todos = [bloqueado, deOutra, minha, fechadoPorMim, vencida]
    const { resultado, whatsapp } = await rodar({
      contaId: conta,
      lugares: todos.map((n, i) => ({ id: `l${i}`, telefone: n.exibido })),
      comWhatsapp: new Set(todos.map((n) => n.banco)),
    })
    // os excluídos nem chegam ao provedor
    expect(whatsapp.chamadas[0]?.numeros).toEqual([minha.banco, vencida.banco])
    expect(resultado.leads.map((l) => l.telefone).sort()).toEqual(
      [minha.banco, vencida.banco].sort(),
    )
  })

  it('empresa que a conta excluiu não volta: pelo número, pelo lugar (com outro número) e só naquela conta', async () => {
    const d1 = bancoDeTeste()
    const [conta, outra] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const [peloNumero, peloLugar, livre] = [celular(), celular(), celular()]
    const ocultos = repositorioDeOcultos(d1, conta)
    await ocultos.ocultar({ telefone: peloNumero.banco, lugarId: null, nome: 'A' }, AGORA)
    await ocultos.ocultar({ telefone: null, lugarId: 'l1', nome: 'B' }, AGORA)
    const lugares = [peloNumero, peloLugar, livre].map((n, i) => ({
      id: `l${i}`,
      telefone: n.exibido,
    }))
    const comWhatsapp = new Set([peloNumero, peloLugar, livre].map((n) => n.banco))

    const daConta = await rodar({ contaId: conta, lugares, comWhatsapp })
    expect(daConta.resultado.leads.map((l) => l.telefone)).toEqual([livre.banco])
    // Ocultar vale só para aquela conta.
    const daOutra = await rodar({ contaId: outra, lugares, comWhatsapp })
    expect(daOutra.resultado.leads).toHaveLength(3)
  })

  it('o mesmo número em dois lugares vira um lead só', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const a = celular()
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [
        { id: 'matriz', telefone: a.exibido },
        { id: 'filial', telefone: a.exibido },
      ],
      comWhatsapp: new Set([a.banco]),
    })
    expect(whatsapp.chamadas[0]?.numeros).toEqual([a.banco])
    expect(resultado.leads.map((l) => l.lugarId)).toEqual(['matriz'])
  })

  it('aceita a resposta do provedor sem o nono dígito', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const a = celular()
    const maps = fetchSimulado(respostaDoMaps([{ id: 'a', telefone: a.exibido }]))
    const semNono = `5511${a.banco.slice(-8)}`
    const whatsapp = provedorSimulado(new Set(), () => ({
      numero: semNono,
      temWhatsApp: true,
      jid: `${semNono}@s.whatsapp.net`,
    }))
    const resultado = await buscarLeads(
      {
        d1: bancoDeTeste(),
        contaId,
        provedor: whatsapp.provedor,
        instancia: 'i',
        chaveDoMaps: 'k',
        fetch: maps.fetch,
        agora: () => AGORA,
      },
      { nicho: 'x', cidade: 'y' },
    )
    expect(resultado.leads.map((l) => l.telefone)).toEqual([a.banco])
    expect(
      (await cacheDeVerificacao(bancoDeTeste()).validas([a.banco], AGORA)).get(a.banco),
    ).toMatchObject({
      temWhatsapp: true,
    })
  })

  it('lead que a conta já tinha é mantido como estava', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const a = celular()
    const comWhatsapp = new Set([a.banco])
    const primeira = await rodar({
      contaId,
      lugares: [{ id: 'a', nome: 'Antigo', telefone: a.exibido }],
      comWhatsapp,
    })
    const segunda = await rodar({
      contaId,
      lugares: [{ id: 'a', nome: 'Novo Nome', telefone: a.exibido }],
      comWhatsapp,
      agora: AGORA + 1000,
    })
    expect(segunda.resultado.leads).toHaveLength(1)
    expect(segunda.resultado.leads[0]).toMatchObject({
      id: primeira.resultado.leads[0]?.id,
      nome: 'Antigo',
    })
  })

  it('nenhum candidato: não chama o provedor e registra a busca mesmo assim', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [{ id: 'sem-telefone' }, { id: 'incompleto', telefone: '3456-7890' }],
      comWhatsapp: new Set(),
    })
    expect(whatsapp.chamadas).toHaveLength(0)
    expect(resultado.leads).toEqual([])
    expect(resultado.funil).toMatchObject({ noFiltro: 2, semTelefone: 2 })
    expect(await repositorioDeLeads(bancoDeTeste(), contaId).contarBuscasNoMes(AGORA)).toBe(1)
  })

  it('sem conexão da conta: recusa antes de gastar a chamada ao Google', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const maps = fetchSimulado(respostaDoMaps([]))
    const whatsapp = provedorSimulado(new Set())
    const erro = await buscarLeads(
      {
        d1: bancoDeTeste(),
        contaId,
        provedor: whatsapp.provedor,
        instancia: null,
        chaveDoMaps: 'k',
        fetch: maps.fetch,
      },
      { nicho: 'x', cidade: 'y' },
    ).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDaBusca)
    expect((erro as ErroDaBusca).codigo).toBe('sem_conexao')
    expect(maps.chamadas).toHaveLength(0)
    expect(await repositorioDeLeads(bancoDeTeste(), contaId).contarBuscasNoMes(Date.now())).toBe(0)
  })

  it('pedido sem nicho ou cidade é recusado', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const erro = await rodar({
      contaId,
      lugares: [],
      comWhatsapp: new Set(),
      pedido: { nicho: '  ' },
    }).catch((e: unknown) => e)
    expect((erro as ErroDaBusca).codigo).toBe('pedido_invalido')
  })

  it('falha do Google não registra uso de busca', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const maps = fetchSimulado({ error: { message: 'negado' } }, 403)
    const erro = await buscarLeads(
      {
        d1: bancoDeTeste(),
        contaId,
        provedor: provedorSimulado(new Set()).provedor,
        instancia: 'i',
        chaveDoMaps: 'k',
        fetch: maps.fetch,
        agora: () => AGORA,
      },
      { nicho: 'x', cidade: 'y' },
    ).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDoMaps)
    expect(await repositorioDeLeads(bancoDeTeste(), contaId).contarBuscasNoMes(AGORA)).toBe(0)
  })
})

describe('buscarLeads: verificação que falha, fixo, vários números e contato manual', () => {
  let erros: MockInstance<typeof console.error>
  beforeEach(() => {
    erros = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    erros.mockRestore()
  })

  it('provedor que falha: a busca não zera, as empresas saem como "não confirmado" e nada vai ao cache', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const [a, b] = [celular(), celular()]
    const maps = fetchSimulado(
      respostaDoMaps([
        { id: 'a', telefone: a.exibido, avaliacoes: 9 },
        { id: 'b', telefone: b.exibido, avaliacoes: 1 },
      ]),
    )
    const simulado = provedorSimulado(new Set())
    simulado.provedor.verificarNumeros = async () => {
      throw new ErroDoProvedor('indisponivel', 'provedor fora do ar', true, 503)
    }
    const resultado = await buscarLeads(
      {
        d1,
        contaId,
        provedor: simulado.provedor,
        instancia: 'i',
        chaveDoMaps: 'k',
        fetch: maps.fetch,
        agora: () => AGORA,
      },
      { nicho: 'x', cidade: 'y' },
    )

    expect(resultado.verificacao).toBe('falhou')
    expect(resultado.leads.map((l) => [l.lugarId, l.whatsapp])).toEqual([
      ['a', 'nao_confirmado'],
      ['b', 'nao_confirmado'],
    ])
    expect(resultado.numerosVerificados).toBe(0)
    expect(resultado.funil.naoConfirmadas).toBe(2)

    const repo = repositorioDeLeads(d1, contaId)
    expect(await repo.obterBusca(resultado.buscaId)).toMatchObject({
      verificacao: 'falhou',
      resultadosAproveitaveis: 2,
    })
    // podem ser selecionadas e postas em campanha
    expect((await repo.listarLivresDaBusca(resultado.buscaId)).map((l) => l.lugarId)).toEqual([
      'a',
      'b',
    ])
    expect((await cacheDeVerificacao(d1).validas([a.banco, b.banco], AGORA)).size).toBe(0)
    expect(erros).toHaveBeenCalledWith(
      expect.stringContaining('verificação de WhatsApp falhou'),
      expect.objectContaining({ evento: 'busca_verificacao_falhou', buscaId: resultado.buscaId }),
    )
  })

  it('provedor que não responde alguns números: só eles ficam por confirmar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const [a, b] = [celular(), celular()]
    const maps = fetchSimulado(
      respostaDoMaps([
        { id: 'a', telefone: a.exibido },
        { id: 'b', telefone: b.exibido },
      ]),
    )
    const whatsapp = provedorSimulado(new Set(), (numero) =>
      numero === a.banco ? { numero, temWhatsApp: true, jid: null } : null,
    )
    const resultado = await buscarLeads(
      {
        d1,
        contaId,
        provedor: whatsapp.provedor,
        instancia: 'i',
        chaveDoMaps: 'k',
        fetch: maps.fetch,
        agora: () => AGORA,
      },
      { nicho: 'x', cidade: 'y' },
    )
    expect(Object.fromEntries(resultado.leads.map((l) => [l.lugarId, l.whatsapp]))).toEqual({
      a: 'confirmado',
      b: 'nao_confirmado',
    })
    expect((await cacheDeVerificacao(d1).validas([a.banco, b.banco], AGORA)).has(b.banco)).toBe(
      false,
    )
  })

  it('anomalia: 10 ou mais verificados e nenhum com WhatsApp marca a busca, avisa nos registros e não grava negativo no cache', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const numeros = range(0, 10).map(() => celular())
    const { resultado } = await rodar({
      contaId,
      lugares: numeros.map((n, i) => ({ id: `l${i}`, telefone: n.exibido })),
      comWhatsapp: new Set(),
    })

    expect(resultado.verificacao).toBe('anomalia')
    expect(resultado.numerosVerificados).toBe(10)
    // não é tratado como resultado legítimo: as empresas aparecem, por confirmar
    expect(resultado.leads).toHaveLength(10)
    expect(resultado.leads.every((l) => l.whatsapp === 'nao_confirmado')).toBe(true)
    expect(
      (
        await cacheDeVerificacao(d1).validas(
          numeros.map((n) => n.banco),
          AGORA,
        )
      ).size,
    ).toBe(0)
    // marca consultável na própria busca (o painel administrativo lê)
    expect(await repositorioDeLeads(d1, contaId).obterBusca(resultado.buscaId)).toMatchObject({
      verificacao: 'anomalia',
      numerosVerificados: 10,
    })
    expect(erros).toHaveBeenCalledWith(
      expect.stringContaining('nenhum número com WhatsApp'),
      expect.objectContaining({
        evento: 'busca_anomalia_de_whatsapp',
        buscaId: resultado.buscaId,
        contaId,
        numerosVerificados: 10,
        comWhatsapp: 0,
      }),
    )
  })

  it('poucos números, todos sem WhatsApp, é resultado legítimo: descartados e no cache', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const numeros = range(0, 9).map(() => celular())
    const { resultado } = await rodar({
      contaId,
      lugares: numeros.map((n, i) => ({ id: `l${i}`, telefone: n.exibido })),
      comWhatsapp: new Set(),
    })
    expect(resultado.verificacao).toBe('ok')
    expect(resultado.leads).toEqual([])
    expect(resultado.funil.semWhatsapp).toBe(9)
    const guardadas = await cacheDeVerificacao(d1).validas(
      numeros.map((n) => n.banco),
      AGORA,
    )
    expect([...guardadas.values()].map((g) => g.temWhatsapp)).toEqual(range(0, 9).map(() => false))
    expect(erros).not.toHaveBeenCalled()
  })

  it('um positivo entre dez afasta a anomalia', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const numeros = range(0, 10).map(() => celular())
    const { resultado } = await rodar({
      contaId,
      lugares: numeros.map((n, i) => ({ id: `l${i}`, telefone: n.exibido })),
      comWhatsapp: new Set([numeros[3].banco]),
    })
    expect(resultado.verificacao).toBe('ok')
    expect(resultado.leads).toHaveLength(1)
    expect(resultado.funil.semWhatsapp).toBe(9)
  })

  it('fixo com WhatsApp é verificado e vira lead abordável', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const f = fixo()
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [{ id: 'fixo', nome: 'Padaria do Fixo', telefone: f.exibido }],
      comWhatsapp: new Set([f.banco]),
    })
    expect(whatsapp.chamadas[0]?.numeros).toEqual([f.banco])
    expect(resultado.leads).toHaveLength(1)
    expect(resultado.leads[0]).toMatchObject({
      lugarId: 'fixo',
      telefone: f.banco,
      whatsapp: 'confirmado',
      origemDoTelefone: 'google',
      telefoneDoGoogle: f.exibido,
    })
  })

  it('fixo bloqueado ou reservado por outra conta é comparado no mesmo formato e sai da busca', async () => {
    const d1 = bancoDeTeste()
    const [conta, outra] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const [bloqueado, reservado, livre] = [fixo(), fixo(), fixo()]
    // gravados como chegam de outros lugares: sem DDI e com pontuação
    await repositorioDeBloqueios(d1).bloquear(
      `(11) ${bloqueado.banco.slice(4, 8)}-${bloqueado.banco.slice(8)}`,
      'recusa',
      outra,
      AGORA,
    )
    await repositorioDeReservas(d1).reservar(reservado.banco.slice(2), outra, AGORA)
    const { resultado, whatsapp } = await rodar({
      contaId: conta,
      lugares: [
        { id: 'bloqueado', telefone: bloqueado.exibido },
        { id: 'reservado', telefone: reservado.exibido },
        { id: 'livre', telefone: livre.exibido },
      ],
      comWhatsapp: new Set([bloqueado.banco, reservado.banco, livre.banco]),
    })
    expect(whatsapp.chamadas[0]?.numeros).toEqual([livre.banco])
    expect(resultado.leads.map((l) => l.lugarId)).toEqual(['livre'])
    expect(resultado.funil.indisponiveis).toBe(2)
  })

  it('campo com dois números: verifica os dois e fica só com o que tem WhatsApp', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const [f, c] = [fixo(), celular()]
    const { resultado, whatsapp } = await rodar({
      contaId,
      lugares: [{ id: 'dois', telefone: `${f.exibido} / ${c.exibido}` }],
      comWhatsapp: new Set([c.banco]),
    })
    expect(whatsapp.chamadas[0]?.numeros).toEqual([f.banco, c.banco])
    expect(resultado.numerosVerificados).toBe(2)
    expect(resultado.leads).toHaveLength(1)
    expect(resultado.leads[0]).toMatchObject({ telefone: c.banco, whatsapp: 'confirmado' })
    // o outro número sai do fluxo: não vira lead nem contato manual
    expect(await repositorioDeLeads(bancoDeTeste(), contaId).obterPorTelefone(f.banco)).toBeNull()
  })

  it('campo com dois números, só o fixo com WhatsApp: fica o fixo', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const [f, c] = [fixo(), celular()]
    const { resultado } = await rodar({
      contaId,
      lugares: [{ id: 'dois', telefone: `${c.exibido} / ${f.exibido}` }],
      comWhatsapp: new Set([f.banco]),
    })
    expect(resultado.leads.map((l) => l.telefone)).toEqual([f.banco])
  })

  it('campo com dois números, os dois com WhatsApp: prefere o celular', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const [f, c] = [fixo(), celular()]
    const { resultado } = await rodar({
      contaId,
      lugares: [{ id: 'dois', telefone: `${f.exibido} / ${c.exibido}` }],
      comWhatsapp: new Set([f.banco, c.banco]),
    })
    expect(resultado.leads.map((l) => l.telefone)).toEqual([c.banco])
  })

  it('campo com dois números e um deles bloqueado: a empresa inteira sai', async () => {
    const d1 = bancoDeTeste()
    const [conta, outra] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const [f, c] = [fixo(), celular()]
    await repositorioDeBloqueios(d1).bloquear(f.banco, 'recusa', outra, AGORA)
    const { resultado, whatsapp } = await rodar({
      contaId: conta,
      lugares: [{ id: 'dois', telefone: `${f.exibido} / ${c.exibido}` }],
      comWhatsapp: new Set([c.banco]),
    })
    expect(whatsapp.chamadas).toHaveLength(0)
    expect(resultado.leads).toEqual([])
  })

  it('empresa sem WhatsApp em nenhum número é descartada, com site ou sem (issue #279)', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const [f, c, rede, comSite] = [fixo(), celular(), celular(), celular()]
    const { resultado } = await rodar({
      contaId,
      lugares: [
        {
          id: 'sem-site',
          nome: 'Oficina',
          categoria: 'Oficina mecânica',
          telefone: `${f.exibido} / ${c.exibido}`,
        },
        { id: 'rede', telefone: rede.exibido, site: 'https://instagram.com/loja' },
        { id: 'com-site', telefone: comSite.exibido, site: 'https://loja.com.br' },
      ],
      comWhatsapp: new Set(),
    })
    expect(resultado.leads).toEqual([])
    expect(resultado.funil.semWhatsapp).toBe(3)
    const repo = repositorioDeLeads(d1, contaId)
    expect(await repo.porLugares(['sem-site', 'rede', 'com-site'])).toEqual([])
    expect(await repo.listarBuscasComLeadsLivres(10)).toEqual([])
    for (const numero of [f, c, rede, comSite]) {
      expect(await repo.obterPorTelefone(numero.banco)).toBeNull()
    }
  })

  it('busca nova que confirma o número tira o lead de "não confirmado"', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const a = celular()
    const lugares = [{ id: 'a', telefone: a.exibido }]
    const maps = fetchSimulado(respostaDoMaps(lugares))
    const quebrado = provedorSimulado(new Set())
    quebrado.provedor.verificarNumeros = async () => {
      throw new ErroDoProvedor('indisponivel', 'fora do ar', true)
    }
    const primeira = await buscarLeads(
      {
        d1,
        contaId,
        provedor: quebrado.provedor,
        instancia: 'i',
        chaveDoMaps: 'k',
        fetch: maps.fetch,
        agora: () => AGORA,
      },
      { nicho: 'x', cidade: 'y' },
    )
    expect(primeira.leads[0]?.whatsapp).toBe('nao_confirmado')

    const segunda = await rodar({
      contaId,
      lugares,
      comWhatsapp: new Set([a.banco]),
      agora: AGORA + 1000,
    })
    expect(segunda.resultado.leads).toHaveLength(1)
    expect(segunda.resultado.leads[0]).toMatchObject({
      id: primeira.leads[0]?.id,
      whatsapp: 'confirmado',
    })
  })
})

describe('triagem pela IA (temas 2, 8 e 9)', () => {
  function modeloQueResponde(json: unknown): ModeloDeIA {
    return {
      id: 'haiku',
      gerar: async () => ({
        texto: JSON.stringify(json),
        json,
        uso: { tokensEntrada: 1, tokensSaida: 1 },
        modeloExato: 'teste',
        motivoDeParada: 'fim',
      }),
    }
  }

  async function buscarCom(contaId: IdConta, modelo: () => ModeloDeIA | null) {
    const [a, b] = [celular(), celular()]
    const lugares: LugarSimulado[] = [
      {
        id: 'arena',
        nome: 'ARENA BEACH - Quadras | Campinas',
        categoria: 'Centro esportivo',
        telefone: a.exibido,
        site: 'https://arenabeach.exemplo.com.br',
        avaliacoes: 30,
      },
      {
        id: 'festa',
        nome: 'Espaço Festa',
        categoria: 'Salão',
        telefone: b.exibido,
        avaliacoes: 10,
      },
    ]
    const corpo = respostaDoMaps(lugares) as { places: Record<string, unknown>[] }
    corpo.places[0]!.googleMapsUri = 'https://maps.google.com/?cid=123'
    const maps = fetchSimulado(corpo)
    const resultado = await buscarLeads(
      {
        d1: bancoDeTeste(),
        contaId,
        provedor: provedorSimulado(new Set([a.banco, b.banco])).provedor,
        instancia: 'instancia-da-conta',
        chaveDoMaps: 'chave-de-teste',
        fetch: maps.fetch,
        agora: () => AGORA,
        modeloDaTriagem: modelo,
      },
      { nicho: 'quadra de areia', cidade: 'Campinas' },
    )
    const porLugar = new Map(resultado.leads.map((lead) => [lead.lugarId, lead]))
    return { resultado, arena: porLugar.get('arena')!, festa: porLugar.get('festa')! }
  }

  it('marca sem descartar, grava nome, gênero, site e link do Maps', async () => {
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { resultado, arena, festa } = await buscarCom(contaId, () =>
      modeloQueResponde({
        empresas: [
          { n: 1, ramo: 'sim', motivo: 'Quadras de areia', nome: 'Arena Beach', genero: 'a' },
          { n: 2, ramo: 'nao', motivo: 'Salão de festas', nome: 'Espaço Festa', genero: 'o' },
        ],
      }),
    )
    expect(resultado.triagem).toBe('feita')
    expect(resultado.leads).toHaveLength(2)
    expect(arena).toMatchObject({
      triagem: 'do_ramo',
      nomeNaConversa: 'Arena Beach',
      generoDoNome: 'a',
      siteUrl: 'https://arenabeach.exemplo.com.br/',
      mapsUrl: 'https://maps.google.com/?cid=123',
    })
    expect(festa).toMatchObject({ triagem: 'fora_do_ramo', motivoDaTriagem: 'Salão de festas' })
  })

  it('falha da IA não derruba a busca: tudo sem triagem e sem nome gravado', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const contaId = await criarContaDeTeste(bancoDeTeste())
    const { resultado, arena } = await buscarCom(contaId, () => ({
      id: 'haiku',
      gerar: async () => {
        throw new Error('fora do ar')
      },
    }))
    expect(resultado.triagem).toBe('falhou')
    expect(resultado.leads).toHaveLength(2)
    expect(arena).toMatchObject({ triagem: 'sem_triagem', nomeNaConversa: null })
    erro.mockRestore()
  })
})
