// POST /api/onboarding/previa: a busca grátis das etapas 1 e 2 do onboarding e a primeira mensagem
// da etapa 5 (ver `previa.ts`). Nunca fala com o provedor de WhatsApp; grava as empresas exibidas
// como leads da conta (sem busca gravada, que gastaria a cota, e sem reserva).
//
// A conta que chama ainda não pagou, e cada busca custa até 3 chamadas ao Google. Por isso
// a tentativa é TOMADA no banco antes do Google (`trocarResposta`, um compara-e-troca num único
// UPDATE): de vários pedidos simultâneos, só um passa. Depois da tomada, o trabalho vai até o fim
// mesmo que o cliente feche a aba (`manterVivo`): a busca dura até uns 30 s, e um pedido cortado no
// meio deixaria a tentativa gasta sem resultado. A tentativa só volta se o Google ou o
// processamento falharem de fato; desconexão não devolve nada (senão renderia Google de graça).
//
// Fonte (RF5): com a chave `receita_ligada`, o pedido pode vir com `fonte: 'receita'`, as
// atividades e a cidade escolhida. A prévia da Receita só lê a base (`previaDaReceita`): sem
// Google, sem WhatsApp e sem cota. No Google, a cidade escolhida vai como "nicho em Cidade, UF"
// (R7.5); a cidade digitada (pedido antigo) continua aceita.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import { gerarPrimeiraMensagem, primeiraMensagemPadrao } from '@shared/agente/primeira-mensagem'
import type { LeadDoAgente } from '@shared/agente/receita'
import type { PerfilParaOAgente } from '@shared/contratos/agente'
import { MAXIMO_DE_CNAES_POR_BUSCA, type Municipio } from '@shared/contratos/receita'
import { ehIdDeEstilo } from '@shared/agente/estilos'
import { trilhaDaOferta } from '@shared/contratos/oferta'
import { repositorioDeLeads } from '@shared/db/repos/leads/leads'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeBloqueios, repositorioDeReservas } from '@shared/db/repos/protecao/protecao'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import { registrarUso } from '@shared/db/repos/uso/uso'
import { cidadeParaOGoogle } from '@shared/places/busca'
import { buscarNoMaps, ErroDoMaps, type LugarEncontrado } from '@shared/places/places'
import { extrairTelefones } from '@shared/places/telefone'
import { ErroDaBuscaDaReceita } from '@shared/receita/busca/comum'
import { previaDaReceita } from '@shared/receita/busca/previa'
import type { Dependencias } from './dependencias'
import { erro, lerCorpo } from './http'
import {
  EMPRESAS_NA_PREVIA,
  lerPrevia,
  MENSAGENS_DA_PREVIA,
  PAGINAS_DA_PREVIA,
  podeBuscarAPrevia,
  previaComResultado,
  previaEmAndamento,
  TAMANHO_MAXIMO_DO_CAMPO,
  type PreviaDoOnboarding,
} from './previa'
import { PREVIA_DO_ONBOARDING } from './rascunho'
import { lerSituacaoDoOnboarding } from './situacao'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

/** Quanto esperar a IA escrever a mensagem antes de usar o texto de reserva. */
export const ESPERA_DA_MENSAGEM_MS = 25_000

export const PREVIA_FORA_DE_HORA = 'A busca grátis é só no começo da configuração.'
export const PREVIA_ESGOTADA =
  'A busca grátis já foi feita. Continue: depois de assinar você busca quantas vezes quiser.'
export const MENSAGEM_FORA_DE_HORA = 'Termine as etapas anteriores antes de ver a mensagem.'
export const PREVIA_EM_ANDAMENTO =
  'Já tem uma busca da prévia em andamento. Espere ela terminar e recarregue a página.'
export const PREVIA_MUDOU = 'A prévia mudou enquanto o pedido rodava. Recarregue a página.'
export const PREVIA_SEM_GOOGLE =
  'Não deu para buscar no Google agora. Tente de novo em instantes ou continue sem a prévia.'
export const PREVIA_SEM_RECEITA = 'A busca de empresas recém-abertas ainda não está disponível.'
export const PREVIA_RECEITA_FALHOU =
  'Não deu para buscar as empresas recém-abertas agora. Tente de novo em instantes ou continue sem a prévia.'
export const ESCOLHA_A_CIDADE = 'Escolha a cidade na lista ou pelo CEP.'
export const ESCOLHA_AS_ATIVIDADES = 'Escolha ao menos uma atividade.'

const campo = (vazio: string) =>
  z
    .string({ error: vazio })
    .trim()
    .min(2, vazio)
    .max(TAMANHO_MAXIMO_DO_CAMPO, `Use até ${TAMANHO_MAXIMO_DO_CAMPO} caracteres.`)

/** A cidade escolhida no campo de cidade ou CEP (`/api/cidades`). */
const municipioEscolhido = z.object(
  {
    codigo: z.string().regex(/^\d{1,7}$/, ESCOLHA_A_CIDADE),
    nome: z.string().trim().min(2, ESCOLHA_A_CIDADE).max(TAMANHO_MAXIMO_DO_CAMPO),
    uf: z.string().regex(/^[A-Z]{2}$/, ESCOLHA_A_CIDADE),
  },
  { error: ESCOLHA_A_CIDADE },
)

const esquemaDaBusca = z
  .object({
    acao: z.literal('buscar'),
    fonte: z.enum(['google', 'receita']).default('google'),
    nicho: campo('Diga que tipo de empresa você quer abordar.'),
    /** Google: a cidade escolhida ou, no pedido antigo, digitada. */
    cidade: z.union([campo('Diga a cidade.'), municipioEscolhido]).optional(),
    /** Receita: a cidade escolhida. */
    municipio: municipioEscolhido.optional(),
    /** Receita: de 1 a 3 CNAEs, só dígitos. */
    cnaes: z
      .array(z.string().regex(/^\d{7}$/, ESCOLHA_AS_ATIVIDADES), { error: ESCOLHA_AS_ATIVIDADES })
      .min(1, ESCOLHA_AS_ATIVIDADES)
      .max(MAXIMO_DE_CNAES_POR_BUSCA, `Use até ${MAXIMO_DE_CNAES_POR_BUSCA} atividades.`)
      .optional(),
  })
  .superRefine((pedido, ctx) => {
    if (pedido.fonte === 'google' && pedido.cidade === undefined) {
      ctx.addIssue({ code: 'custom', path: ['cidade'], message: ESCOLHA_A_CIDADE })
    }
    if (pedido.fonte === 'receita') {
      if (!pedido.municipio) {
        ctx.addIssue({ code: 'custom', path: ['cidade'], message: ESCOLHA_A_CIDADE })
      }
      if (!pedido.cnaes) {
        ctx.addIssue({ code: 'custom', path: ['cnaes'], message: ESCOLHA_AS_ATIVIDADES })
      }
    }
  })

const esquemaDaPrevia = z.discriminatedUnion(
  'acao',
  [
    esquemaDaBusca,
    z.object({ acao: z.literal('pular') }),
    z.object({
      acao: z.literal('mensagem'),
      estilo: z.string({ error: 'Escolha um estilo.' }).refine(ehIdDeEstilo, 'Escolha um estilo.'),
    }),
  ],
  { error: 'Não entendemos o pedido. Recarregue a página.' },
)

/** Celular: DDI 55, DDD e nove dígitos começando em 9. */
function ehCelular(telefone: string): boolean {
  return /^55\d{2}9\d{8}$/.test(telefone)
}

interface Candidata {
  lugar: LugarEncontrado
  telefones: string[]
  /** O número que vai para o lead: o primeiro celular, ou o primeiro fixo. */
  principal: string
  celular: boolean
}

/** Celulares antes dos fixos (mais chance de WhatsApp); dentro de cada grupo, mais avaliações. */
function ordem(a: Candidata, b: Candidata): number {
  return Number(b.celular) - Number(a.celular) || b.lugar.avaliacoes - a.lugar.avaliacoes
}

async function escreverMensagem(
  deps: Dependencias,
  perfil: PerfilParaOAgente,
  lead: LeadDoAgente,
  estilo: string,
): Promise<string> {
  try {
    const gerada = await gerarPrimeiraMensagem(deps.modelo(), {
      perfil,
      lead,
      estilo,
      sinal: AbortSignal.timeout(ESPERA_DA_MENSAGEM_MS),
    })
    return gerada.texto
  } catch (falha) {
    // Sem a IA, a prévia não para: entra o texto de reserva, que segue as mesmas regras.
    console.error('onboarding: a mensagem da prévia falhou:', (falha as Error)?.message ?? falha)
    return primeiraMensagemPadrao(perfil, lead)
  }
}

export async function fazerPrevia(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaPrevia)
  if (!corpo.ok) return corpo.resposta

  const situacao = await lerSituacaoDoOnboarding(deps.d1, deps.contaId, deps.agora)
  if (situacao.concluido) return erro(409, PREVIA_FORA_DE_HORA)

  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const perfil = await repo.obter()
  // O texto gravado como foi lido: é com ele que as trocas abaixo conferem se nada mudou.
  const gravado = perfil?.respostas[PREVIA_DO_ONBOARDING] ?? null
  const anterior = lerPrevia(perfil?.respostas)
  // Conta nova ainda sem perfil: a linha nasce vazia (sem apagar a de um pedido simultâneo).
  if (!perfil) await repo.garantir(deps.agora)
  const trocar = (esperado: string | null, novo: string | null) =>
    repo.trocarResposta(PREVIA_DO_ONBOARDING, esperado, novo, deps.agora)

  if (corpo.dados.acao === 'mensagem') {
    // Etapa 5: a primeira mensagem para a empresa mais bem avaliada, no estilo escolhido.
    if (!anterior || !previaComResultado(anterior) || !perfil?.texto || !perfil.nomeDeApresentacao)
      return erro(409, MENSAGEM_FORA_DE_HORA)
    const { estilo } = corpo.dados
    const geradas = anterior.mensagensGeradas ?? 0
    // Gerações esgotadas: fica a mensagem que já existe. Sem nenhuma (a oferta mudou no começo em
    // conversa e a mensagem antiga saiu, #593), entra o texto de reserva, sem IA e sem contar.
    const esgotadas = geradas >= MENSAGENS_DA_PREVIA
    if (anterior.mensagem?.estilo === estilo || (esgotadas && anterior.mensagem)) {
      return Response.json({ previa: anterior })
    }
    const alvo = anterior.empresas[0]!
    const perfilDoAgente: PerfilParaOAgente = {
      nomeDeApresentacao: perfil.nomeDeApresentacao,
      texto: perfil.texto,
      precoAPartirDeCentavos: perfil.precoAPartirDeCentavos,
      portfolioUrl: perfil.portfolioUrl,
      trilha: trilhaDaOferta(perfil.trilha),
    }
    const lead: LeadDoAgente = {
      nome: alvo.nome,
      categoria: alvo.categoria,
      cidade: anterior.cidade,
      temSite: alvo.site !== 'sem_site',
      classificacaoDeSite: alvo.site,
      // O nicho digitado vira o "Nicho" da mensagem (tema 2, item 6); na Receita, vale o ramo.
      nichoDaBusca: alvo.origem === 'receita' ? null : anterior.nicho || null,
      // Empresa da Receita: a abertura ignora o site e usa o primeiro nome do titular (RF6).
      ...(alvo.origem === 'receita'
        ? {
            origem: 'receita' as const,
            abertaEm: alvo.abertaEm ?? null,
            porte: alvo.porte ?? null,
            primeiroNomeTitular: alvo.primeiroNomeTitular ?? null,
          }
        : {}),
    }
    const texto = esgotadas
      ? primeiraMensagemPadrao(perfilDoAgente, lead)
      : await escreverMensagem(deps, perfilDoAgente, lead, estilo)
    const comMensagem: PreviaDoOnboarding = {
      ...anterior,
      mensagem: { empresa: alvo.nome, texto, estilo },
      mensagensGeradas: esgotadas ? geradas : geradas + 1,
    }
    if (!(await trocar(gravado, JSON.stringify(comMensagem)))) return erro(409, PREVIA_MUDOU)
    return Response.json({ previa: comMensagem })
  }

  if (corpo.dados.acao === 'pular') {
    // Seguir sem a prévia só faz sentido se ela não deu resultado.
    if (previaComResultado(anterior)) return Response.json({ previa: anterior })
    // Com a busca rodando, o pulo jogaria fora um resultado já pago (Google e IA): espera ela
    // terminar. Passado o prazo da marca o pedido é dado como perdido e pular volta a valer.
    if (previaEmAndamento(anterior, deps.agora)) return erro(409, PREVIA_EM_ANDAMENTO)
    const pulada: PreviaDoOnboarding = anterior
      ? { ...anterior, pulada: true, buscandoDesde: null }
      : {
          nicho: '',
          cidade: '',
          encontradas: 0,
          semSite: 0,
          paraAbordar: 0,
          empresas: [],
          mensagem: null,
          tentativas: 0,
          pulada: true,
          criadaEm: deps.agora,
        }
    // Só a chave da prévia é gravada, e só se ela não mudou desde a leitura.
    if (!(await trocar(gravado, JSON.stringify(pulada)))) return erro(409, PREVIA_MUDOU)
    return Response.json({ previa: pulada })
  }

  if (previaEmAndamento(anterior, deps.agora)) return erro(409, PREVIA_EM_ANDAMENTO)
  if (!podeBuscarAPrevia(anterior)) return erro(429, PREVIA_ESGOTADA)
  const { nicho, fonte } = corpo.dados
  // A opção da Receita só existe com a chave ligada (R7.9).
  const receita = fonte === 'receita' ? deps.receita : undefined
  if (fonte === 'receita' && (!receita || !(await receitaLigada(deps.d1)))) {
    return erro(404, PREVIA_SEM_RECEITA)
  }
  const escolhida: Municipio | null =
    fonte === 'receita'
      ? (corpo.dados.municipio ?? null)
      : typeof corpo.dados.cidade === 'object'
        ? corpo.dados.cidade
        : null
  // O que a tela mostra; no Google, a cidade escolhida vai como "Cidade, UF" (R7.5).
  const cidade = escolhida ? escolhida.nome : String(corpo.dados.cidade ?? '')
  const cidadeDoGoogle = cidadeParaOGoogle({ cidade, uf: escolhida?.uf })
  const cnaes = corpo.dados.cnaes ?? []

  // 0. Toma a tentativa ANTES do Google. A contagem já sobe e a marca `buscandoDesde` barra outro
  // pedido enquanto este roda. A troca só vale se a prévia gravada ainda é a que foi lida acima:
  // de vários pedidos simultâneos, um troca e os outros não encontram mais o valor que leram.
  const tomada: PreviaDoOnboarding = {
    fonte,
    nicho,
    cidade,
    municipio: escolhida,
    encontradas: 0,
    semSite: 0,
    paraAbordar: 0,
    empresas: [],
    mensagem: null,
    tentativas: (anterior?.tentativas ?? 0) + 1,
    pulada: false,
    criadaEm: deps.agora,
    reservadaAte: null,
    buscandoDesde: deps.agora,
  }
  const marca = JSON.stringify(tomada)
  if (!(await trocar(gravado, marca))) return erro(409, PREVIA_EM_ANDAMENTO)

  // Daqui em diante é uma promessa só: o Worker a mantém viva se o cliente desconectar, e a rota
  // aguarda a mesma promessa para responder. O resultado fica gravado de qualquer jeito e aparece
  // quando a tela recarregar.
  const trabalho = (async (): Promise<Response> => {
    try {
      return receita ? await lerAReceitaEGravar(receita) : await buscarEGravar()
    } catch (falha) {
      // O Google, a base da Receita ou o processamento falharam: a tentativa volta e a prévia fica
      // como estava antes do pedido. (A falha só da IA não chega aqui: entra o texto de reserva.)
      try {
        await trocar(marca, gravado)
      } catch (naoVoltou) {
        console.error('onboarding: a tentativa da prévia não foi devolvida:', naoVoltou)
      }
      if (falha instanceof ErroDaBuscaDaReceita) return erro(422, falha.message)
      if (receita) {
        console.error('onboarding: a prévia da Receita falhou:', (falha as Error)?.message ?? falha)
        return erro(503, PREVIA_RECEITA_FALHOU)
      }
      if (!(falha instanceof ErroDoMaps)) throw falha
      console.error('onboarding: a busca da prévia falhou:', falha.codigo, falha.message)
      return erro(503, PREVIA_SEM_GOOGLE)
    }
  })()
  deps.manterVivo?.(
    trabalho.catch((falha) => {
      console.error('onboarding: a prévia falhou:', (falha as Error)?.message ?? falha)
    }),
  )
  return trabalho

  /**
   * Prévia da Receita: as empresas abertas nos últimos 90 dias, lidas da base e gravadas como leads
   * "não confirmado" (`previaDaReceita`). Sem Google, sem WhatsApp e sem cota.
   */
  async function lerAReceitaEGravar(banco: D1Database): Promise<Response> {
    const resultado = await previaDaReceita(
      { d1: deps.d1, receita: banco, contaId: deps.contaId, agora: deps.agora },
      { cnaes, municipio: escolhida?.codigo ?? '', limite: EMPRESAS_NA_PREVIA },
    )
    const previa: PreviaDoOnboarding = {
      fonte: 'receita',
      nicho,
      cidade: resultado.cidade.nome,
      municipio: resultado.cidade,
      atividades: resultado.atividades,
      encontradas: resultado.paraAbordar,
      semSite: 0,
      paraAbordar: resultado.paraAbordar,
      empresas: resultado.empresas.map((empresa) => ({
        nome: empresa.nome,
        categoria: empresa.categoria,
        site: 'sem_site',
        avaliacoes: 0,
        nota: null,
        leadId: empresa.leadId,
        origem: 'receita',
        abertaEm: empresa.abertaEm,
        porte: empresa.porte,
        primeiroNomeTitular: empresa.primeiroNomeTitular,
      })),
      mensagem: null,
      mensagensGeradas: 0,
      tentativas: tomada.tentativas,
      pulada: false,
      criadaEm: deps.agora,
      reservadaAte: null,
    }
    if (!(await trocar(marca, JSON.stringify(previa)))) return erro(409, PREVIA_MUDOU)
    return Response.json({ previa })
  }

  async function buscarEGravar(): Promise<Response> {
    // 1. Até 3 páginas do Google (até 60 lugares), parando quando já há empresas suficientes.
    let chamadasFeitas = 0
    try {
      const { lugares, chamadas } = await buscarNoMaps(
        { nicho, cidade: cidadeDoGoogle },
        {
          chave: deps.chaveDoMaps,
          fetch: deps.fetch,
          paginas: PAGINAS_DA_PREVIA,
          parar: async (ate) => (await filtrar(ate)).length >= EMPRESAS_NA_PREVIA,
        },
      )
      chamadasFeitas = chamadas
      return await escolherEGravar(lugares)
    } finally {
      // Custo real por cliente: as chamadas cobradas do Google, mesmo que o resto falhe. Falha ao
      // gravar não para a prévia.
      if (chamadasFeitas > 0) {
        await registrarUso(
          deps.d1,
          deps.contaId,
          { item: 'maps_text_search', chamadas: 1, quantidade: chamadasFeitas },
          deps.agora,
        )
      }
    }
  }

  /**
   * Só o filtro de formato do telefone (celular ou fixo brasileiro com DDD): o WhatsApp é conferido
   * pelo motor antes de cada abordagem. Sem filtro de site. Número bloqueado ou reservado por outra
   * conta tira a empresa. A prévia só lê as reservas: ela mesma não reserva nada.
   */
  async function filtrar(lugares: LugarEncontrado[]): Promise<Candidata[]> {
    const comTelefone = lugares.flatMap((lugar): Candidata[] => {
      const telefones = extrairTelefones(lugar.telefone)
      if (telefones.length === 0) return []
      const celular = telefones.find(ehCelular)
      return [{ lugar, telefones, principal: celular ?? telefones[0]!, celular: Boolean(celular) }]
    })
    const todos = comTelefone.flatMap((item) => item.telefones)
    const [bloqueados, reservados] = await Promise.all([
      repositorioDeBloqueios(deps.d1).bloqueados(todos),
      repositorioDeReservas(deps.d1).foraDaBuscaDa(deps.contaId, todos, deps.agora),
    ])
    return comTelefone
      .filter((item) => item.telefones.every((t) => !bloqueados.has(t) && !reservados.has(t)))
      .sort(ordem)
  }

  async function escolherEGravar(lugares: LugarEncontrado[]): Promise<Response> {
    const livres = await filtrar(lugares)
    const escolhidas = livres.slice(0, EMPRESAS_NA_PREVIA)
    // 2. As empresas exibidas viram leads da conta: são elas que montam a campanha no fim.
    const gravados = await repositorioDeLeads(deps.d1, deps.contaId).gravarDaPrevia(
      escolhidas.map(({ lugar, principal }) => ({
        lugarId: lugar.lugarId,
        nome: lugar.nome,
        // O nicho digitado vira o "Nicho" da mensagem (tema 2, item 6). Nome para conversa e
        // gênero ficam nulos: a regra vale na hora do uso e a IA da busca grava os dois (tema 9).
        nichoDaBusca: nicho,
        telefone: principal,
        categoria: lugar.categoria,
        cidade,
        temSite: lugar.temSite,
        classificacaoDeSite: lugar.site,
        avaliacoes: lugar.avaliacoes,
        prioridade: lugar.avaliacoes,
        whatsapp: 'nao_confirmado',
        telefoneDoGoogle: lugar.telefone,
        nota: lugar.nota,
      })),
      deps.agora,
    )
    const leadPorTelefone = new Map(gravados.map((lead) => [lead.telefone, lead.id]))

    const previa: PreviaDoOnboarding = {
      fonte: 'google',
      nicho,
      cidade,
      municipio: escolhida,
      encontradas: lugares.length,
      semSite: lugares.filter((lugar) => lugar.site !== 'com_site').length,
      paraAbordar: livres.length,
      empresas: escolhidas.map(({ lugar, principal }) => ({
        nome: lugar.nome,
        categoria: lugar.categoria,
        site: lugar.site,
        avaliacoes: lugar.avaliacoes,
        nota: lugar.nota,
        leadId: leadPorTelefone.get(principal),
      })),
      mensagem: null,
      mensagensGeradas: 0,
      tentativas: tomada.tentativas,
      pulada: false,
      criadaEm: deps.agora,
      reservadaAte: null,
    }
    // Grava o resultado no lugar da marca, e só a chave da prévia: respostas editadas enquanto a
    // busca rodava ficam como estão. Se a marca não está mais lá (o usuário seguiu sem a prévia, ou
    // o pedido passou do prazo e outro tomou a vez), o que está gravado vale e este resultado sai.
    if (!(await trocar(marca, JSON.stringify(previa)))) return erro(409, PREVIA_MUDOU)
    return Response.json({ previa })
  }
}
