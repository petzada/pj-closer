// Monitor de saúde do número (T30). Tudo aqui aguenta repetição: a rotina roda a cada 5 minutos e a
// fila entrega `conexao.mudou` "pelo menos uma vez" e fora de ordem.
//
// Por vendedor (decisões, seção 16: cada vendedor tem número, rampa, limite e pausas próprios), a
// cada rotina (`avaliarConta`):
// 1. Número: se a conexão viva está conectada com um número diferente do último registrado, a
//    limite volta a 30 e a contagem de saúde recomeça (mesmo número: nada muda). O número que outro
//    vendedor da conta usava recomeça em 30 também, mas herda a pausa de proteção dele ainda em
//    vigor (trocar o número de vendedor não fura a proteção).
// 2. Fim da pausa de proteção: 24 horas depois da pausa por recusas ou silêncio, os envios voltam
//    sozinhos. A pausa do usuário nunca é desfeita aqui.
// 3. Gatilho: `motivoParaPausar` sobre as abordagens desde a última pausa (ou troca de número). Se
//    disparar, pausa com o motivo e grava o limite reduzido (`limiteReduzidoAposPausa`).
// 4. Recuperação: depois da volta, o limite reduzido sobe a cada dia de calendário
//    (`limiteRecuperado`) até o limite por saúde.
// 5. Limite por saúde: uma vez por dia (madrugada de Brasília), `contarDiaDeSaude` com o dia encerrado.
//
// Os fatos de abordagem, resposta e recusa são gravados por outros módulos sem passar pela fila; o
// "a cada fato novo" é a rotina de 5 minutos (e `avaliarConta` fica exportada para quem quiser
// reavaliar na hora).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoTipo } from '../../../shared/contratos/eventos'
import { MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import type { EstadoNoProvedor, ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import {
  PAUSAS_QUE_O_AGENDADOR_REVE,
  repositorioDeEnvio,
} from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeConexoes, type Conexao } from '../../../shared/db/repos/conexoes/conexoes'
import { enfileirarSemFalhar } from '../../../shared/db/repos/emails/emails'
import { repositorioDeConversas } from '../../../shared/db/repos/conversas/conversas'
import {
  avisarNumeroFora,
  avisarPausaDeProtecao,
  type ConversaDaPausa,
  VALIDADE_DO_AVISO_MS,
} from '../../../shared/db/repos/fundador/avisos'
import {
  vendedoresParaAvaliar,
  type VendedorParaAvaliar,
  DURACAO_DA_PAUSA_MS,
  ehPausaDeProtecao,
  quedasSemVolta,
  repositorioDeSaude,
  type DetalheDaPausa,
  type EstadoDeEnvioDaSaude,
} from '../../../shared/db/repos/saude/saude'
import { diasDeCalendarioEntre } from '../../../shared/regras/brasilia'
import {
  limiteAtualPorSaude,
  limiteRecuperado,
  limiteReduzidoAposPausa,
} from '../../../shared/regras/rampa'
import {
  JANELA_DE_RECUSAS,
  JANELA_DE_SILENCIO,
  motivoParaPausar,
  type DesfechoDaAbordagem,
} from '../../../shared/regras/saude'
import { mesmoNumero } from '../../../shared/whatsapp/numero'
import type { AvisarUsuario } from './aviso-ao-usuario'
import { classificarQueda, codigoDaQueda, JANELA_DO_401_PERSISTENTE_MS } from './queda'
import { vendedorPrincipalDa, type IdVendedor } from '../../../shared/contratos/vendedor'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { desfazerNumeroRepetido } from '../../../shared/vendedores/numero-repetido'

/**
 * Quanto a queda espera antes de ser avisada, no e-mail ao usuário (T47) e no aviso ao fundador
 * (Telegram): o WhatsMiau derruba e reabre a sessão em poucos segundos várias vezes por dia (visto
 * em produção, nov/2026), e só a queda que não volta sozinha interessa. Se o número voltar nesse
 * meio-tempo, o e-mail é descartado (`shared/email/envio.ts`); queda mais velha que
 * `VALIDADE_DO_AVISO_MS` não é mais avisada ao fundador.
 */
export const ESPERA_DO_AVISO_DE_QUEDA_MS = 10 * MINUTO_MS

/** A causa mais funda do erro (`cause`), até 5 níveis: quem diz o motivo de verdade. */
function causaMaisFunda(erro: unknown): unknown {
  let atual = erro
  for (let nivel = 0; nivel < 5 && atual instanceof Error && atual.cause != null; nivel += 1) {
    atual = atual.cause
  }
  return atual === erro ? null : atual
}

/**
 * Mensagem curta do erro. A falha de consulta do drizzle só embrulha o erro do D1 em `cause`, e a
 * mensagem de fora é a consulta inteira ("Failed query: select ..."): a causa vem primeiro, senão
 * o corte em 300 caracteres a jogava fora.
 */
function texto(erro: unknown): string {
  const mensagem = erro instanceof Error ? erro.message : String(erro)
  const causa = causaMaisFunda(erro)
  if (causa == null) return mensagem.slice(0, 300)
  const daCausa = causa instanceof Error ? causa.message : String(causa)
  return `${daCausa.slice(0, 150)} (em ${mensagem})`.slice(0, 300)
}

/**
 * O D1 recusou a consulta por excesso de pedidos na fila ("D1 DB is overloaded").
 * Passa sozinho em segundos; olha o erro e as causas dele (o drizzle embrulha o erro do D1).
 */
export function d1Sobrecarregado(erro: unknown): boolean {
  let atual: unknown = erro
  for (let nivel = 0; nivel < 6 && atual != null; nivel += 1) {
    const mensagem = atual instanceof Error ? atual.message : String(atual)
    if (/D1 DB is overloaded/i.test(mensagem)) return true
    atual = atual instanceof Error ? atual.cause : null
  }
  return false
}

/** Esperas antes de cada nova tentativa de um vendedor quando o D1 está sobrecarregado. */
export const ESPERAS_DO_D1_SOBRECARREGADO_MS = [1_000, 4_000] as const

export type Esperar = (ms: number) => Promise<void>
const esperarDeVerdade: Esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms))

/** Pausa que o monitor não pode sobrepor: a dele mesmo e a do usuário (ou sem motivo gravado). */
function pausaQueOMonitorRespeita(estado: EstadoDeEnvioDaSaude): boolean {
  if (!estado.pausado) return false
  const motivo = estado.motivoDaPausa
  return !(motivo && (PAUSAS_QUE_O_AGENDADOR_REVE as readonly string[]).includes(motivo))
}

// ---------------------------------------------------------------------------------------------
// Número
// ---------------------------------------------------------------------------------------------

/**
 * Número a conferir (#160): quanto o monitor espera, depois que a conexão volta a conectar, antes
 * de liberar a conta sem ter visto um número novo. O número só chega no aviso de conectada do
 * provedor; a consulta de estado e a tela gravam `conectada` sem ele. Com o mesmo número, a conta
 * fica parada entre esta espera e a próxima rotina (de 3 a 8 minutos); se o aviso com o número
 * novo se perder, a rotina libera do mesmo jeito (ritmo da sessão anterior, como antes do #160).
 */
export const ESPERA_DO_NUMERO_A_CONFERIR_MS = 3 * MINUTO_MS

/**
 * Registra o número da conexão viva conectada. Número diferente do último registrado (troca ou
 * conexão nova depois de banimento): a rampa volta à primeira fase, a contagem de saúde recomeça e
 * a pausa de proteção do número anterior sai. O mesmo número reconectado não muda nada.
 */
export async function conferirNumero(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
): Promise<ResultadoDaConferencia> {
  const conexoes = repositorioDeConexoes(d1, contaId, vendedorId)
  const ativa = await conexoes.obterAtiva()
  if (!ativa || ativa.estado !== 'conectada') return 'sem_numero'
  const resultado = await registrarNumero(d1, contaId, vendedorId, conexoes, ativa, agora)
  if ((resultado === 'numero_novo' || resultado === 'primeiro_numero') && ativa.numero)
    await herdarPausaDoMesmoNumero(d1, contaId, vendedorId, ativa.numero, agora)
  // Número a conferir (#160): número novo (ou o primeiro) já registrado libera na hora; o mesmo
  // número, ou nenhum, só depois da espera, porque o aviso com o número pode estar a caminho.
  const desde = ativa.numeroAConferirDesde
  if (
    desde !== null &&
    (resultado === 'numero_novo' ||
      resultado === 'primeiro_numero' ||
      agora - desde >= ESPERA_DO_NUMERO_A_CONFERIR_MS)
  ) {
    await conexoes.liberarNumeroAConferir(ativa.id, desde)
  }
  return resultado
}

type ResultadoDaConferencia = 'sem_numero' | 'mesmo_numero' | 'primeiro_numero' | 'numero_novo'

/**
 * O número novo do vendedor era de outro vendedor da conta, que está numa pausa de proteção ainda
 * em vigor? O vendedor herda a pausa (mesmo motivo, mesmo início, mesmo limite reduzido): ela
 * termina na mesma hora. Aguenta repetição (`aplicarPausa` não sobrepõe outra pausa de proteção).
 */
async function herdarPausaDoMesmoNumero(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  numero: string,
  agora: Instante,
): Promise<void> {
  const outros = (await repositorioDeVendedores(d1, contaId).listar()).filter(
    (v) => v.id !== vendedorId,
  )
  for (const outro of outros) {
    const estado = await repositorioDeSaude(d1, contaId, outro.id).obterEstado()
    if (!estado?.pausado || !ehPausaDeProtecao(estado.motivoDaPausa)) continue
    if (estado.pausadoEm === null || estado.pausadoEm + DURACAO_DA_PAUSA_MS <= agora) continue
    const historico = await repositorioDeConexoes(d1, contaId, outro.id).historico()
    if (!historico.some((c) => c.numero && mesmoNumero(c.numero, numero))) continue
    const saude = repositorioDeSaude(d1, contaId, vendedorId)
    await saude.garantirEstado(agora)
    const herdada = await saude.aplicarPausa(
      estado.motivoDaPausa,
      estado.limiteReduzido ?? limiteReduzidoAposPausa(limiteSemORitmo(estado)),
      agora,
      estado.pausadoEm,
    )
    if (herdada)
      console.info('saude: número de outro vendedor da conta; a pausa de proteção dele vale', {
        evento: 'saude_pausa_herdada',
        contaId,
        vendedorId,
        deVendedor: outro.id,
      })
    return
  }
}

async function registrarNumero(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  conexoes: ReturnType<typeof repositorioDeConexoes>,
  ativa: Conexao,
  agora: Instante,
): Promise<ResultadoDaConferencia> {
  if (!ativa.numero) return 'sem_numero'

  const saude = repositorioDeSaude(d1, contaId, vendedorId)
  const ultima = await saude.ultimaReconexao()
  if (ultima && mesmoNumero(ultima.numero, ativa.numero)) return 'mesmo_numero'

  // Antes do monitor existir não há reconexão registrada: o número anterior vem do histórico.
  const anterior =
    ultima?.numero ??
    (await conexoes.historico()).find((c) => c.id !== ativa.id && c.numero)?.numero ??
    null
  if (anterior !== null && mesmoNumero(anterior, ativa.numero)) {
    await saude.registrarEvento({
      id: `reconexao:${ativa.id}:${ativa.numero}:inicio`,
      tipo: 'reconexao',
      conexaoId: ativa.id,
      detalhe: { numero: ativa.numero, numeroNovo: false },
      criadoEm: agora,
    })
    return 'mesmo_numero'
  }

  // O identificador inclui o registro anterior: repetições concorrentes gravam uma vez só.
  const id = `reconexao:${ativa.id}:${ativa.numero}:${ultima?.id ?? 'inicio'}`
  if (anterior === null) {
    await saude.registrarEvento({
      id,
      tipo: 'reconexao',
      conexaoId: ativa.id,
      detalhe: { numero: ativa.numero, numeroNovo: false },
      criadoEm: agora,
    })
    return 'primeiro_numero'
  }
  await saude.recomecarRampa(
    { id, conexaoId: ativa.id, detalhe: { numero: ativa.numero, numeroNovo: true } },
    agora,
  )
  return 'numero_novo'
}

// ---------------------------------------------------------------------------------------------
// Avaliação da conta
// ---------------------------------------------------------------------------------------------

/**
 * `avisar`: aviso ao usuário (no WhatsApp pessoal ou, sem ele, por e-mail) quando a pausa de
 * proteção começa e quando os envios voltam. Chamado só na transição (que é atômica), então sai uma vez por pausa e uma por
 * retomada; sem ele, nada é avisado.
 */
export async function avaliarConta(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  avisar?: AvisarUsuario,
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
): Promise<void> {
  await conferirNumero(d1, contaId, agora, vendedorId)

  const saude = repositorioDeSaude(d1, contaId, vendedorId)
  let estado = await saude.obterEstado()
  if (!estado) return
  await saude.avaliarDiaEncerrado(estado, agora)

  // Fim da pausa de proteção.
  if (estado.pausado && ehPausaDeProtecao(estado.motivoDaPausa)) {
    await saude.garantirEventoDaPausa(estado)
    const { pausadoEm, motivoDaPausa } = estado
    if (pausadoEm === null || pausadoEm + DURACAO_DA_PAUSA_MS > agora) return
    const retomou = await repositorioDeEnvio(d1, contaId, vendedorId).retomar(agora, [
      motivoDaPausa,
    ])
    if (retomou) {
      await saude.registrarEvento({
        id: `retomada:${vendedorId}:${pausadoEm}`,
        tipo: 'retomada',
        detalhe: { motivo: motivoDaPausa, limiteReduzido: estado.limiteReduzido },
        criadoEm: agora,
      })
      await avisar?.(
        contaId,
        {
          tipo: 'retomada',
          limiteDoDia: limiteAtualPorSaude(estado),
        },
        agora,
        vendedorId,
      )
    }
    estado = await saude.obterEstado()
    if (!estado) return
  }

  // Gatilho da pausa automática.
  if (!pausaQueOMonitorRespeita(estado)) {
    const desfechos = await saude.desfechosRecentes(await saude.inicioDaContagem())
    const motivo = motivoParaPausar(desfechos)
    if (motivo) {
      const reduzido = limiteReduzidoAposPausa(limiteSemORitmo(estado))
      const pausado = await saude.aplicarPausa(motivo, reduzido, agora)
      if (pausado) {
        // O aviso ao fundador vem antes: ele nunca lança, e o do cliente pode lançar.
        await avisarFundadorDaPausa(
          d1,
          contaId,
          vendedorId,
          motivo,
          desfechos,
          pausado.pausadoEm ?? agora,
          agora,
        )
        await avisar?.(contaId, { tipo: 'pausa', motivo }, agora, vendedorId)
        return
      }
    }
  }

  // Recuperação gradual do limite.
  if (estado.limiteReduzido !== null) {
    await recuperarLimite(d1, contaId, vendedorId, estado, agora)
    estado = await saude.obterEstado()
    if (!estado) return
  }
}

/** No máximo quantas conversas o aviso de pausa mostra ao fundador. */
const CONVERSAS_NO_AVISO_DA_PAUSA = 5

/**
 * Aviso ao fundador pelo Telegram (fila `avisos_ao_fundador`, enviada pelo módulo `alertas`) com as
 * conversas que dispararam a pausa: as recusas explícitas da janela, ou as últimas abordagens sem
 * resposta. Melhor-esforço: nunca lança nem atrapalha a pausa.
 */
async function avisarFundadorDaPausa(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  motivo: 'recusas' | 'silencio',
  desfechos: readonly DesfechoDaAbordagem[],
  pausadoEm: Instante,
  agora: Instante,
): Promise<void> {
  try {
    const janela = desfechos.slice(-(motivo === 'recusas' ? JANELA_DE_RECUSAS : JANELA_DE_SILENCIO))
    const ids = janela
      .filter((d) => (motivo === 'recusas' ? d.recusou : true))
      .flatMap((d) => (d.conversaId ? [d.conversaId] : []))
      .slice(-CONVERSAS_NO_AVISO_DA_PAUSA)
    const repo = repositorioDeConversas(d1, contaId, vendedorId)
    const conversas: ConversaDaPausa[] = []
    for (const id of ids) {
      const [conversa, historico] = await Promise.all([repo.obter(id), repo.historico(id)])
      const ultima = (autor: (a: string) => boolean) =>
        historico.findLast((m) => autor(m.autor) && m.texto)?.texto ?? null
      conversas.push({
        nome: conversa?.nomeDoContato ?? null,
        nossa: ultima((a) => a === 'bot' || a.startsWith('usuario')),
        doLead: ultima((a) => a === 'lead'),
      })
    }
    await avisarPausaDeProtecao(
      d1,
      contaId,
      { pausadoEm, motivo, abordagens: janela.length, conversas },
      agora,
    )
  } catch (erro) {
    console.error('saúde: aviso de pausa ao fundador falhou', {
      contaId,
      erro: erro instanceof Error ? erro.message.slice(0, 300) : String(erro),
    })
  }
}

/**
 * Sobe o limite reduzido conforme os dias de calendário desde a volta da última pausa de proteção
 * (fim da pausa = pausa + 24 h). Calculado sempre a partir do limite com que os envios voltaram,
 * então repetir no mesmo dia não sobe duas vezes.
 */
async function recuperarLimite(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  estado: EstadoDeEnvioDaSaude,
  agora: Instante,
): Promise<void> {
  const atual = estado.limiteReduzido
  if (atual === null || (estado.pausado && ehPausaDeProtecao(estado.motivoDaPausa))) return
  const saude = repositorioDeSaude(d1, contaId, vendedorId)
  const pausa = await saude.ultimaPausa()
  const inicial = (pausa?.detalhe as Partial<DetalheDaPausa> | null)?.limiteReduzido
  if (!pausa || typeof inicial !== 'number') return
  const volta = pausa.criadoEm + DURACAO_DA_PAUSA_MS
  if (agora < volta) return
  const novo = limiteRecuperado(estado.limitePorSaude, inicial, diasDeCalendarioEntre(volta, agora))
  if (novo === null || novo > atual) await saude.ajustarLimiteReduzido(atual, novo, agora)
}

// ---------------------------------------------------------------------------------------------
// Queda e banimento
// ---------------------------------------------------------------------------------------------

/**
 * `conexao.mudou`. Desconectada: registra a queda e, se for banimento, marca a conexão como banida
 * (estado final; a tela guia a conexão de um número novo). Leads, conversas e campanhas nunca são
 * apagados. A pausa por conexão caída e a volta são do motor de campanhas. Conectada: registra o
 * número (ver `conferirNumero`).
 */
export async function tratarMudancaDeConexao(
  d1: D1Database,
  evento: EventoDoTipo<'conexao.mudou'>,
  agora: Instante,
  /**
   * Tira uma instância do provedor. Com ele, a volta conferida também passa pela trava do mesmo
   * número em dois vendedores da conta (seção 16): rede de segurança para o número que chegou
   * depois do aviso de conectada.
   */
  remover?: (instancia: string) => Promise<void>,
): Promise<'ignorado' | 'queda' | 'banimento' | 'conectada'> {
  // A conexão diz de qual vendedor é a mudança (a busca pelo id vale na conta inteira).
  const daConta = repositorioDeConexoes(d1, evento.contaId, vendedorPrincipalDa(evento.contaId))
  const achada = (await daConta.historicoDaConta()).find((c) => c.id === evento.conexaoId)
  if (!achada) return 'ignorado'
  const vendedorId = achada.vendedorId
  const conexoes = repositorioDeConexoes(d1, evento.contaId, vendedorId)
  const conexao = achada

  if (evento.estado === 'conectada') {
    if (remover && (await desfazerNumeroRepetido(d1, conexao, remover, agora))) return 'ignorado'
    await conferirNumero(d1, evento.contaId, agora, vendedorId)
    // A conexão viva está aberta: a pausa "o número caiu" sai na hora. Aviso atrasado de uma
    // conexão que já caiu de novo não tira nada.
    if ((await conexoes.obterAtiva())?.estado === 'conectada') {
      await repositorioDeEnvio(d1, evento.contaId, vendedorId).tirarPausaDaQueda(agora)
    }
    return 'conectada'
  }
  if (evento.estado !== 'desconectada') return 'ignorado'

  const saude = repositorioDeSaude(d1, evento.contaId, vendedorId)
  // O horário da queda gravado na conexão identifica a queda: repetições caem no mesmo registro.
  const desconectadaEm = conexao.desconectadaEm ?? agora
  const idDaQueda = `queda:${conexao.id}:${desconectadaEm}`
  const anteriores = (
    await saude.quedasDaConexao(conexao.id, desconectadaEm - JANELA_DO_401_PERSISTENTE_MS)
  ).filter((q) => {
    if (q.id === idDaQueda) return false
    const codigo = codigoDaQueda((q.detalhe as { motivo?: string | null } | null)?.motivo)
    return codigo === 401 || codigo === 403
  })
  const tipo = classificarQueda(evento.motivo, anteriores.length)
  // Sessão encerrada (401) na conexão viva ainda fora do ar: a volta é por QR code e pode ser com
  // outro número (#160). Já reconectada (aviso repetido ou atrasado), não marca de novo.
  if (
    tipo === 'queda' &&
    codigoDaQueda(evento.motivo) === 401 &&
    conexao.removidaEm === null &&
    conexao.estado !== 'conectada'
  ) {
    await conexoes.marcarNumeroAConferir(agora)
  }
  await saude.registrarEvento({
    id: idDaQueda,
    tipo: 'queda',
    conexaoId: conexao.id,
    detalhe: { motivo: evento.motivo, codigo: codigoDaQueda(evento.motivo), classificacao: tipo },
    criadoEm: desconectadaEm,
  })
  if (tipo === 'queda') {
    // O aviso ao fundador (Telegram) não sai aqui: o WhatsMiau derruba e reabre a sessão em
    // segundos várias vezes por dia. Quem avisa é a rotina, só se o número continuar fora
    // (`avisarQuedasSemVolta`).
    // E-mail ao cliente (T47), uma vez por queda, só se o número não voltar em alguns minutos.
    await enfileirarSemFalhar(
      d1,
      evento.contaId,
      {
        tipo: 'numero_caiu',
        chave: idDaQueda,
        dados: { conexaoId: conexao.id },
        enviarAPartirDe: desconectadaEm + ESPERA_DO_AVISO_DE_QUEDA_MS,
      },
      agora,
    )
    return 'queda'
  }

  // Só a conexão viva e ainda fora do ar vira banida (reconectou depois: era só queda).
  const ativa = await conexoes.obterAtiva()
  if (
    ativa?.id !== conexao.id ||
    !['desconectada', 'aguardando_qr', 'banida'].includes(ativa.estado)
  )
    return 'queda'
  await conexoes.marcarBanida(evento.motivo, agora)
  // Medição dos bloqueios por conexão (#116). Falhar aqui não pode impedir o registro.
  const retrato = await saude.retratoDoBloqueio(conexao, agora).catch(() => null)
  const novo = await saude.registrarEvento({
    id: `banimento:${conexao.id}`,
    tipo: 'banimento',
    conexaoId: conexao.id,
    detalhe: { motivo: evento.motivo, ...retrato },
    criadoEm: agora,
  })
  // Só na primeira gravação: a reentrega da fila não duplica o log.
  if (novo) {
    console.error('saude: número bloqueado pelo WhatsApp', {
      evento: 'numero_bloqueado',
      bloqueio: 'banimento',
      contaId: evento.contaId,
      vendedorId,
      conexaoId: conexao.id,
      ...retrato,
    })
  }
  await avisarNumeroFora(
    d1,
    evento.contaId,
    {
      chave: `banimento:${conexao.id}`,
      banido: true,
      numero: conexao.numero,
      motivo: evento.motivo,
      vendedorId,
    },
    agora,
  )
  // E-mail ao cliente (T47): o número banido não consegue avisar pelo WhatsApp. Uma vez por conexão.
  await enfileirarSemFalhar(
    d1,
    evento.contaId,
    { tipo: 'numero_banido', chave: `banimento:${conexao.id}`, dados: { conexaoId: conexao.id } },
    agora,
  )
  return 'banimento'
}

// ---------------------------------------------------------------------------------------------
// Rotina
// ---------------------------------------------------------------------------------------------

/** Consultas de estado ao provedor por rotina (uma chamada leve por conta conectada). */
export const CONSULTAS_DE_CONEXAO_POR_ROTINA = 25

/** Consulta do estado da conexão no provedor, para descobrir a queda que chegou sem aviso. */
export type ConsultarConexao = Pick<ProvedorWhatsApp, 'estadoDaConexao'>

/**
 * O provedor nem sempre manda o aviso de desconexão nem o de volta (visto em produção, nov/2026:
 * numa queda em massa do WhatsMiau, quatro números reabriram sem aviso e ficaram presos como
 * desconectados, com os envios parados). Pergunta o estado ao provedor e alinha o gravado pelo
 * mesmo caminho do aviso `conexao.mudou` (idempotente):
 * - gravada como conectada e fora no provedor: registra a queda;
 * - gravada como desconectada e aberta no provedor: registra a volta.
 * Falha da consulta não muda nada: fica para a próxima rotina. Devolve o que aconteceu.
 */
export async function conferirConexaoNoProvedor(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  provedor: ConsultarConexao,
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
): Promise<'sem_conexao' | 'aberta' | 'fora' | 'falhou' | 'queda' | 'banimento' | 'voltou'> {
  const conexoes = repositorioDeConexoes(d1, contaId, vendedorId)
  const conexao = await conexoes.obterAtiva()
  if (!conexao || (conexao.estado !== 'conectada' && conexao.estado !== 'desconectada'))
    return 'sem_conexao'
  let estado: EstadoNoProvedor
  try {
    estado = (await provedor.estadoDaConexao(conexao.instancia)).estado
  } catch (erro) {
    console.warn('saude: não foi possível consultar a conexão no provedor', {
      contaId,
      erro: texto(erro),
    })
    return 'falhou'
  }

  if (conexao.estado === 'desconectada') {
    if (estado !== 'conectada') return 'fora'
    // O número não vem na consulta: fica o gravado (a volta sem aviso é do mesmo aparelho).
    const depois = await conexoes.registrarEstado({ estado: 'conectada' }, agora)
    if (!depois || depois.id !== conexao.id || depois.estado !== 'conectada') return 'fora'
    console.warn('saude: volta descoberta pela consulta ao provedor (sem aviso)', {
      evento: 'saude_volta_sem_aviso',
      contaId,
      conexaoId: conexao.id,
    })
    await tratarMudancaDeConexao(
      d1,
      { tipo: 'conexao.mudou', contaId, conexaoId: conexao.id, estado: 'conectada', motivo: null },
      agora,
    )
    return 'voltou'
  }

  // `conectando` é passageiro: o provedor está reabrindo a sessão sozinho.
  if (estado === 'conectada' || estado === 'conectando') return 'aberta'

  const motivo = `sem aviso do provedor: a consulta devolveu o estado "${estado}"`
  const depois = await conexoes.registrarEstado({ estado: 'desconectada', motivo }, agora)
  if (!depois || depois.id !== conexao.id || depois.estado !== 'desconectada') return 'aberta'
  console.warn('saude: queda descoberta pela consulta ao provedor (sem aviso)', {
    evento: 'saude_queda_sem_aviso',
    contaId,
    conexaoId: conexao.id,
    estado,
  })
  const tipo = await tratarMudancaDeConexao(
    d1,
    { tipo: 'conexao.mudou', contaId, conexaoId: conexao.id, estado: 'desconectada', motivo },
    agora,
  )
  return tipo === 'banimento' ? 'banimento' : 'queda'
}

/**
 * Confere no provedor as conexões gravadas como conectadas ou desconectadas (uma por vendedor), no
 * máximo `CONSULTAS_DE_CONEXAO_POR_ROTINA` chamadas por rotina. Com mais vendedores que isso, a
 * ordem gira a cada rotina, para que todos sejam vistos. Nunca lança. Devolve quantas consultas fez.
 * Aceita a lista de contas (o principal de cada uma), como antes dos vendedores adicionais.
 */
export async function conferirConexoesNoProvedor(
  d1: D1Database,
  vendedores: readonly (VendedorParaAvaliar | IdConta)[],
  agora: Instante,
  provedor: ConsultarConexao,
): Promise<number> {
  if (vendedores.length === 0) return 0
  const ordenados = vendedores
    .map((v) => (typeof v === 'string' ? { contaId: v, vendedorId: vendedorPrincipalDa(v) } : v))
    .sort((a, b) => (`${a.contaId}|${a.vendedorId}` < `${b.contaId}|${b.vendedorId}` ? -1 : 1))
  const rodada = Math.floor(agora / (5 * MINUTO_MS))
  const inicio = (rodada * CONSULTAS_DE_CONEXAO_POR_ROTINA) % ordenados.length
  let consultas = 0
  for (let i = 0; i < ordenados.length && consultas < CONSULTAS_DE_CONEXAO_POR_ROTINA; i += 1) {
    const { contaId, vendedorId } = ordenados[(inicio + i) % ordenados.length]
    try {
      if (
        (await conferirConexaoNoProvedor(d1, contaId, agora, provedor, vendedorId)) !==
        'sem_conexao'
      )
        consultas += 1
    } catch (erro) {
      consultas += 1
      console.error('saude: não foi possível registrar a queda descoberta na consulta', {
        contaId,
        vendedorId,
        erro: texto(erro),
      })
    }
  }
  return consultas
}

/**
 * Avisa o fundador (Telegram) das quedas que não voltaram em `ESPERA_DO_AVISO_DE_QUEDA_MS` e tira
 * 10 do limite por saúde do vendedor (decisão do fundador, 08/12/2026). A chave é a da queda
 * (`queda:<conexão>:<desconectadaEm>`), então cada queda vira um aviso e uma redução só, por mais
 * rotinas que a encontrem. Nunca lança. Devolve quantas quedas encontrou.
 */
export async function avisarQuedasSemVolta(d1: D1Database, agora: Instante): Promise<number> {
  try {
    const quedas = await quedasSemVolta(
      d1,
      agora - VALIDADE_DO_AVISO_MS,
      agora - ESPERA_DO_AVISO_DE_QUEDA_MS,
    )
    for (const queda of quedas) {
      const idDaQueda = `queda:${queda.conexaoId}:${queda.desconectadaEm}`
      try {
        const limite = await repositorioDeSaude(
          d1,
          queda.contaId,
          queda.vendedorId,
        ).reduzirLimitePorQueda({ id: idDaQueda, conexaoId: queda.conexaoId }, agora)
        if (limite !== null) {
          console.log('saude: queda sem volta reduziu o limite', {
            evento: 'limite_reduzido_por_queda',
            contaId: queda.contaId,
            vendedorId: queda.vendedorId,
            limite,
          })
        }
      } catch (erro) {
        console.error('saude: não foi possível reduzir o limite pela queda', {
          contaId: queda.contaId,
          vendedorId: queda.vendedorId,
          erro: texto(erro),
        })
      }
      await avisarNumeroFora(
        d1,
        queda.contaId,
        {
          chave: idDaQueda,
          banido: false,
          numero: queda.numero,
          motivo: queda.motivo,
          vendedorId: queda.vendedorId,
        },
        agora,
      )
    }
    return quedas.length
  } catch (erro) {
    console.error('saude: não foi possível avisar as quedas sem volta', { erro: texto(erro) })
    return 0
  }
}

/**
 * Avalia um vendedor. Com o D1 sobrecarregado, espera e tenta de novo (`avaliarConta` aguenta
 * repetição); a sobrecarga que dura mais que as esperas sobe.
 */
async function avaliarComNovaTentativa(
  avaliar: () => Promise<unknown>,
  esperar: Esperar,
): Promise<void> {
  for (let tentativa = 0; ; tentativa += 1) {
    try {
      await avaliar()
      return
    } catch (erro) {
      const espera = ESPERAS_DO_D1_SOBRECARREGADO_MS[tentativa]
      if (espera === undefined || !d1Sobrecarregado(erro)) throw erro
      console.warn('saude: D1 sobrecarregado, tentando de novo', { tentativa: tentativa + 1 })
      await esperar(espera)
    }
  }
}

/**
 * Reavalia todas as contas. Falha de uma conta não impede as outras; no fim, o erro sobe. Com
 * `consultar`, confere antes no provedor a conexão das contas gravadas como conectadas (com limite
 * por rotina), para a queda sem aviso virar evento de saúde e pausar os envios.
 *
 * D1 sobrecarregado: o vendedor é tentado de novo depois de uma espera. Se a
 * sobrecarga não passa, a rodada para ali (insistir nos outros vendedores só aumentaria a fila do
 * D1) e o erro sobe uma vez só; a rodada seguinte, 5 minutos depois, reavalia todos.
 */
export async function rotinaDeSaude(
  d1: D1Database,
  agora: Instante,
  avisar?: AvisarUsuario,
  consultar?: ConsultarConexao,
  esperar: Esperar = esperarDeVerdade,
): Promise<number> {
  const vendedores = await vendedoresParaAvaliar(d1)
  if (consultar) await conferirConexoesNoProvedor(d1, vendedores, agora, consultar)
  await avisarQuedasSemVolta(d1, agora)
  const falhas: string[] = []
  let primeiroErro: unknown = null
  for (const [indice, { contaId, vendedorId }] of vendedores.entries()) {
    try {
      await avaliarComNovaTentativa(
        () => avaliarConta(d1, contaId, agora, avisar, vendedorId),
        esperar,
      )
    } catch (erro) {
      if (d1Sobrecarregado(erro)) {
        throw new Error(
          `Monitor de saúde interrompido: D1 sobrecarregado em ${indice + 1} de ` +
            `${vendedores.length} vendedor(es), depois de ` +
            `${ESPERAS_DO_D1_SOBRECARREGADO_MS.length + 1} tentativas (${contaId})` +
            (falhas.length ? `; antes, falhou em ${falhas.join('; ')}` : ''),
          { cause: erro },
        )
      }
      console.error('saude: não foi possível avaliar a conta', {
        contaId,
        vendedorId,
        erro: texto(erro),
      })
      falhas.push(`${contaId}: ${texto(erro)}`)
      primeiroErro ??= erro
    }
  }
  if (falhas.length) {
    // O primeiro erro segue como `cause`: o Sentry mostra a cadeia até o erro do D1.
    throw new Error(`Monitor de saúde falhou em ${falhas.length} conta(s): ${falhas.join('; ')}`, {
      cause: primeiroErro,
    })
  }
  return vendedores.length
}

/**
 * A pausa reduz a partir do limite por saúde, sem o ritmo do usuário: o ritmo é um teto que ele
 * escolhe e tira quando quiser, e não pode prender a recuperação embaixo dele.
 */
function limiteSemORitmo(estado: Parameters<typeof limiteAtualPorSaude>[0]): number {
  return limiteAtualPorSaude(estado ? { ...estado, ritmoDeEnvio: null } : estado)
}
