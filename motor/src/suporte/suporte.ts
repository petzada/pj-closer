// Suporte ao vivo no motor: o atendente de IA responde o cliente (evento `suporte.responder`); o
// que ele não resolve vira caso para o fundador, que responde pelo painel `/admin/suporte`. O
// fundador fica sabendo pelo Telegram (fila `avisos_ao_fundador`, enviada pelo módulo `alertas`):
// caso aberto, mensagem nova do cliente com o caso aberto ou com ele no comando, e lembretes sem
// resposta (decisão do fundador, 08/12/2026, `docs/prd.md`, tema 10). Os
// casos não vão mais ao agentes.chat; o código dele (`shared/agentes-chat`) fica sem uso até a
// limpeza.
//
// Tudo aguenta repetição: o evento só responde se a mensagem do evento ainda é a última da
// conversa, a resposta do atendente tem id fixo pela mensagem respondida e só entra com a conversa
// ainda com ele (`responderPeloAtendente`), cada mudança de estado do repositório é condicional
// (quem não mudou, não grava) e cada aviso ao fundador tem chave própria (`chaveDoAvisoDeSuporte`).
import type { D1Database } from '@cloudflare/workers-types'
import { criarModelo } from '../../../shared/agente'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import {
  INATIVIDADE_DO_SUPORTE_MS,
  RESPOSTAS_DO_ATENDENTE_POR_DIA,
  chaveDoAvisoDeSuporte,
  type MotivoDoCaso,
} from '../../../shared/contratos/suporte'
import { MINUTO_MS } from '../../../shared/contratos/tempo'
import { modoDosVendedoresAdicionais } from '../../../shared/db/repos/adicionais/lancamento'
import { planosLigados } from '../../../shared/db/repos/assinaturas/planos'
import {
  avisarConversaDeSuporte,
  type TipoDoAvisoDeSuporte,
} from '../../../shared/db/repos/fundador/avisos'
import {
  conversasEsperandoFundador,
  conversasParadas,
  conversasParadasComOAtendente,
  repositorioDeSuporte,
  type ConversaDeSuporte,
} from '../../../shared/db/repos/suporte/suporte'
import { modeloMedido } from '../../../shared/db/repos/uso/uso'
import { avisoDeCasoSemModelo, decidirAtendimento } from '../../../shared/suporte/atendente'
import { codigoDoCaso } from '../../../shared/suporte/caso'
import { fichaDaConta } from '../../../shared/suporte/ficha'
import {
  INATIVIDADE_DEPOIS_DO_FUNDADOR_MS,
  avisoDaEsperaVencido,
} from '../../../shared/suporte/lembretes'
import type { Ambiente } from '../ambiente'

export interface DependenciasDoSuporte {
  d1: D1Database
  /** Criado só quando precisa. Lança se faltar chave de IA. */
  modelo: () => ModeloDeIA
  /** Ambiente de desenvolvimento: o código do caso sai com `DEV-`. */
  dev: boolean
  /** Endereço do app, para o link do painel no aviso ao fundador. */
  siteUrl: string
  /** Fila do motor, para recolocar a mensagem do cliente sem resposta (`suporte.responder`). */
  fila: { send(evento: EventoDoMotor, opcoes?: { delaySeconds?: number }): Promise<unknown> }
  agora: number
}

/** Mensagem do cliente sem resposta do atendente há mais que isto volta à fila. */
export const RECOLOCAR_DEPOIS_DE_MS = 2 * MINUTO_MS
/**
 * Sem resposta do atendente nem depois de recolocada na fila por este tempo, a conversa vira caso
 * para o fundador: o chat nunca fica mudo (nem mostra "escrevendo" por muito tempo).
 */
export const CASO_SEM_RESPOSTA_DEPOIS_DE_MS = 5 * MINUTO_MS

/** Pergunta do caso aberto porque o atendente de IA não respondeu. */
export const PERGUNTA_DO_CASO_SEM_RESPOSTA = (ultima: string) =>
  `O atendente de IA não respondeu à última mensagem do cliente: "${ultima.slice(0, 500)}"`

export function dependenciasDoAmbiente(ambiente: Ambiente, agora: number): DependenciasDoSuporte {
  return {
    d1: ambiente.DB,
    modelo: () => criarModelo(ambiente),
    dev: ambiente.AMBIENTE === 'dev',
    siteUrl: ambiente.SITE_URL,
    fila: ambiente.FILA_AVISOS,
    agora,
  }
}

function mensagemDoErro(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

// ---------------------------------------------------------------------------------------------
// Evento: o cliente escreveu
// ---------------------------------------------------------------------------------------------

export async function responderNoSuporte(
  deps: DependenciasDoSuporte,
  evento: { contaId: IdConta; conversaId: string; mensagemId: string },
): Promise<void> {
  const repo = repositorioDeSuporte(deps.d1, evento.contaId)
  const conversa = await repo.obter(evento.conversaId)
  if (!conversa || conversa.estado === 'encerrada') return
  const mensagens = await repo.mensagens(conversa.id)
  // Só responde à última mensagem: as anteriores já foram respondidas ou vêm juntas agora.
  const ultima = mensagens.at(-1)
  if (ultima?.id !== evento.mensagemId) return

  // Caso aberto ou fundador no comando pelo painel: o atendente não responde. A mensagem fica
  // gravada (não lida no painel) e o fundador é avisado no Telegram.
  if (conversa.estado === 'com_fundador' || conversa.fundadorNoControleDesde !== null) {
    if (ultima.autor === 'cliente') {
      await avisarMensagemNova(deps, evento.contaId, conversa.id, ultima.criadoEm)
    }
    return
  }

  const [ficha, respostasHoje, modoDosAdicionais, planos] = await Promise.all([
    fichaDaConta(deps.d1, evento.contaId, deps.agora, conversa.pagina),
    repo.respostasDoAtendenteHoje(deps.agora),
    modoDosVendedoresAdicionais(deps.d1),
    // Falhou a leitura da chave: o evento cai e a fila repete (como a dos adicionais).
    planosLigados(deps.d1),
  ])
  let modelo: ModeloDeIA | null = null
  try {
    // Medido: o custo da IA do suporte entra no uso da conta (painel de custo e margem).
    modelo = modeloMedido(deps.modelo(), deps.d1, evento.contaId, () => deps.agora)
  } catch (erro) {
    console.error('Suporte: modelo de IA indisponível', mensagemDoErro(erro))
  }
  const contexto = {
    primeiroNome: ficha.primeiroNome,
    ficha: ficha.texto,
    conversa: mensagens.map((m) => ({ autor: m.autor, texto: m.texto })),
    // Sem chave de IA, o caso vai direto ao fundador.
    semRespostasHoje: respostasHoje >= RESPOSTAS_DO_ATENDENTE_POR_DIA || modelo === null,
    vendedoresAdicionais: modoDosAdicionais !== 'desligado',
    planos,
  }
  const decisao = await decidirAtendimento(modeloOuNenhum(modelo), contexto)
  if (decisao.problemas.length) {
    console.warn('Suporte: decisão do atendente com problemas', decisao.problemas.join('; '))
  }

  // A conversa pode ter mudado enquanto o modelo pensava (cliente encerrou, outra mensagem chegou,
  // a outra tentativa do mesmo evento já respondeu).
  const [depois, ultimaDepois] = await Promise.all([
    repo.obter(conversa.id),
    repo.mensagens(conversa.id, 1),
  ])
  if (
    depois?.estado !== 'com_atendente' ||
    depois.fundadorNoControleDesde !== null ||
    ultimaDepois.at(-1)?.id !== evento.mensagemId
  ) {
    return
  }

  const { acao } = decisao
  if (acao.acao === 'responder') {
    // Conferido de novo na gravação, no mesmo comando: a tentativa recolocada que rodou junto, o
    // caso aberto pela rotina ou o fundador que assumiu nesse meio-tempo não deixam a resposta
    // entrar (nem em dobro).
    await repo.responderPeloAtendente(conversa.id, evento.mensagemId, acao.texto, deps.agora)
    return
  }
  if (acao.acao === 'humano') {
    if (await repo.encerrar(conversa.id, 'pediu_humano', deps.agora)) {
      await repo.registrar(conversa.id, 'atendente', acao.texto, deps.agora)
    }
    return
  }
  await abrirCasoEAvisar(deps, evento.contaId, conversa.id, acao)
}

/** Sem modelo (chave faltando), `decidirAtendimento` cai direto na reserva pelo teto. */
function modeloOuNenhum(modelo: ModeloDeIA | null): ModeloDeIA {
  return (
    modelo ?? {
      id: 'haiku',
      gerar: () => Promise.reject(new Error('Modelo de IA não configurado.')),
    }
  )
}

/**
 * Abre o caso para o fundador (a espera começa), grava o texto do atendente ao cliente e avisa o
 * fundador na hora. Se outro tratamento já abriu, não faz nada.
 */
async function abrirCasoEAvisar(
  deps: DependenciasDoSuporte,
  contaId: IdConta,
  conversaId: string,
  caso: { texto: string; motivo: MotivoDoCaso; pergunta: string },
): Promise<void> {
  const repo = repositorioDeSuporte(deps.d1, contaId)
  const codigo = codigoDoCaso(deps.dev)
  const abriu = await repo.abrirCaso(
    conversaId,
    { codigo, motivo: caso.motivo, pergunta: caso.pergunta },
    deps.agora,
  )
  if (!abriu) return
  await repo.registrar(conversaId, 'atendente', caso.texto, deps.agora)
  const aberta = await repo.obter(conversaId)
  if (aberta) await avisarNaEspera(deps, contaId, aberta, 'caso')
}

// ---------------------------------------------------------------------------------------------
// Avisos ao fundador no Telegram
// ---------------------------------------------------------------------------------------------

/**
 * Mensagem nova do cliente com o caso aberto ou com o fundador no comando: começa a espera (se não
 * havia) e avisa o fundador, uma vez por mensagem. Se um aviso desta espera já saiu depois da
 * mensagem (evento repetido, ou um lembrete que já a levou), não avisa de novo.
 */
async function avisarMensagemNova(
  deps: DependenciasDoSuporte,
  contaId: IdConta,
  conversaId: string,
  mensagemEm: number,
): Promise<void> {
  const repo = repositorioDeSuporte(deps.d1, contaId)
  await repo.comecarEspera(conversaId, deps.agora)
  const conversa = await repo.obter(conversaId)
  if (!conversa || conversa.esperandoFundadorDesde === null) return
  if (conversa.ultimoAvisoAoFundadorEm !== null && conversa.ultimoAvisoAoFundadorEm >= mensagemEm) {
    return
  }
  // O primeiro aviso de um caso aberto conta como o aviso do caso (o evento que abriu pode ter
  // caído antes de avisar).
  const tipo =
    conversa.estado === 'com_fundador' && conversa.avisosAoFundadorNaEspera === 0
      ? 'caso'
      : 'mensagem'
  await avisarNaEspera(deps, contaId, conversa, tipo)
}

/**
 * Grava o próximo aviso desta espera em `avisos_ao_fundador` (chave pelo número do aviso: o mesmo
 * aviso nunca entra duas vezes) e conta na conversa. Lança se não conseguir gravar: o evento volta
 * à fila e a rotina repete o lembrete.
 */
async function avisarNaEspera(
  deps: DependenciasDoSuporte,
  contaId: IdConta,
  conversa: ConversaDeSuporte,
  tipo: TipoDoAvisoDeSuporte,
): Promise<void> {
  const desde = conversa.esperandoFundadorDesde
  if (desde === null || conversa.estado === 'encerrada') return
  const repo = repositorioDeSuporte(deps.d1, contaId)
  const numero = conversa.avisosAoFundadorNaEspera + 1
  const ultimaDoCliente = (await repo.mensagens(conversa.id, 20))
    .filter((m) => m.autor === 'cliente')
    .at(-1)
  await avisarConversaDeSuporte(
    deps.d1,
    contaId,
    {
      chave: chaveDoAvisoDeSuporte(conversa.id, desde, numero),
      tipo,
      caso: conversa.estado === 'com_fundador' ? conversa.caso : null,
      motivoDoCaso: conversa.estado === 'com_fundador' ? conversa.motivoDoCaso : null,
      pergunta: conversa.estado === 'com_fundador' ? conversa.perguntaDoCaso : null,
      ultimaDoCliente: ultimaDoCliente?.texto ?? null,
      esperandoDesde: desde,
      siteUrl: deps.siteUrl,
    },
    deps.agora,
  )
  await repo.contarAvisoNaEspera(conversa.id, { desde, numero }, deps.agora)
}

// ---------------------------------------------------------------------------------------------
// Eventos do agentes.chat, desligados
// ---------------------------------------------------------------------------------------------

/**
 * Eventos `suporte.observar` e `suporte.respondido_no_painel`: eram a conferência do caso e a nota
 * ao agente no agentes.chat. Os casos não vão mais para lá; os que ainda estiverem na fila no
 * deploy são ignorados.
 */
export function ignorarEventoDoAgentesChat(): void {}

// ---------------------------------------------------------------------------------------------
// Rotina de um minuto
// ---------------------------------------------------------------------------------------------

export interface ResumoDoSuporte {
  encerradasPorInatividade: number
  /** Avisos e lembretes ao fundador gravados. */
  avisos: number
  /** Mensagens do cliente sem resposta recolocadas na fila. */
  recolocadas: number
  /** Conversas que viraram caso porque o atendente não respondeu nem depois de recolocadas. */
  casosSemResposta: number
  erros: string[]
}

export async function rotinaDoSuporte(deps: DependenciasDoSuporte): Promise<ResumoDoSuporte> {
  const resumo: ResumoDoSuporte = {
    encerradasPorInatividade: 0,
    avisos: 0,
    recolocadas: 0,
    casosSemResposta: 0,
    erros: [],
  }

  const inativas = await conversasParadas(deps.d1, {
    antesDe: deps.agora - INATIVIDADE_DO_SUPORTE_MS,
    esperaAntesDe: deps.agora - INATIVIDADE_DEPOIS_DO_FUNDADOR_MS,
  })
  for (const parada of inativas) {
    const repo = repositorioDeSuporte(deps.d1, parada.contaId)
    if (await repo.encerrar(parada.conversaId, 'inatividade', deps.agora)) {
      resumo.encerradasPorInatividade += 1
    }
  }

  // 1. Lembretes ao fundador (e o primeiro aviso de uma espera que ainda não avisou).
  for (const espera of await conversasEsperandoFundador(deps.d1, deps.agora)) {
    if (!avisoDaEsperaVencido(espera, deps.agora)) continue
    try {
      const conversa = await repositorioDeSuporte(deps.d1, espera.contaId).obter(espera.conversaId)
      if (!conversa) continue
      const tipo: TipoDoAvisoDeSuporte =
        espera.avisos > 0 ? 'lembrete' : conversa.estado === 'com_fundador' ? 'caso' : 'mensagem'
      await avisarNaEspera(deps, espera.contaId, conversa, tipo)
      resumo.avisos += 1
    } catch (erro) {
      resumo.erros.push(`aviso da conversa ${espera.conversaId}: ${mensagemDoErro(erro)}`)
    }
  }

  // 2. Mensagem do cliente sem resposta do atendente (evento perdido): volta à fila; se nem assim
  // ele responde, vira caso para o fundador.
  const paradas = await conversasParadasComOAtendente(deps.d1, {
    antesDe: deps.agora - RECOLOCAR_DEPOIS_DE_MS,
    depoisDe: deps.agora - INATIVIDADE_DO_SUPORTE_MS,
    casoAntesDe: deps.agora - CASO_SEM_RESPOSTA_DEPOIS_DE_MS,
  })
  for (const parada of paradas) {
    try {
      const repo = repositorioDeSuporte(deps.d1, parada.contaId)
      const ultima = (await repo.mensagens(parada.conversaId, 1)).at(-1)
      if (ultima?.autor !== 'cliente') continue
      if (parada.ultimaMensagemEm < deps.agora - CASO_SEM_RESPOSTA_DEPOIS_DE_MS) {
        const ficha = await fichaDaConta(deps.d1, parada.contaId, deps.agora, null)
        await abrirCasoEAvisar(deps, parada.contaId, parada.conversaId, {
          texto: avisoDeCasoSemModelo(ficha.primeiroNome),
          motivo: 'problema_tecnico',
          pergunta: PERGUNTA_DO_CASO_SEM_RESPOSTA(ultima.texto),
        })
        resumo.casosSemResposta += 1
        continue
      }
      const travou = await repo.travarRecolocacao(
        parada.conversaId,
        {
          ultimaMensagemEm: parada.ultimaMensagemEm,
          antesDe: deps.agora - RECOLOCAR_DEPOIS_DE_MS,
        },
        deps.agora,
      )
      if (!travou) continue
      await deps.fila.send({
        tipo: 'suporte.responder',
        contaId: parada.contaId,
        conversaId: parada.conversaId,
        mensagemId: ultima.id,
      })
      resumo.recolocadas += 1
    } catch (erro) {
      resumo.erros.push(`conversa sem resposta ${parada.conversaId}: ${mensagemDoErro(erro)}`)
    }
  }

  resumo.erros = [...new Set(resumo.erros)]
  return resumo
}
