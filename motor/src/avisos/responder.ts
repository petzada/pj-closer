// Resposta do bot (`conversa.responder`), publicada com atraso curto e aleatório depois de cada
// mensagem do lead. O agente decide; aqui se executa a ação.
//
// Não enviar em dobro:
// - cada mensagem do lead gera no máximo uma resposta, gravada com identificador fixo
//   (`resposta:<id da mensagem do lead>`) ANTES de chamar o provedor. A nova tentativa da fila acha
//   a mesma mensagem: se já saiu, não faz nada; se falhou, reenvia o mesmo texto sem decidir de novo;
// - se o lead mandou várias mensagens seguidas, só o evento da última responde (as anteriores
//   viram histórico da mesma resposta).
// Antes de enviar, depois do "digitando", confere de novo se a conversa não foi assumida, encerrada
// ou bloqueada nesse meio-tempo.
//
// Assinatura: antes de qualquer coisa (decidir, reabrir depois de recusa, reenviar), o bot consulta
// a assinatura da conta (`assinaturaPermiteOBot`). Sem permissão ele não responde, e a mensagem do
// lead fica na caixa de entrada. Vale para a resposta normal e para a resposta depois da devolução.
import type { PerfilParaOAgente } from '../../../shared/contratos/agente'
import type { PerguntaDeQualificacao } from '../../../shared/contratos/agentes'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import type { EventoDoMotor, EventoDoTipo } from '../../../shared/contratos/eventos'
import { MOTIVOS_DA_PASSAGEM, type MotivoDaPassagem } from '../../../shared/contratos/funil'
import {
  destinoDoContato,
  ErroDoProvedor,
  type ReferenciaDeMidia,
} from '../../../shared/contratos/whatsapp'
import {
  automaticaIndicaOutroCanal,
  avaliarRetornoAposRecusa,
  limparPerguntasDeQualificacao,
  limparTemasProibidos,
  decidirResposta,
  leadRecusouExplicitamente,
  leadSeIrritou,
  mensagensNovasDoLead,
  pedidoClaroDeParar,
  perfilParaOAgente,
  soReacaoOuFigurinha,
  soRespostaAutomatica,
  type AcaoDaDecisao,
  type LeadDoAgente,
} from '../../../shared/agente'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import {
  repositorioDeEnsino,
  repositorioDeFatosDoLead,
} from '../../../shared/db/repos/ensino/ensino'
import { repositorioDeConexoes, type Conexao } from '../../../shared/db/repos/conexoes/conexoes'
import {
  botPodeResponder,
  encerradaPorRecusa,
  repositorioDeConversas,
  type Conversa,
  type Mensagem,
  type RepositorioDeConversas,
  vendedorDaConversa,
} from '../../../shared/db/repos/conversas/conversas'
import { repositorioDeLeads } from '../../../shared/db/repos/leads/leads'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import { repositorioDeBloqueios } from '../../../shared/db/repos/protecao/protecao'
import { repositorioDeSaude } from '../../../shared/db/repos/saude/saude'
import { modeloMedido, registrarUso } from '../../../shared/db/repos/uso/uso'
import { segundosDeAudio } from '../../../shared/custo/precos'
import {
  atingiuTetoDeMensagens,
  horarioDoAcompanhamento,
  sortearEntre,
  terminaEmPergunta,
} from '../../../shared/regras'
import { repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import type { ContextoDoMotor } from '../modulo'
import type { DependenciasDosAvisos } from './dependencias'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import type { IdVendedor } from '../../../shared/contratos/vendedor'
import { situacaoDoVendedor } from '../../../shared/vendedores/vigencia'
import { idDaFalaDePassagem } from '../passagem/passagem'
import { jaFoiProposta, segurarParaAprovacao } from '../conversa/aprovacao'
import { origemDaAprovacao } from '../../../shared/agente/aprovacao'
import { repositorioDeAprovacao } from '../../../shared/db/repos/aprovacao/aprovacao'

/** "Digitando" curto: o provedor só responde depois da duração pedida. */
export const DIGITANDO_MINIMO_MS = 1_500
export const DIGITANDO_MAXIMO_MS = 3_500

/** Quantas vezes o agente pode pedir transcrição numa mesma resposta. */
const MAXIMO_DE_TRANSCRICOES = 3

/**
 * Despedida de quando a conversa encerra por pedido claro de parar (regra fixa, sem a IA). `null`:
 * não sai mensagem nenhuma (decisão em vigor: quem pediu para parar não recebe mais nada, e não há
 * texto idêntico repetido entre leads). Para passar a mandar uma despedida fixa, basta pôr o texto
 * aqui; é o único ponto. Decisão pendente do fundador.
 */
export const DESPEDIDA_DO_PEDIDO_DE_PARAR: string | null = null

const PREFIXO_DA_RESPOSTA = 'resposta:'
export const idDaResposta = (mensagemDoLead: string) => `${PREFIXO_DA_RESPOSTA}${mensagemDoLead}`

/**
 * A mensagem do lead ainda pede resposta do bot? Só se ela é a última mensagem do lead e, depois
 * dela, só existem respostas do bot a mensagens ANTERIORES do lead: são respostas decididas antes
 * de ela chegar (o bot espera de 15 a 45 s e então decide; a ordem é a do horário do WhatsApp), que não a
 * levaram em conta. Caso real (18/11): "Boa noite!" e, 36 s depois, "Não estamos precisando no
 * momento"; a resposta ao cumprimento saiu 3 s depois da recusa e a recusa nunca foi tratada.
 *
 * Não pede quando: há mensagem mais nova do lead (o evento dela responde), o usuário escreveu, saiu
 * aviso ou despedida, ou o bot já a respondeu. Só contam mensagens enviadas ou recebidas: a
 * resposta ainda pendente de outro evento não conta (ela se descarta ao ver esta).
 */
export function aindaPedeResposta(mensagens: readonly Mensagem[], mensagemId: string): boolean {
  const efetivas = mensagens.filter((m) => m.estado === 'enviada' || m.estado === 'recebida')
  const i = efetivas.findIndex((m) => m.id === mensagemId)
  if (i < 0 || efetivas[i].autor !== 'lead') return false
  return efetivas
    .slice(i + 1)
    .every(
      (m) =>
        m.autor === 'bot' &&
        m.id.startsWith(PREFIXO_DA_RESPOSTA) &&
        m.id !== idDaResposta(mensagemId),
    )
}

/**
 * O histórico como o bot o via ao decidir: cada resposta do bot (`resposta:<id>`) vai para logo
 * depois da mensagem do lead que ela respondia. Pelo horário do WhatsApp, a resposta a "Boa noite!"
 * fica depois da recusa que chegou enquanto o bot decidia; nessa ordem a recusa pareceria já
 * respondida e o agente não acharia mensagem nova do lead. A ordem real de cada lado fica igual.
 */
export function naOrdemDaDecisao<T extends { id: string; autor: string }>(
  historico: readonly T[],
): T[] {
  const ordem = [...historico]
  for (const resposta of historico) {
    if (resposta.autor !== 'bot' || !resposta.id.startsWith(PREFIXO_DA_RESPOSTA)) continue
    const alvo = resposta.id.slice(PREFIXO_DA_RESPOSTA.length)
    const daResposta = ordem.indexOf(resposta)
    const doAlvo = ordem.findIndex((m) => m.id === alvo)
    if (doAlvo < 0 || doAlvo > daResposta) continue
    const noMeio = ordem.slice(doAlvo + 1, daResposta)
    if (!noMeio.some((m) => m.autor === 'lead')) continue
    ordem.splice(daResposta, 1)
    ordem.splice(doAlvo + 1, 0, resposta)
  }
  return ordem
}

export const idDaDespedida = (mensagemDoLead: string) => `despedida:${mensagemDoLead}`
/**
 * Marca do silêncio de propósito da ação `aguardar` (evento de saúde `resposta_automatica`), por
 * mensagem do lead: a varredura de respostas perdidas (`sem-resposta.ts`) não passa a conversa ao
 * usuário enquanto a última mensagem do lead for a marcada. Mensagem nova do lead não tem marca.
 */
export const idDoAguardo = (mensagemDoLead: string) => `aguardando:${mensagemDoLead}`

/**
 * A assinatura da conta deixa o bot responder agora? É a permissão `botPodeResponder` da
 * assinatura (paga, em nova tentativa ou conta isenta), com os prazos vencidos já aplicados. Não
 * confundir com `botPodeResponder(conversa)`, que diz se a conversa está com o bot.
 */
export async function assinaturaPermiteOBot(
  contexto: ContextoDoMotor,
  contaId: IdConta,
): Promise<boolean> {
  const resumo = await repositorioDeAssinaturas(contexto.ambiente.DB, contaId).resumo(
    contexto.agora,
  )
  return resumo.permissoes.botPodeResponder
}

interface Execucao {
  contaId: IdConta
  /** O vendedor da conversa: o perfil, a conexão, a fila e a saúde são os dele. */
  vendedorId: IdVendedor
  conversaId: string
  contexto: ContextoDoMotor
  deps: DependenciasDosAvisos
  repo: RepositorioDeConversas
}

export async function responderConversa(
  evento: EventoDoTipo<'conversa.responder'>,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<void> {
  const { contaId, conversaId, mensagemId } = evento
  const leitura = repositorioDeConversas(contexto.ambiente.DB, contaId)
  let conversa = await leitura.obter(conversaId)
  if (!conversa) return
  // O vendedor sai da conversa, nunca do evento nem de uma conexão qualquer da conta.
  const vendedorId = vendedorDaConversa(conversa)
  const repo = repositorioDeConversas(contexto.ambiente.DB, contaId, vendedorId)
  const execucao: Execucao = { contaId, vendedorId, conversaId, contexto, deps, repo }
  // Conta com pedido de exclusão (tema 11): os envios estão pausados e a conta sai na próxima
  // rodada do expurgo. Nada mais sai em nome dela: nem resposta, nem passagem, nem aviso.
  const conta = await repositorioDeContas(contexto.ambiente.DB, contaId).obter()
  if ((conta?.exclusaoPedidaEm ?? null) !== null) {
    console.info('resposta do bot não enviada: a conta pediu a exclusão', {
      evento: 'resposta_com_exclusao_pedida',
      contaId,
      conversaId,
    })
    return
  }
  // Sem assinatura que libere o bot, nada sai: nem resposta, nem despedida, nem reabertura.
  if (!(await assinaturaPermiteOBot(contexto, contaId))) {
    console.info('resposta do bot não enviada: a assinatura da conta não libera o bot', {
      evento: 'resposta_sem_assinatura',
      contaId,
      conversaId,
    })
    return
  }
  // Vendedor adicional fora de vigor (vaga vencida, encerrada) ou encerrado: o bot dele se cala; a
  // pessoa ainda lê e responde pela plataforma nos dias de tolerância.
  const situacao = await situacaoDoVendedor(
    contexto.ambiente.DB,
    contaId,
    vendedorId,
    contexto.agora,
  )
  if (!situacao.pode) {
    console.info('resposta do bot não enviada: o vendedor não está em vigor', {
      evento: 'resposta_sem_vendedor_em_vigor',
      contaId,
      vendedorId,
      conversaId,
      motivo: situacao.motivo,
    })
    return
  }
  const mensagens = await repo.mensagensDaConversa(conversaId)

  // Despedida de uma recusa que não saiu na tentativa anterior: a conversa já está encerrada.
  const despedida = mensagens.find((m) => m.id === idDaDespedida(mensagemId))
  if (despedida) {
    if (
      despedida.estado !== 'enviada' &&
      (await repo.reivindicarReenvio(despedida.id, contexto.agora))
    )
      await enviar(execucao, conversa, despedida, { conferir: false })
    return
  }

  // O lead que recusou escreveu de novo: só reabre com interesse claro na oferta.
  if (encerradaPorRecusa(conversa)) {
    const reaberta = await avaliarRetorno(execucao, conversa, mensagemId)
    if (!reaberta) return
    conversa = reaberta
  }

  if (!(await podeFalar(execucao, conversa))) return

  const anterior = mensagens.find((m) => m.id === idDaResposta(mensagemId))
  if (anterior) {
    if (anterior.estado === 'enviada') return
    // Nova tentativa depois de falha: o mesmo texto, sem decidir de novo.
    if (await repo.reivindicarReenvio(anterior.id, contexto.agora))
      await enviar(execucao, conversa, anterior, { conferir: true })
    return
  }
  // A resposta desta mensagem já foi ao gestor (aprovação inicial, RF29): a repetição do evento
  // não decide de novo; o envio, se ele aprovar, é do evento `aprovacao.respondida`.
  if (await jaFoiProposta(contexto.ambiente.DB, contaId, mensagemId)) return

  // Só responde se esta ainda é a última mensagem do lead e nada do nosso lado a atendeu.
  if (!aindaPedeResposta(mensagens, mensagemId)) return
  const ultima = mensagens.find((m) => m.id === mensagemId) as Mensagem

  // Pedido claro de parar ("pare", "me tira da lista") encerra por regra fixa, antes de chamar o
  // modelo: não depende de ele escolher encerrar, e não gasta IA. Só vale a mensagem MAIS RECENTE
  // do lead, inteira (texto, ou a transcrição do áudio se já existir): mensagens anteriores, de
  // antes de um encerramento ou de uma leva em várias bolhas, nunca são reavaliadas aqui.
  // O encerramento por regra fixa vale só nesta conta: SEM bloqueio global, que continua exigindo
  // a decisão do modelo. Sem modelo não há despedida escrita: vale
  // `DESPEDIDA_DO_PEDIDO_DE_PARAR` (hoje, nenhuma mensagem).
  const textoDaUltima = ultima.tipo === 'audio' ? ultima.transcricao : ultima.texto
  if (textoDaUltima && pedidoClaroDeParar(textoDaUltima)) {
    console.info('recusa: pedido claro de parar; conversa encerrada por regra fixa', {
      evento: 'recusa_por_regra_fixa',
      contaId,
      conversaId,
    })
    await encerrarPorRecusa(execucao, conversa, mensagemId, {
      despedida: DESPEDIDA_DO_PEDIDO_DE_PARAR,
      bloquearParaTodos: false,
      // o lead pediu para parar com todas as letras: conta para a pausa de proteção
      explicita: true,
    })
    return
  }

  // Resposta automática de atendimento (boas-vindas, lista de espera, horário, menu, link de
  // agendamento, "logo retornaremos"): não é a pessoa respondendo, então não é recusa nem
  // interesse. Se a leva nova do lead é só isso, o bot não responde, não encerra e não gasta IA;
  // espera alguém da empresa escrever (aí esta mesma rotina roda com o histórico inteiro). A
  // varredura de respostas perdidas (`sem-resposta.ts`) reconhece o silêncio de propósito.
  const historico = naOrdemDaDecisao(await repo.historico(conversaId))
  // A automática manda procurar outro número, canal ou e-mail ("nos chame pelo número X", "este
  // canal não recebe propostas, envie para o e-mail"): o contato vai à pessoa responsável, sem
  // aviso ao lead (decisão do fundador, 30/11/2026; antes o número novo se perdia).
  if (automaticaIndicaOutroCanal(historico)) {
    const textos = historico
      .slice(-3)
      .filter((m) => m.autor === 'lead' && m.texto)
      .map((m) => m.texto as string)
    await passar(
      execucao,
      'outro_canal',
      `A mensagem automática da empresa indica outro canal: "${textos.join(' / ').slice(0, 400)}"`,
    )
    return
  }
  if (soRespostaAutomatica(historico)) {
    console.info('resposta automática do lead: o bot espera a resposta de uma pessoa', {
      evento: 'resposta_automatica_aguardando',
      contaId,
      conversaId,
    })
    return
  }

  // Só reação (👍) ou figurinha: não há o que responder e o modelo não é chamado. A marca do
  // silêncio de propósito evita que a varredura de respostas perdidas passe a conversa ao usuário.
  if (soReacaoOuFigurinha(historico)) {
    await repositorioDeSaude(contexto.ambiente.DB, contaId, execucao.vendedorId).registrarEvento({
      id: idDoAguardo(mensagemId),
      tipo: 'resposta_automatica',
      conversaId,
      detalhe: { mensagemId, motivo: 'só reação ou figurinha' },
      criadoEm: contexto.agora,
    })
    return
  }

  if (atingiuTetoDeMensagens(conversa.mensagensDoBot, conversa.estagio ?? 'abordado')) {
    await passar(
      execucao,
      'teto_de_mensagens',
      'O assistente chegou ao limite de mensagens sem o lead mostrar interesse.',
    )
    return
  }

  // O perfil é lido uma vez só: o texto para o agente e as perguntas de qualificação (RF27).
  const linhaDoPerfil = await repositorioDePerfil(
    contexto.ambiente.DB,
    contaId,
    execucao.vendedorId,
  ).obter()
  const perfil = perfilParaOAgente(linhaDoPerfil)
  if (!perfil) {
    await passar(
      execucao,
      'pergunta_fora_do_perfil',
      'O lead respondeu, mas o perfil de oferta ainda não foi revisado.',
    )
    return
  }

  const acao = await decidir(
    execucao,
    conversa,
    perfil,
    limparPerguntasDeQualificacao(linhaDoPerfil?.perguntasDeQualificacao),
    limparTemasProibidos(linhaDoPerfil?.temasProibidos),
  )

  // A decisão leva alguns segundos: o usuário pode ter assumido nesse meio-tempo, ou o lead pode
  // ter mandado outra mensagem (que tem o seu próprio evento e será decidida com o histórico
  // inteiro). Nos dois casos esta decisão ficou velha e não sai.
  const atual = await repo.obter(conversaId)
  if (!atual || !(await podeFalar(execucao, atual))) return
  if (!aindaPedeResposta(await repo.mensagensDaConversa(conversaId), mensagemId)) {
    console.info('decisão descartada: chegou mensagem nova enquanto o bot decidia', {
      evento: 'decisao_velha',
      contaId,
      conversaId,
    })
    return
  }

  // Fala de passagem de uma tentativa anterior que decidiu outra coisa agora: não sai.
  if (acao.acao !== 'passar') await repo.descartarPendente(idDaFalaDePassagem(mensagemId))

  switch (acao.acao) {
    case 'responder': {
      // Aprovação inicial ligada (RF29): nada sai agora; a resposta vai ao gestor.
      if (
        await segurarParaAprovacao(contexto, {
          contaId,
          vendedorId: execucao.vendedorId,
          conversaId,
          mensagemDoLead: mensagemId,
          tipo: 'resposta',
          texto: acao.texto,
        })
      )
        return
      const { mensagem, nova } = await repo.prepararEnvio(
        conversaId,
        { id: idDaResposta(mensagemId), autor: 'bot', texto: acao.texto },
        contexto.agora,
      )
      if (
        !nova &&
        !(
          mensagem.estado === 'falhou' &&
          (await repo.reivindicarReenvio(mensagem.id, contexto.agora))
        )
      )
        return
      await enviar(execucao, atual, mensagem, { conferir: true })
      await agendarAcompanhamento(execucao, atual, acao.texto)
      return
    }
    case 'passar':
      // "Não soube responder" (tema 5, item 2): a pergunta do lead que fez o vendedor passar a
      // conversa fica na lista da Conta. Falha aqui não segura a passagem.
      // Tema proibido (RF28) não é pergunta para ensinar ao vendedor: fica fora da lista.
      if (acao.motivo === 'pergunta_fora_do_perfil' && !acao.temaProibido)
        await registrarPergunta(execucao, mensagemId)
      // Pode ser mensagem automática (o modelo achou que sim; a trava não confirmou): a marca do
      // aguardo faz a devolução não decidir de novo sobre ela (`responderAposDevolucao`) e a
      // varredura de respostas perdidas não passar a conversa outra vez.
      if (acao.motivo === 'possivel_mensagem_automatica')
        await repositorioDeSaude(
          contexto.ambiente.DB,
          contaId,
          execucao.vendedorId,
        ).registrarEvento({
          id: idDoAguardo(mensagemId),
          tipo: 'resposta_automatica',
          conversaId,
          detalhe: { mensagemId, motivo: 'possível mensagem automática, passada ao usuário' },
          criadoEm: contexto.agora,
        })
      // A fala de passagem escrita pela decisão (tema 4) fica gravada como pendente ANTES do
      // evento: quem a envia é o módulo de passagem (`avisarLead`), no lugar do aviso de reserva,
      // com a reserva e a nova tentativa de lá. O identificador fixo faz a repetição deste evento
      // achar a mesma fala; o lead nunca recebe duas.
      //
      // Aprovação inicial ligada (RF29): a fala escrita pela IA espera o gestor, e a passagem
      // espera junto (passar agora faria o aviso ao lead sair sem ela). Decidida, a conversa passa
      // com a fala aprovada, editada ou, se descartada, com a fala fixa (`enviarRespostaAprovada`).
      // A fala fixa do tema proibido não é da IA e não espera.
      if (
        acao.fala &&
        !acao.temaProibido &&
        (await segurarParaAprovacao(contexto, {
          contaId,
          vendedorId: execucao.vendedorId,
          conversaId,
          mensagemDoLead: mensagemId,
          tipo: 'passagem',
          texto: acao.fala,
          passagem: { motivo: acao.motivo, resumo: acao.resumo },
        }))
      )
        return
      if (acao.fala)
        await repo.prepararEnvio(
          conversaId,
          { id: idDaFalaDePassagem(mensagemId), autor: 'bot', texto: acao.fala },
          contexto.agora,
        )
      await passar(execucao, acao.motivo, acao.resumo)
      return
    case 'encerrar_por_recusa': {
      // O bloqueio global (todas as contas) só nasce da decisão do modelo confirmada pela recusa
      // escrita pelo próprio lead. A decisão do modelo sozinha não basta: ele lê também anotações
      // e mensagens da conta. A mesma confirmação decide se a recusa conta para a pausa de
      // proteção do número ("já temos site" encerra a conversa, mas não é sinal de denúncia).
      const historico = await repo.historico(conversaId)
      const recusouPorEscrito = leadRecusouExplicitamente(historico)
      await encerrarPorRecusa(execucao, atual, mensagemId, {
        despedida: acao.despedida,
        bloquearParaTodos: recusouPorEscrito,
        // Irritação (golpe, xingamento, "me deixa em paz") é o maior risco de denúncia: conta para
        // a pausa, mesmo sem ser recusa no sentido da lista global.
        explicita: recusouPorEscrito || leadSeIrritou(historico),
      })
      return
    }
    case 'aguardar':
      // Mensagem automática ou atendente virtual da empresa (decisão do modelo, conferida pela trava
      // de `decisao.ts`): nada sai, a conversa segue aberta e com o bot, e a marca avisa a varredura
      // de respostas perdidas que o silêncio é de propósito. Se a marca falhar, o erro sobe e a fila
      // tenta de novo (a decisão é refeita).
      await repositorioDeSaude(contexto.ambiente.DB, contaId, execucao.vendedorId).registrarEvento({
        id: idDoAguardo(mensagemId),
        tipo: 'resposta_automatica',
        conversaId,
        detalhe: { mensagemId, motivo: acao.motivo.slice(0, 300) },
        criadoEm: contexto.agora,
      })
      // A mensagem que chegou não era de uma pessoa: a conversa volta a contar como sem resposta,
      // e as retomadas e o encerramento por silêncio seguem (senão ela ficaria presa para sempre).
      await repo.desfazerRespostaAutomatica(conversaId, contexto.agora)
      console.info('atendente virtual ou mensagem automática: o bot espera uma pessoa', {
        evento: 'resposta_automatica_aguardando',
        origem: 'modelo',
        contaId,
        conversaId,
      })
      return
    case 'pedir_transcricao':
      // Áudio que não deu para transcrever depois de várias tentativas.
      await passar(
        execucao,
        'pergunta_fora_do_perfil',
        'O lead mandou um áudio que não foi possível transcrever.',
      )
      return
  }
}

/**
 * Depois de uma resposta do bot: se ela termina numa pergunta, agenda o acompanhamento único (um dia
 * útil depois, na fila de envio, `shared/regras/acompanhamento.ts`); se não, cancela o que estiver
 * pendente. Falha aqui não desfaz a resposta já enviada: fica no registro e a conversa segue.
 */
async function agendarAcompanhamento(
  execucao: Execucao,
  conversa: Conversa,
  texto: string,
): Promise<void> {
  const { contaId, conversaId, contexto } = execucao
  const envio = repositorioDeEnvio(contexto.ambiente.DB, contaId, execucao.vendedorId)
  try {
    if (
      !terminaEmPergunta(texto) ||
      conversa.origem !== 'bot' ||
      !conversa.leadId ||
      !conversa.campanhaId
    ) {
      await envio.cancelarAcompanhamento(conversaId, 'lead_respondeu')
      return
    }
    const conta = await repositorioDeContas(contexto.ambiente.DB, contaId).obter()
    if (!conta) return
    await envio.agendarAcompanhamento({
      campanhaId: conversa.campanhaId,
      leadId: conversa.leadId,
      conversaId,
      naoAntesDe: horarioDoAcompanhamento(
        await repositorioDeVendedores(contexto.ambiente.DB, contaId).janela(execucao.vendedorId),
        contexto.agora,
      ),
      agora: contexto.agora,
    })
  } catch (erro) {
    console.error('acompanhamento: não foi possível agendar', {
      evento: 'acompanhamento_nao_agendado',
      contaId,
      conversaId,
      erro: erro instanceof Error ? erro.message : String(erro),
    })
  }
}

/**
 * Encerra a conversa por recusa: encerramento definitivo nesta conta, reserva solta, recusa na
 * saúde do número e, se houver, a despedida. O bloqueio global é de quem chama: só a decisão do
 * modelo pode pedi-lo; o pedido claro de parar (regra fixa) nunca.
 */
async function encerrarPorRecusa(
  execucao: Execucao,
  conversa: Conversa,
  mensagemId: string,
  {
    despedida,
    bloquearParaTodos,
    explicita,
  }: { despedida: string | null; bloquearParaTodos: boolean; explicita: boolean },
): Promise<void> {
  const { contaId, conversaId, contexto, repo } = execucao
  const conexao = await repositorioDeConexoes(
    contexto.ambiente.DB,
    contaId,
    execucao.vendedorId,
  ).obterAtiva()
  await repo.encerrarPorRecusa(conversaId, conexao?.id ?? null, contexto.agora, {
    bloquearParaTodos,
    explicita,
  })
  if (!despedida) return
  // Aprovação inicial ligada (RF29): a despedida também espera o gestor. Com o número na lista
  // global (a recusa escrita pelo lead acabou de pô-lo lá), a despedida aprovada não sairia
  // (`enviarRespostaAprovada`): nem vai ao gestor.
  if (
    conversa.telefone &&
    (await estaBloqueado(execucao, conversa.telefone)) &&
    (await repositorioDeAprovacao(contexto.ambiente.DB, contaId).situacao(execucao.vendedorId))
      .ligada
  )
    return
  if (
    await segurarParaAprovacao(contexto, {
      contaId,
      vendedorId: execucao.vendedorId,
      conversaId,
      mensagemDoLead: mensagemId,
      tipo: 'despedida',
      texto: despedida,
    })
  )
    return
  const { mensagem, nova } = await repo.prepararEnvio(
    conversaId,
    { id: idDaDespedida(mensagemId), autor: 'bot', texto: despedida },
    contexto.agora,
  )
  if (nova) await enviar(execucao, conversa, mensagem, { conferir: false })
}

/**
 * O que houve com a decisão do gestor: `enviada` (saiu, ou já tinha saído, ou a passagem seguiu),
 * `nao_saiu` (aprovada, mas a conversa mudou antes do envio: o gestor é avisado) ou `nada`
 * (descartada, expirada, pendente ou desconhecida).
 */
export type ResultadoDaRespostaAprovada = 'enviada' | 'nao_saiu' | 'nada'

/**
 * A fala ao lead quando o gestor descarta a fala de passagem escrita pela IA: texto fixo, sem IA,
 * no lugar dela (sem fala nenhuma, o módulo de passagem escreveria outra com a IA).
 */
export const FALA_FIXA_DE_PASSAGEM = 'Vou ver isso com atenção e te respondo por aqui.'

const ehMotivoDaPassagem = (motivo: string): motivo is MotivoDaPassagem =>
  (MOTIVOS_DA_PASSAGEM as readonly string[]).includes(motivo)

async function estaBloqueado(execucao: Execucao, telefone: string): Promise<boolean> {
  return repositorioDeBloqueios(execucao.contexto.ambiente.DB).estaBloqueado(telefone)
}

/**
 * O gestor aprovou (ou editou) a resposta que esperava na aprovação inicial (RF29,
 * `aprovacao.respondida`): ela sai como sairia sem aprovação. A resposta passa pelas mesmas
 * conferências de antes do envio (a conversa ainda com o bot, nada novo do lead ou da pessoa
 * responsável depois da mensagem que ela responde); a despedida sai com a conversa já encerrada.
 * Repetição: o identificador da mensagem é o mesmo do envio sem aprovação, e o que já saiu não sai
 * de novo. Recusada, expirada ou pendente: nada sai.
 */
export async function enviarRespostaAprovada(
  evento: Pick<EventoDoTipo<'aprovacao.respondida'>, 'contaId' | 'aprovacaoId'>,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<ResultadoDaRespostaAprovada> {
  const { contaId } = evento
  const aprovacao = await repositorioDeAprovacao(contexto.ambiente.DB, contaId).obter(
    evento.aprovacaoId,
  )
  if (!aprovacao) return 'nada'
  const origem = origemDaAprovacao(aprovacao.id)
  if (!origem) return 'nada'
  const aprovada = aprovacao.estado === 'aprovada' || aprovacao.estado === 'editada'
  // A fala de passagem descartada ainda passa a conversa (com a fala fixa); o resto descartado
  // não envia nada.
  if (!aprovada && !(origem.tipo === 'passagem' && aprovacao.estado === 'recusada')) return 'nada'
  const naoSaiu = aprovada ? ('nao_saiu' as const) : ('nada' as const)
  const texto = aprovada
    ? (aprovacao.textoFinal ?? aprovacao.textoProposto).trim()
    : FALA_FIXA_DE_PASSAGEM
  if (!texto) return 'nada'
  const leitura = repositorioDeConversas(contexto.ambiente.DB, contaId)
  const conversa = await leitura.obter(aprovacao.conversaId)
  if (!conversa) return naoSaiu
  const vendedorId = vendedorDaConversa(conversa)
  const repo = repositorioDeConversas(contexto.ambiente.DB, contaId, vendedorId)
  const execucao: Execucao = {
    contaId,
    vendedorId,
    conversaId: conversa.id,
    contexto,
    deps,
    repo,
  }
  // As mesmas travas da conta de `responderConversa`: exclusão pedida e assinatura.
  const conta = await repositorioDeContas(contexto.ambiente.DB, contaId).obter()
  if ((conta?.exclusaoPedidaEm ?? null) !== null) return naoSaiu
  if (!(await assinaturaPermiteOBot(contexto, contaId))) return naoSaiu

  if (origem.tipo === 'despedida') {
    // Entre a proposta e a decisão o contato pode ter pedido para não receber mensagens (lista
    // global, inclusive a recusa que encerrou a conversa): a despedida não sai.
    if (conversa.telefone && (await estaBloqueado(execucao, conversa.telefone))) return naoSaiu
    const { mensagem, nova } = await repo.prepararEnvio(
      conversa.id,
      { id: idDaDespedida(origem.mensagemDoLead), autor: 'bot', texto },
      contexto.agora,
    )
    if (
      nova ||
      (mensagem.estado === 'falhou' && (await repo.reivindicarReenvio(mensagem.id, contexto.agora)))
    )
      await enviar(execucao, conversa, mensagem, { conferir: false })
    return 'enviada'
  }

  // A resposta e a fala de passagem só valem com a conversa ainda com o agente e o número fora da
  // lista global.
  if (!(await podeFalar(execucao, conversa))) return naoSaiu

  if (origem.tipo === 'passagem') {
    const pedido = await repositorioDeAprovacao(contexto.ambiente.DB, contaId).pedidoDePassagem(
      aprovacao.id,
    )
    if (!pedido || !ehMotivoDaPassagem(pedido.motivo)) return naoSaiu
    // A fala fica gravada como pendente e a passagem segue: quem a envia ao lead é o módulo de
    // passagem, como sem aprovação. Repetição: o id fixo acha a mesma fala, e a conversa já
    // passada não passa de novo (`passarAoUsuario` só muda a que está com o bot).
    await repo.prepararEnvio(
      conversa.id,
      { id: idDaFalaDePassagem(origem.mensagemDoLead), autor: 'bot', texto },
      contexto.agora,
    )
    await passar(execucao, pedido.motivo, pedido.resumo)
    return aprovada ? 'enviada' : 'nada'
  }

  const { mensagem, nova } = await repo.prepararEnvio(
    conversa.id,
    { id: idDaResposta(origem.mensagemDoLead), autor: 'bot', texto },
    contexto.agora,
  )
  if (
    !nova &&
    !(mensagem.estado === 'falhou' && (await repo.reivindicarReenvio(mensagem.id, contexto.agora)))
  )
    return 'enviada'
  await enviar(execucao, conversa, mensagem, { conferir: true })
  await agendarAcompanhamento(execucao, conversa, texto)
  return 'enviada'
}

/**
 * O usuário devolveu a conversa ao bot (`passagem.devolvida`). Se a última mensagem da conversa é
 * do lead e ficou sem resposta, o bot decide e responde como faria ao recebê-la: histórico inteiro
 * (inclusive o que a pessoa responsável escreveu) e as mesmas conferências antes do envio. Se a
 * última é da pessoa responsável, do bot ou um aviso automático, não envia nada. Aguenta repetição:
 * a resposta tem o identificador fixo da mensagem do lead.
 */
export async function responderAposDevolucao(
  evento: Pick<EventoDoTipo<'passagem.devolvida'>, 'contaId' | 'conversaId'>,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<void> {
  const repo = repositorioDeConversas(contexto.ambiente.DB, evento.contaId)
  const conversa = await repo.obter(evento.conversaId)
  if (!conversa || !botPodeResponder(conversa)) return
  const historico = await repo.historico(conversa.id)
  const ultima = historico[historico.length - 1]
  if (!ultima || ultima.autor !== 'lead') return
  // A última mensagem do lead já teve o silêncio de propósito (mensagem automática ou atendente
  // virtual, incluindo a passagem "parece mensagem automática" que o usuário conferiu e devolveu):
  // o bot espera uma pessoa escrever, em vez de decidir de novo e devolver a conversa na hora.
  if (
    await repositorioDeSaude(
      contexto.ambiente.DB,
      evento.contaId,
      vendedorDaConversa(conversa),
    ).eventoExiste(idDoAguardo(ultima.id))
  )
    return
  await responderConversa(
    {
      tipo: 'conversa.responder',
      contaId: evento.contaId,
      conversaId: conversa.id,
      mensagemId: ultima.id,
    },
    contexto,
    deps,
  )
}

/**
 * Conversa encerrada por recusa e o lead escreveu de novo (`mensagemId`, gravada depois do
 * encerramento e ainda a última da conversa). O agente decide se há interesse claro na oferta; se
 * houver, o repositório tira o número da lista de bloqueio e reabre a conversa. Em qualquer outro
 * caso (ou na dúvida), nada muda: a mensagem fica na caixa de entrada para o usuário decidir.
 * Devolve a conversa reaberta, ou `null`.
 */
async function avaliarRetorno(
  execucao: Execucao,
  conversa: Conversa,
  mensagemId: string,
): Promise<Conversa | null> {
  const { contexto, repo } = execucao
  const mensagem = await repo.obterMensagem(mensagemId)
  // A própria mensagem da recusa (evento repetido) não conta como volta do lead.
  if (
    !mensagem ||
    mensagem.autor !== 'lead' ||
    conversa.encerradaEm === null ||
    mensagem.criadoEm <= conversa.encerradaEm
  )
    return null
  const historico = await repo.historico(conversa.id)
  const ultima = historico[historico.length - 1]
  if (!ultima || ultima.id !== mensagemId) return null

  const perfil = await repositorioDePerfil(
    contexto.ambiente.DB,
    execucao.contaId,
    execucao.vendedorId,
  ).paraOAgente()
  if (!perfil) return null
  const avaliacao = await avaliarRetornoAposRecusa(modeloDaConta(execucao), {
    perfil,
    lead: await leadParaOAgente(execucao, conversa),
    historico,
    agora: contexto.agora,
  })
  if (!avaliacao.reabrir) {
    console.info('recusa: o lead escreveu de novo, sem interesse claro; segue bloqueado', {
      conversaId: conversa.id,
      motivo: avaliacao.motivo,
    })
    return null
  }
  return repo.reabrirAposRecusa(conversa.id, contexto.agora)
}

/** A conversa ainda é do bot, e o número não entrou na lista de bloqueio. */
async function podeFalar(execucao: Execucao, conversa: Conversa): Promise<boolean> {
  if (!botPodeResponder(conversa)) return false
  if (!conversa.telefone) return true
  return !(await repositorioDeBloqueios(execucao.contexto.ambiente.DB).estaBloqueado(
    conversa.telefone,
  ))
}

async function leadParaOAgente(execucao: Execucao, conversa: Conversa): Promise<LeadDoAgente> {
  const lead = conversa.leadId
    ? await repositorioDeLeads(execucao.contexto.ambiente.DB, execucao.contaId).obter(
        conversa.leadId,
      )
    : null
  // Quem escreveu por conta própria (origem externa) procurou o usuário: não há empresa do Google
  // por trás e o bot não sabe nada de site.
  if (conversa.origem === 'externa') {
    return {
      nome: conversa.nomeDoContato ?? lead?.nome ?? 'o contato',
      categoria: lead?.categoria ?? null,
      cidade: lead?.cidade ?? null,
      temSite: false,
      procurouOUsuario: true,
    }
  }
  if (!lead) {
    return {
      nome: conversa.nomeDoContato ?? 'a empresa',
      categoria: null,
      cidade: null,
      temSite: false,
    }
  }
  return {
    nome: lead.nome,
    categoria: lead.categoria,
    cidade: lead.cidade,
    temSite: lead.temSite,
    classificacaoDeSite: lead.classificacaoDeSite,
    nomeNaConversa: lead.nomeNaConversa,
    generoDoNome: lead.generoDoNome,
    nichoDaBusca: lead.nichoDaBusca,
    // Ficha (tema 8, item 4): a decisão pode citar depois que o lead respondeu. A primeira mensagem
    // e a retomada montam o lead em `motor/src/campanha/conta.ts`, sem estes campos.
    nota: lead.nota,
    avaliacoes: lead.avaliacoes > 0 ? lead.avaliacoes : null,
    // Lead da Receita (RF6): o agente ignora a classificação de site e usa ramo, porte, tempo de
    // abertura e o primeiro nome do titular. O lead do Google segue sem esses campos.
    ...(lead.origem === 'receita'
      ? {
          origem: lead.origem,
          abertaEm: lead.abertaEm,
          porte: lead.porte,
          primeiroNomeTitular: lead.primeiroNomeTitular,
        }
      : {}),
    // Lead de planilha (tema 7): o número veio da lista do usuário e não sabemos nada do site.
    ...(lead.origem === 'planilha' ? { origem: lead.origem } : {}),
  }
}

/** Pede a decisão ao agente; transcreve os áudios que ele pedir e decide de novo. */
async function decidir(
  execucao: Execucao,
  conversa: Conversa,
  perfil: PerfilParaOAgente,
  perguntasDeQualificacao: PerguntaDeQualificacao[],
  temasProibidos: string[],
): Promise<AcaoDaDecisao> {
  const { contexto, repo } = execucao
  const modelo = modeloDaConta(execucao)
  const lead = await leadParaOAgente(execucao, conversa)
  const fatos = repositorioDeFatosDoLead(contexto.ambiente.DB, execucao.contaId)
  const fatosDoLead = await fatos.ler(conversa.id)
  // Tom da campanha nas respostas (tema 3, item 2): o estilo dela, ou o da mensagem própria.
  const campanha = conversa.campanhaId
    ? await repositorioDeCampanhas(contexto.ambiente.DB, execucao.contaId).obter(
        conversa.campanhaId,
      )
    : null

  let acao: AcaoDaDecisao = { acao: 'pedir_transcricao', idDaMensagem: '' }
  for (let vez = 0; vez <= MAXIMO_DE_TRANSCRICOES; vez += 1) {
    const historico = naOrdemDaDecisao(await repo.historico(conversa.id))
    const estagio = conversa.estagio ?? 'respondeu'
    const anotacoes = (await repo.lerAnotacoes(conversa.id)) ?? ''
    const decisao = await decidirResposta(modelo, {
      perfil,
      lead,
      historico,
      estagio,
      anotacoes,
      fatosDoLead,
      estilo: campanha?.estilo ?? null,
      mensagemPropria: Boolean(campanha?.abordagemPropria),
      perguntasDeQualificacao,
      temasProibidos,
      agora: contexto.agora,
    })
    acao = decisao.acao
    // A qualificação fica na conversa (`conversas.qualificacao`) e, com todas as respostas dentro
    // do critério, a data em que o lead passou (`qualificado_em`, só a primeira vez): é ela que
    // libera o desfecho (RF27). O repositório não anda para trás com aviso antigo reentregue.
    // Falha ao gravar só vai ao registro: a decisão relê a conversa inteira na próxima mensagem.
    if (decisao.qualificacao && decisao.qualificacao.situacao !== 'sem_perguntas') {
      try {
        await repo.registrarQualificacao(
          conversa.id,
          decisao.qualificacao.respostas,
          decisao.qualificacao.situacao === 'qualificado',
          contexto.agora,
        )
      } catch (erro) {
        console.error('qualificação do lead: não foi possível gravar', {
          evento: 'qualificacao_nao_gravada',
          contaId: execucao.contaId,
          conversaId: conversa.id,
          erro: erro instanceof Error ? erro.message : String(erro),
        })
      }
    }
    // Os fatos do lead (tema 5, item 3) não vão ao lead: gravam mesmo se a resposta ficar velha.
    // Falha ao gravar só vai ao registro: não derruba a resposta ao lead.
    if (decisao.fatosDoLead?.length) {
      try {
        await fatos.gravar(conversa.id, decisao.fatosDoLead)
      } catch (erro) {
        console.error('fatos do lead: não foi possível gravar', {
          evento: 'fatos_do_lead_nao_gravados',
          contaId: execucao.contaId,
          conversaId: conversa.id,
          erro: erro instanceof Error ? erro.message : String(erro),
        })
      }
    }
    if (acao.acao !== 'pedir_transcricao' || vez === MAXIMO_DE_TRANSCRICOES) return acao
    const transcrito = await transcrever(execucao, acao.idDaMensagem)
    if (!transcrito) return acao
  }
  return acao
}

/**
 * Grava a pergunta do lead que fez o vendedor passar a conversa (lista "Não soube responder"): as
 * mensagens do lead depois da última do nosso lado (com a transcrição do áudio). Pergunta repetida
 * não entra de novo (`repositorioDeEnsino.registrar`). Falha só vai ao registro.
 */
async function registrarPergunta(execucao: Execucao, mensagemId: string): Promise<void> {
  const { contexto, repo, contaId, conversaId } = execucao
  try {
    const historico = naOrdemDaDecisao(await repo.historico(conversaId))
    const ate = historico.findIndex((m) => m.id === mensagemId)
    const novas = mensagensNovasDoLead(ate >= 0 ? historico.slice(0, ate + 1) : historico)
    const pergunta = novas
      .map((m) => m.texto?.trim())
      .filter(Boolean)
      .join(' ')
    if (!pergunta) return
    await repositorioDeEnsino(contexto.ambiente.DB, contaId, execucao.vendedorId).registrar(
      { pergunta, conversaId },
      contexto.agora,
    )
  } catch (erro) {
    console.error('não soube responder: não foi possível gravar a pergunta', {
      evento: 'pergunta_sem_resposta_nao_gravada',
      contaId,
      conversaId,
      erro: erro instanceof Error ? erro.message : String(erro),
    })
  }
}

/** Baixa o áudio, transcreve e grava a transcrição. Devolve `false` se não houve fala. */
async function transcrever(execucao: Execucao, mensagemId: string): Promise<boolean> {
  const { contexto, deps, repo } = execucao
  const mensagem = await repo.obterMensagem(mensagemId)
  if (!mensagem?.midia) return false
  const conexao = await conexaoConectada(execucao)
  const audio = await deps
    .provedor(contexto.ambiente)
    .baixarMidia(conexao.instancia, mensagem.midia as unknown as ReferenciaDeMidia)
  const texto = (await deps.transcrever(contexto.ambiente, audio)).trim()
  // Custo real por cliente: segundos de áudio estimados pelo tamanho (falha ao gravar não para).
  await registrarUso(
    contexto.ambiente.DB,
    execucao.contaId,
    { item: 'transcricao', chamadas: 1, quantidade: segundosDeAudio(audio.bytes.byteLength) },
    Date.now(),
  )
  if (!texto) return false
  await repo.salvarTranscricao(mensagemId, texto)
  return true
}

/** O modelo de IA com o uso gravado na conta (custo real por cliente). */
function modeloDaConta(execucao: Execucao): ModeloDeIA {
  const { contexto, deps, contaId } = execucao
  return modeloMedido(deps.modelo(contexto.ambiente), contexto.ambiente.DB, contaId)
}

async function conexaoConectada(execucao: Execucao): Promise<Conexao> {
  const conexao = await repositorioDeConexoes(
    execucao.contexto.ambiente.DB,
    execucao.contaId,
    execucao.vendedorId,
  ).obterAtiva()
  // Sem conexão aberta, a nova tentativa da fila responde quando o número voltar.
  if (!conexao || conexao.estado !== 'conectada') throw new Error('Número desconectado.')
  return conexao
}

/**
 * Passa a conversa ao usuário: publica o evento para o módulo de passagem e só então marca a
 * conversa (se a marcação falhar, a nova tentativa publica de novo; o evento aguenta repetição).
 */
async function passar(execucao: Execucao, motivo: MotivoDaPassagem, resumo: string): Promise<void> {
  const { contaId, conversaId, contexto, repo } = execucao
  await pedirPassagem(contexto, repo, { contaId, conversaId, motivo, resumo })
}

/** O caminho único da passagem: o evento para o módulo de passagem e a marca na conversa. */
export async function pedirPassagem(
  contexto: ContextoDoMotor,
  repo: RepositorioDeConversas,
  pedido: { contaId: IdConta; conversaId: string; motivo: MotivoDaPassagem; resumo: string },
): Promise<void> {
  const evento: EventoDoMotor = { tipo: 'passagem.pedida', ...pedido }
  await contexto.ambiente.FILA_AVISOS.send(evento)
  await repo.passarAoUsuario(pedido.conversaId, pedido.motivo, contexto.agora)
}

/**
 * Envia uma mensagem já gravada como `pendente`: "digitando" por poucos segundos, confere de novo a
 * conversa (quando `conferir`), envia e confirma com o identificador devolvido. Falha do provedor:
 * a mensagem fica `falhou` e o erro sobe para a fila tentar de novo.
 */
async function enviar(
  execucao: Execucao,
  conversa: Conversa,
  mensagem: Mensagem,
  opcoes: { conferir: boolean },
): Promise<void> {
  const { contexto, deps, repo } = execucao
  const conexao = await conexaoConectada(execucao).catch(async (erro: unknown) => {
    await repo.registrarFalhaDoEnvio(
      mensagem.id,
      erro instanceof Error ? erro.message : String(erro),
    )
    throw erro
  })
  const provedor = deps.provedor(contexto.ambiente)
  const para = destinoDoContato({ telefone: conversa.telefone, jid: conversa.jid ?? '' })

  await provedor.enviarPresenca(conexao.instancia, {
    para,
    presenca: 'digitando',
    duracaoMs: sortearEntre(deps.aleatorio, DIGITANDO_MINIMO_MS, DIGITANDO_MAXIMO_MS),
  })

  if (opcoes.conferir) {
    const atual = await repo.obter(conversa.id)
    const doLead = mensagem.id.startsWith(PREFIXO_DA_RESPOSTA)
      ? mensagem.id.slice(PREFIXO_DA_RESPOSTA.length)
      : null
    if (
      !atual ||
      !(await podeFalar(execucao, atual)) ||
      // Durante o "digitando" o lead ou o usuário escreveu: a resposta ficou velha.
      (doLead !== null && !aindaPedeResposta(await repo.mensagensDaConversa(conversa.id), doLead))
    ) {
      await repo.descartarPendente(mensagem.id)
      return
    }
  }

  try {
    const aceito = await provedor.enviarTexto(conexao.instancia, {
      para,
      texto: mensagem.texto ?? '',
    })
    await repo.confirmarEnvio(mensagem.id, aceito.idProvedor, contexto.agora)
  } catch (erro) {
    await repo.registrarFalhaDoEnvio(
      mensagem.id,
      erro instanceof Error ? erro.message : String(erro),
    )
    if (erro instanceof ErroDoProvedor && erro.codigo === 'restricao_de_envio') {
      // Erro 463 respondendo a quem já escreveu. Responder não é iniciar conversa, então isto é
      // sinal mais grave que a restrição da abordagem: vira evento de saúde. Não se repete em
      // sequência nem pausa as campanhas; a resposta fica como falha e a mensagem do lead segue
      // sem resposta na caixa de entrada, à vista do usuário.
      await repositorioDeSaude(
        contexto.ambiente.DB,
        execucao.contaId,
        execucao.vendedorId,
      ).registrarEvento({
        id: `restricao:resposta:${mensagem.id}`,
        tipo: 'restricao',
        conexaoId: conexao.id,
        conversaId: conversa.id,
        detalhe: { origem: 'resposta', mensagemId: mensagem.id, erro: erro.message.slice(0, 300) },
        criadoEm: contexto.agora,
      })
      console.error('resposta do bot recusada pelo WhatsApp com o erro 463', {
        evento: 'resposta_restricao_do_whatsapp',
        contaId: execucao.contaId,
        conversaId: conversa.id,
      })
      return
    }
    // Destino inválido não melhora repetindo.
    if (erro instanceof ErroDoProvedor && !erro.tentarDeNovo) {
      console.error('resposta do bot recusada pelo provedor', {
        conversaId: conversa.id,
        codigo: erro.codigo,
      })
      return
    }
    throw erro
  }
}
