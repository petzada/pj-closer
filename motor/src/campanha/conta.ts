// Um ciclo de envio de UM vendedor de uma conta: confere as pausas, pega o próximo item da fila dele
// e envia no máximo uma mensagem (abordagem ou retomada). Toda regra de ritmo vem de `shared/regras`.
//
// Cada vendedor (decisões, seção 16) tem a conexão, a rampa, o limite por saúde, as pausas, a janela
// e o perfil próprios. Valem para todos os da conta: a assinatura (o adicional segue a dela) e a
// suspensão pela equipe (marca na conta). O adicional só envia com a vaga em vigor; uma empresa é
// de um vendedor só (o dono vai para o lead na primeira abordagem), e o número de outro vendedor
// da conta nunca é abordado.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, isNull } from 'drizzle-orm'
import {
  eRepasse,
  gerarAcompanhamento,
  indicaOutroCanal,
  gerarRetomada,
  limparTemasProibidos,
} from '../../../shared/agente'
import {
  gerarAbordagem,
  leadParaOAgente,
  textoDoUsuarioPronto,
} from '../../../shared/agente/abordagem-da-fila'
import { permissoesDaAssinatura } from '../../../shared/assinatura'
import type { MensagemDoHistorico, PerfilParaOAgente } from '../../../shared/contratos/agente'
import type { MotivoDeCancelamentoDoEnvio, TipoDeEnvio } from '../../../shared/contratos/campanha'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import { ErroDoProvedor, type ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import {
  ERRO_DA_RETOMADA_VENCIDA,
  ERRO_SEM_CONFIRMACAO,
  PAUSAS_QUE_O_AGENDADOR_REVE,
  repositorioDeEnvio,
  TRAVA_DO_CICLO_MS,
  type EstadoDeEnvio,
  type ItemParaEnviar,
} from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { daConta } from '../../../shared/db/dono'
import { leads as tabelaDeLeads } from '../../../shared/db/esquema'
import {
  numerosDosVendedoresDaConta,
  repositorioDeConexoes,
  type Conexao,
} from '../../../shared/db/repos/conexoes/conexoes'
import {
  contatoConfirmado,
  repositorioDeContas,
  type Conta,
} from '../../../shared/db/repos/contas/contas'
import { repositorioDeLeads, type Lead } from '../../../shared/db/repos/leads/leads'
import { cacheDeVerificacao } from '../../../shared/db/repos/leads/verificacoes'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import { repositorioDeOcultos } from '../../../shared/db/repos/ocultos/ocultos'
import {
  repositorioDeBloqueios,
  repositorioDeReservas,
  telefoneDeComparacao,
} from '../../../shared/db/repos/protecao/protecao'
import { repositorioDeSaude } from '../../../shared/db/repos/saude/saude'
import { modeloMedido } from '../../../shared/db/repos/uso/uso'
import { casarRespostas } from '../../../shared/places/busca'
import {
  CARENCIA_DA_QUEDA_MS,
  conexaoEmCarencia,
  vezNaAgendaDoDia,
} from '../../../shared/regras/proximo-envio'
import {
  agendaDaContaNoDia,
  horarioDoAcompanhamento,
  terminaEmPergunta,
  CARENCIA_DA_CONEXAO_NOVA_MS,
  iniciadasNoDia,
  meiaNoiteDeBrasilia,
  meiaNoiteSeguinte,
  proximaAberturaDaJanela,
  tetoDeRetomadasNoDia,
  cabeNoLimite,
  contaNoLimiteDiario,
  dentroDaJanela,
  diaEmBrasilia,
  INTERVALO_MINIMO_MS,
  limiteAtualPorSaude,
  proximoEnvio,
  registrarMensagem,
  retomadaVencida,
  registrarNoInicio,
  ritmoDaConexao,
  type Aleatorio,
  type ContagemDoDia,
  type InicioDaConexao,
  type JanelaDeEnvio,
  type RitmoDaConexao,
} from '../../../shared/regras'
import type { AvisarUsuario } from '../saude/aviso-ao-usuario'
import { confirmarEnvioAguardando, PRAZO_DA_CONFIRMACAO_MS } from './confirmacao'

export { PRAZO_DA_CONFIRMACAO_MS } from './confirmacao'
import { conversasDaCampanha, type ConversasDaCampanha } from './conversas'
import { janelaDoVendedor } from '../../../shared/db/repos/vendedores/vendedores'
import { vendedorPrincipalDa, type IdVendedor } from '../../../shared/contratos/vendedor'
import { contaSuspensaPelaEquipe } from '../../../shared/vendedores/vigencia'
import { proximoPassoDaCadencia, retomadasDoTipo } from '../../../shared/agentes/cadencia'
import {
  situacaoDoAgente,
  type EscolhaDaDescida,
  type VagasDaConta,
} from '../../../shared/agentes/vigencia'

export interface DependenciasDaCampanha {
  d1: D1Database
  /** `verificarNumeros` confere o lead "WhatsApp não confirmado" antes da abordagem. */
  provedor: Pick<ProvedorWhatsApp, 'enviarTexto' | 'verificarNumeros'>
  /** Chamado só quando há mensagem para escrever (falha com mensagem clara se faltar a chave). */
  modelo: () => ModeloDeIA
  relogio: () => Instante
  aleatorio: Aleatorio
  /**
   * Aviso ao usuário (WhatsApp pessoal ou e-mail) quando o WhatsApp restringe o número (erro 463). Mesmo
   * mecanismo do aviso de pausa de proteção (`motor/src/saude/aviso-ao-usuario.ts`): nunca lança.
   */
  avisar?: AvisarUsuario
  /**
   * Começo da conexão viva (carência e intervalo dos primeiros dias, `ritmoDaConexao`). Padrão:
   * lido dos eventos de saúde. Os testes do ritmo de sempre passam uma conexão que já enviava antes.
   */
  inicioDaConexao?: (conexao: Conexao) => Promise<InicioDaConexao>
  /**
   * Vagas de agente da conta (RF15, RF50). Padrão: o dublê `vagasProvisorias` (só o principal),
   * até o E9.1 gravar o plano da conta.
   */
  vagasDeAgentes?: VagasDaConta
  /**
   * Os agentes que o gestor escolheu manter na descida de plano. Padrão: o dublê
   * `semEscolhaDaDescida` (param os mais novos), até a escolha ter onde ser gravada.
   */
  escolhaDaDescida?: EscolhaDaDescida
}

/** Tempo em que um ciclo segura a conta. Se o ciclo morrer, a conta volta sozinha depois disso. */
export const TRAVA_DA_CONTA_MS = TRAVA_DO_CICLO_MS
/** De quanto em quanto tempo o agendador confere se a causa de uma pausa dele já passou. */
export const REVISAO_DA_PAUSA_MS = 10 * MINUTO_MS
/**
 * Carência antes de pausar por conexão caída (`shared/regras/proximo-envio.ts`, a mesma regra da
 * previsão do próximo envio): o ciclo confere de novo em `REVISAO_NA_CARENCIA_MS`.
 */
export { CARENCIA_DA_QUEDA_MS }
/** De quanto em quanto tempo a conta em carência confere se o número voltou. */
export const REVISAO_NA_CARENCIA_MS = MINUTO_MS
/**
 * Número a conferir (#160): depois de um novo pareamento na mesma conexão (QR code novo ou queda
 * 401), a conta não inicia mensagens até o monitor de saúde conferir o número
 * (`conexoes.numero_a_conferir_desde`); só assim um número novo começa no ritmo do começo
 * (`shared/regras/inicio.ts`), e não no da sessão anterior. A espera confere de novo a cada
 * `REVISAO_NA_CARENCIA_MS`. Marca mais velha que este teto não segura mais (falha aberta: se o
 * monitor parar, a conta não fica presa).
 */
export const TETO_DO_NUMERO_A_CONFERIR_MS = 30 * MINUTO_MS
/**
 * Início do erro gravado no item quando o provedor diz, na chamada, que a conexão fechou, seguido
 * do instante (`Conexão fechada no provedor em <ms>: <erro>`). Se o mesmo item volta com a conexão
 * fechada de novo dentro de `JANELA_DA_CONEXAO_FECHADA_MS`, a queda não é oscilação: a conta pausa.
 */
export const MARCA_DA_CONEXAO_FECHADA = 'Conexão fechada no provedor em '
/**
 * Duas recusas por conexão fechada do mesmo item dentro deste prazo pausam a conta. Bem maior que o
 * intervalo real entre dois ciclos da conta (a revisão de um minuto pode levar dois ou três
 * disparos do gatilho), para que a segunda recusa nunca escape da comparação e a conta não fique
 * gastando IA sem pausar.
 */
export const JANELA_DA_CONEXAO_FECHADA_MS = 15 * MINUTO_MS

function erroDeConexaoFechada(agora: Instante, erro: string): string {
  return `${MARCA_DA_CONEXAO_FECHADA}${agora}: ${erro}`
}

/** O item já tinha voltado com a conexão fechada há menos de `JANELA_DA_CONEXAO_FECHADA_MS`? */
function conexaoFechadaHaPouco(erro: string | null, agora: Instante): boolean {
  if (!erro?.startsWith(MARCA_DA_CONEXAO_FECHADA)) return false
  const em = Number.parseInt(erro.slice(MARCA_DA_CONEXAO_FECHADA.length), 10)
  return Number.isFinite(em) && agora - em < JANELA_DA_CONEXAO_FECHADA_MS
}
/**
 * Espera antes de tentar de novo depois de uma falha passageira (IA ou provedor). O item só volta a
 * sair depois disso, num ciclo posterior: no máximo uma tentativa por item por ciclo, e nunca antes
 * do intervalo mínimo entre envios.
 */
export const NOVA_TENTATIVA_MS = Math.max(5 * MINUTO_MS, INTERVALO_MINIMO_MS)
/** Primeira pausa por restrição do WhatsApp (erro 463): depois dela sai um único envio de teste. */
export const PAUSA_DA_RESTRICAO_MS = 6 * HORA_MS
/** Pausa quando o envio de teste também volta com o erro 463 (e a cada vez seguinte). */
export const PAUSA_DA_RESTRICAO_REPETIDA_MS = 24 * HORA_MS
/** Restrição mais antiga que isto não conta como repetida, mesmo sem envio aceito desde então. */
export const JANELA_DA_RESTRICAO_REPETIDA_MS = 7 * DIA_MS
/** Espera quando a conta ainda não tem perfil de oferta revisado. */
export const ESPERA_SEM_PERFIL_MS = 30 * MINUTO_MS
/** Tentativas de um item antes de registrar falha definitiva. */
export const MAXIMO_DE_TENTATIVAS = 3
/** Itens descartados (bloqueio, reserva, número inválido) que um ciclo aguenta antes de parar. */
export const MAXIMO_DE_DESCARTES_POR_CICLO = 5
/** Item em `enviando` há mais tempo que isto ficou de um ciclo que morreu no meio. */
export const ENVIO_INTERROMPIDO_MS = 15 * MINUTO_MS
/**
 * Envios incertos seguidos, no mesmo dia, que venceram sem confirmação e sem nenhum envio
 * confirmado depois: com este tanto a conta para de iniciar envios até uma confirmação chegar (o
 * eco atrasado ou a resposta de um lead) ou até o dia seguinte. O corpo do HTTP 500 do provedor não
 * permite separar com segurança "o WhatsApp recusou" de "o provedor caiu" (só o erro 463 e a
 * conexão fechada são reconhecidos), então a proteção é pelo efeito: sem ela, uma recusa
 * permanente do WhatsApp que chega como 500 queimaria um lead e uma vaga do dia a cada 15 minutos.
 */
export const MAXIMO_DE_INCERTOS_EM_SERIE = 3
/** De quanto em quanto tempo a conta parada por incertos em série é conferida de novo. */
export const REVISAO_DOS_INCERTOS_MS = HORA_MS
/** Tempo máximo para a IA escrever uma mensagem. */
export const TEMPO_DA_IA_MS = 25_000

export type ResultadoDaConta =
  | { resultado: 'enviado'; tipo: TipoDeEnvio; leadId: string; descartados: number }
  | { resultado: 'pausada'; motivo: (typeof PAUSAS_QUE_O_AGENDADOR_REVE)[number] }
  /** A conta nunca conectou um número: nada a enviar ainda, sem pausa. */
  | { resultado: 'sem_numero' }
  /**
   * Número conectado, mas o principal ainda não disse onde avisar nem os dias e o horário (no começo
   * em conversa o número vem antes do contato, #595): nada sai até lá, sem pausa.
   */
  | { resultado: 'sem_contato' }
  /**
   * O vendedor não envia: encerrado, inexistente, ainda em criação, ou a equipe suspendeu a conta
   * (a suspensão é do principal; o adicional só espera, sem pausa própria).
   */
  | { resultado: 'vendedor_parado'; motivo: 'encerrado' | 'inexistente' | 'criando' | 'suspensa' }
  | {
      resultado:
        | 'ocupada' // outro ciclo está com a conta, ou ela não está vencida
        | 'nada_a_enviar'
        | 'fora_de_hora' // janela fechada, limite do dia ou intervalo entre mensagens
        | 'envio_incerto' // o provedor não confirmou o envio: contou no ritmo e aguarda o eco
        | 'aguardando_confirmacao' // há um envio incerto esperando o eco: nada novo sai
        | 'incertos_em_serie' // vários envios seguidos sem confirmação: parada até o eco ou amanhã
        | 'sem_perfil'
        | 'falha' // IA ou provedor falharam; a conta tenta de novo depois
        | 'muitos_descartes'
        | 'aguardando_conexao' // queda recente, dentro da carência: espera a volta sem pausar
        | 'conferindo_numero' // pareou de novo: espera o monitor conferir o número (#160)
      descartados?: number
    }

type Desfecho =
  | { tipo: 'enviado' }
  | { tipo: 'descartado' }
  | { tipo: 'adiado' }
  | { tipo: 'fora_de_hora' }
  | { tipo: 'falha' }
  /** Não dá para saber se saiu: já contou no ritmo e o item aguarda a confirmação do WhatsApp. */
  | { tipo: 'incerto' }
  /** O provedor disse, na chamada, que a conexão fechou. O item já voltou para a fila. */
  | { tipo: 'conexao_caiu' }
  /** O WhatsApp recusou com o erro 463. O item já voltou para a fila, sem gastar tentativa. */
  | { tipo: 'restricao'; erro: string }

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 500)
}

/**
 * A assinatura deixa o bot iniciar mensagens agora? Quem decide é `permissoesDaAssinatura`
 * (`shared/assinatura`): a conta do fundador sempre pode; vencida, a campanha pausa na hora,
 * mesmo antes de a rotina de prazos gravar a mudança.
 */
async function assinaturaPermite(
  conta: Conta,
  envio: ReturnType<typeof repositorioDeEnvio>,
  agora: Instante,
): Promise<boolean> {
  if (conta.papel === 'fundador') return true
  const assinatura = await envio.estadoDaAssinatura()
  // O trial dado pelo fundador também libera os envios, até `trialAte`.
  return permissoesDaAssinatura(assinatura, agora, conta.papel, conta.trialAte).podeIniciarEnvios
}

interface Contexto {
  deps: DependenciasDaCampanha
  contaId: IdConta
  vendedorId: IdVendedor
  agora: Instante
  /** Números (só dígitos, para comparação) dos vendedores da conta: nunca são abordados. */
  numerosDosVendedores: ReadonlySet<string>
  envio: ReturnType<typeof repositorioDeEnvio>
  conversas: ConversasDaCampanha
  conexao: Conexao
  perfil: PerfilParaOAgente
  /** Temas que o agente nunca cita (RF28): valem na abordagem, na retomada e no acompanhamento. */
  temasProibidos: string[]
  janela: JanelaDeEnvio
  /** Limite do dia da rampa da conta, sem o teto do começo da conexão. */
  limitePorSaude: number
  /** Começo da conexão viva, antes deste envio. */
  inicio: InicioDaConexao
  limite: number
  horarios: readonly number[]
  horariosSemDistribuicao: readonly number[]
  recentes: readonly number[]
  contagem: ContagemDoDia
  /** Janela e intervalo; o limite do dia para o que conta nele (toda mensagem iniciada). */
  podeIniciar: (instante: Instante, tipo: TipoDeEnvio) => boolean
}

/**
 * Próximo horário da conta depois de uma mensagem iniciada em `instante` (aceita ou incerta): o
 * ritmo do começo da conexão já com esta mensagem contada.
 */
function proximoDepoisDoEnvio(
  ctx: Contexto,
  tipo: TipoDeEnvio,
  instante: Instante,
  contagem: ContagemDoDia,
): Instante {
  const ritmo = ritmoDaConexao(registrarNoInicio(ctx.inicio, tipo, instante), instante)
  const intervalo = proximoEnvio({
    agora: instante,
    ultimoEnvioEm: instante,
    janela: ctx.janela,
    limite: Number.MAX_SAFE_INTEGER,
    contagem,
    aleatorio: ctx.deps.aleatorio,
    intervalo: ritmo.intervalo,
    naoAntesDe: ritmo.naoAntesDe,
  })
  const recentes = contaNoLimiteDiario(tipo) ? [...ctx.recentes, instante] : ctx.recentes
  const abordagem = vezNaAgendaDoDia(
    ctx.horarios,
    ctx.horariosSemDistribuicao,
    iniciadasNoDia(contagem, instante),
    recentes,
    ctx.janela,
    instante,
  )
  // Retomadas e acompanhamentos contam no limite e ocupam os mesmos horários da agenda do dia
  // (decisão do fundador, 08/12/2026): a próxima mensagem iniciada, de qualquer tipo, espera a vez.
  return Math.max(intervalo, abordagem)
}

type Conferencia =
  | { resultado: 'confirmado' | 'sem_whatsapp' }
  | { resultado: 'falhou' | 'conexao_caiu'; erro: string }

/**
 * Confere, pela interface do provedor, se o número de um lead "WhatsApp não confirmado" tem
 * WhatsApp, imediatamente antes da abordagem. O resultado fica no lead; o positivo vai também para
 * o cache global. O negativo de um número só não vai para o cache (não dá para distinguir, aqui,
 * mercado de defeito do provedor): o lead é apagado em seguida (`apagarLeadSemWhatsapp`).
 */
async function conferirWhatsapp(ctx: Contexto, lead: Lead): Promise<Conferencia> {
  const { deps, contaId, agora } = ctx
  const leads = repositorioDeLeads(deps.d1, contaId)
  const cache = cacheDeVerificacao(deps.d1)

  let temWhatsapp = (await cache.validas([lead.telefone], agora)).get(lead.telefone)?.temWhatsapp
  if (temWhatsapp !== true) {
    try {
      const respostas = await deps.provedor.verificarNumeros(ctx.conexao.instancia, [lead.telefone])
      const resposta = casarRespostas([lead.telefone], respostas).get(lead.telefone)
      if (!resposta) return { resultado: 'falhou', erro: 'O provedor não respondeu a conferência.' }
      temWhatsapp = resposta.temWhatsApp
      if (temWhatsapp) {
        await cache.gravar(
          [{ telefone: lead.telefone, temWhatsapp: true, jid: resposta.jid }],
          agora,
        )
      }
    } catch (erro) {
      if (
        erro instanceof ErroDoProvedor &&
        (erro.codigo === 'conexao_fechada' || erro.codigo === 'conexao_inexistente')
      ) {
        return { resultado: 'conexao_caiu', erro: texto(erro) }
      }
      return { resultado: 'falhou', erro: texto(erro) }
    }
  }

  if (temWhatsapp) {
    await leads.registrarConferencia(lead.id, 'confirmado')
    return { resultado: 'confirmado' }
  }
  await leads.registrarConferencia(lead.id, 'sem_whatsapp')
  console.error('campanha: lead sem WhatsApp na conferência antes da abordagem', {
    evento: 'campanha_conferencia_sem_whatsapp',
    contaId,
    leadId: lead.id,
  })
  return { resultado: 'sem_whatsapp' }
}

/**
 * Lead sem WhatsApp conferido antes da abordagem: é descartado, do Google ou da Receita (R8.6 e
 * issue #279, que tirou a lista "Para contato manual"). Apagado, os itens dele na fila saem junto,
 * pela chave estrangeira. Só apaga o lead nunca abordado e já marcado sem WhatsApp; repetir não
 * falha.
 */
async function apagarLeadSemWhatsapp(ctx: Contexto, lead: Lead): Promise<void> {
  await daConta(ctx.deps.d1, ctx.contaId).apagar(
    tabelaDeLeads,
    and(
      eq(tabelaDeLeads.id, lead.id),
      eq(tabelaDeLeads.whatsapp, 'sem_whatsapp'),
      isNull(tabelaDeLeads.abordadoEm),
    ),
  )
  console.info('campanha: lead sem WhatsApp apagado', {
    evento: 'campanha_lead_sem_whatsapp_apagado',
    contaId: ctx.contaId,
    leadId: lead.id,
    origem: lead.origem,
  })
}

/**
 * A empresa foi excluída (oculta na conta) ou a conversa foi encerrada depois de o item ser
 * tomado? Vale para abordagem, retomada e acompanhamento.
 */
async function empresaExcluidaNoMeio(
  ctx: Contexto,
  lead: Lead,
  conversaId: string,
): Promise<boolean> {
  if (await repositorioDeOcultos(ctx.deps.d1, ctx.contaId).estaOculta(lead)) return true
  const conversa = await ctx.conversas.obter(conversaId)
  return !conversa || conversa.encerradaEm !== null
}

/** Detalhe do descarte do lead que a validação tirou da abordagem. */
export const MOTIVO_FORA_DA_ABORDAGEM =
  'Empresa fora da abordagem: telefone ou e-mail de contador, ou validação reprovada.'

/**
 * O lead saiu da abordagem depois de entrar na fila: marcado como contador (`contador_marcado_em`,
 * RF11) ou com a validação reprovada (`invalida`, `inativa`, `contador`; RF12). Só `pendente` e
 * `valida` são abordados.
 */
export function foraDaAbordagem(lead: Pick<Lead, 'contadorMarcadoEm' | 'validacao'>): boolean {
  return lead.contadorMarcadoEm !== null || !['pendente', 'valida'].includes(lead.validacao)
}

/** Confere, gera, envia e registra um item já tomado da fila. */
async function tratarItem(ctx: Contexto, proximo: ItemParaEnviar): Promise<Desfecho> {
  const { deps, contaId, vendedorId, agora, envio, conversas, janela } = ctx
  const { item, campanha, lead } = proximo
  const numero = item.tipo === 'abordagem' ? 0 : 1
  // O follow-up único de quem parou depois de uma pergunta do bot (decisão do fundador, 30/11/2026).
  const acompanhamento = item.tipo === 'acompanhamento'
  const reservas = repositorioDeReservas(deps.d1)

  const descartar = async (
    motivo: MotivoDeCancelamentoDoEnvio,
    detalhe: string | null = null,
  ): Promise<Desfecho> => {
    await envio.cancelarItem(item.id, motivo, detalhe)
    return { tipo: 'descartado' }
  }

  // 1. Bloqueio global e reserva, conferidos no banco agora.
  if (await repositorioDeBloqueios(deps.d1).estaBloqueado(lead.telefone)) {
    return descartar('bloqueado')
  }
  // O número de um vendedor da conta não é empresa a abordar (os vendedores se ignoram).
  if (numero === 0 && ctx.numerosDosVendedores.has(telefoneDeComparacao(lead.telefone))) {
    return descartar('numero_de_vendedor', 'Este número é de um vendedor desta conta.')
  }
  const reservaAntes = await reservas.situacao(lead.telefone, contaId, agora)
  if (reservaAntes === 'de_outra') return descartar('reservado')
  /** O vendedor ficou com a empresa neste ciclo (`reivindicarDono`)? */
  let donoNovo = false
  /**
   * Abordagem que não saiu não segura o lead: solta a reserva feita neste ciclo e a empresa que o
   * vendedor reivindicou agora.
   */
  const soltarReserva = async () => {
    if (numero === 0 && reservaAntes === 'livre') await reservas.liberar(lead.telefone, contaId)
    if (donoNovo) await repositorioDeLeads(deps.d1, contaId).soltarDono(lead.id, vendedorId)
  }

  /**
   * Falha sem a mensagem ter saído: volta para a fila até o máximo de tentativas. A tentativa
   * seguinte fica para um ciclo posterior (`naoAntesDe`), nunca no mesmo ciclo; a contagem
   * (`tentativas`, gravada no item) vale ao longo dos ciclos.
   */
  const falhar = async (
    erro: unknown,
    tentarDeNovo: boolean,
    mensagemId?: string,
  ): Promise<Desfecho> => {
    if (tentarDeNovo && item.tentativas + 1 < MAXIMO_DE_TENTATIVAS) {
      if (mensagemId) await conversas.descartarPendente(mensagemId)
      await envio.devolverItem(item.id, {
        erro: texto(erro),
        naoAntesDe: Math.max(item.naoAntesDe ?? 0, agora + NOVA_TENTATIVA_MS),
      })
    } else {
      if (mensagemId) await conversas.falhaDoEnvio(mensagemId, texto(erro))
      await envio.falharItem(item.id, texto(erro))
      await soltarReserva()
    }
    return { tipo: 'falha' }
  }

  let conversaId: string
  let mensagensAnteriores: string[] = []
  let historicoDaConversa: MensagemDoHistorico[] = []
  if (numero === 0) {
    // Uma conversa por empresa por conta: quem já tem conversa (em qualquer estágio, inclusive de
    // outra campanha ou que escreveu antes por conta própria) não é abordado de novo.
    if (await conversas.jaTemConversa(lead)) {
      return descartar('conversa_encerrada', 'Este contato já tem conversa nesta conta.')
    }
    // Contador (RF11) ou lead que a validação reprovou não é abordado (RF12): a marca pode ter
    // chegado depois de o lead entrar na fila (a detecção roda depois de gravar os leads).
    if (foraDaAbordagem(lead)) {
      return descartar('fora_da_abordagem', MOTIVO_FORA_DA_ABORDAGEM)
    }
    // Lead sem WhatsApp não é abordado: o que ficou para trás (a conferência marcou e o apagar
    // não chegou a rodar) sai agora.
    if (lead.whatsapp === 'sem_whatsapp') {
      const desfecho = await descartar('sem_whatsapp', 'Empresa sem WhatsApp confirmado.')
      await apagarLeadSemWhatsapp(ctx, lead)
      return desfecho
    }
    // "WhatsApp não confirmado" (a verificação da busca falhou): confere o número de novo, agora,
    // antes de reservar, escrever e enviar. Sem WhatsApp, o item sai sem contar no limite do dia.
    if (lead.whatsapp === 'nao_confirmado') {
      const conferencia = await conferirWhatsapp(ctx, lead)
      if (conferencia.resultado === 'sem_whatsapp') {
        const desfecho = await descartar(
          'sem_whatsapp',
          'Conferido antes da abordagem: o número não tem WhatsApp.',
        )
        await apagarLeadSemWhatsapp(ctx, lead)
        return desfecho
      }
      if (conferencia.resultado === 'conexao_caiu') {
        await envio.devolverItem(item.id, {
          erro: erroDeConexaoFechada(agora, conferencia.erro),
          desfazerTentativa: true,
        })
        return { tipo: 'conexao_caiu' }
      }
      if (conferencia.resultado === 'falhou') return falhar(conferencia.erro, true)
    }
    // Uma empresa, um vendedor (seção 16): atômico, antes de reservar e de escrever. A empresa de
    // outro vendedor da conta sai da fila deste com motivo próprio.
    const dono = await repositorioDeLeads(deps.d1, contaId).reivindicarDono(lead.id, vendedorId)
    if (dono === 'outro') {
      return descartar('outro_vendedor', 'Esta empresa já é de outro vendedor da conta.')
    }
    donoNovo = dono === 'novo'
    // Atômico: se outra conta ficou com o lead neste instante, o item sai sem contar no limite.
    if (!(await reservas.reservar(lead.telefone, contaId, agora))) {
      await soltarReserva()
      return descartar('reservado')
    }
    const conversa = await conversas.abrir(lead, campanha.id, agora)
    if (conversa.abordadoEm !== null || conversa.encerradaEm !== null) {
      return descartar('conversa_encerrada', 'Este contato já foi abordado antes.')
    }
    conversaId = conversa.id
  } else if (acompanhamento) {
    const conversa = item.conversaId ? await conversas.obter(item.conversaId) : null
    if (!conversa || conversa.encerradaEm !== null) return descartar('conversa_encerrada')
    if (conversa.falando !== 'bot' || conversa.precisaDoUsuario) {
      return descartar('usuario_assumiu', 'A pessoa assumiu a conversa: o bot não acompanha.')
    }
    if (conversa.estagio !== 'respondeu') {
      return descartar('conversa_encerrada', 'A conversa saiu do estágio de resposta.')
    }
    const historico = await conversas.historico(conversa.id)
    const ultima = historico.at(-1)
    // Só quando a última mensagem da conversa ainda é a pergunta do bot, sem resposta.
    if (!ultima || ultima.autor !== 'bot' || !terminaEmPergunta(ultima.texto)) {
      return descartar('lead_respondeu', 'A conversa andou depois da pergunta do bot.')
    }
    const naoAntesDe = horarioDoAcompanhamento(janela, ultima.criadoEm)
    if (naoAntesDe > agora) {
      await envio.devolverItem(item.id, { desfazerTentativa: true, naoAntesDe })
      return { tipo: 'adiado' }
    }
    conversaId = conversa.id
    historicoDaConversa = historico
  } else {
    // A varredura do minuto (`cancelarVencidas`) cancela em lote; isto cobre a que ela não pegou.
    if (retomadaVencida(item.naoAntesDe, agora)) {
      return descartar('vencida', ERRO_DA_RETOMADA_VENCIDA)
    }
    const conversa = item.conversaId ? await conversas.obter(item.conversaId) : null
    if (!conversa || conversa.encerradaEm !== null) return descartar('conversa_encerrada')
    if (conversa.respondeuEm !== null) return descartar('lead_respondeu')
    if (conversa.falando !== 'bot') {
      return descartar('usuario_assumiu', 'A pessoa assumiu a conversa: o bot não retoma.')
    }
    // Retomada sem chance (decisão do fundador, 30/11/2026, com as conversas reais de 12 a 30/11):
    // a pessoa já escreveu pelo celular, a empresa indicou outro canal, ou o atendente virtual já
    // repassou a mensagem. A retomada depois de uma automática comum continua: ela trouxe uma
    // pessoa em 12% dos casos.
    const historico = await conversas.historico(conversa.id)
    if (historico.some((m) => m.autor === 'usuario_aparelho' || m.autor === 'usuario_plataforma')) {
      return descartar('usuario_assumiu', 'A pessoa já escreveu nesta conversa: o bot não retoma.')
    }
    const doLead = historico.flatMap((m) => (m.autor === 'lead' && m.texto ? [m.texto] : []))
    if (doLead.some(indicaOutroCanal)) {
      return descartar('outro_canal', 'A empresa indicou outro número ou canal.')
    }
    if (doLead.some(eRepasse)) {
      await conversas.encerrarSemResposta(conversa.id, agora)
      return descartar('empresa_repassou', 'A empresa já repassou a mensagem a quem decide.')
    }
    const enviados = await envio.enviadosAoLead(lead.id)
    const ultimoInicioEm = enviados.at(-1)?.enviadoEm ?? null
    if (ultimoInicioEm === null) {
      return descartar('conversa_encerrada', 'Retomada sem abordagem enviada.')
    }
    const passo = proximoPassoDaCadencia({
      // as retomadas que a fila já enviou a este lead (o acompanhamento não conta)
      retomadasFeitas: enviados.filter((enviado) => retomadasDoTipo(enviado.tipo) > 0).length,
      ultimoInicioEm,
      leadRespondeu: false,
      janela,
    })
    if (passo.acao !== 'retomar' || passo.tipo !== item.tipo) {
      return descartar('conversa_encerrada', 'Retomada fora de ordem.')
    }
    if (passo.naoAntesDe > agora) {
      await envio.devolverItem(item.id, { desfazerTentativa: true, naoAntesDe: passo.naoAntesDe })
      return { tipo: 'adiado' }
    }
    conversaId = conversa.id
    mensagensAnteriores = enviados.flatMap((enviado) => (enviado.texto ? [enviado.texto] : []))
  }

  // 2. Texto da mensagem. Abordagem: o texto que o usuário salvou neste item ("Ver mensagem" da
  // fila, tema 9, item 4), se ainda passar nas regras, sem IA; senão, a mensagem escrita pelo
  // usuário na campanha, quando há uma, ou a da IA no estilo da campanha, com a classificação de
  // site do lead. A retomada e o acompanhamento são sempre da IA.
  let mensagem: string
  const textoDoUsuario =
    numero === 0 && item.textoDoUsuario
      ? textoDoUsuarioPronto(item.textoDoUsuario, leadParaOAgente(lead), deps.relogio())
      : null
  if (numero === 0 && item.textoDoUsuario && !textoDoUsuario) {
    console.warn('campanha: o texto salvo pelo usuário não passa mais nas regras; vai o gerado', {
      evento: 'texto_do_usuario_recusado',
      contaId,
      envioId: item.id,
    })
  }
  if (textoDoUsuario) {
    mensagem = textoDoUsuario
  } else {
    try {
      const comum = {
        perfil: ctx.perfil,
        lead: leadParaOAgente(lead),
        estilo: campanha.estilo,
        sinal: AbortSignal.timeout(TEMPO_DA_IA_MS),
        temasProibidos: ctx.temasProibidos,
      }
      // O uso da IA fica gravado na conta (custo real por cliente); falha ao gravar não para o envio.
      const modelo = modeloMedido(deps.modelo(), deps.d1, contaId)
      if (acompanhamento) {
        const gerado = await gerarAcompanhamento(modelo, {
          perfil: ctx.perfil,
          lead: comum.lead,
          historico: historicoDaConversa,
          agora: deps.relogio(),
          // Tom da campanha também no acompanhamento (tema 3, item 2).
          estilo: campanha.estilo,
          mensagemPropria: Boolean(campanha.abordagemPropria),
          sinal: comum.sinal,
          temasProibidos: comum.temasProibidos,
        })
        if (!gerado.texto)
          return descartar('regra_alterada', 'O acompanhamento não passou nas regras do bot.')
        mensagem = gerado.texto
      } else {
        mensagem =
          numero === 0
            ? await gerarAbordagem(modelo, {
                ...comum,
                abordagemPropria: campanha.abordagemPropria,
                agora: deps.relogio(),
              })
            : (await gerarRetomada(modelo, { ...comum, numero, mensagensAnteriores })).texto
      }
    } catch (erro) {
      return falhar(erro, true)
    }
  }

  // 3. Envio. O horário é "não antes de": confere a janela e o limite de novo, no momento do envio.
  if (!ctx.podeIniciar(deps.relogio(), item.tipo)) {
    await envio.devolverItem(item.id, { desfazerTentativa: true })
    return { tipo: 'fora_de_hora' }
  }
  // "Excluir empresa" que chegou depois de o item ser tomado (ou durante a geração da IA): a
  // exclusão só tira da fila o item pendente, então a conferência é refeita aqui, logo antes do
  // envio. Nada sai e a reserva feita neste ciclo é solta.
  if (await empresaExcluidaNoMeio(ctx, lead, conversaId)) {
    await soltarReserva()
    return descartar('conversa_encerrada', 'A empresa foi excluída pelo usuário.')
  }
  // A mensagem é gravada como pendente ANTES de chamar o provedor e confirmada DEPOIS: é o que faz
  // o eco do WhatsApp ser reconhecido, em vez de calar o bot como se fosse mensagem digitada à mão.
  const mensagemId = await conversas.prepararEnvio(conversaId, mensagem, deps.relogio())
  let idProvedor: string | null
  // O instante da chamada, guardado ANTES dela: se o resultado ficar incerto, é ele que vale como
  // horário do envio (a falha só é vista depois do tempo limite, e a resposta do lead pode chegar
  // nesse meio-tempo).
  const chamadoEm = deps.relogio()
  try {
    const aceito = await deps.provedor.enviarTexto(ctx.conexao.instancia, {
      para: { telefone: lead.telefone },
      texto: mensagem,
    })
    idProvedor = aceito.idProvedor
  } catch (erro) {
    if (erro instanceof ErroDoProvedor) {
      if (erro.codigo === 'numero_invalido') {
        // Número sem WhatsApp: descarte definitivo, sem contar como abordagem.
        await conversas.falhaDoEnvio(mensagemId, texto(erro))
        await soltarReserva()
        return descartar('sem_whatsapp', texto(erro))
      }
      if (erro.codigo === 'conexao_fechada' || erro.codigo === 'conexao_inexistente') {
        await conversas.descartarPendente(mensagemId)
        await envio.devolverItem(item.id, {
          erro: erroDeConexaoFechada(agora, texto(erro)),
          desfazerTentativa: true,
        })
        return { tipo: 'conexao_caiu' }
      }
      if (erro.codigo === 'restricao_de_envio') {
        // O número está impedido de iniciar conversas agora: a culpa não é da empresa. A mensagem
        // pendente sai (a conversa volta a "na fila", sem mensagem e sem `abordadoEm`, pronta
        // para o próximo envio), o item volta para a fila sem contar tentativa nem abordagem do
        // dia e a reserva feita neste ciclo é solta (abordagem que não saiu não segura o lead).
        await conversas.descartarPendente(mensagemId)
        await envio.devolverItem(item.id, { erro: texto(erro), desfazerTentativa: true })
        await soltarReserva()
        return { tipo: 'restricao', erro: texto(erro) }
      }
      // Recusa certa (limite de chamadas, chave recusada, resposta de erro que não é do servidor):
      // a mensagem não saiu.
      if (erro.codigo !== 'indisponivel') return falhar(erro, erro.tentarDeNovo, mensagemId)
    }
    // Resultado INCERTO: tempo limite, queda de rede, HTTP 408/5xx ou erro desconhecido. O provedor
    // pode ter entregado a mensagem e só demorado a responder (não dá para separar "recusou antes de
    // enviar" de "enviou e não respondeu": os dois chegam como falha da chamada). Então a mensagem
    // pendente fica (é ela que reconhece o eco), nada é reenviado e o envio conta no ritmo já.
    const confirmada = await conversas.mensagem(mensagemId)
    if (confirmada?.estado !== 'enviada') {
      return aguardarConfirmacao(ctx, proximo, {
        conversaId,
        mensagemId,
        mensagem,
        erro,
        chamadoEm,
      })
    }
    // O eco chegou enquanto o provedor demorava: a mensagem saiu, segue o registro normal.
    idProvedor = confirmada.idProvedor
  }

  // 4. Registro do envio aceito.
  const enviadoEm = deps.relogio()
  try {
    await conversas.confirmarEnvio(
      { mensagemId, conversaId, idProvedor, retomada: numero > 0 && !acompanhamento },
      enviadoEm,
    )
    if (numero === 0)
      await repositorioDeLeads(deps.d1, contaId).marcarAbordado(lead.id, enviadoEm, vendedorId)
  } catch (erro) {
    // A mensagem já saiu: o envio é registrado de qualquer forma, para contar no limite.
    console.error('campanha: não foi possível confirmar a mensagem na conversa', {
      contaId,
      envioId: item.id,
      erro: texto(erro),
    })
  }

  const contagem = registrarMensagem(ctx.contagem, item.tipo, enviadoEm)
  const passo = proximoPassoDaCadencia({
    retomadasFeitas: retomadasDoTipo(item.tipo),
    ultimoInicioEm: enviadoEm,
    leadRespondeu: false,
    janela,
  })
  await envio.concluirEnvio({
    itemId: item.id,
    tipo: item.tipo,
    leadId: lead.id,
    campanhaId: campanha.id,
    conversaId,
    conexaoId: ctx.conexao.id,
    texto: mensagem,
    idProvedor,
    enviadoEm,
    contagem,
    proximoEnvioEm: proximoDepoisDoEnvio(ctx, item.tipo, enviadoEm, contagem),
    // Cadência da fase A (RF19): a abertura agenda a 1ª retomada, a 1ª agenda a 2ª; depois da 2ª,
    // o encerramento é da varredura (`ciclo.ts`).
    proximaRetomada:
      passo.acao === 'retomar' && !acompanhamento
        ? { tipo: passo.tipo, naoAntesDe: passo.naoAntesDe }
        : null,
  })
  return { tipo: 'enviado' }
}

/**
 * Envio de resultado incerto: conta no limite do dia e no intervalo agora, como se tivesse saído, e
 * o item fica aguardando a confirmação do WhatsApp (o eco), sem voltar para a fila. O eco conclui o
 * registro (`confirmarEnvioAguardando`); sem eco até `PRAZO_DA_CONFIRMACAO_MS`, o item vira falha e
 * não é reenviado.
 */
async function aguardarConfirmacao(
  ctx: Contexto,
  proximo: ItemParaEnviar,
  envioFeito: {
    conversaId: string
    mensagemId: string
    mensagem: string
    erro: unknown
    /** Quando o provedor foi chamado (antes da chamada). */
    chamadoEm: Instante
  },
): Promise<Desfecho> {
  const { deps, contaId, envio, conversas } = ctx
  const { item } = proximo
  const tentadoEm = envioFeito.chamadoEm
  const contagem = registrarMensagem(ctx.contagem, item.tipo, tentadoEm)
  await envio.registrarEnvioIncerto({
    tipo: item.tipo,
    itemId: item.id,
    conversaId: envioFeito.conversaId,
    texto: envioFeito.mensagem,
    erro: `Aguardando confirmação do WhatsApp. ${texto(envioFeito.erro)}`.slice(0, 500),
    tentadoEm,
    contagem,
    proximoEnvioEm: proximoDepoisDoEnvio(ctx, item.tipo, tentadoEm, contagem),
  })
  console.error('campanha: envio sem resposta do provedor; aguardando a confirmação do WhatsApp', {
    evento: 'campanha_envio_incerto',
    contaId,
    envioId: item.id,
    erro: texto(envioFeito.erro),
  })
  // O eco pode ter sido processado entre a conferência e o registro acima: conclui agora.
  const depois = await conversas.mensagem(envioFeito.mensagemId)
  if (depois?.estado === 'enviada') {
    await confirmarEnvioAguardando(
      deps.d1,
      contaId,
      envioFeito.conversaId,
      depois.idProvedor,
      tentadoEm,
    )
  }
  return { tipo: 'incerto' }
}

type RepositorioDeEnvio = ReturnType<typeof repositorioDeEnvio>

/** Quando a pausa por restrição em curso termina (o prazo gravado no evento da restrição). */
async function fimDaRestricao(envio: RepositorioDeEnvio, estado: EstadoDeEnvio): Promise<Instante> {
  const restricao = await envio.ultimaRestricao()
  const pausadoEm = estado.pausadoEm ?? 0
  if (
    restricao &&
    restricao.criadoEm === pausadoEm &&
    Number.isFinite(restricao.detalhe.fimPrevisto)
  )
    return restricao.detalhe.fimPrevisto
  return pausadoEm + PAUSA_DA_RESTRICAO_MS
}

/**
 * O WhatsApp recusou um envio iniciado pelo bot com o erro 463. Pausa a conta por 6 horas; se já
 * houve restrição e nenhum envio foi aceito desde ela (o envio de teste também voltou com 463),
 * por 24 horas. Registra o evento de saúde e avisa o usuário no WhatsApp pessoal (esse aviso também
 * pode voltar com 463: aí só fica no registro, sem nova tentativa).
 */
async function reagirARestricao(
  ctx: Contexto,
  estado: EstadoDeEnvio,
  proximo: ItemParaEnviar,
  erro: string,
): Promise<void> {
  const { deps, contaId, agora, envio } = ctx
  const anterior = await envio.ultimaRestricao()
  const repetida =
    anterior !== null &&
    agora - anterior.criadoEm <= JANELA_DA_RESTRICAO_REPETIDA_MS &&
    (estado.ultimoEnvioEm === null || estado.ultimoEnvioEm < anterior.criadoEm)
  const duracaoMs = repetida ? PAUSA_DA_RESTRICAO_REPETIDA_MS : PAUSA_DA_RESTRICAO_MS
  const fimPrevisto = agora + duracaoMs
  // Medição dos bloqueios por conexão (#116). Falhar aqui não pode impedir a pausa.
  const retrato = await repositorioDeSaude(deps.d1, contaId, ctx.vendedorId)
    .retratoDoBloqueio(ctx.conexao, agora)
    .catch(() => null)

  const pausou = await envio.pausarPorRestricao(
    {
      id: `restricao:${ctx.vendedorId}:${agora}`,
      conexaoId: ctx.conexao.id,
      detalhe: {
        origem: 'campanha',
        envioId: proximo.item.id,
        leadId: proximo.lead.id,
        tipo: proximo.item.tipo,
        reincidente: repetida,
        duracaoMs,
        fimPrevisto,
        erro,
        ...retrato,
      },
    },
    agora,
  )
  console.error('campanha: o WhatsApp recusou o envio com o erro 463; envios pausados', {
    evento: 'campanha_restricao_do_whatsapp',
    contaId,
    vendedorId: ctx.vendedorId,
    envioId: proximo.item.id,
    repetida,
    pausou,
    fimPrevisto,
  })
  console.error('campanha: número bloqueado pelo WhatsApp', {
    evento: 'numero_bloqueado',
    bloqueio: 'restricao',
    contaId,
    conexaoId: ctx.conexao.id,
    ...retrato,
  })
  if (pausou) {
    await deps.avisar?.(
      contaId,
      { tipo: 'restricao', repetida, horas: Math.round(duracaoMs / HORA_MS) },
      agora,
      ctx.vendedorId,
    )
  }
}

/** Começo da conexão lido dos eventos de saúde (padrão de `inicioDaConexao`). */
function inicioNoBanco(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  return (conexao: Conexao) => repositorioDeSaude(d1, contaId, vendedorId).inicioDaConexao(conexao)
}

/**
 * Roda o ciclo de um vendedor com envio vencido (sem `vendedorId`, o principal). Seguro contra
 * ciclos sobrepostos: só quem toma a vez do vendedor (atômico no banco) segue, e cada item é tomado
 * da fila do mesmo jeito.
 */
export async function processarConta(
  deps: DependenciasDaCampanha,
  contaId: IdConta,
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
): Promise<ResultadoDaConta> {
  const { d1 } = deps
  const agora = deps.relogio()
  const envio = repositorioDeEnvio(d1, contaId, vendedorId)

  const estado = await envio.tomarAVez(agora, agora + TRAVA_DA_CONTA_MS)
  if (!estado) return { resultado: 'ocupada' }

  const conta = await repositorioDeContas(d1, contaId).obter()
  if (!conta) {
    await envio.agendar(null, agora)
    return { resultado: 'nada_a_enviar' }
  }

  // O agente pode trabalhar? Sem ele no banco (nem o principal), a conta está inconsistente:
  // avisa no log e para, em vez de seguir calado com a janela e o perfil padrão.
  const situacao = await situacaoDoAgente(d1, contaId, vendedorId, agora, deps.vagasDeAgentes, {
    escolhaDaDescida: deps.escolhaDaDescida,
  })
  if (!situacao.pode) {
    switch (situacao.motivo) {
      case 'inexistente':
        console.error('campanha: vendedor sem registro; o ciclo não envia', {
          evento: 'campanha_vendedor_ausente',
          contaId,
          vendedorId,
        })
        await envio.agendar(null, agora)
        return { resultado: 'vendedor_parado', motivo: 'inexistente' }
      case 'encerrado':
        // A fila dele não sai mais (a limpeza da manutenção arquiva o resto).
        await envio.encerrarFila(agora)
        return { resultado: 'vendedor_parado', motivo: 'encerrado' }
      case 'criando':
        await envio.agendar(agora + REVISAO_DA_PAUSA_MS, agora)
        return { resultado: 'vendedor_parado', motivo: 'criando' }
      case 'fora_das_vagas':
        // Além das vagas do plano (descida de plano): o agente termina as conversas em andamento
        // e só deixa de abordar empresas novas (decisão do fundador). Segue abaixo, só com as
        // retomadas.
        break
      case 'adicional_fora_de_vigor':
        // Vaga do Garimpo vencida ou fora do período: pausa só deste agente, revista pelo
        // agendador (volta se regularizar). Não é a assinatura: ela e os outros agentes seguem.
        await envio.pausarPeloAgendador(
          'vendedor_fora_de_vigor',
          agora,
          agora + REVISAO_DA_PAUSA_MS,
        )
        return { resultado: 'pausada', motivo: 'vendedor_fora_de_vigor' }
    }
  }
  /**
   * O agente está além das vagas do plano: não aborda empresa nova, só retoma as conversas que
   * já abriu. As abordagens da fila dele esperam (voltam se ele voltar às vagas).
   */
  const soTerminaConversas = !situacao.pode && situacao.motivo === 'fora_das_vagas'
  const vendedorDoCiclo = situacao.vendedor
  if (!vendedorDoCiclo) {
    await envio.agendar(null, agora)
    return { resultado: 'vendedor_parado', motivo: 'inexistente' }
  }
  // Suspensão pela equipe: a pausa `administracao` é do principal (o agendador não o pega); o
  // adicional, criado antes ou depois dela, só espera e confere de novo.
  if (vendedorDoCiclo.papel !== 'principal' && (await contaSuspensaPelaEquipe(d1, contaId))) {
    await envio.agendar(agora + REVISAO_DA_PAUSA_MS, agora)
    return { resultado: 'vendedor_parado', motivo: 'suspensa' }
  }

  // Restrição do WhatsApp (erro 463): a conta fica parada até o prazo, mesmo se for acordada antes
  // (campanha nova, leads novos). Vencido o prazo, a pausa sai e o próximo item é o envio de teste.
  if (estado.pausado && estado.motivoDaPausa === 'restricao_do_whatsapp') {
    const fim = await fimDaRestricao(envio, estado)
    if (agora < fim) {
      await envio.agendar(fim, agora)
      return { resultado: 'pausada', motivo: 'restricao_do_whatsapp' }
    }
    await envio.encerrarRestricao(estado.pausadoEm, agora)
  }

  // Pausas: conexão fora do ar e assinatura. O motivo fica gravado no estado de envio.
  const conexao = await repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva()
  // Nunca conectou um número (a campanha montada no onboarding existe antes do pagamento e da
  // conexão): não é queda. Sem pausa de "número caiu"; só confere de novo mais tarde. Uma pausa
  // dessas gravada antes desta correção sai.
  if (!conexao || conexao.conectadaEm === null) {
    if (estado.pausado && estado.motivoDaPausa === 'conexao_caiu') {
      await envio.tirarPausaDoAgendador(agora)
    }
    await envio.agendar(agora + REVISAO_DA_PAUSA_MS, agora)
    return { resultado: 'sem_numero' }
  }
  // Depois de pagar, o número vem antes do contato (#595): a conta só vai ao ar com onde avisar e os
  // dias e o horário escolhidos. Os adicionais confirmam o horário na criação (`criando`).
  if (vendedorDoCiclo.papel === 'principal' && !contatoConfirmado(conta, vendedorDoCiclo)) {
    await envio.agendar(agora + REVISAO_DA_PAUSA_MS, agora)
    return { resultado: 'sem_contato' }
  }
  if (conexao.estado !== 'conectada') {
    // Queda recente: o WhatsMiau costuma reabrir a sessão em segundos. Não pausa nem envia; confere
    // de novo em um minuto. Sem conexão, aguardando QR code ou banida: pausa na hora.
    if (conexaoEmCarencia(conexao, agora)) {
      await envio.agendar(agora + REVISAO_NA_CARENCIA_MS, agora)
      return { resultado: 'aguardando_conexao' }
    }
    await envio.pausarPeloAgendador('conexao_caiu', agora, agora + REVISAO_DA_PAUSA_MS)
    return { resultado: 'pausada', motivo: 'conexao_caiu' }
  }
  if (!(await assinaturaPermite(conta, envio, agora))) {
    await envio.pausarPeloAgendador('assinatura', agora, agora + REVISAO_DA_PAUSA_MS)
    return { resultado: 'pausada', motivo: 'assinatura' }
  }
  if (estado.pausado) await envio.tirarPausaDoAgendador(agora)
  const numeroAConferirDesde = conexao.numeroAConferirDesde
  if (numeroAConferirDesde !== null) {
    if (agora - numeroAConferirDesde < TETO_DO_NUMERO_A_CONFERIR_MS) {
      await envio.agendar(agora + REVISAO_NA_CARENCIA_MS, agora)
      return { resultado: 'conferindo_numero' }
    }
    // Falha aberta: a marca vencida sai, para uma queda comum depois não a regravar e segurar de novo.
    console.error('campanha: número a conferir sem conferência até o teto; a conta segue', {
      evento: 'campanha_numero_a_conferir_vencido',
      contaId,
      vendedorId,
      conexaoId: conexao.id,
    })
    await repositorioDeConexoes(d1, contaId, vendedorId).liberarNumeroAConferir(
      conexao.id,
      numeroAConferirDesde,
    )
  }

  await envio.falharInterrompidos(agora - ENVIO_INTERROMPIDO_MS)

  // Envio de resultado incerto: vencido o prazo sem o eco, vira falha (nunca é reenviado: a
  // mensagem pode ter saído). Enquanto um ainda aguarda, a conta não inicia outro: numa queda do
  // provedor isso limita a perda a um envio por prazo, em vez de um por intervalo.
  const conversas = conversasDaCampanha(d1, contaId, vendedorId)
  for (const vencido of await envio.vencerAguardando(agora - PRAZO_DA_CONFIRMACAO_MS)) {
    if (vencido.conversaId && vencido.texto) {
      await conversas.falharSemConfirmacao(vencido.conversaId, vencido.texto, ERRO_SEM_CONFIRMACAO)
    }
    console.error('campanha: envio sem confirmação até o prazo; dado como falho, sem reenvio', {
      evento: 'campanha_envio_sem_confirmacao',
      contaId,
      envioId: vencido.id,
    })
  }
  const aguardando = await envio.aguardandoConfirmacao()
  if (aguardando) {
    await envio.agendar((aguardando.pegoEm ?? agora) + PRAZO_DA_CONFIRMACAO_MS, agora)
    return { resultado: 'aguardando_confirmacao' }
  }
  const hoje = diaEmBrasilia(agora)
  const emSerie = (await envio.incertosSemConfirmacaoEmSerie()).filter(
    (tentadoEm) => diaEmBrasilia(tentadoEm) === hoje,
  )
  if (emSerie.length >= MAXIMO_DE_INCERTOS_EM_SERIE) {
    console.error('campanha: envios seguidos sem confirmação; a conta não inicia outros hoje', {
      evento: 'campanha_incertos_em_serie',
      contaId,
      semConfirmacao: emSerie.length,
      ultimoTentadoEm: emSerie[0],
    })
    await envio.agendar(agora + REVISAO_DOS_INCERTOS_MS, agora)
    return { resultado: 'incertos_em_serie' }
  }

  const janela: JanelaDeEnvio = janelaDoVendedor(vendedorDoCiclo)
  const limitePorSaude = limiteAtualPorSaude(estado)
  // Começo da conexão (#116): carência depois de conectar e intervalo maior nos primeiros dias. O
  // limite do dia é sempre o da rampa, o mesmo que as telas mostram.
  const inicio = await (deps.inicioDaConexao ?? inicioNoBanco(d1, contaId, vendedorId))(conexao)
  const ritmo: RitmoDaConexao = ritmoDaConexao(inicio, agora)
  const contagem: ContagemDoDia = {
    iniciadasNoDia: estado.iniciadasNoDia,
    diaDaContagem: estado.diaDaContagem,
  }
  const { ultimoEnvioEm } = estado
  const nova = ritmo.periodo !== 'normal'
  const horarios = agendaDaContaNoDia(
    // O sorteio da agenda é por vendedor (o do principal é o mesmo de antes: id da conta).
    vendedorId,
    agora,
    janela,
    limitePorSaude,
    nova,
    inicio.inicioDaSessao + CARENCIA_DA_CONEXAO_NOVA_MS,
  )
  const quantidade = iniciadasNoDia(contagem, agora)
  const horariosSemDistribuicao = agendaDaContaNoDia(
    vendedorId,
    agora,
    janela,
    limitePorSaude,
    nova,
    inicio.inicioDaSessao + CARENCIA_DA_CONEXAO_NOVA_MS,
    false,
  )
  const limite = horarios.length
  const recentes = estado.abordagensRecentes ?? []
  const vezDaAbordagem = vezNaAgendaDoDia(
    horarios,
    horariosSemDistribuicao,
    quantidade,
    recentes,
    janela,
    agora,
  )

  /**
   * Janela, trava do começo da conexão e intervalo mínimo desde a última mensagem iniciada (vale
   * para todo envio). Sem sorteio: o sorteio fica no horário agendado.
   */
  const podeIniciarQualquer = (instante: Instante) =>
    dentroDaJanela(janela, instante) &&
    (ritmo.naoAntesDe === null || instante >= ritmo.naoAntesDe) &&
    (ultimoEnvioEm === null || instante >= ultimoEnvioEm + ritmo.intervalo.minimoMs)
  /**
   * Mais a vez na agenda do dia e o limite, para o que conta nele: toda mensagem iniciada, desde
   * 08/12/2026 (retomada e acompanhamento também).
   */
  const podeIniciar = (instante: Instante, tipo: TipoDeEnvio) =>
    podeIniciarQualquer(instante) &&
    (!contaNoLimiteDiario(tipo) ||
      (instante >= vezDaAbordagem && cabeNoLimite(contagem, limite, instante)))

  /** Teto de retomadas do dia: cheio, as retomadas esperam o dia seguinte. */
  const retomadasLiberadas =
    (await envio.retomadasDesde(meiaNoiteDeBrasilia(agora))) < tetoDeRetomadasNoDia(limitePorSaude)

  /** O que a fila entrega: além das vagas, só retomadas; com o teto do dia cheio, sem retomadas. */
  const filtroDaFila = soTerminaConversas
    ? { soRetomadas: true }
    : { semRetomadas: !retomadasLiberadas }
  /** Há algo pendente fora do teto de retomadas (além das vagas, só as retomadas contam)? */
  const temRetomadaPendente = async () =>
    (await envio.proximoHorarioPendente(soTerminaConversas ? { soRetomadas: true } : {})) !== null

  /**
   * Próximo ciclo da conta quando nada saiu agora: nunca antes do que as regras permitem (janela,
   * intervalo, vez na agenda e limite do dia, que valem para todo tipo), nem antes do próximo item
   * pendente. Com o teto de retomadas do dia cheio, as retomadas ficam de fora.
   */
  const reagendar = async () => {
    const pendente =
      soTerminaConversas && !retomadasLiberadas
        ? null
        : await envio.proximoHorarioPendente(filtroDaFila)
    if (pendente === null) {
      // Só retomadas na fila e o teto do dia cheio: volta na abertura da janela do dia seguinte
      // (agendar `null` com pendentes faria o agendador pegar a conta a cada minuto).
      if (!retomadasLiberadas && (await temRetomadaPendente())) {
        return envio.agendar(proximaAberturaDaJanela(janela, meiaNoiteSeguinte(agora)), agora)
      }
      // Além das vagas e sem retomada a sair: confere de novo mais tarde (o gestor pode refazer a
      // escolha ou subir de plano, e as abordagens da fila voltam a sair).
      if (soTerminaConversas) return envio.agendar(agora + REVISAO_DA_PAUSA_MS, agora)
      return envio.agendar(null, agora)
    }
    const comum = {
      agora,
      ultimoEnvioEm,
      janela,
      contagem,
      aleatorio: deps.aleatorio,
      intervalo: ritmo.intervalo,
      naoAntesDe: ritmo.naoAntesDe,
    }
    const quando = Math.max(
      proximoEnvio({ ...comum, limite: limitePorSaude }),
      pendente,
      vezDaAbordagem,
    )
    return envio.agendar(quando, agora)
  }

  if (!podeIniciarQualquer(agora)) {
    await reagendar()
    return { resultado: 'fora_de_hora' }
  }

  const repositorioDoPerfil = repositorioDePerfil(d1, contaId, vendedorId)
  const perfil = await repositorioDoPerfil.paraOAgente()
  if (!perfil) {
    await envio.agendar(agora + ESPERA_SEM_PERFIL_MS, agora)
    return { resultado: 'sem_perfil' }
  }

  const numerosDosVendedores = new Set(
    (await numerosDosVendedoresDaConta(d1, contaId)).map((n) => telefoneDeComparacao(n.numero)),
  )
  const ctx: Contexto = {
    deps,
    contaId,
    vendedorId,
    numerosDosVendedores,
    agora,
    envio,
    conversas,
    conexao,
    perfil,
    temasProibidos: limparTemasProibidos((await repositorioDoPerfil.obter())?.temasProibidos),
    janela,
    limitePorSaude,
    inicio,
    limite,
    contagem,
    podeIniciar,
    horarios,
    horariosSemDistribuicao,
    recentes,
  }

  // Vagas de foco em dia: a campanha em foco que esvaziou dá a vez à primeira da fila.
  await repositorioDeCampanhas(d1, contaId).ajustarFoco(agora)

  let descartados = 0
  while (descartados <= MAXIMO_DE_DESCARTES_POR_CICLO) {
    // Toda mensagem iniciada espera a vez na agenda e cabe no limite do dia (08/12/2026).
    if (agora < vezDaAbordagem || !cabeNoLimite(contagem, limite, agora)) {
      await reagendar()
      return { resultado: 'fora_de_hora', descartados }
    }
    const proximo =
      soTerminaConversas && !retomadasLiberadas
        ? null
        : await envio.proximoDaFila(agora, filtroDaFila)
    if (!proximo) {
      await reagendar()
      return { resultado: 'nada_a_enviar', descartados }
    }
    // Antes de tomar o item: se faltar a chave da IA, nenhum item é gasto.
    deps.modelo()
    // Outro ciclo pegou este item: tenta o seguinte.
    const tomado = await envio.tomarItem(proximo.item.id, agora)
    if (!tomado) {
      descartados += 1
      continue
    }

    // O texto salvo pelo usuário vale como estava no instante em que o item foi tomado (salvo
    // entre a leitura e a tomada, entra; depois de tomado, o item não aceita edição). O resto do
    // item segue como lido: as tentativas contam a partir de antes desta.
    const desfecho = await tratarItem(ctx, {
      ...proximo,
      item: { ...proximo.item, textoDoUsuario: tomado.textoDoUsuario },
    })
    switch (desfecho.tipo) {
      case 'enviado':
        return {
          resultado: 'enviado',
          tipo: proximo.item.tipo,
          leadId: proximo.lead.id,
          descartados,
        }
      case 'descartado':
      case 'adiado':
        descartados += 1
        continue
      case 'fora_de_hora':
        await reagendar()
        return { resultado: 'fora_de_hora', descartados }
      case 'conexao_caiu':
        // A conexão gravada ainda está conectada (o aviso de queda não chegou ou a sessão está
        // sendo reaberta). Na primeira vez, só espera um minuto, sem pausar; se o mesmo item já
        // tinha voltado com a conexão fechada pouco antes, a queda não é oscilação: pausa. Item
        // diferente (uma retomada que venceu no meio) ganha no máximo mais uma espera.
        if (!conexaoFechadaHaPouco(proximo.item.erro, agora)) {
          await envio.agendar(agora + REVISAO_NA_CARENCIA_MS, agora)
          return { resultado: 'aguardando_conexao', descartados }
        }
        await envio.pausarPeloAgendador('conexao_caiu', agora, agora + REVISAO_DA_PAUSA_MS)
        return { resultado: 'pausada', motivo: 'conexao_caiu' }
      case 'falha':
        await envio.agendar(agora + NOVA_TENTATIVA_MS, agora)
        return { resultado: 'falha', descartados }
      case 'incerto':
        // O próximo ciclo já foi agendado pelo ritmo normal (`registrarEnvioIncerto`).
        return { resultado: 'envio_incerto', descartados }
      case 'restricao':
        // Na primeira ocorrência: pausa a conta inteira, sem tentar o item seguinte.
        await reagirARestricao(ctx, estado, proximo, desfecho.erro)
        return { resultado: 'pausada', motivo: 'restricao_do_whatsapp' }
    }
  }

  // Muitos descartes seguidos: continua no próximo ciclo, para não estourar o tempo deste.
  await envio.agendar(agora, agora)
  return { resultado: 'muitos_descartes', descartados }
}
