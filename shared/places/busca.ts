// Serviço de busca de leads: Google Maps por nicho e cidade ("nicho em Cidade, UF", RF10),
// devolvendo as empresas que o bot consegue abordar. A ordem dos filtros vai do mais barato ao mais caro, para consultar o WhatsApp o mínimo possível:
//   1. Google Maps (até 3 páginas de 20, sem repetir lugar) e registro do uso de busca, com o
//      número de chamadas (é o que a cota conta) e o município escolhido em `buscas.filtros`;
//   2. opção "Só empresas sem site" (desligada por padrão, issue #398): mantém quem não tem site e
//      quem só tem rede social, link de bio, delivery ou cardápio digital no lugar do site; deixa
//      de fora quem tem site próprio. Desligada, todas seguem. O filtro não busca páginas a mais: a busca gasta igual;
//   3. telefone brasileiro válido, sem consulta: celular ou fixo, com DDD (muitos negócios usam o
//      WhatsApp Business no fixo). O campo do Google às vezes traz dois números: entram todos;
//   4. fora as empresas com algum número bloqueado (lista global) ou reservado por outra conta;
//   5. WhatsApp: cache global de 30 dias e, para o que faltar, um único lote no provedor, pela
//      conexão da própria conta. De cada empresa fica só o número com WhatsApp (se mais de um
//      tiver, o celular);
//   6. prioridade (só o volume de avaliações) e gravação. A classificação de site continua gravada
//      no lead, só como contexto para a IA, junto com o endereço do site e o link do Maps (ficha);
//   7. triagem pela IA (temas 2 e 9 das melhorias do feedback): uma chamada com nome e categoria das
//      empresas que passaram no bloqueio, em paralelo com a conferência de WhatsApp. Marca cada lead
//      como `do_ramo` ou `fora_do_ramo` (não descarta) e grava o nome para conversa e o gênero.
//      Sem IA ou com falha, os leads ficam `sem_triagem` e a busca segue igual.
//
// A verificação que falha não zera a busca. Se o provedor não responde, ou responde de um jeito que
// indica defeito (`MINIMO_PARA_ANOMALIA` ou mais números consultados e nenhum com WhatsApp), as
// empresas aparecem como "WhatsApp não confirmado" (`nao_confirmado`): podem ser postas em
// campanha, e o motor confere o número de novo imediatamente antes de abordar. Nesses casos nenhum
// resultado negativo vai para o cache global, e a busca fica marcada (`buscas.verificacao`).
//
// Empresa sem WhatsApp em nenhum número é descartada, sem ser gravada (a lista "Para contato
// manual" saiu, issue #279). A empresa para a qual o usuário já tinha informado um número (lead com
// `origem_do_telefone = 'usuario'`, de antes disso) continua valendo com o número dele.
//
// A busca não persegue uma meta de empresas "sem site" (a de 40 em 60 saiu com a RF10): ela
// devolve o que o Google tiver, das mais avaliadas para as menos. Com a opção "Só empresas sem
// site", sobra menos, e a tela diz quantas ficaram de fora por terem site.
import type { D1Database } from '@cloudflare/workers-types'
import {
  MINIMO_PARA_ANOMALIA,
  totaisVazios,
  type EstadoDoWhatsapp,
  type SituacaoDaVerificacao,
} from '../contratos/busca'
import type { IdConta } from '../contratos/conta'
import type { ModeloDeIA } from '../contratos/ia'
import type { FiltrosDoGoogle } from '../contratos/receita'
import type { Retangulo } from '../contratos/reabastecimento'
import { semAcento } from './localidades'
import type { NumeroVerificado, ProvedorWhatsApp } from '../contratos/whatsapp'
import { triarEmpresas, type ResultadoDaTriagem } from '../agente/triagem'
import {
  repositorioDeLeads,
  type Lead,
  type NovoLead,
  type TriagemDoLead,
} from '../db/repos/leads/leads'
import { cacheDeVerificacao } from '../db/repos/leads/verificacoes'
import { repositorioDeOcultos } from '../db/repos/ocultos/ocultos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../db/repos/protecao/protecao'
import { registrarUso } from '../db/repos/uso/uso'
import { buscarNoMaps, type LugarEncontrado } from './places'
import { calcularPrioridade } from './prioridade'
import { extrairTelefones, tipoDoTelefone } from './telefone'

export interface PedidoDeBusca {
  nicho: string
  /** Nome da cidade, sem a UF (`Santo André`). É o que fica na busca e nos leads. */
  cidade: string
  /** Sigla da UF. Com ela, o Google recebe "nicho em Cidade, UF" (evita cidades de mesmo nome). */
  uf?: string
  /** Código do município da Receita, guardado em `buscas.filtros` para a "última cidade". */
  municipio?: string
  /**
   * Opção "Só empresas sem site" (issue #398). `true`: fica quem não tem site e quem só tem rede
   * social; quem tem site próprio sai antes da conferência de WhatsApp. Padrão: `false` (todas).
   */
  semSite?: boolean
  /**
   * Reabastecimento automático (#675): a busca fica presa a este bloco da cidade. A busca fica
   * marcada como automática nos filtros.
   */
  area?: Retangulo & { municipio: string | null }
  /** Busca feita pelo reabastecimento automático (gravado em `buscas.filtros`). */
  automatica?: boolean
}

/** O texto da cidade que vai ao Google: "Santo André, SP" (ou só a cidade, sem UF). */
export function cidadeParaOGoogle(pedido: Pick<PedidoDeBusca, 'cidade' | 'uf'>): string {
  const cidade = pedido.cidade.trim()
  const uf = pedido.uf?.trim().toUpperCase()
  return uf ? `${cidade}, ${uf}` : cidade
}

export interface DependenciasDaBusca {
  d1: D1Database
  /** Conta que busca. Sai sempre da sessão. */
  contaId: IdConta
  provedor: Pick<ProvedorWhatsApp, 'verificarNumeros'>
  /** Conexão de WhatsApp da própria conta (`conexoes.instancia`). Sem ela, a busca recusa. */
  instancia: string | null
  /** `GOOGLE_MAPS_API_KEY`. */
  chaveDoMaps: string | undefined
  /** Injetável nos testes. */
  fetch?: typeof fetch
  agora?: () => number
  /**
   * Modelo de IA da triagem (o mais barato, com o uso gravado na conta). `null` ou ausente: sem
   * triagem, os leads ficam `sem_triagem`.
   */
  modeloDaTriagem?: () => ModeloDeIA | null
  /**
   * Busca já reservada na cota (`repositorioDeLeads.reservarBusca`) por quem chama. Com ela, a
   * busca acerta a reserva em vez de gravar uma nova, e a devolve se o Google falhar.
   */
  buscaReservada?: string
}

/** Por onde as empresas da busca saíram, para a tela dizer o motivo exato de uma busca vazia. */
export interface FunilDaBusca {
  /** Com site próprio, tiradas pela opção "Só empresas sem site". Zero com a opção desligada. */
  comSite: number
  /**
   * Empresas consideradas (fora as repetidas, as com site tiradas pela opção e as com número já
   * informado pelo usuário).
   */
  noFiltro: number
  /** Sem telefone brasileiro válido no Google Maps. */
  semTelefone: number
  /** Com algum número na lista de bloqueio ou reservado por outra conta. */
  indisponiveis: number
  /** Nenhum número com WhatsApp (verificação que respondeu). */
  semWhatsapp: number
  /** A verificação falhou ou não respondeu: ficaram como "WhatsApp não confirmado". */
  naoConfirmadas: number
}

/**
 * Como foi a triagem da IA nesta busca. `feita`: a IA respondeu; `falhou`: a IA falhou ou respondeu
 * torto (tudo `sem_triagem`); `sem_ia`: nenhum modelo configurado.
 */
export type SituacaoDaTriagem = 'feita' | 'falhou' | 'sem_ia'

export interface ResultadoDaBusca {
  buscaId: string
  /** Leads abordáveis (`confirmado` ou `nao_confirmado`), do mais avaliado para o menos. */
  leads: Lead[]
  /** Lugares abertos e sem repetição que o Google Maps devolveu (até 60). */
  resultadosBrutos: number
  /** Números consultados no provedor nesta busca (fora o que veio do cache). */
  numerosVerificados: number
  /** Chamadas ao Text Search (1 a 3). O Google cobra por chamada. */
  chamadasAoMaps: number
  /** Uma página depois da primeira falhou e a busca seguiu com as anteriores. */
  paginacaoInterrompida: boolean
  /** Como foi a verificação de WhatsApp (`buscas.verificacao`). */
  verificacao: SituacaoDaVerificacao
  funil: FunilDaBusca
  triagem: SituacaoDaTriagem
}

export const CODIGOS_DE_ERRO_DA_BUSCA = ['pedido_invalido', 'sem_conexao'] as const
export type CodigoDeErroDaBusca = (typeof CODIGOS_DE_ERRO_DA_BUSCA)[number]

/** Falha da busca que não vem do Google nem do provedor. A mensagem pode ir para a interface. */
export class ErroDaBusca extends Error {
  constructor(
    public readonly codigo: CodigoDeErroDaBusca,
    mensagem: string,
  ) {
    super(mensagem)
    this.name = 'ErroDaBusca'
  }
}

const TAMANHO_MAXIMO = 80
/** O campo de telefone do Google é curto; o corte só protege o banco de um valor absurdo. */
const TAMANHO_DO_TELEFONE_DO_GOOGLE = 80

/** Chave de comparação de um número brasileiro: DDD e os oito últimos dígitos (ignora o nono). */
function chaveDoNumero(numero: string): string {
  let digitos = numero.replace(/\D/g, '')
  if (digitos.length > 11 && digitos.startsWith('55')) digitos = digitos.slice(2)
  return `${digitos.slice(0, 2)}${digitos.slice(-8)}`
}

/**
 * Liga cada número pedido à resposta do provedor. Primeiro pelo número exato; o que sobrar, pela
 * chave sem o nono dígito (o WhatsApp devolve contas antigas sem o 9). Cada resposta serve a um
 * número só: o fixo `3333-4444` e o celular `93333-4444` do mesmo DDD não se confundem.
 */
export function casarRespostas(
  pedidos: string[],
  respostas: NumeroVerificado[],
): Map<string, NumeroVerificado> {
  const casadas = new Map<string, NumeroVerificado>()
  const usadas = new Set<NumeroVerificado>()
  for (const pedido of pedidos) {
    const exata = respostas.find((r) => !usadas.has(r) && r.numero.replace(/\D/g, '') === pedido)
    if (!exata) continue
    casadas.set(pedido, exata)
    usadas.add(exata)
  }
  for (const pedido of pedidos) {
    if (casadas.has(pedido)) continue
    const chave = chaveDoNumero(pedido)
    const parecida = respostas.find((r) => !usadas.has(r) && chaveDoNumero(r.numero) === chave)
    if (!parecida) continue
    casadas.set(pedido, parecida)
    usadas.add(parecida)
  }
  return casadas
}

interface Candidato {
  lugar: LugarEncontrado
  /** Todos os números brasileiros válidos do campo de telefone, na ordem do Google. */
  telefones: string[]
}

/**
 * De todos os números da empresa, fica um só: o que tem WhatsApp (se mais de um tiver, o celular).
 * Sem nenhum confirmado, o que ficou por confirmar; sem nenhum por confirmar, a empresa não tem
 * WhatsApp e guarda o primeiro número que o Google informou.
 */
export function escolherNumero(
  telefones: string[],
  estados: ReadonlyMap<string, EstadoDoWhatsapp>,
): { telefone: string; whatsapp: EstadoDoWhatsapp } {
  const preferido = (estado: EstadoDoWhatsapp): string | undefined => {
    const lista = telefones.filter((t) => (estados.get(t) ?? 'nao_confirmado') === estado)
    return lista.find((t) => tipoDoTelefone(t) === 'celular') ?? lista[0]
  }
  const confirmado = preferido('confirmado')
  if (confirmado) return { telefone: confirmado, whatsapp: 'confirmado' }
  const porConfirmar = preferido('nao_confirmado')
  if (porConfirmar) return { telefone: porConfirmar, whatsapp: 'nao_confirmado' }
  return { telefone: telefones[0], whatsapp: 'sem_whatsapp' }
}

function textoDoErro(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/**
 * Busca empresas por nicho e cidade. Devolve os leads abordáveis (WhatsApp confirmado ou por
 * confirmar, fora de bloqueio e de reserva de outra conta), já gravados na conta. Empresa sem
 * WhatsApp é descartada. Registra o uso de busca, mas não aplica a cota: quem chama confere a cota
 * antes (T43).
 *
 * Erros: `ErroDaBusca` (pedido inválido, conta sem conexão) e `ErroDoMaps` (Google). Falha do
 * provedor de WhatsApp não é erro da busca: as empresas saem como `nao_confirmado` e a busca fica
 * marcada com `verificacao = 'falhou'`.
 */
export async function buscarLeads(
  dependencias: DependenciasDaBusca,
  pedido: PedidoDeBusca,
): Promise<ResultadoDaBusca> {
  const nicho = pedido.nicho.trim()
  const cidade = pedido.cidade.trim()
  const semSite = pedido.semSite ?? false
  if (!nicho || !cidade || nicho.length > TAMANHO_MAXIMO || cidade.length > TAMANHO_MAXIMO) {
    throw new ErroDaBusca('pedido_invalido', 'Informe o nicho e a cidade da busca.')
  }

  const { d1, contaId, provedor, instancia } = dependencias
  // A verificação usa a conexão da própria conta: sem ela, nem gasta a chamada ao Google.
  if (!instancia) {
    throw new ErroDaBusca('sem_conexao', 'Conecte o seu número de WhatsApp antes de buscar.')
  }
  const agora = dependencias.agora ?? Date.now
  const repoLeads = repositorioDeLeads(d1, contaId)

  // 1. Google Maps
  const { buscaReservada } = dependencias
  let maps: Awaited<ReturnType<typeof buscarNoMaps>>
  try {
    maps = await buscarNoMaps(
      { nicho, cidade: cidadeParaOGoogle(pedido), ...(pedido.area ? { area: pedido.area } : {}) },
      { chave: dependencias.chaveDoMaps, fetch: dependencias.fetch },
    )
  } catch (falha) {
    // O Google não respondeu: a reserva volta para a cota, como antes da reserva existir.
    // Se nem a devolução der certo, o erro que vale para a tela continua sendo o do Google.
    if (buscaReservada) await repoLeads.cancelarReserva(buscaReservada).catch(() => undefined)
    throw falha
  }
  // Custo real por cliente: as chamadas cobradas do Google (falha ao gravar não para a busca).
  await registrarUso(
    d1,
    contaId,
    { item: 'maps_text_search', chamadas: 1, quantidade: maps.chamadas },
    agora(),
  )
  // O bloco é um retângulo: o que caiu numa cidade ou num estado vizinho não é desta cidade (a
  // mensagem diria a cidade errada). Sem endereço do Google, a empresa segue.
  const { area, uf } = pedido
  const lugares = area
    ? maps.lugares.filter(
        (lugar) =>
          (!lugar.uf || !uf || lugar.uf === uf) &&
          (!lugar.municipio ||
            !area.municipio ||
            semAcento(lugar.municipio) === semAcento(area.municipio)),
      )
    : maps.lugares
  // Os totais por grupo de site continuam gravados na busca (o painel administrativo lê), mas a
  // tela não mostra mais.
  const brutos = totaisVazios()
  for (const lugar of lugares) brutos[lugar.site] += 1
  // A escolha do "Só empresas sem site" fica nos filtros, para a próxima busca abrir com ela.
  const filtros: FiltrosDoGoogle = {
    fonte: 'google',
    ...(pedido.municipio ? { municipio: pedido.municipio } : {}),
    semSite,
    ...(pedido.automatica ? { automatica: true as const } : {}),
  }
  const registro = {
    nicho,
    cidade,
    semSite,
    filtros,
    chamadasAoMaps: maps.chamadas,
    resultadosSemSite: brutos.sem_site,
    resultadosSoRedeSocial: brutos.so_rede_social,
  }
  const buscaId = buscaReservada
    ? await repoLeads.acertarReserva(buscaReservada, registro)
    : await repoLeads.registrarBusca(registro, agora())

  // Empresa para a qual o usuário já informou um número: vale o número dele, não o do Google.
  const comNumeroInformado = new Set(
    (await repoLeads.porLugares(lugares.map((lugar) => lugar.lugarId)))
      .filter((lead) => lead.origemDoTelefone === 'usuario')
      .map((lead) => lead.lugarId),
  )

  // 2 e 3. Opção "Só empresas sem site" e telefone válido, sem consulta. Um número pertence a uma
  // empresa só: o primeiro lugar fica com ele.
  const funil: FunilDaBusca = {
    comSite: 0,
    noFiltro: 0,
    semTelefone: 0,
    indisponiveis: 0,
    semWhatsapp: 0,
    naoConfirmadas: 0,
  }
  const numerosTomados = new Set<string>()
  const candidatos: Candidato[] = []
  for (const lugar of lugares) {
    // Empresa com número informado pelo usuário não entra em nenhuma conta do funil, nem em
    // "com site próprio".
    if (comNumeroInformado.has(lugar.lugarId)) continue
    if (semSite && lugar.site === 'com_site') {
      funil.comSite += 1
      continue
    }
    funil.noFiltro += 1
    const doCampo = extrairTelefones(lugar.telefone)
    if (doCampo.length === 0) {
      funil.semTelefone += 1
      continue
    }
    const telefones = doCampo.filter((telefone) => !numerosTomados.has(telefone))
    // Mesmo número de outra empresa da busca: é a mesma empresa repetida no Google.
    if (telefones.length === 0) {
      funil.noFiltro -= 1
      continue
    }
    for (const telefone of telefones) numerosTomados.add(telefone)
    candidatos.push({ lugar, telefones })
  }

  // 4. Bloqueio global e reservas. Um número bloqueado ou reservado tira a empresa inteira: quem
  // pediu para parar num número não deve ser abordado pelo outro.
  const todos = candidatos.flatMap((candidato) => candidato.telefones)
  const [bloqueados, reservados] = await Promise.all([
    repositorioDeBloqueios(d1).bloqueados(todos),
    repositorioDeReservas(d1).foraDaBuscaDa(contaId, todos, agora()),
  ])
  const disponiveis = candidatos.filter((candidato) =>
    candidato.telefones.every((t) => !bloqueados.has(t) && !reservados.has(t)),
  )
  // Empresas que a conta excluiu (tema 1 das melhorias do feedback): fora pelo lugar ou por qualquer
  // um dos números, para não voltarem com outro telefone.
  const visiveis = new Set(
    (
      await repositorioDeOcultos(d1, contaId).filtrarCandidatos(
        disponiveis.flatMap((candidato) =>
          candidato.telefones.map((telefone) => ({ telefone, lugarId: candidato.lugar.lugarId })),
        ),
      )
    ).map((par) => `${par.lugarId} ${par.telefone}`),
  )
  const livres = disponiveis.filter((candidato) =>
    candidato.telefones.every((t) => visiveis.has(`${candidato.lugar.lugarId} ${t}`)),
  )
  funil.indisponiveis = candidatos.length - livres.length

  // 7 (começa aqui). Triagem pela IA, em paralelo com a conferência de WhatsApp: a busca não espera
  // uma pela outra. Nunca lança (falha vira `null`).
  const triagem = iniciarTriagem(dependencias.modeloDaTriagem, nicho, livres)

  // 5. WhatsApp: cache e um único lote para o que faltar
  const numeros = livres.flatMap((candidato) => candidato.telefones)
  const cache = cacheDeVerificacao(d1)
  const guardadas = await cache.validas(numeros, agora())
  const estados = new Map<string, EstadoDoWhatsapp>()
  for (const [telefone, guardada] of guardadas) {
    estados.set(telefone, guardada.temWhatsapp ? 'confirmado' : 'sem_whatsapp')
  }
  const aConsultar = numeros.filter((telefone) => !guardadas.has(telefone))

  let numerosVerificados = 0
  let verificacao: SituacaoDaVerificacao = 'ok'
  if (aConsultar.length > 0) {
    let respostas: NumeroVerificado[] | null = null
    try {
      respostas = await provedor.verificarNumeros(instancia, aConsultar)
    } catch (erro) {
      // A falha do provedor não zera a busca: os números ficam por confirmar.
      verificacao = 'falhou'
      console.error('busca: a verificação de WhatsApp falhou', {
        evento: 'busca_verificacao_falhou',
        buscaId,
        contaId,
        numerosConsultados: aConsultar.length,
        erro: textoDoErro(erro),
      })
    }
    if (respostas) {
      numerosVerificados = aConsultar.length
      // Número sem resposta do provedor não entra no cache: fica por confirmar.
      const resultados = [...casarRespostas(aConsultar, respostas)].map(([telefone, resposta]) => ({
        telefone,
        temWhatsapp: resposta.temWhatsApp,
        jid: resposta.temWhatsApp ? resposta.jid : null,
      }))
      const comWhatsapp = resultados.filter((resultado) => resultado.temWhatsapp).length
      if (resultados.length >= MINIMO_PARA_ANOMALIA && comWhatsapp === 0) {
        // Dez ou mais números e nenhum com WhatsApp é sinal de defeito, não de mercado: nada vai
        // para o cache e as empresas ficam por confirmar.
        verificacao = 'anomalia'
        console.error('busca: nenhum número com WhatsApp entre os verificados', {
          evento: 'busca_anomalia_de_whatsapp',
          buscaId,
          contaId,
          nicho,
          cidade,
          numerosVerificados: resultados.length,
          comWhatsapp,
        })
      } else {
        await cache.gravar(resultados, agora())
        for (const resultado of resultados) {
          estados.set(resultado.telefone, resultado.temWhatsapp ? 'confirmado' : 'sem_whatsapp')
        }
      }
    }
  }

  // 6. Um número por empresa, prioridade e gravação. Empresa sem WhatsApp é descartada.
  const novos: NovoLead[] = []
  for (const { lugar, telefones } of livres) {
    const { telefone, whatsapp } = escolherNumero(telefones, estados)
    if (whatsapp === 'sem_whatsapp') {
      funil.semWhatsapp += 1
      continue
    }
    if (whatsapp === 'nao_confirmado') funil.naoConfirmadas += 1
    novos.push({
      lugarId: lugar.lugarId,
      nome: lugar.nome,
      // Nome para conversa e gênero ficam nulos: a limpeza por regra é feita na hora do uso, e a IA
      // da busca (tema 9, item 1) é quem grava os dois.
      // O nicho que o usuário buscou vira o `{nicho}` da mensagem (tema 2, item 6).
      nichoDaBusca: nicho,
      telefone,
      categoria: lugar.categoria,
      cidade,
      temSite: lugar.temSite,
      classificacaoDeSite: lugar.site,
      avaliacoes: lugar.avaliacoes,
      prioridade: calcularPrioridade({ avaliacoes: lugar.avaliacoes }),
      whatsapp,
      origemDoTelefone: 'google',
      telefoneDoGoogle: lugar.telefone?.slice(0, TAMANHO_DO_TELEFONE_DO_GOOGLE) ?? null,
      nota: lugar.nota,
      siteUrl: lugar.siteUrl,
      mapsUrl: lugar.mapsUrl,
    })
  }

  const gravados = await repoLeads.concluirBusca(
    buscaId,
    {
      resultadosBrutos: lugares.length,
      resultadosAproveitaveis: novos.length,
      numerosVerificados,
      verificacao,
    },
    novos,
    agora(),
  )
  // 7. Grava a triagem em todos os leads da busca, inclusive os que a conta já tinha (vale o nicho
  // desta busca). Falha ao gravar não derruba a busca.
  const { situacao, resultados } = await triagem
  const lugarDoTelefone = new Map(novos.map((novo) => [novo.telefone, novo]))
  let leadsDaBusca = gravados
  try {
    const itens: TriagemDoLead[] = gravados.flatMap((lead) => {
      const novo = lugarDoTelefone.get(lead.telefone)
      if (!novo) return []
      const resultado = resultados?.get(novo.lugarId)
      return [
        {
          id: lead.id,
          triagem: resultado?.triagem ?? 'sem_triagem',
          motivoDaTriagem: resultado?.triagem ? resultado.motivo : null,
          nomeNaConversa: resultado?.nomeNaConversa ?? null,
          generoDoNome: resultado?.generoDoNome ?? null,
          siteUrl: novo.siteUrl,
          mapsUrl: novo.mapsUrl,
        },
      ]
    })
    if (itens.length > 0) {
      await repoLeads.gravarTriagem(itens)
      const atualizados = new Map(
        (await repoLeads.obterVarios(itens.map((item) => item.id))).map((lead) => [lead.id, lead]),
      )
      leadsDaBusca = gravados.map((lead) => atualizados.get(lead.id) ?? lead)
    }
  } catch (erro) {
    console.error('busca: não deu para gravar a triagem', {
      evento: 'busca_triagem_nao_gravada',
      buscaId,
      contaId,
      erro: textoDoErro(erro),
    })
  }
  return {
    buscaId,
    // Lead que a conta já tinha como `sem_whatsapp` (de antes da #279) não volta para a busca.
    leads: leadsDaBusca.filter((lead) => lead.whatsapp !== 'sem_whatsapp'),
    resultadosBrutos: lugares.length,
    numerosVerificados,
    chamadasAoMaps: maps.chamadas,
    paginacaoInterrompida: maps.paginacaoInterrompida,
    verificacao,
    funil,
    triagem: situacao,
  }
}

/**
 * Começa a triagem da IA com nome e categoria das empresas (pelo `lugarId`). Nunca lança: sem
 * modelo, `sem_ia`; com falha, `falhou`.
 */
async function iniciarTriagem(
  criarModelo: (() => ModeloDeIA | null) | undefined,
  nicho: string,
  candidatos: Candidato[],
): Promise<{ situacao: SituacaoDaTriagem; resultados: Map<string, ResultadoDaTriagem> | null }> {
  if (candidatos.length === 0) return { situacao: 'feita', resultados: new Map() }
  let modelo: ModeloDeIA | null = null
  try {
    modelo = criarModelo?.() ?? null
  } catch (erro) {
    console.error('busca: o modelo da triagem não abriu', {
      evento: 'triagem_sem_modelo',
      erro: textoDoErro(erro),
    })
    return { situacao: 'falhou', resultados: null }
  }
  if (!modelo) return { situacao: 'sem_ia', resultados: null }
  const resultados = await triarEmpresas(modelo, {
    nicho,
    empresas: candidatos.map(({ lugar }) => ({
      id: lugar.lugarId,
      nome: lugar.nome,
      categoria: lugar.categoria,
    })),
  })
  return { situacao: resultados ? 'feita' : 'falhou', resultados }
}
