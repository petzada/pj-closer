// Reabastecimento automático da fila e aviso de fila acabando (#675), com Google, WhatsApp e relógio
// simulados (nunca chama API real).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { RAIO_DAS_VIZINHAS_M, TETO_DIARIO_DE_BUSCAS } from '../../../shared/cotas/reabastecimento'
import { chamadasNoMes, estoqueDaConta } from '../../../shared/cotas/uso'
import { daConta } from '../../../shared/db/dono'
import {
  assinaturas,
  buscas,
  campanhas,
  contas,
  emails,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  leads,
  pagamentos,
} from '../../../shared/db/esquema'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import {
  assinar,
  celularNovo,
  contaPronta,
  criarLeads,
} from '../../../shared/db/repos/campanhas/testes/apoio'
import { repositorioDeLeads } from '../../../shared/db/repos/leads/leads'
import { repositorioDeReabastecimento } from '../../../shared/db/repos/reabastecimento/reabastecimento'
import { apagarContasDeTeste, bancoDeTeste } from '../../../shared/db/testes/isolamento'
import { br } from '../../../shared/regras/testes/apoio'
import { prepararEmailDeAtivacao } from '../../../shared/email/ativacao-do-pagante'
import { repositorioDeAgentes } from '../../../shared/agentes/agentes'
import { acordarEnvio } from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { avisarFilaAcabando } from './aviso-de-fila'
import { rodarReabastecimento, type AvisoDeFila } from './reabastecimento'

/** Segunda-feira, 10h03 em Brasília: minuto da passada, horário comercial. */
const AGORA = br('2026-12-14T10:03')

interface Cenario {
  d1: D1Database
  contaId: IdConta
  campanhaId: string
}

async function cenario(opcoes: { reabastecer?: boolean } = {}): Promise<Cenario> {
  const { d1, contaId } = await contaPronta({ papel: 'cliente', agora: AGORA })
  await assinar(d1, contaId)
  await daConta(d1, contaId).atualizar(contas, { whatsappPessoal: celularNovo() })
  const leads = await criarLeads(d1, contaId, 2)
  const { campanha } = await repositorioDeCampanhas(d1, contaId).criar(
    {
      nome: 'Salões',
      estilo: 'consultivo',
      nicho: 'salão de beleza',
      cidade: 'Campinas',
      leadIds: leads.map((l) => l.id),
      reabastecer: opcoes.reabastecer ?? true,
    },
    AGORA,
  )
  return { d1, contaId, campanhaId: campanha.id }
}

function endereco(municipio: string, uf: string) {
  return [
    {
      longText: municipio,
      shortText: municipio,
      types: ['administrative_area_level_2', 'political'],
    },
    { longText: 'Estado', shortText: uf, types: ['administrative_area_level_1', 'political'] },
  ]
}

function vizinha(nome: string, municipio: string, uf: string) {
  return {
    displayName: { text: nome },
    types: ['locality', 'political'],
    addressComponents: endereco(municipio, uf),
  }
}

/** Google simulado: a cidade, as vizinhas e uma página de empresas por busca. */
function googleSimulado(
  opcoes: {
    falhar?: boolean
    /** Estado da cidade achada (padrão: SP). */
    uf?: string
    /** Endereço das empresas, na ordem (padrão: Campinas, SP). */
    enderecos?: [municipio: string, uf: string][]
    aoChamar?: (tipo: 'cidade' | 'vizinhas' | 'empresas') => Promise<void>
  } = {},
) {
  const chamadas: { tipo: 'cidade' | 'vizinhas' | 'empresas'; corpo: Record<string, unknown> }[] =
    []
  const telefones: string[] = []
  const falso = async (url: RequestInfo | URL, init?: RequestInit) => {
    const corpo = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    const campos = new Headers(init?.headers).get('X-Goog-FieldMask') ?? ''
    const tipo = String(url).includes('searchNearby')
      ? 'vizinhas'
      : campos.includes('places.viewport')
        ? 'cidade'
        : 'empresas'
    chamadas.push({ tipo, corpo })
    await opcoes.aoChamar?.(tipo)
    if (opcoes.falhar) return Response.json({ error: { message: 'fora' } }, { status: 503 })
    if (tipo === 'cidade') {
      return Response.json({
        places: [
          {
            displayName: { text: 'Campinas' },
            types: ['locality', 'political'],
            location: { latitude: -22.9, longitude: -47.06 },
            viewport: {
              low: { latitude: -23.1, longitude: -47.2 },
              high: { latitude: -22.7, longitude: -46.9 },
            },
            addressComponents: endereco('Campinas', opcoes.uf ?? 'SP'),
          },
        ],
      })
    }
    if (tipo === 'vizinhas') {
      return Response.json({
        places: [
          // Distrito da própria cidade e cidade de outro estado: nenhum dos dois é vizinha.
          vizinha('Sousas', 'Campinas', 'SP'),
          vizinha('Extrema', 'Extrema', 'MG'),
          vizinha('Valinhos', 'Valinhos', 'SP'),
          vizinha('Sumaré', 'Sumaré', 'SP'),
        ],
      })
    }
    const lugares = Array.from({ length: 5 }, (_, i) => {
      const telefone = celularNovo()
      telefones.push(telefone)
      return {
        id: `lugar-${crypto.randomUUID()}`,
        displayName: { text: 'Salão' },
        businessStatus: 'OPERATIONAL',
        internationalPhoneNumber: `+${telefone}`,
        userRatingCount: 10,
        addressComponents: endereco(...(opcoes.enderecos?.[i] ?? (['Campinas', 'SP'] as const))),
      }
    })
    return Response.json({ places: lugares })
  }
  return { fetch: falso as typeof fetch, chamadas, telefones }
}

function provedorSimulado() {
  const enviados: { instancia: string; texto: string }[] = []
  return {
    enviados,
    async verificarNumeros(_instancia: string, numeros: string[]) {
      return numeros.map((numero) => ({
        numero,
        temWhatsApp: true,
        jid: `${numero}@s.whatsapp.net`,
      }))
    },
    async enviarTexto(instancia: string, envio: { texto: string }) {
      enviados.push({ instancia, texto: envio.texto })
      return { idProvedor: crypto.randomUUID() }
    },
  }
}

function dependencias(d1: D1Database, google: ReturnType<typeof googleSimulado>, agora = AGORA) {
  const avisos: AvisoDeFila[] = []
  return {
    avisos,
    deps: {
      d1,
      provedor: provedorSimulado(),
      chaveDoMaps: 'chave-de-teste',
      fetch: google.fetch,
      avisar: async (aviso: AvisoDeFila) => {
        avisos.push(aviso)
      },
      relogio: () => agora,
    },
  }
}

async function naFila(d1: D1Database, contaId: IdConta, campanhaId: string) {
  return daConta(d1, contaId).contar(
    filaDeEnvio,
    and(eq(filaDeEnvio.campanhaId, campanhaId), eq(filaDeEnvio.estado, 'pendente')),
  )
}

async function gastarCota(d1: D1Database, contaId: IdConta, chamadas: number) {
  const id = await repositorioDeLeads(d1, contaId).registrarBusca(
    { nicho: 'outro', cidade: 'Outra', semSite: false },
    AGORA - 60_000,
  )
  await daConta(d1, contaId).atualizar(buscas, { chamadasAoMaps: chamadas }, eq(buscas.id, id))
}

describe('reabastecimento automático da fila', () => {
  // O banco é um só no arquivo e a passada olha todas as contas: cada teste começa sem nenhuma.
  beforeEach(() => apagarContasDeTeste(bancoDeTeste()))

  it('com a fila curta, acha a cidade, busca o primeiro bloco e põe as empresas na campanha', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    const google = googleSimulado()
    const { deps, avisos } = dependencias(d1, google)
    const cotaAntes = await chamadasNoMes(d1, contaId, AGORA)

    const resumo = await rodarReabastecimento(deps)

    expect(resumo.buscas).toBe(1)
    expect(google.chamadas.map((c) => c.tipo)).toEqual(['cidade', 'empresas'])
    // A busca fica presa a um quarto da cidade, com a cidade e a UF no texto.
    const pedido = google.chamadas[1].corpo
    expect(pedido.textQuery).toBe('salão de beleza em Campinas, SP')
    expect(pedido.locationRestriction).toBeTruthy()
    expect(await naFila(d1, contaId, campanhaId)).toBe(2 + 5)
    // Conta na cota como qualquer busca, marcada como automática.
    expect(await chamadasNoMes(d1, contaId, AGORA)).toBe(cotaAntes + 1)
    const reab = await repositorioDeReabastecimento(d1, contaId).obter(campanhaId)
    expect(reab).toMatchObject({ situacao: 'ok', buscas: 1, adicionadas: 5, reservadoEm: null })
    expect(reab?.plano.blocos).toHaveLength(3)
    expect(reab?.plano.uf).toBe('SP')
    expect(avisos).toHaveLength(0)
  })

  it('não busca quando outra passada já está na campanha, nem acima do teto do dia', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    const vendedorId = vendedorPrincipalDa(contaId)
    const repo = repositorioDeReabastecimento(d1, contaId)
    // A mesma passada entregue duas vezes: a segunda encontra a reserva.
    await repo.reservar(campanhaId, vendedorId, AGORA - 60_000)
    const google = googleSimulado()
    expect((await rodarReabastecimento(dependencias(d1, google).deps)).buscas).toBe(0)
    expect(google.chamadas).toHaveLength(0)

    await repo.soltar(campanhaId, AGORA)
    for (let i = 0; i < TETO_DIARIO_DE_BUSCAS; i += 1) {
      const id = await repositorioDeLeads(d1, contaId).registrarBusca(
        { nicho: 'salão', cidade: 'Campinas', semSite: false },
        AGORA - 60_000,
      )
      await daConta(d1, contaId).atualizar(
        buscas,
        { filtros: { fonte: 'google', automatica: true } },
        eq(buscas.id, id),
      )
    }
    expect((await rodarReabastecimento(dependencias(d1, google).deps)).buscas).toBe(0)
    expect(google.chamadas).toHaveLength(0)
  })

  it('falha do Google: marca a espera e não tenta de novo na mesma passada', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    const google = googleSimulado({ falhar: true })
    const { deps, avisos } = dependencias(d1, google)

    expect((await rodarReabastecimento(deps)).buscas).toBe(0)
    expect(google.chamadas).toHaveLength(1)
    const reab = await repositorioDeReabastecimento(d1, contaId).obter(campanhaId)
    expect(reab).toMatchObject({ situacao: 'falhou', falhasSeguidas: 1, reservadoEm: null })
    expect(reab?.proximaTentativaEm).toBeGreaterThan(AGORA)
    // O problema é nosso: nada de aviso à pessoa.
    expect(avisos).toHaveLength(0)
  })

  it('sem cota (fora a reserva da busca manual): não busca e avisa uma vez a cada 2 dias', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    await gastarCota(d1, contaId, 270)
    const google = googleSimulado()
    const { deps, avisos } = dependencias(d1, google)

    await rodarReabastecimento(deps)
    expect(google.chamadas).toHaveLength(0)
    expect((await repositorioDeReabastecimento(d1, contaId).obter(campanhaId))?.situacao).toBe(
      'sem_cota',
    )
    expect(avisos).toHaveLength(1)
    expect(avisos[0].dados).toMatchObject({ motivo: 'sem_cota', naFila: 2 })

    // A passada seguinte (ou a mesma entregue de novo) não avisa outra vez.
    await rodarReabastecimento(dependencias(d1, google, AGORA + 30 * 60_000).deps)
    await rodarReabastecimento(deps)
    expect(avisos).toHaveLength(1)
    const [estado] = await daConta(d1, contaId).selecionar(estadosDeEnvioDosVendedores)
    expect(estado.motivoDoAvisoDeFila).toBe('sem_cota')
  })

  it('desligado: não busca e avisa com o motivo; pausado pela pessoa, nem busca nem aviso', async () => {
    const { d1 } = await cenario({ reabastecer: false })
    const google = googleSimulado()
    const primeiro = dependencias(d1, google)
    await rodarReabastecimento(primeiro.deps)
    expect(google.chamadas).toHaveLength(0)
    expect(primeiro.avisos.map((a) => a.dados.motivo)).toEqual(['desligado'])

    const outro = await cenario({ reabastecer: true })
    await daConta(outro.d1, outro.contaId).atualizar(estadosDeEnvioDosVendedores, {
      pausado: true,
      motivoDaPausa: 'usuario',
    })
    await gastarCota(outro.d1, outro.contaId, 300)
    const segundo = dependencias(outro.d1, google)
    await rodarReabastecimento(segundo.deps)
    expect(google.chamadas).toHaveLength(0)
    expect(segundo.avisos.filter((a) => a.contaId === outro.contaId)).toHaveLength(0)
  })

  it('a cidade acabou: procura as vizinhas no raio e busca na mais próxima, com a UF', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    const repo = repositorioDeReabastecimento(d1, contaId)
    const reserva = await repo.reservar(campanhaId, vendedorPrincipalDa(contaId), AGORA - 60_000)
    await repo.concluir(
      campanhaId,
      {
        plano: {
          ...reserva!.plano,
          etapa: 'vizinhas',
          centro: { latitude: -22.9, longitude: -47.06 },
          uf: 'SP',
          municipio: 'Campinas',
        },
        situacao: 'ok',
        buscou: false,
        adicionadas: 0,
      },
      AGORA - 60_000,
    )
    const google = googleSimulado()
    await rodarReabastecimento(dependencias(d1, google).deps)

    expect(google.chamadas.map((c) => c.tipo)).toEqual(['vizinhas', 'empresas'])
    const circulo = (google.chamadas[0].corpo.locationRestriction as { circle: { radius: number } })
      .circle
    expect(circulo.radius).toBe(RAIO_DAS_VIZINHAS_M)
    expect(google.chamadas[1].corpo.textQuery).toBe('salão de beleza em Valinhos, SP')
    expect((await repo.obter(campanhaId))?.plano.vizinhas).toEqual(['Sumaré'])
  })

  it('cidade de mesmo nome em outro estado: pede com a UF das empresas e recusa a do outro', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    const google = googleSimulado({ uf: 'PB' })
    await rodarReabastecimento(dependencias(d1, google).deps)

    expect(google.chamadas.map((c) => c.tipo)).toEqual(['cidade'])
    expect(google.chamadas[0].corpo.textQuery).toBe('Campinas, SP')
    expect(await naFila(d1, contaId, campanhaId)).toBe(2)
  })

  it('o bloco pega pedaço da cidade e do estado vizinhos: essas empresas não entram', async () => {
    const { d1, contaId, campanhaId } = await cenario()
    const google = googleSimulado({
      enderecos: [
        ['Valinhos', 'SP'],
        ['Campinas', 'MG'],
      ],
    })
    await rodarReabastecimento(dependencias(d1, google).deps)
    expect(await naFila(d1, contaId, campanhaId)).toBe(2 + 3)
  })

  it('a busca em curso já conta no teto do dia', async () => {
    const { d1, contaId } = await cenario()
    let emCurso = -1
    const google = googleSimulado({
      aoChamar: async (tipo) => {
        if (tipo !== 'empresas') return
        emCurso = await repositorioDeReabastecimento(d1, contaId).buscasAutomaticasDesde(0)
      },
    })
    await rodarReabastecimento(dependencias(d1, google).deps)
    expect(emCurso).toBe(1)
  })

  it('a pessoa busca enquanto o automático acha a cidade: a parte da busca manual fica livre', async () => {
    const { d1, contaId } = await cenario()
    const google = googleSimulado({
      aoChamar: async (tipo) => {
        if (tipo === 'cidade') await gastarCota(d1, contaId, 268)
      },
    })
    await rodarReabastecimento(dependencias(d1, google).deps)
    expect(google.chamadas.filter((c) => c.tipo === 'empresas')).toHaveLength(0)
    expect(await chamadasNoMes(d1, contaId, AGORA)).toBe(269)
  })

  it('o minuto da passada é o do gatilho, não o do relógio depois dos envios', async () => {
    const { d1 } = await cenario()
    const google = googleSimulado()
    const { deps } = dependencias(d1, google, AGORA + 60_000)
    expect((await rodarReabastecimento({ ...deps, disparadoEm: AGORA })).buscas).toBe(1)
    const doMinutoAnterior = dependencias(d1, google, AGORA).deps
    expect(
      (await rodarReabastecimento({ ...doMinutoAnterior, disparadoEm: AGORA - 60_000 })).buscas,
    ).toBe(0)
  })

  it('fora do minuto da passada, nada roda', async () => {
    const { d1 } = await cenario()
    const google = googleSimulado()
    await rodarReabastecimento(dependencias(d1, google, AGORA + 60_000).deps)
    expect(google.chamadas).toHaveLength(0)
  })

  it('o aviso sai no WhatsApp pessoal pelo número do vendedor e uma vez por dia no e-mail', async () => {
    const { d1, contaId, campanhaId } = await cenario({ reabastecer: false })
    const { deps, avisos } = dependencias(d1, googleSimulado())
    await rodarReabastecimento(deps)
    expect(avisos).toHaveLength(1)

    const provedor = provedorSimulado()
    const avisar = avisarFilaAcabando({ d1, provedor: () => provedor, siteUrl: 'https://g.test' })
    await avisar(avisos[0])
    await avisar(avisos[0])
    expect(provedor.enviados).toHaveLength(2)
    expect(provedor.enviados[0].texto).toContain('A fila do seu vendedor está acabando')
    expect(provedor.enviados[0].texto).toContain('https://g.test/campanhas')
    expect(await daConta(d1, contaId).contar(emails)).toBe(1)

    // O e-mail confere de novo, na hora de sair, que a conta paga e a fila continua curta.
    const [assinatura] = await daConta(d1, contaId).selecionar(assinaturas)
    await daConta(d1, contaId).inserir(pagamentos, {
      id: crypto.randomUUID(),
      assinaturaId: assinatura.id,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: crypto.randomUUID(),
      valorCentavos: 4_790,
      estado: 'pago',
      pagoEm: AGORA - 10 * 24 * 60 * 60_000,
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    const email = await prepararEmailDeAtivacao(
      d1,
      { contaId, ativacao: 'fila_acabando' },
      { siteUrl: 'https://g.test', agora: AGORA, nome: 'Ana Souza' },
    )
    expect('texto' in email && email.texto.assunto).toBe('A fila do seu vendedor está acabando')

    // A pessoa ligou a busca automática depois do aviso: o e-mail de "desligada" não sai mais.
    await repositorioDeCampanhas(d1, contaId).definirReabastecimento(campanhaId, true, AGORA)
    const depoisDeLigar = await prepararEmailDeAtivacao(
      d1,
      { contaId, ativacao: 'fila_acabando' },
      { siteUrl: 'https://g.test', agora: AGORA, nome: 'Ana Souza' },
    )
    expect('descartar' in depoisDeLigar).toBe(true)
  })

  it('com e-mail de vendedor parado ou resumo semanal recente, o aviso fica só no WhatsApp', async () => {
    const { d1, contaId } = await cenario({ reabastecer: false })
    await daConta(d1, contaId).inserir(emails, {
      id: crypto.randomUUID(),
      tipo: 'vendedor_parado',
      chave: 'parado:teste',
      estado: 'enviado',
      enviadoEm: AGORA - 60 * 60_000,
      enviarAPartirDe: AGORA - 60 * 60_000,
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    const { deps, avisos } = dependencias(d1, googleSimulado())
    await rodarReabastecimento(deps)
    const provedor = provedorSimulado()
    await avisarFilaAcabando({ d1, provedor: () => provedor, siteUrl: null })(avisos[0])
    expect(provedor.enviados).toHaveLength(1)
    expect(await daConta(d1, contaId).contar(emails)).toBe(1)
  })

  it('campanha de empresas novas: nasce sem busca automática, não liga e o motor nunca busca nela', async () => {
    const { d1, contaId } = await contaPronta({ papel: 'cliente', agora: AGORA })
    await assinar(d1, contaId)
    await daConta(d1, contaId).atualizar(contas, { whatsappPessoal: celularNovo() })
    const novas = await criarLeads(d1, contaId, 1)
    const doGoogle = await criarLeads(d1, contaId, 1)
    // Uma empresa da Receita basta: a campanha que nasce com ela é de empresas novas, mesmo mista.
    await daConta(d1, contaId).atualizar(leads, { origem: 'receita' }, eq(leads.id, novas[0].id))
    const repo = repositorioDeCampanhas(d1, contaId)
    const { campanha } = await repo.criar(
      {
        nome: 'Empresas novas',
        estilo: 'consultivo',
        nicho: 'salão de beleza',
        cidade: 'Campinas',
        leadIds: [novas[0].id, doGoogle[0].id],
        reabastecer: true,
      },
      AGORA,
    )
    expect(campanha).toMatchObject({ fonte: 'receita', reabastecer: false })
    expect(await repo.definirReabastecimento(campanha.id, true, AGORA)).toBe(false)

    // Nem com a coluna ligada à força o motor busca: avisa para buscar mais, sem falar em ligar.
    await daConta(d1, contaId).atualizar(
      campanhas,
      { reabastecer: true },
      eq(campanhas.id, campanha.id),
    )
    const google = googleSimulado()
    const { deps, avisos } = dependencias(d1, google)
    await rodarReabastecimento(deps)
    expect(google.chamadas).toHaveLength(0)
    expect(await repositorioDeReabastecimento(d1, contaId).obter(campanha.id)).toBeNull()
    expect(avisos.map((a) => a.dados.motivo)).toEqual(['empresas_novas'])
    const provedor = provedorSimulado()
    await avisarFilaAcabando({ d1, provedor: () => provedor, siteUrl: 'https://g.test' })(avisos[0])
    expect(provedor.enviados[0].texto).toContain('https://g.test/empresas-novas')
    expect(provedor.enviados[0].texto).not.toContain('Ligar')
  })

  it('trava de estoque: não busca e avisa das empresas achadas fora de campanha, com o número da tela', async () => {
    const { d1, contaId } = await cenario()
    // Empresas de uma busca recente, fora de campanha: algumas a IA separou como fora do ramo,
    // que a tela mostra no grupo "Não parecem do ramo" e contam na trava do mesmo jeito.
    const achadas = await criarLeads(d1, contaId, 100)
    await daConta(d1, contaId).atualizar(
      leads,
      { triagem: 'fora_do_ramo' },
      inArray(
        leads.id,
        achadas.slice(0, 20).map((l) => l.id),
      ),
    )
    const estoque = await estoqueDaConta(d1, contaId, AGORA)
    expect(estoque.travada).toBe(true)

    const google = googleSimulado()
    const { deps, avisos } = dependencias(d1, google)
    await rodarReabastecimento(deps)
    expect(google.chamadas).toHaveLength(0)
    expect(avisos).toHaveLength(1)
    expect(avisos[0].dados).toMatchObject({
      motivo: 'estoque',
      achadas: { total: estoque.emBuscas, caminho: '/buscar' },
    })
    const provedor = provedorSimulado()
    await avisarFilaAcabando({ d1, provedor: () => provedor, siteUrl: 'https://g.test' })(avisos[0])
    expect(provedor.enviados[0].texto).toContain(
      `Você tem ${estoque.emBuscas} empresas já achadas e fora de campanha. Revise e ponha para rodar.`,
    )
    expect(provedor.enviados[0].texto).toContain('https://g.test/buscar')
  })
})

describe('reabastecimento do agente com a vaga do plano', () => {
  beforeEach(() => apagarContasDeTeste(bancoDeTeste()))

  /** Um agente do plano (sem adicional), ativo e com número conectado, dono da campanha. */
  async function campanhaDoAgente() {
    const { d1, contaId, campanhaId } = await cenario()
    const criado = await repositorioDeAgentes(d1, contaId).criar({
      nome: 'Assistente',
      vagas: 2,
      agora: AGORA - 1,
    })
    if (criado.resultado !== 'criado') throw new Error('o agente devia caber')
    const agenteId = criado.agente.id
    await repositorioDeVendedores(d1, contaId).ativar(agenteId, AGORA - 1)
    const conexoes = repositorioDeConexoes(d1, contaId, agenteId)
    await conexoes.registrar({ instancia: `pj-closer-${agenteId}` }, AGORA - 1)
    await conexoes.registrarEstado({ estado: 'conectada', numero: celularNovo() }, AGORA - 1)
    await acordarEnvio(d1, contaId, agenteId, AGORA - 1)
    // A campanha nasce no principal e passa ao agente (a criação para o agente é da #106).
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(campanhas, { vendedorId: agenteId }, eq(campanhas.id, campanhaId))
    await escopo.atualizar(
      filaDeEnvio,
      { vendedorId: agenteId },
      eq(filaDeEnvio.campanhaId, campanhaId),
    )
    return { d1, contaId, campanhaId }
  }

  it('dentro das vagas, o agente do plano sem adicional é reabastecido', async () => {
    const { d1, contaId, campanhaId } = await campanhaDoAgente()
    const { deps } = dependencias(d1, googleSimulado())

    const resumo = await rodarReabastecimento({ ...deps, vagasDeAgentes: async () => 2 })
    expect(resumo.buscas).toBe(1)
    expect(await naFila(d1, contaId, campanhaId)).toBe(2 + 5)
  })

  it('além das vagas (descida de plano), o agente não busca empresa nova', async () => {
    const { d1, contaId, campanhaId } = await campanhaDoAgente()
    const google = googleSimulado()
    const { deps } = dependencias(d1, google)

    const resumo = await rodarReabastecimento({ ...deps, vagasDeAgentes: async () => 1 })
    expect(resumo.buscas).toBe(0)
    expect(google.chamadas).toHaveLength(0)
    expect(await naFila(d1, contaId, campanhaId)).toBe(2)
  })
})
