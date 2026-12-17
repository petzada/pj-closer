// Busca grátis do onboarding (POST /api/onboarding/previa) contra os repositórios reais (D1 em
// memória), com o Google Maps e a IA simulados. Nenhum teste fala com o provedor de WhatsApp: as dependências
// de teste lançam erro se alguém tentar.
import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { primeiraMensagemPadrao } from '@shared/agente/primeira-mensagem'
import { DIA_MS } from '@shared/contratos/tempo'
import { repositorioDeLeads } from '@shared/db/repos/leads/leads'
import { mudarChaveDaReceita } from '@shared/db/repos/receita/chave'
import { semearReceita } from '@shared/db/repos/receita/testes/semear'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeReservas } from '@shared/db/repos/protecao/protecao'
import { extrairTelefones } from '@shared/places/telefone'
import { criarContaDeTeste } from '@shared/db/testes/isolamento'
import { fetchSimulado, respostaDoMaps, type LugarSimulado } from '@shared/places/testes/dubles'
import {
  VERSAO_DA_POLITICA,
  VERSAO_DA_RESPONSABILIDADE,
  VERSAO_DOS_TERMOS,
} from '@/content/legal/versoes'
import {
  lerPrevia,
  MENSAGENS_DA_PREVIA,
  PREVIA_EM_ANDAMENTO_MS,
  type PreviaDoOnboarding,
} from './_lib/previa'
import {
  ESCOLHA_A_CIDADE,
  ESCOLHA_AS_ATIVIDADES,
  fazerPrevia,
  PREVIA_SEM_RECEITA,
  PREVIA_EM_ANDAMENTO,
  PREVIA_ESGOTADA,
  PREVIA_FORA_DE_HORA,
  PREVIA_SEM_GOOGLE,
} from './_lib/previa-servidor'
import { PREVIA_DO_ONBOARDING } from './_lib/rascunho'
import { lerSituacaoDoOnboarding } from './_lib/situacao'
import { corpoDe, dependenciasDeTeste, modeloSimulado, pedido } from './_lib/testes/apoio'
import {
  aceitarTermos,
  concluirOnboarding,
  salvarEstilosEPreco,
  salvarPerfil,
  salvarRespostas,
} from './_lib/tratadores'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

const RESPOSTAS = {
  apresentacao: 'Ana, da Exemplo Web',
  oferta: 'Sites institucionais e páginas de agendamento',
  publico: 'Barbearias e salões de beleza',
  preco: 'a partir de R$ 800',
  prazo: '',
  portfolio: '',
  diferenciais: '',
}
const TEXTO =
  'Ana, da Exemplo Web, cria sites institucionais e páginas de agendamento para barbearias e salões. Os projetos saem a partir de R$ 800.'
const MENSAGEM =
  'Olá! Aqui é Ana, da Exemplo Web. Crio sites para barbearias aqui de Campinas e pensei em vocês. Posso mostrar como ficaria um?'

const LUGARES: LugarSimulado[] = [
  {
    id: 'a',
    nome: 'Barbearia Alfa',
    categoria: 'Barbearia',
    telefone: '+55 19 98765-0001',
    avaliacoes: 40,
  },
  {
    id: 'b',
    nome: 'Barbearia Beta',
    telefone: '+55 19 98765-0002',
    site: 'https://instagram.com/beta',
    avaliacoes: 300,
  },
  {
    id: 'c',
    nome: 'Barbearia Com Site',
    telefone: '+55 19 98765-0003',
    site: 'https://barbeariacomsite.com.br',
  },
  { id: 'd', nome: 'Barbearia Sem Telefone' },
  { id: 'e', nome: 'Barbearia Gama', telefone: '+55 19 98765-0004', avaliacoes: 90 },
]

/** Os mesmos lugares com telefones novos a cada chamada: cada teste com os seus números. */
let serie = 0
function lugares(): LugarSimulado[] {
  serie += 1
  return LUGARES.map((lugar) =>
    lugar.telefone
      ? { ...lugar, telefone: lugar.telefone.replace('98765', String(90000 + serie)) }
      : lugar,
  )
}

const BUSCA = { acao: 'buscar', nicho: 'barbearia', cidade: 'Campinas' }
const passoDe = async (conta: IdConta) =>
  (await lerSituacaoDoOnboarding(dependenciasDeTeste(conta).d1, conta)).passo

/** Conta nova: a busca grátis é a primeira coisa do onboarding. */
async function contaNaPrevia(): Promise<IdConta> {
  return criarContaDeTeste()
}

/** Conta com a busca feita e as etapas seguintes (termos, oferta, perfil): parada no estilo. */
async function contaNoEstilo(lugaresDaBusca: LugarSimulado[]) {
  const conta = await criarContaDeTeste()
  const { deps, ia } = comMapsEIa(conta, lugaresDaBusca)
  await fazerPrevia(pedido(BUSCA), deps)
  await aceitarTermos(
    pedido({
      aceito: true,
      versaoDosTermos: VERSAO_DOS_TERMOS,
      versaoDaPolitica: VERSAO_DA_POLITICA,
    }),
    deps,
  )
  await salvarRespostas(pedido({ respostas: RESPOSTAS, trilha: 'sites' }, 'PUT'), deps)
  await salvarPerfil(
    pedido(
      { texto: TEXTO, responsabilidade: { aceito: true, versao: VERSAO_DA_RESPONSABILIDADE } },
      'PUT',
    ),
    deps,
  )
  return { conta, deps, ia }
}

function comMapsEIa(conta: IdConta, lugares: LugarSimulado[], texto = MENSAGEM) {
  const maps = fetchSimulado({ ...(respostaDoMaps(lugares) as object), nextPageToken: 'mais' })
  const ia = modeloSimulado(texto)
  const deps = dependenciasDeTeste(conta, {
    chaveDoMaps: 'chave-de-teste',
    fetch: maps.fetch,
    modelo: () => ia.modelo,
  })
  return { deps, maps, ia }
}

describe('busca grátis do onboarding', () => {
  it('é a primeira etapa de uma conta nova', async () => {
    const conta = await contaNaPrevia()
    expect(await passoDe(conta)).toBe('nicho')
  })

  it('depois de concluído o onboarding não busca nem gasta chamada', async () => {
    const conta = await criarContaDeTeste()
    const { deps, maps } = comMapsEIa(conta, lugares())
    const { repositorioDeContas } = await import('@shared/db/repos/contas/contas')
    await repositorioDeContas(deps.d1, conta).avancarOnboarding('concluido', deps.agora)
    const resposta = await fazerPrevia(pedido(BUSCA), deps)
    expect(resposta.status).toBe(409)
    expect((await corpoDe(resposta)).erro).toBe(PREVIA_FORA_DE_HORA)
    expect(maps.chamadas).toHaveLength(0)
  })

  it('sem filtro de site: quem tem telefone entra, celulares antes, mais avaliadas antes; vira lead', async () => {
    const conta = await contaNaPrevia()
    const doTeste = lugares()
    // Um fixo muito avaliado fica depois dos celulares.
    doTeste.push({
      id: 'f',
      nome: 'Barbearia Fixa',
      telefone: `+55 19 3${String(serie).padStart(3, '0')}-0005`,
      avaliacoes: 900,
    })
    const { deps, maps, ia } = comMapsEIa(conta, doTeste)

    const resposta = await fazerPrevia(pedido(BUSCA), deps)
    expect(resposta.status).toBe(200)
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(resposta)

    // Menos de 6 empresas: segue paginando até 3 páginas.
    expect(maps.chamadas).toHaveLength(3)
    expect(previa).toMatchObject({
      nicho: 'barbearia',
      cidade: 'Campinas',
      encontradas: 6,
      paraAbordar: 5,
      tentativas: 1,
      pulada: false,
      mensagem: null,
    })
    expect(previa.empresas.map((e) => e.nome)).toEqual([
      'Barbearia Beta',
      'Barbearia Gama',
      'Barbearia Alfa',
      'Barbearia Com Site',
      'Barbearia Fixa',
    ])
    // A mensagem é escrita só na etapa do estilo.
    expect(ia.pedidos).toHaveLength(0)

    // As empresas viram leads da conta, com o WhatsApp a conferir antes de abordar.
    const leads = await repositorioDeLeads(deps.d1, conta).obterVarios(
      previa.empresas.map((e) => e.leadId!),
    )
    expect(leads).toHaveLength(5)
    expect(new Set(leads.map((l) => l.whatsapp))).toEqual(new Set(['nao_confirmado']))
    // Com o nicho digitado; nome para conversa e gênero ficam nulos, para a IA (temas 9 e 2).
    expect(leads.find((l) => l.nome === 'Barbearia Beta')).toMatchObject({
      nomeNaConversa: null,
      generoDoNome: null,
      nichoDaBusca: 'barbearia',
    })
    // Nenhuma busca gravada: não gasta a cota.
    expect(await repositorioDeLeads(deps.d1, conta).contarBuscasNoMes(deps.agora)).toBe(0)

    const perfil = await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter()
    expect(lerPrevia(perfil?.respostas)).toEqual(previa)
    const situacao = await lerSituacaoDoOnboarding(deps.d1, conta)
    // Com empresas, falta aceitar os termos: etapa 2.
    expect(situacao.passo).toBe('empresas')
    expect(situacao.respostas).not.toHaveProperty('_previa')
  })

  it('para de paginar quando já tem 6 empresas: uma chamada só', async () => {
    const conta = await contaNaPrevia()
    serie += 1
    const muitos: LugarSimulado[] = Array.from({ length: 8 }, (_, i) => ({
      id: `m${i}`,
      nome: `Barbearia ${i}`,
      telefone: `+55 19 9${String(70000 + serie).slice(-4)}-${String(1000 + i)}`,
      avaliacoes: 100 - i,
    }))
    const { deps, maps } = comMapsEIa(conta, muitos)
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), deps),
    )
    expect(maps.chamadas).toHaveLength(1)
    expect(previa.empresas).toHaveLength(6)
  })

  it('na etapa do estilo escreve a primeira mensagem para a mais bem avaliada, uma por estilo', async () => {
    const { conta, deps, ia } = await contaNoEstilo(lugares())
    expect(await passoDe(conta)).toBe('estilo')

    const primeira = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido({ acao: 'mensagem', estilo: 'direto' }), deps),
    )
    expect(primeira.previa.mensagem).toMatchObject({ empresa: 'Barbearia Beta', estilo: 'direto' })
    const pedidos = ia.pedidos.length
    expect(pedidos).toBeGreaterThan(0)

    // O mesmo estilo de novo não chama a IA.
    await fazerPrevia(pedido({ acao: 'mensagem', estilo: 'direto' }), deps)
    expect(ia.pedidos).toHaveLength(pedidos)
    const outra = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido({ acao: 'mensagem', estilo: 'formal' }), deps),
    )
    expect(outra.previa.mensagem?.estilo).toBe('formal')
    expect(outra.previa.mensagensGeradas).toBe(2)
  })

  it('gerações esgotadas e sem mensagem (a oferta mudou, #593): entra o texto de reserva, sem IA', async () => {
    const { conta, deps, ia } = await contaNoEstilo(lugares())
    const perfil = repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta))
    const lida = (await perfil.obter())!.respostas[PREVIA_DO_ONBOARDING]!
    const semMensagem = {
      ...JSON.parse(lida),
      mensagem: null,
      mensagensGeradas: MENSAGENS_DA_PREVIA,
    }
    await perfil.trocarResposta(PREVIA_DO_ONBOARDING, lida, JSON.stringify(semMensagem), deps.agora)
    const pedidos = ia.pedidos.length

    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido({ acao: 'mensagem', estilo: 'direto' }), deps),
    )
    expect(ia.pedidos).toHaveLength(pedidos)
    expect(previa.mensagem).toMatchObject({ empresa: 'Barbearia Beta', estilo: 'direto' })
    expect(previa.mensagem?.texto).toContain('Ana, da Exemplo Web')
    expect(previa.mensagensGeradas).toBe(MENSAGENS_DA_PREVIA)
  })

  it('"Montar minha campanha" cria a campanha com as empresas da busca, em foco, e conclui', async () => {
    const { conta, deps } = await contaNoEstilo(lugares())
    await salvarEstilosEPreco(pedido({ estilos: ['formal'], preco: 'R$ 800' }, 'PUT'), deps)
    const resposta = await concluirOnboarding(pedido(), deps)
    expect(await corpoDe(resposta)).toEqual({ destino: '/campanhas' })
    const campanhas = await repositorioDeCampanhas(deps.d1, conta).listar()
    expect(campanhas).toHaveLength(1)
    expect(campanhas[0]).toMatchObject({
      nome: 'Barbearia · Campinas',
      estilo: 'formal',
      estado: 'ativa',
      emFoco: true,
      andamento: { naFila: 4, abordados: 0, responderam: 0 },
    })
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).concluido).toBe(true)
    // Repetir não cria outra campanha.
    await concluirOnboarding(pedido(), deps)
    expect(await repositorioDeCampanhas(deps.d1, conta).listar()).toHaveLength(1)
  })

  it('a mensagem antes do perfil é recusada', async () => {
    const conta = await contaNaPrevia()
    const { deps } = comMapsEIa(conta, lugares())
    await fazerPrevia(pedido(BUSCA), deps)
    const resposta = await fazerPrevia(pedido({ acao: 'mensagem', estilo: 'direto' }), deps)
    expect(resposta.status).toBe(409)
  })

  it('não reserva as empresas mostradas: outra conta vê as mesmas na busca grátis', async () => {
    const mesmos = lugares()
    const primeira = await contaNaPrevia()
    const daPrimeira = comMapsEIa(primeira, mesmos)
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), daPrimeira.deps),
    )
    expect(previa.empresas).toHaveLength(4)
    expect(previa.reservadaAte).toBeNull()

    const segunda = await contaNaPrevia()
    const telefones = mesmos.flatMap((lugar) => extrairTelefones(lugar.telefone ?? null))
    const fora = await repositorioDeReservas(daPrimeira.deps.d1).foraDaBuscaDa(
      segunda,
      telefones,
      daPrimeira.deps.agora,
    )
    expect(fora.size).toBe(0)

    const daSegunda = comMapsEIa(segunda, mesmos)
    const outra = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), daSegunda.deps),
    )
    expect(outra.previa.empresas.map((e) => e.nome)).toEqual(previa.empresas.map((e) => e.nome))
  })

  it('pedidos simultâneos: só um chama o Google, os outros são recusados', async () => {
    const conta = await contaNaPrevia()
    const { deps, maps } = comMapsEIa(conta, lugares())
    const respostas = await Promise.all(
      Array.from({ length: 6 }, () => fazerPrevia(pedido(BUSCA), deps)),
    )

    expect(respostas.filter((r) => r.status === 200)).toHaveLength(1)
    const recusadas = respostas.filter((r) => r.status !== 200)
    expect(recusadas.map((r) => r.status)).toEqual([409, 409, 409, 409, 409])
    expect((await corpoDe(recusadas[0])).erro).toBe(PREVIA_EM_ANDAMENTO)
    expect(maps.chamadas).toHaveLength(3)
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).previa).toMatchObject({
      tentativas: 1,
      paraAbordar: 4,
    })
  })

  it('sem empresa, pedidos simultâneos em cada rodada: no máximo duas buscas', async () => {
    const conta = await contaNaPrevia()
    const vazio = comMapsEIa(conta, [LUGARES[3]])
    const rodada = () =>
      Promise.all(Array.from({ length: 5 }, () => fazerPrevia(pedido(BUSCA), vazio.deps)))

    await rodada()
    expect(vazio.maps.chamadas).toHaveLength(3)
    await rodada()
    expect(vazio.maps.chamadas).toHaveLength(6)
    const terceira = await rodada()
    expect(terceira.map((r) => r.status)).toEqual([429, 429, 429, 429, 429])
    expect(vazio.maps.chamadas).toHaveLength(6)
    expect((await lerSituacaoDoOnboarding(vazio.deps.d1, conta)).previa?.tentativas).toBe(2)
  })

  it('busca em andamento barra outro pedido; a que se perdeu deixa de barrar, com a tentativa gasta', async () => {
    const conta = await contaNaPrevia()
    const { deps, maps } = comMapsEIa(conta, [LUGARES[3]])
    const repo = repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta))
    await repo.salvarRespostas({}, deps.agora)
    // Um pedido tomou a primeira tentativa e ainda não terminou.
    const tomada: PreviaDoOnboarding = {
      nicho: 'barbearia',
      cidade: 'Campinas',
      encontradas: 0,
      semSite: 0,
      paraAbordar: 0,
      empresas: [],
      mensagem: null,
      tentativas: 1,
      pulada: false,
      criadaEm: deps.agora,
      reservadaAte: null,
      buscandoDesde: deps.agora,
    }
    expect(await repo.trocarResposta('_previa', null, JSON.stringify(tomada), deps.agora)).toBe(
      true,
    )

    const barrada = await fazerPrevia(pedido(BUSCA), {
      ...deps,
      agora: deps.agora + PREVIA_EM_ANDAMENTO_MS - 1,
    })
    expect(barrada.status).toBe(409)
    expect((await corpoDe(barrada)).erro).toBe(PREVIA_EM_ANDAMENTO)
    expect(maps.chamadas).toHaveLength(0)

    // Passado o prazo, o pedido é dado como perdido: sobra só a segunda tentativa.
    const depois = { ...deps, agora: deps.agora + PREVIA_EM_ANDAMENTO_MS }
    const segunda = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), depois),
    )
    expect(segunda.previa.tentativas).toBe(2)
    expect(segunda.previa.buscandoDesde).toBeUndefined()
    expect((await fazerPrevia(pedido(BUSCA), depois)).status).toBe(429)
    expect(maps.chamadas).toHaveLength(3)
  })

  it('editar uma resposta durante a busca não desfaz a tentativa nem perde a resposta', async () => {
    const conta = await contaNaPrevia()
    const mapsLento = fetchSimulado({ ...(respostaDoMaps(lugares()) as object) })
    const ia = modeloSimulado(MENSAGEM)
    let chamadas = 0
    const deps = dependenciasDeTeste(conta, {
      chaveDoMaps: 'chave-de-teste',
      modelo: () => ia.modelo,
      // Enquanto o Google responde, o usuário edita uma resposta em outra aba.
      fetch: (async (...argumentos: Parameters<typeof fetch>) => {
        chamadas += 1
        await salvarRespostas(pedido({ respostas: { prazo: 'Em até 10 dias' } }, 'PUT'), deps)
        return mapsLento.fetch(...argumentos)
      }) as typeof fetch,
    })

    const resposta = await fazerPrevia(pedido(BUSCA), deps)
    expect(resposta.status).toBe(200)
    expect(chamadas).toBe(1)
    const situacao = await lerSituacaoDoOnboarding(deps.d1, conta)
    expect(situacao.previa).toMatchObject({ tentativas: 1, paraAbordar: 4 })
    expect(situacao.respostas.prazo).toBe('Em até 10 dias')
  })

  it('Google fora do ar depois de uma busca sem resultado: a tentativa tomada volta', async () => {
    const conta = await contaNaPrevia()
    const vazio = comMapsEIa(conta, [LUGARES[3]])
    await fazerPrevia(pedido(BUSCA), vazio.deps)
    const antes = (
      await repositorioDePerfil(vazio.deps.d1, conta, vendedorPrincipalDa(conta)).obter()
    )?.respostas

    const semGoogle = dependenciasDeTeste(conta, { chaveDoMaps: undefined })
    const resposta = await fazerPrevia(pedido(BUSCA), semGoogle)
    expect(resposta.status).toBe(503)
    // A prévia volta exatamente ao que era, e a segunda tentativa continua valendo.
    expect(
      (await repositorioDePerfil(vazio.deps.d1, conta, vendedorPrincipalDa(conta)).obter())
        ?.respostas,
    ).toEqual(antes)
    const segunda = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), vazio.deps),
    )
    expect(segunda.previa.tentativas).toBe(2)
    expect(vazio.maps.chamadas).toHaveLength(6)
  })

  it('com 5 ou mais empresas, não busca de novo (nem recarregando a página)', async () => {
    const conta = await contaNaPrevia()
    serie += 1
    const cinco: LugarSimulado[] = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`,
      nome: `Barbearia ${i}`,
      telefone: `+55 19 9${String(60000 + serie).slice(-4)}-${String(2000 + i)}`,
    }))
    const { deps, maps } = comMapsEIa(conta, cinco)
    await fazerPrevia(pedido(BUSCA), deps)
    const segunda = await fazerPrevia(pedido(BUSCA), deps)
    expect(segunda.status).toBe(429)
    expect((await corpoDe(segunda)).erro).toBe(PREVIA_ESGOTADA)
    expect(maps.chamadas).toHaveLength(3)
  })

  it('com menos de 5, a segunda tentativa vale', async () => {
    const conta = await contaNaPrevia()
    const { deps } = comMapsEIa(conta, lugares())
    await fazerPrevia(pedido(BUSCA), deps)
    const segunda = await fazerPrevia(pedido({ ...BUSCA, cidade: 'Valinhos' }), deps)
    expect(segunda.status).toBe(200)
    expect((await corpoDe<{ previa: PreviaDoOnboarding }>(segunda)).previa.tentativas).toBe(2)
  })

  it('sem empresa para abordar: uma segunda tentativa, depois só seguir sem a prévia', async () => {
    const conta = await contaNaPrevia()
    const vazio = comMapsEIa(conta, [LUGARES[3]])

    const primeira = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), vazio.deps),
    )
    expect(primeira.previa).toMatchObject({ paraAbordar: 0, mensagem: null, tentativas: 1 })
    expect(vazio.ia.pedidos).toHaveLength(0)
    expect(await passoDe(conta)).toBe('nicho')

    await fazerPrevia(pedido({ ...BUSCA, cidade: 'Valinhos' }), vazio.deps)
    const terceira = await fazerPrevia(pedido(BUSCA), vazio.deps)
    expect(terceira.status).toBe(429)
    expect((await corpoDe(terceira)).erro).toBe(PREVIA_ESGOTADA)
    expect(vazio.maps.chamadas).toHaveLength(6)

    const pulou = await fazerPrevia(pedido({ acao: 'pular' }), vazio.deps)
    expect(pulou.status).toBe(200)
    expect(await passoDe(conta)).toBe('empresas')
  })

  it('Google fora do ar: nada é gravado e dá para seguir sem a prévia', async () => {
    const conta = await contaNaPrevia()
    const deps = dependenciasDeTeste(conta, { chaveDoMaps: undefined })

    const resposta = await fazerPrevia(pedido(BUSCA), deps)
    expect(resposta.status).toBe(503)
    expect((await corpoDe(resposta)).erro).toBe(PREVIA_SEM_GOOGLE)
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).previa).toBeNull()

    await fazerPrevia(pedido({ acao: 'pular' }), deps)
    const situacao = await lerSituacaoDoOnboarding(deps.d1, conta)
    expect(situacao.passo).toBe('empresas')
    expect(situacao.previa).toMatchObject({ pulada: true, tentativas: 0 })
  })

  it('falha inesperada depois da tomada devolve a tentativa e o erro segue', async () => {
    const conta = await contaNaPrevia()
    const { deps, maps } = comMapsEIa(conta, lugares())
    // O banco falha uma vez, na primeira consulta depois de o Google responder.
    let armado = false
    const d1 = new Proxy(deps.d1, {
      get(alvo, nome) {
        if (armado && (nome === 'prepare' || nome === 'batch')) {
          armado = false
          throw new Error('banco fora do ar')
        }
        const valor = Reflect.get(alvo, nome)
        return typeof valor === 'function' ? valor.bind(alvo) : valor
      },
    })
    const fundo: Promise<unknown>[] = []
    const comFalha = {
      ...deps,
      d1,
      manterVivo: (trabalho: Promise<unknown>) => void fundo.push(trabalho),
      fetch: (async (...argumentos: Parameters<typeof fetch>) => {
        const resposta = await maps.fetch(...argumentos)
        armado = true
        return resposta
      }) as typeof fetch,
    }

    await expect(fazerPrevia(pedido(BUSCA), comFalha)).rejects.toThrow('banco fora do ar')
    expect(maps.chamadas.length).toBeGreaterThanOrEqual(1)
    // O que o Worker mantém vivo nunca rejeita.
    expect(fundo).toHaveLength(1)
    await expect(fundo[0]).resolves.toBeUndefined()
    // A tentativa voltou: nada gravado, e a busca seguinte é a primeira de novo.
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).previa).toBeNull()
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido(BUSCA), deps),
    )
    expect(previa).toMatchObject({ tentativas: 1, paraAbordar: 4 })
  })

  it('o trabalho é entregue ao Worker e grava a prévia mesmo sem ninguém aguardar a resposta', async () => {
    const conta = await contaNaPrevia()
    const { deps, maps } = comMapsEIa(conta, lugares())
    const fundo: Promise<unknown>[] = []
    // O cliente desconectou: ninguém aguarda a resposta da rota, só o que foi entregue ao Worker.
    const resposta = fazerPrevia(pedido(BUSCA), {
      ...deps,
      manterVivo: (trabalho) => void fundo.push(trabalho),
    })
    resposta.catch(() => undefined)
    await vi.waitFor(() => expect(fundo).toHaveLength(1))
    // Entregue já com a tentativa tomada e antes de o Google responder.
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).previa?.tentativas).toBe(1)
    await fundo[0]

    expect(maps.chamadas).toHaveLength(3)
    const previa = (await lerSituacaoDoOnboarding(deps.d1, conta)).previa
    expect(previa).toMatchObject({ tentativas: 1, paraAbordar: 4 })
    expect(previa?.buscandoDesde).toBeUndefined()
  })

  it('pular durante a busca dá 409 e a busca conclui gravando o resultado', async () => {
    const conta = await contaNaPrevia()
    const simulado = comMapsEIa(conta, lugares())
    let pulo: Response | undefined
    const deps = {
      ...simulado.deps,
      // Enquanto o Google responde, a tela recarregada manda "seguir sem a prévia".
      fetch: (async (...argumentos: Parameters<typeof fetch>) => {
        pulo = await fazerPrevia(pedido({ acao: 'pular' }), simulado.deps)
        return simulado.maps.fetch(...argumentos)
      }) as typeof fetch,
    }

    const resposta = await fazerPrevia(pedido(BUSCA), deps)
    expect(pulo?.status).toBe(409)
    expect((await corpoDe(pulo!)).erro).toBe(PREVIA_EM_ANDAMENTO)
    expect(resposta.status).toBe(200)
    const previa = (await lerSituacaoDoOnboarding(deps.d1, conta)).previa
    expect(previa).toMatchObject({ tentativas: 1, paraAbordar: 4, pulada: false })
  })

  it('pular depois de a marca vencer funciona: ninguém fica preso', async () => {
    const conta = await contaNaPrevia()
    const deps = dependenciasDeTeste(conta)
    await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).salvarRespostas(
      {},
      deps.agora,
    )
    const marca = JSON.stringify({
      nicho: 'barbearia',
      cidade: 'Campinas',
      encontradas: 0,
      semSite: 0,
      paraAbordar: 0,
      empresas: [],
      mensagem: null,
      tentativas: 1,
      pulada: false,
      criadaEm: deps.agora,
      reservadaAte: null,
      buscandoDesde: deps.agora,
    } satisfies PreviaDoOnboarding)
    await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).trocarResposta(
      '_previa',
      null,
      marca,
      deps.agora,
    )

    const cedo = await fazerPrevia(pedido({ acao: 'pular' }), {
      ...deps,
      agora: deps.agora + PREVIA_EM_ANDAMENTO_MS - 1,
    })
    expect(cedo.status).toBe(409)
    expect(await passoDe(conta)).toBe('nicho')

    const depois = await fazerPrevia(pedido({ acao: 'pular' }), {
      ...deps,
      agora: deps.agora + PREVIA_EM_ANDAMENTO_MS,
    })
    expect(depois.status).toBe(200)
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(depois)
    expect(previa).toMatchObject({ pulada: true, tentativas: 1, buscandoDesde: null })
    expect(await passoDe(conta)).toBe('empresas')
  })

  it('pedido recusado antes da tomada não entrega nada ao Worker', async () => {
    const conta = await criarContaDeTeste()
    const { deps } = comMapsEIa(conta, lugares())
    const fundo: Promise<unknown>[] = []
    await fazerPrevia(pedido({ acao: 'buscar', nicho: '', cidade: '' }), {
      ...deps,
      manterVivo: (t) => void fundo.push(t),
    })
    expect(fundo).toHaveLength(0)
  })

  it('IA fora do ar: a mensagem do estilo sai com o texto de reserva', async () => {
    const { conta, deps, ia } = await contaNoEstilo(lugares())
    ia.falhar()
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(
      await fazerPrevia(pedido({ acao: 'mensagem', estilo: 'direto' }), deps),
    )
    const perfil = await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter()
    expect(previa.mensagem?.texto).toBe(
      primeiraMensagemPadrao(
        {
          nomeDeApresentacao: perfil!.nomeDeApresentacao!,
          texto: perfil!.texto!,
          precoAPartirDeCentavos: perfil!.precoAPartirDeCentavos,
          portfolioUrl: perfil!.portfolioUrl,
          trilha: 'sites',
        },
        {
          nome: 'Barbearia Beta',
          categoria: null,
          cidade: 'Campinas',
          temSite: true,
          classificacaoDeSite: 'so_rede_social',
          // O nicho digitado vira o nicho da mensagem (tema 2, item 6).
          nichoDaBusca: 'barbearia',
        },
      ),
    )
  })

  it('editar uma resposta depois não apaga a prévia', async () => {
    const conta = await contaNaPrevia()
    const { deps } = comMapsEIa(conta, lugares())
    await fazerPrevia(pedido(BUSCA), deps)

    await salvarRespostas(pedido({ respostas: { prazo: 'Em até 10 dias' } }, 'PUT'), deps)
    const situacao = await lerSituacaoDoOnboarding(deps.d1, conta)
    expect(situacao.previa?.tentativas).toBe(1)
    expect(situacao.respostas.prazo).toBe('Em até 10 dias')
  })
})

describe('busca grátis do onboarding: escolha da fonte (RF5)', () => {
  const CNAE = '9602502'
  const MUNICIPIO = { codigo: '9701', nome: 'Santo André', uf: 'SP' }
  let cnpjs = 0
  /** Empresas abertas há poucos dias na base da Receita em memória, com celulares próprios. */
  async function semearEmpresas(quantas: number, agora: number) {
    await semearReceita(env.RECEITA, {
      municipios: [{ ...MUNICIPIO, nomeNormalizado: 'santo andre' }],
      cnaes: [{ codigo: CNAE, descricao: 'Atividades de estética e outros serviços de beleza' }],
      empresas: Array.from({ length: quantas }, (_, i) => {
        cnpjs += 1
        return {
          cnpj: String(44_000_000_000_000 + cnpjs),
          cnae: CNAE,
          municipio: MUNICIPIO.codigo,
          abertaEm: agora - (i + 1) * DIA_MS,
          telefone1: `5511977${String(cnpjs).padStart(6, '0')}`,
          nomeFantasia: `Estética ${cnpjs}`,
          porte: 'mei' as const,
          mei: true,
          primeiroNomeTitular: 'ANA',
        }
      }),
    })
  }
  const BUSCA_DA_RECEITA = {
    acao: 'buscar',
    fonte: 'receita',
    nicho: 'clínica de estética',
    municipio: MUNICIPIO,
    cnaes: [CNAE],
  }

  it('Google com a cidade escolhida: o texto ao Google é "nicho em Cidade, UF"', async () => {
    const conta = await contaNaPrevia()
    const { deps, maps } = comMapsEIa(conta, lugares())
    const resposta = await fazerPrevia(
      pedido({ acao: 'buscar', fonte: 'google', nicho: 'barbearia', cidade: MUNICIPIO }),
      deps,
    )
    expect(resposta.status).toBe(200)
    const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(resposta)
    expect(previa).toMatchObject({
      fonte: 'google',
      cidade: 'Santo André',
      municipio: MUNICIPIO,
      tentativas: 1,
    })
    const corpo = JSON.parse(String(maps.chamadas[0]!.init.body)) as { textQuery: string }
    expect(corpo.textQuery).toBe('barbearia em Santo André, SP')
  })

  it('Google sem cidade: pede para escolher a cidade e não gasta a tentativa', async () => {
    const conta = await contaNaPrevia()
    const { deps, maps } = comMapsEIa(conta, lugares())
    const resposta = await fazerPrevia(pedido({ acao: 'buscar', nicho: 'barbearia' }), deps)
    expect(resposta.status).toBe(422)
    expect(await corpoDe(resposta)).toMatchObject({ campos: { cidade: ESCOLHA_A_CIDADE } })
    expect(maps.chamadas).toHaveLength(0)
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).previa).toBeNull()
  })

  it('chave desligada: a Receita é recusada sem gastar a tentativa', async () => {
    const conta = await contaNaPrevia()
    const deps = dependenciasDeTeste(conta, { receita: env.RECEITA })
    await mudarChaveDaReceita(deps.d1, false, 'fundador', deps.agora)
    const resposta = await fazerPrevia(pedido(BUSCA_DA_RECEITA), deps)
    expect(resposta.status).toBe(404)
    expect((await corpoDe(resposta)).erro).toBe(PREVIA_SEM_RECEITA)
    expect((await lerSituacaoDoOnboarding(deps.d1, conta)).previa).toBeNull()
  })

  it('Receita: lê a base dos últimos 90 dias, grava leads da Receita "não confirmado", sem Google nem cota', async () => {
    const conta = await contaNaPrevia()
    const ia = modeloSimulado(MENSAGEM)
    const deps = dependenciasDeTeste(conta, { receita: env.RECEITA, modelo: () => ia.modelo })
    await semearEmpresas(7, deps.agora)
    await mudarChaveDaReceita(deps.d1, true, 'fundador', deps.agora)
    try {
      const resposta = await fazerPrevia(pedido(BUSCA_DA_RECEITA), deps)
      expect(resposta.status).toBe(200)
      const { previa } = await corpoDe<{ previa: PreviaDoOnboarding }>(resposta)
      expect(previa).toMatchObject({
        fonte: 'receita',
        nicho: 'clínica de estética',
        cidade: 'Santo André',
        municipio: MUNICIPIO,
        atividades: [
          { cnae: CNAE, descricao: 'Atividades de estética e outros serviços de beleza' },
        ],
        tentativas: 1,
        pulada: false,
      })
      expect(previa.empresas).toHaveLength(6)
      expect(previa.empresas[0]).toMatchObject({ origem: 'receita', porte: 'mei' })

      const leads = await repositorioDeLeads(deps.d1, conta).obterVarios(
        previa.empresas.map((e) => e.leadId!),
      )
      expect(leads).toHaveLength(6)
      for (const lead of leads) {
        expect(lead).toMatchObject({
          origem: 'receita',
          whatsapp: 'nao_confirmado',
          porte: 'mei',
          primeiroNomeTitular: 'ANA',
          buscaId: null,
        })
        expect(lead.cnpj).toMatch(/^\d{14}$/)
      }
      expect(await repositorioDeLeads(deps.d1, conta).contarBuscasNoMes(deps.agora)).toBe(0)
      expect((await lerSituacaoDoOnboarding(deps.d1, conta)).passo).toBe('empresas')
    } finally {
      await mudarChaveDaReceita(deps.d1, false, 'fundador', deps.agora)
    }
  })

  it('Receita sem atividade escolhida: pede a atividade', async () => {
    const conta = await contaNaPrevia()
    const deps = dependenciasDeTeste(conta, { receita: env.RECEITA })
    const resposta = await fazerPrevia(pedido({ ...BUSCA_DA_RECEITA, cnaes: [] }), deps)
    expect(resposta.status).toBe(422)
    expect(await corpoDe(resposta)).toMatchObject({ campos: { cnaes: ESCOLHA_AS_ATIVIDADES } })
  })
})
