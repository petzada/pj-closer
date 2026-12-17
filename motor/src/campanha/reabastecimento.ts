// Reabastecimento automático da fila e aviso de fila acabando (#675, decisão do fundador de
// 15/12/2026). Roda dentro da rotina do módulo `campanha`, uma passada a cada
// `MINUTOS_ENTRE_PASSADAS` minutos. Regras puras em `shared/cotas/reabastecimento.ts`.
//
// Passada do reabastecimento (das 7h às 21h): para cada vendedor com campanha ligada e menos de 1
// dia de fila, até `BUSCAS_POR_PASSADA` buscas no total, uma por vendedor. A busca é a mesma da
// tela (`buscarLeads`: bloqueios, reservas, empresas excluídas, verificação de WhatsApp, triagem e
// deduplicação), reservada na cota da conta menos a parte da busca manual, com a trava de estoque e
// o teto diário. O que volta (fora o que a IA marcou como fora do ramo) entra na campanha pelo
// mesmo caminho do "Adicionar à campanha" (`adicionarLeads`), que tira quem já foi abordado, já está
// em outra campanha, já conversa com a conta ou é de outro vendedor.
//
// Passada do aviso (a cada 30 minutos, dias úteis, das 9h às 18h, só contas pagantes): para cada vendedor com a fila curta em que o
// automático não resolve (desligado, sem cota ou sem empresas), um aviso a cada 2 dias no máximo,
// até `AVISOS_POR_PASSADA` por passada: o primeiro deploy não dispara uma rajada.
import { permissoesDaAssinatura } from '../../../shared/assinatura'
import { dataDaRenovacao, mesDaCota } from '../../../shared/cotas/busca'
import {
  AVISOS_POR_PASSADA,
  blocoCheio,
  BUSCAS_POR_PASSADA,
  dentroDoHorarioDoReabastecimento,
  dentroDoHorarioDosAvisos,
  ehMinutoDaPassada,
  ehMinutoDoAviso,
  limiteDoAutomatico,
  motivoDaFilaAcabando,
  planoComVizinhas,
  planoDepoisDaVizinha,
  planoDepoisDoBloco,
  planoLocalizado,
  planoSemCidade,
  podeAvisarDeNovo,
  proximoPasso,
  RAIO_DAS_VIZINHAS_M,
  TETO_DIARIO_DE_BUSCAS,
} from '../../../shared/cotas/reabastecimento'
import { estoqueDaConta, estoqueParaOAviso, usoDoMes } from '../../../shared/cotas/uso'
import { PAGINAS_POR_BUSCA } from '../../../shared/contratos/busca'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import type { PlanoDoReabastecimento } from '../../../shared/contratos/reabastecimento'
import type { Instante } from '../../../shared/contratos/tempo'
import type { IdVendedor } from '../../../shared/contratos/vendedor'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import {
  situacaoDoAgente,
  type EscolhaDaDescida,
  type VagasDaConta,
} from '../../../shared/agentes/vigencia'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { repositorioDeLeads } from '../../../shared/db/repos/leads/leads'
import {
  repositorioDeReabastecimento,
  vendedoresComFilaCurta,
  type CampanhaDaFilaCurta,
  type Reabastecimento,
  type VendedorComFilaCurta,
} from '../../../shared/db/repos/reabastecimento/reabastecimento'
import { registrarUso } from '../../../shared/db/repos/uso/uso'
import { cidadesVizinhas, localizarCidade } from '../../../shared/places/localidades'
import { ErroDoMaps } from '../../../shared/places/places'
import { buscarLeads, ErroDaBusca } from '../../../shared/places/busca'
import { meiaNoiteDeBrasilia } from '../../../shared/regras/brasilia'
import type { DadosDoAvisoDeFila } from '../../../shared/aviso-de-fila'
import type { D1Database } from '@cloudflare/workers-types'

export interface DependenciasDoReabastecimento {
  d1: D1Database
  provedor: Pick<ProvedorWhatsApp, 'verificarNumeros'>
  /** `GOOGLE_MAPS_API_KEY`. Sem ela, nada busca (e nada conta como falha da campanha). */
  chaveDoMaps: string | undefined
  /** Injetável nos testes. */
  fetch?: typeof fetch
  /** Modelo da triagem para a conta (com o uso gravado nela); `null`: sem triagem. */
  modeloDaTriagem?: (contaId: IdConta) => ModeloDeIA | null
  /** Manda o aviso de fila acabando (WhatsApp pessoal e e-mail). */
  avisar: (aviso: AvisoDeFila) => Promise<void>
  relogio: () => Instante
  /**
   * Quando o gatilho do minuto disparou. Decide se este é o minuto da passada: o relógio de depois
   * dos envios já pode estar no minuto seguinte (o gatilho dispara perto do segundo 56), e a passada
   * rodaria duas vezes ou nenhuma. Padrão: o relógio.
   */
  disparadoEm?: Instante
  /** As mesmas do ciclo (`DependenciasDaCampanha`): vagas do plano e escolha da descida. */
  vagasDeAgentes?: VagasDaConta
  escolhaDaDescida?: EscolhaDaDescida
}

export interface AvisoDeFila {
  contaId: IdConta
  vendedorId: IdVendedor
  dados: DadosDoAvisoDeFila
  agora: Instante
}

export interface ResumoDoReabastecimento {
  buscas: number
  adicionadas: number
  avisos: number
}

/** Uma passada: reabastece e avisa, cada parte no seu horário. Nunca lança. */
export async function rodarReabastecimento(
  deps: DependenciasDoReabastecimento,
): Promise<ResumoDoReabastecimento> {
  const resumo: ResumoDoReabastecimento = { buscas: 0, adicionadas: 0, avisos: 0 }
  const agora = deps.relogio()
  const disparadoEm = deps.disparadoEm ?? agora
  if (!ehMinutoDaPassada(disparadoEm)) return resumo
  if (deps.chaveDoMaps && dentroDoHorarioDoReabastecimento(agora)) {
    try {
      await reabastecer(deps, agora, resumo)
    } catch (erro) {
      console.error('reabastecimento: a passada falhou', { erro: texto(erro) })
    }
  }
  if (ehMinutoDoAviso(disparadoEm) && dentroDoHorarioDosAvisos(agora)) {
    try {
      await avisarFilasAcabando(deps, agora, resumo)
    } catch (erro) {
      console.error('reabastecimento: a passada dos avisos falhou', { erro: texto(erro) })
    }
  }
  return resumo
}

async function reabastecer(
  deps: DependenciasDoReabastecimento,
  agora: Instante,
  resumo: ResumoDoReabastecimento,
): Promise<void> {
  const vendedores = await vendedoresComFilaCurta(deps.d1, { soLigadas: true, agora })
  for (const vendedor of vendedores) {
    if (resumo.buscas >= BUSCAS_POR_PASSADA) break
    // A pessoa pausou os envios: nada de busca (nem de aviso) até ela retomar.
    if (vendedor.pausado && vendedor.motivoDaPausa === 'usuario') continue
    try {
      const feita = await reabastecerVendedor(deps, vendedor, agora)
      if (feita) {
        resumo.buscas += 1
        resumo.adicionadas += feita.adicionadas
      }
    } catch (erro) {
      console.error('reabastecimento: erro num vendedor', {
        contaId: vendedor.contaId,
        vendedorId: vendedor.vendedorId,
        erro: texto(erro),
      })
    }
  }
}

/** A conta pode reabastecer este vendedor agora? Assinatura, vendedor em vigor e número conectado. */
async function instanciaParaBuscar(
  deps: DependenciasDoReabastecimento,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: Instante,
): Promise<string | null> {
  if (!(await podeEnviar(deps, contaId, vendedorId, agora))) return null
  const conexao = await repositorioDeConexoes(deps.d1, contaId, vendedorId).obterAtiva()
  return conexao?.estado === 'conectada' ? conexao.instancia : null
}

/** Assinatura que deixa o bot iniciar mensagens e agente em vigor e dentro das vagas do plano. */
async function podeEnviar(
  deps: DependenciasDoReabastecimento,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: Instante,
): Promise<boolean> {
  const { d1 } = deps
  const conta = await repositorioDeContas(d1, contaId).obter()
  if (!conta) return false
  if (conta.papel !== 'fundador') {
    const assinatura = await repositorioDeEnvio(d1, contaId, vendedorId).estadoDaAssinatura()
    const permite = permissoesDaAssinatura(assinatura, agora, conta.papel, conta.trialAte)
    if (!permite.podeIniciarEnvios) return false
  }
  // O agente além das vagas do plano (descida) só termina as conversas: não busca empresa nova.
  const situacao = await situacaoDoAgente(d1, contaId, vendedorId, agora, deps.vagasDeAgentes, {
    escolhaDaDescida: deps.escolhaDaDescida,
  })
  return situacao.pode
}

/**
 * Uma busca para o vendedor, na campanha de maior prioridade que ainda tem o que buscar. Devolve
 * o que entrou na fila, ou `null` se não buscou (trava, sem cota, esperando, esgotada).
 */
async function reabastecerVendedor(
  deps: DependenciasDoReabastecimento,
  vendedor: VendedorComFilaCurta,
  agora: Instante,
): Promise<{ adicionadas: number } | null> {
  const { contaId, vendedorId } = vendedor
  const candidatas = vendedor.campanhas.filter(
    (c) => c.reabastecer && c.situacao !== 'sem_empresas',
  )
  if (candidatas.length === 0) return null
  const repo = repositorioDeReabastecimento(deps.d1, contaId)
  if ((await repo.buscasAutomaticasDesde(meiaNoiteDeBrasilia(agora))) >= TETO_DIARIO_DE_BUSCAS) {
    return null
  }
  const instancia = await instanciaParaBuscar(deps, contaId, vendedorId, agora)
  if (!instancia) return null
  const estoque = await estoqueDaConta(deps.d1, contaId, agora)
  if (estoque.travada) return null

  for (const campanha of candidatas) {
    const reserva = await repo.reservar(campanha.id, vendedorId, agora)
    if (!reserva) continue
    return buscarNaCampanha(deps, { contaId, vendedorId, instancia }, campanha, reserva, agora)
  }
  return null
}

interface Quem {
  contaId: IdConta
  vendedorId: IdVendedor
  instancia: string
}

async function buscarNaCampanha(
  deps: DependenciasDoReabastecimento,
  quem: Quem,
  campanha: CampanhaDaFilaCurta,
  reserva: Reabastecimento,
  agora: Instante,
): Promise<{ adicionadas: number } | null> {
  const { contaId } = quem
  const repo = repositorioDeReabastecimento(deps.d1, contaId)
  const nicho = campanha.nicho?.trim() ?? ''
  const cidade = campanha.cidade?.trim() ?? ''
  const mapa = { chave: deps.chaveDoMaps, fetch: deps.fetch }
  let plano: PlanoDoReabastecimento = reserva.plano

  // Cota: a do mês menos a reserva da busca manual. Sem ela, nem acha a cidade.
  const uso = await usoDoMes(deps.d1, contaId, agora)
  const limite = uso.limite === null ? null : limiteDoAutomatico(uso.limite)
  if (limite !== null && uso.usadas + PAGINAS_POR_BUSCA > limite) {
    await repo.soltar(campanha.id, agora, 'sem_cota')
    return null
  }

  try {
    // Passos sem busca de empresas (achar a cidade e as vizinhas): no máximo um de cada por passada.
    for (let i = 0; i < 2; i += 1) {
      const passo = proximoPasso(plano)
      if (passo?.tipo === 'localizar') {
        // Sem saber o estado, não dá para distinguir cidades de mesmo nome: não busca.
        const uf = await repo.ufDaCampanha(campanha.id, cidade)
        const achada = uf ? await localizarCidade(cidade, uf, mapa) : null
        if (uf) {
          await registrarUso(
            deps.d1,
            contaId,
            { item: 'maps_text_search', chamadas: 1, quantidade: 1 },
            agora,
          )
        }
        plano = achada ? planoLocalizado(plano, achada) : planoSemCidade(plano)
      } else if (passo?.tipo === 'procurar_vizinhas' && plano.centro && plano.uf) {
        const nomes = await cidadesVizinhas(plano.centro, RAIO_DAS_VIZINHAS_M, plano.uf, mapa)
        await registrarUso(
          deps.d1,
          contaId,
          { item: 'maps_text_search', chamadas: 1, quantidade: 1 },
          agora,
        )
        plano = planoComVizinhas(plano, cidade, nomes)
      } else break
    }
  } catch (erro) {
    if (!(erro instanceof ErroDoMaps)) throw erro
    await repo.falhar(campanha.id, reserva.falhasSeguidas, plano, agora)
    return null
  }

  const passo = proximoPasso(plano)
  if (!passo || (passo.tipo !== 'bloco' && passo.tipo !== 'vizinha')) {
    await repo.concluir(
      campanha.id,
      { plano, situacao: 'sem_empresas', buscou: false, adicionadas: 0 },
      agora,
    )
    return null
  }

  const leads = repositorioDeLeads(deps.d1, contaId)
  const semSite = await repo.semSiteDaUltimaBusca(nicho, cidade)
  const cidadeDaBusca = passo.tipo === 'vizinha' ? passo.cidade : cidade
  const buscaReservada = await leads.reservarBusca(
    // Já marcada como automática: a busca em curso (ou que caiu no meio) conta no teto do dia.
    {
      nicho,
      cidade: cidadeDaBusca,
      semSite,
      filtros: { fonte: 'google', semSite, automatica: true },
    },
    agora,
    // A reserva só confere se o uso chegou ao limite: com as 3 chamadas descontadas, o automático
    // não passa da parte dele nem quando a pessoa busca ao mesmo tempo.
    limite === null ? null : limite - PAGINAS_POR_BUSCA + 1,
  )
  if (!buscaReservada) {
    // Outra busca (da pessoa ou de outro vendedor) gastou a cota no meio do caminho.
    await repo.concluir(
      campanha.id,
      { plano, situacao: 'sem_cota', buscou: false, adicionadas: 0 },
      agora,
    )
    return null
  }

  let resultado: Awaited<ReturnType<typeof buscarLeads>>
  try {
    resultado = await buscarLeads(
      {
        d1: deps.d1,
        contaId,
        provedor: deps.provedor,
        instancia: quem.instancia,
        chaveDoMaps: deps.chaveDoMaps,
        fetch: deps.fetch,
        agora: deps.relogio,
        modeloDaTriagem: deps.modeloDaTriagem ? () => deps.modeloDaTriagem!(contaId) : undefined,
        buscaReservada,
      },
      {
        nicho,
        cidade: cidadeDaBusca,
        ...(plano.uf ? { uf: plano.uf } : {}),
        ...(passo.tipo === 'bloco' ? { area: { ...passo.bloco, municipio: plano.municipio } } : {}),
        semSite,
        automatica: true,
      },
    )
  } catch (erro) {
    // `buscarLeads` já devolveu a reserva à cota quando o Google falhou.
    if (erro instanceof ErroDoMaps) {
      await repo.falhar(campanha.id, reserva.falhasSeguidas, plano, agora)
      return null
    }
    if (erro instanceof ErroDaBusca) {
      await repo.soltar(campanha.id, agora)
      return null
    }
    throw erro
  }

  const ids = resultado.leads.filter((l) => l.triagem !== 'fora_do_ramo').map((l) => l.id)
  const { adicionados } = ids.length
    ? await repositorioDeCampanhas(deps.d1, contaId).adicionarLeads(campanha.id, ids, agora)
    : { adicionados: 0 }
  plano =
    passo.tipo === 'bloco'
      ? planoDepoisDoBloco(plano, blocoCheio(resultado.chamadasAoMaps, resultado.resultadosBrutos))
      : planoDepoisDaVizinha(plano)
  // Acabou o plano: sem empresas, a não ser que esta última busca ainda tenha trazido alguma.
  const situacao = plano.etapa === 'esgotado' && adicionados === 0 ? 'sem_empresas' : 'ok'
  await repo.concluir(
    campanha.id,
    { plano, situacao, buscou: true, adicionadas: adicionados },
    agora,
  )
  console.log('reabastecimento: busca automática', {
    evento: 'reabastecimento_busca',
    contaId,
    campanhaId: campanha.id,
    passo: passo.tipo,
    chamadas: resultado.chamadasAoMaps,
    adicionadas: adicionados,
  })
  return { adicionadas: adicionados }
}

async function avisarFilasAcabando(
  deps: DependenciasDoReabastecimento,
  agora: Instante,
  resumo: ResumoDoReabastecimento,
): Promise<void> {
  const vendedores = await vendedoresComFilaCurta(deps.d1, {
    soLigadas: false,
    soPagantes: true,
    agora,
  })
  for (const vendedor of vendedores) {
    if (resumo.avisos >= AVISOS_POR_PASSADA) break
    // Pausado (pela pessoa ou pela proteção do número): a fila não anda, e a pausa tem o aviso dela.
    if (vendedor.pausado) continue
    if (!podeAvisarDeNovo(vendedor.avisoDeFilaEm, agora)) continue
    try {
      if (await avisarVendedor(deps, vendedor, agora)) resumo.avisos += 1
    } catch (erro) {
      console.error('reabastecimento: erro no aviso de fila', {
        contaId: vendedor.contaId,
        vendedorId: vendedor.vendedorId,
        erro: texto(erro),
      })
    }
  }
}

async function avisarVendedor(
  deps: DependenciasDoReabastecimento,
  vendedor: VendedorComFilaCurta,
  agora: Instante,
): Promise<boolean> {
  const { contaId, vendedorId } = vendedor
  if (vendedor.campanhas.length === 0) return false
  const conta = await repositorioDeContas(deps.d1, contaId).obter()
  // Só cliente de verdade: nem o fundador nem conta de teste.
  if (!conta || conta.papel !== 'cliente' || conta.teste) return false
  if (!(await podeEnviar(deps, contaId, vendedorId, agora))) return false
  const conexao = await repositorioDeConexoes(deps.d1, contaId, vendedorId).obterAtiva()
  // Número fora do ar: a fila não é o problema, e a queda tem o aviso dela.
  if (conexao?.estado !== 'conectada') return false
  // A trava de estoque segura a busca (a automática e a da pessoa): o que há para fazer é pôr em
  // campanha as empresas já achadas, e esse motivo passa na frente dos outros.
  const estoque = await estoqueParaOAviso(deps.d1, contaId, agora)
  const motivo = motivoDaFilaAcabando(vendedor.campanhas, { estoqueTravado: estoque.travada })
  if (!motivo) return false
  // Reserva antes de mandar: a repetição da passada não manda de novo.
  const reservou = await repositorioDeReabastecimento(deps.d1, contaId).reservarAvisoDeFila(
    vendedorId,
    motivo,
    agora,
  )
  if (!reservou) return false
  const principal = vendedor.campanhas[0]
  await deps.avisar({
    contaId,
    vendedorId,
    agora,
    dados: {
      motivo,
      naFila: vendedor.naFila,
      nicho: principal?.nicho ?? null,
      cidade: principal?.cidade ?? null,
      renovaEm: dataDaRenovacao(mesDaCota(agora).fim),
      ...(motivo === 'estoque'
        ? { achadas: { total: estoque.foraDeCampanha, caminho: estoque.caminho } }
        : {}),
    },
  })
  return true
}

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}
