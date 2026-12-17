// Processamento de um aviso gravado (`aviso.recebido`). Cada passo é idempotente: a fila entrega
// "pelo menos uma vez" e o mesmo aviso pode ser processado de novo depois de uma falha.
//
// Roteamento de mensagem:
// - a conta sai da instância da conexão;
// - mensagem de/para o WhatsApp pessoal do usuário é ignorada, e a do número conectado para ele
//   mesmo (sincronização do aparelho) também;
// - recebida de contato que o bot abordou: grava, avança o funil e agenda a resposta do bot;
//   resposta automática de atendimento só é gravada (não conta como resposta do lead);
//   conversa encerrada por silêncio reabre; encerrada por recusa só reabre se o agente vir
//   interesse claro na oferta (avaliado na resposta);
// - de/para quem nenhuma campanha abordou: ignorada, sem gravar nada (decisão de 17/11/2026: com o
//   número pessoal conectado, conversas pessoais e de grupos não entram no PJ Closer). O próprio
//   aviso gravado na entrada perde o corpo ao ser marcado como ignorado (texto, telefone, nome e
//   mídia saem; fica a linha, que barra o aviso repetido). Conversa de
//   não abordado gravada antes disso continua valendo só se o usuário a pôs no fluxo; aí o bot
//   continua calado até ela ser devolvida a ele e, devolvida, responde como em qualquer outra;
// - enviada pelo aparelho (`fromMe`): eco de envio da plataforma é ignorado; o resto foi digitado
//   pelo usuário e pausa o bot naquela conversa por 24 horas. Se o lead escrever depois do prazo,
//   a conversa volta para o bot e ele responde. Conversa que já estava com o usuário sem prazo
//   (passagem, assumida na plataforma, posta no fluxo) continua com ele: só volta pelo botão.
//
// O número conectado pode ser o WhatsApp pessoal do usuário (número único, 17/11/2026): a conexão
// não é mais desfeita por isso.
//
// Vendedores (decisões, seção 16): a conexão que recebeu diz o vendedor, e toda busca de conversa,
// eco e mensagem é só nas conversas dele. O lead de um vendedor que escreve no número de outro
// entra na conversa que já existe, a do vendedor dono, com a marca do número por onde chegou: o
// PJ Closer não responde, e a conversa vai para a pessoa como passagem, que responde pelo número do
// dono (a conversa continua única por conta e telefone). Mensagem entre dois números de vendedores da
// mesma conta é ignorada (nunca abre conversa entre dois bots). Mensagem digitada no aparelho só
// pausa a conversa do vendedor daquele aparelho. O mesmo número conectado em dois vendedores da
// conta é recusado: a conexão nova é desfeita e a tela explica.
import {
  gerarAvisoDePassagem,
  pareceRespostaAutomatica,
  soRespostaAutomatica,
} from '../../../shared/agente'
import { tratarComandoDoGestor } from '../conversa/aprovacao'
import { tratarPedidoDeAssumir } from '../conversa/assumir'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import type { AvisoNormalizado } from '../../../shared/contratos/whatsapp'
import {
  ehConversaPessoal,
  IGNORADO_FORA_DAS_CAMPANHAS,
  IGNORADO_NAO_ABORDADO,
  IGNORADO_PROPRIO_NUMERO,
  IGNORADO_WHATSAPP_PESSOAL,
  repositorioDeAvisos,
  SINAL_DE_LID,
} from '../../../shared/db/repos/avisos/avisos'
import {
  conexaoPelaInstancia,
  numerosDosVendedoresDaConta,
  registrarEstadoPelaInstancia,
  type Conexao,
} from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { repositorioDeSaude } from '../../../shared/db/repos/saude/saude'
import {
  botPodeResponder,
  conteudoParaMensagem,
  encerradaPorRecusa,
  estaNoFunil,
  repositorioDeConversas,
  vendedorDaConversa,
  type Mensagem,
  type NovaMensagemRecebida,
} from '../../../shared/db/repos/conversas/conversas'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { atrasoDaResposta, pausaDoBotAcabou } from '../../../shared/regras'
import { mesmoNumero } from '../../../shared/whatsapp'
import { confirmarEnvioAguardando, confirmarEnvioPelaResposta } from '../campanha/confirmacao'
import { reforcarAvisoDePassagem } from '../passagem/passagem'
import { desfazerNumeroRepetido } from '../../../shared/vendedores/numero-repetido'
import type { ContextoDoMotor } from '../modulo'
import type { DependenciasDosAvisos } from './dependencias'
import type { IdVendedor } from '../../../shared/contratos/vendedor'

type AvisoDeMensagem = Extract<AvisoNormalizado, { tipo: 'mensagem_recebida' | 'mensagem_enviada' }>
type AvisoDeConexao = Extract<AvisoNormalizado, { tipo: 'conexao' }>

/** Motivo gravado no aviso de queda que chegou fora de ordem. */
export const IGNORADO_QUEDA_FORA_DE_ORDEM = 'queda anterior à última reconexão (fora de ordem)'

/** Mensagem de ou para o número de outro vendedor da mesma conta: os números se ignoram. */
export const IGNORADO_NUMERO_DE_VENDEDOR = 'número de outro vendedor da conta'
/** Número conectado que já é de outro vendedor da conta: a conexão nova foi desfeita. */
export const IGNORADO_NUMERO_REPETIDO = 'número já conectado em outro vendedor da conta'

/**
 * Comando do gestor sobre a aprovação inicial (RF29: "ok", "editar", "não", "liberar"), tratado por
 * `tratarComandoDoGestor` (`motor/src/conversa/aprovacao.ts`). Não é conversa de ninguém.
 */
export const COMANDO_DO_GESTOR = 'comando do gestor (aprovação inicial)'

/**
 * "assumo" do gestor ou do responsável (RF70), tratado por `tratarPedidoDeAssumir`
 * (`motor/src/conversa/assumir.ts`): o agente para na conversa. Não é conversa de ninguém.
 */
export const PEDIDO_DE_ASSUMIR = 'pedido de assumir a conversa'

/** O vendedor da conexão. */
function vendedorDaConexao(conexao: Pick<Conexao, 'vendedorId'>): IdVendedor {
  return conexao.vendedorId
}

/** `null`: processado. Texto: ignorado, com o motivo. */
type Desfecho = string | null

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 500)
}

/** O contato veio só com o código opaco do WhatsApp (`@lid`), sem telefone. */
function soComLid(aviso: AvisoNormalizado): boolean {
  return (
    aviso.tipo !== 'conexao' &&
    aviso.contato.telefone === null &&
    aviso.contato.jid.endsWith('@lid')
  )
}

export async function processarAviso(
  avisoId: string,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<void> {
  const repo = repositorioDeAvisos(contexto.ambiente.DB)
  const linha = await repo.obter(avisoId)
  if (!linha || !repo.pendente(linha)) return

  try {
    const aviso = linha.corpo as AvisoNormalizado
    const desfecho =
      aviso.tipo === 'conexao'
        ? await tratarConexao(aviso, contexto, deps)
        : await tratarMensagem(aviso, contexto, deps)
    if (!desfecho) await repo.marcarProcessado(avisoId, contexto.agora)
    else {
      // Conversa pessoal do usuário: o conteúdo do aviso sai junto com a marca de ignorado. Do
      // contato fica só o sinal de que veio sem telefone, para a medição dos avisos com `@lid`.
      const pessoal = ehConversaPessoal(desfecho)
      const motivo = pessoal && soComLid(aviso) ? `${desfecho}${SINAL_DE_LID}` : desfecho
      await repo.marcarIgnorado(avisoId, motivo, contexto.agora, { esvaziarCorpo: pessoal })
    }
  } catch (erro) {
    await repo.registrarFalha(avisoId, texto(erro))
    throw erro
  }
}

async function tratarConexao(
  aviso: AvisoDeConexao,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<Desfecho> {
  const { DB, FILA_AVISOS } = contexto.ambiente
  if (aviso.estado === 'desconectada' && !aviso.motivo) {
    const atual = await conexaoPelaInstancia(DB, aviso.instancia)
    if (!atual || atual.removidaEm !== null) return 'instância desconhecida ou conexão removida'
    const situacao = await deps.provedor(contexto.ambiente).estadoDaConexao(atual.instancia)
    if (situacao.estado === 'conectada' || situacao.estado === 'conectando')
      return 'queda sem motivo não confirmada pelo provedor'
  }
  // O número conectado só chega por aqui (nenhuma consulta do provedor o devolve). Sem número no
  // aviso, fica o que já estava gravado.
  const conexao = await registrarEstadoPelaInstancia(
    DB,
    aviso.instancia,
    {
      estado: aviso.estado,
      motivo: aviso.motivo,
      numero: aviso.numero ?? null,
      horario: aviso.horarioProvedor,
    },
    contexto.agora,
  )
  if (!conexao) return 'instância desconhecida ou conexão removida'
  // Queda que chegou depois da reconexão seguinte (#146): a conexão segue como estava e o monitor
  // de saúde não é acionado (sem pausa nem carência por uma queda que já passou).
  if (conexao.quedaForaDeOrdem) return IGNORADO_QUEDA_FORA_DE_ORDEM
  // Seção 16: o número já conectado em outro vendedor da conta é recusado (conexão desfeita).
  if (
    aviso.estado === 'conectada' &&
    (await desfazerNumeroRepetido(
      contexto.ambiente.DB,
      conexao,
      (instancia) => deps.provedor(contexto.ambiente).removerConexao(instancia),
      contexto.agora,
    ))
  )
    return IGNORADO_NUMERO_REPETIDO
  if (aviso.estado === 'conectando') return null
  // A decisão (pausa, banimento) é do monitor de saúde. Publicar de novo numa repetição é
  // inofensivo: o evento é tratado "pelo menos uma vez".
  const evento: EventoDoMotor = {
    tipo: 'conexao.mudou',
    contaId: conexao.contaId,
    conexaoId: conexao.id,
    estado: aviso.estado,
    motivo: aviso.motivo,
  }
  await FILA_AVISOS.send(evento)
  return null
}

async function tratarMensagem(
  aviso: AvisoDeMensagem,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<Desfecho> {
  const { DB } = contexto.ambiente
  const conexao = await conexaoPelaInstancia(DB, aviso.instancia)
  if (!conexao) return 'instância desconhecida'
  if (conexao.removidaEm !== null) return 'conexão removida'

  // Aprovação inicial (RF29) e "assumo" (RF70): o gestor ou o responsável responde ao aviso pelo
  // WhatsApp dele (mensagem recebida) ou pela conversa "Você" do número do agente (mensagem para o
  // próprio número). Antes dos filtros de número pessoal e de contato não abordado, que ignorariam
  // a resposta.
  const remetente = aviso.contato.telefone
  const podeSerDaEquipe =
    remetente !== null &&
    (aviso.tipo === 'mensagem_recebida' ||
      (conexao.numero !== null && mesmoNumero(remetente, conexao.numero)))
  if (
    podeSerDaEquipe &&
    (await tratarPedidoDeAssumir(
      contexto,
      deps,
      conexao,
      remetente,
      conteudoParaMensagem(aviso.conteudo).texto,
    ))
  )
    return PEDIDO_DE_ASSUMIR
  if (
    podeSerDaEquipe &&
    (await tratarComandoDoGestor(
      contexto,
      deps,
      conexao,
      remetente,
      conteudoParaMensagem(aviso.conteudo).texto,
    ))
  )
    return COMANDO_DO_GESTOR

  // Conversa consigo mesmo: o aparelho manda mensagens internas para o próprio número ao conectar
  // (sincronização). Não é conversa de ninguém: não grava nem cala bot nenhum. Número ainda
  // desconhecido: vale o filtro do `sender` na normalização.
  if (
    conexao.numero &&
    aviso.contato.telefone &&
    mesmoNumero(aviso.contato.telefone, conexao.numero)
  )
    return IGNORADO_PROPRIO_NUMERO

  // Os números dos vendedores da mesma conta se ignoram: nunca abre conversa entre dois bots.
  if (aviso.contato.telefone) {
    const telefone = aviso.contato.telefone
    const dosVendedores = await numerosDosVendedoresDaConta(DB, conexao.contaId)
    if (
      dosVendedores.some(
        (outro) => outro.conexaoId !== conexao.id && mesmoNumero(telefone, outro.numero),
      )
    )
      return IGNORADO_NUMERO_DE_VENDEDOR
  }

  const conta = await repositorioDeContas(DB, conexao.contaId).obter()
  if (!conta) return 'conta inexistente'
  const pessoal = conta.whatsappPessoal
  if (pessoal && aviso.contato.telefone && mesmoNumero(aviso.contato.telefone, pessoal))
    return IGNORADO_WHATSAPP_PESSOAL

  const { tipo, texto: corpo, midia } = conteudoParaMensagem(aviso.conteudo)
  const dados: NovaMensagemRecebida = {
    idProvedor: aviso.idMensagem,
    tipo,
    texto: corpo,
    midia,
    horarioProvedor: aviso.horarioProvedor,
  }
  return aviso.tipo === 'mensagem_recebida'
    ? receberDoContato(aviso, dados, conexao, contexto, deps)
    : registrarSaidaDoAparelho(aviso, dados, conexao, contexto)
}

async function receberDoContato(
  aviso: AvisoDeMensagem,
  dados: NovaMensagemRecebida,
  conexao: Conexao,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<Desfecho> {
  const { DB, FILA_AVISOS } = contexto.ambiente
  const { agora } = contexto
  const vendedorId = vendedorDaConexao(conexao)
  const repo = repositorioDeConversas(DB, conexao.contaId, vendedorId)

  // Quem nenhuma campanha abordou (contato pessoal, grupo, quem achou o número) não entra no
  // PJ Closer: nada é gravado. Fica só a conversa que já está no funil.
  let conversa = await repo.obterPorContato(aviso.contato)
  if (!conversa) {
    // A empresa é de outro vendedor da conta e escreveu neste número (seção 16).
    if (await receberNoNumeroDeOutroVendedor(aviso, dados, conexao, contexto)) return null
    return IGNORADO_NAO_ABORDADO
  }
  if (!estaNoFunil(conversa)) return IGNORADO_NAO_ABORDADO
  // Abordagem de resultado incerto (o provedor não respondeu) ainda em espera, e o lead já
  // escreveu: a resposta dele é a confirmação. Conclui o envio ANTES de processar a resposta, para
  // ela contar como resposta a uma abordagem feita (`respondeuEm`, resposta do bot, sem retomada).
  // Envio que já venceu como falha não é confirmado assim: a mensagem do contato segue o caminho
  // da conversa sem abordagem (fica na caixa de entrada, o bot não responde).
  // Resposta automática de atendimento também confirma, mas a 1ª retomada fica agendada: não foi
  // a pessoa que respondeu.
  if (
    conversa.origem === 'bot' &&
    (await confirmarEnvioPelaResposta(DB, conexao.contaId, conversa.id, agora, {
      respostaAutomatica: dados.texto !== null && pareceRespostaAutomatica(dados.texto),
    }))
  )
    conversa = (await repo.obter(conversa.id)) ?? conversa
  await repo.atualizarContato(conversa, aviso.contato, agora)
  const { mensagem } = await repo.registrarRecebida(conversa.id, dados, agora)

  // Resposta automática de atendimento (boas-vindas, lista de espera, horário, menu) logo depois
  // da nossa mensagem e sem conversa humana antes (`soRespostaAutomatica`): a mensagem fica na
  // caixa de entrada, mas não é a pessoa respondendo. Não conta como resposta do lead (sem
  // `respondeuEm`, o estágio segue `abordado`, a reserva não vira "em conversa"), então as
  // retomadas e o encerramento por silêncio seguem como se ele não tivesse respondido. Para a
  // saúde do número ela vale como entrega (fato `resposta`, logo abaixo). O bot fica quieto
  // (`responder.ts`). Quando uma pessoa escrever, a resposta conta com o horário dela.
  const automatica = soRespostaAutomatica(await repo.historico(conversa.id))

  // Encerrada por silêncio (depois da retomada) e o lead voltou: a conversa reabre e o bot
  // responde com o histórico inteiro.
  const atual =
    conversa.motivoDoEncerramento === 'sem_resposta' && !automatica
      ? ((await repo.reabrirAposSilencio(conversa.id, agora)) ?? conversa)
      : conversa

  if (!automatica)
    await repo.registrarRespostaDoLead(
      atual,
      mensagem.horarioProvedor ?? mensagem.criadoEm,
      conexao.id,
      agora,
    )
  else if (atual.origem === 'bot' && atual.abordadoEm !== null)
    // A automática prova que a abordagem chegou: para a saúde do número ela segue valendo como
    // resposta (mesmo identificador da resposta de verdade, então nada duplica). Sem isso, nichos
    // cheios de saudação automática bateriam na pausa por silêncio (40 abordagens sem resposta) e
    // no critério de número saudável, que contavam a automática como resposta antes deste ajuste.
    await repositorioDeSaude(DB, conexao.contaId, vendedorId).registrarEvento({
      id: `resposta:${atual.id}`,
      tipo: 'resposta',
      conexaoId: conexao.id,
      conversaId: atual.id,
      detalhe: { automatica: true },
      criadoEm: agora,
    })
  const lida = await repo.obter(conversa.id)
  if (!lida) return null
  // O usuário respondeu pelo celular e a pausa de 24 horas já passou: o lead escreveu, a conversa
  // volta para o bot.
  const depois = pausaDoBotAcabou(lida, agora)
    ? ((await repo.retomarAposPausa(lida.id, agora)) ?? lida)
    : lida
  // Conversa posta no fluxo entra com o usuário falando: o bot só responde depois de devolvida
  // (`botPodeResponder` exige as duas coisas).
  // Recusou e escreveu de novo: o agente avalia na resposta se há interesse claro na oferta
  // (`responder.ts`); sem isso, a mensagem só fica na caixa de entrada.
  if (!botPodeResponder(depois) && !encerradaPorRecusa(depois)) {
    // Conversa passada e ainda esperando o usuário: o bot segue calado, mas o usuário recebe o
    // aviso de novo (tema 4, item 2).
    if (depois.precisaDoUsuario)
      await reforcarSemFalhar(conexao, depois.id, mensagem.id, contexto, deps)
    return null
  }

  // Repetição deste passo é inofensiva: a resposta tem identificador fixo por mensagem do lead.
  const evento: EventoDoMotor = {
    tipo: 'conversa.responder',
    contaId: conexao.contaId,
    conversaId: conversa.id,
    mensagemId: mensagem.id,
  }
  await FILA_AVISOS.send(evento, { delaySeconds: atrasoDaResposta(deps.aleatorio) })
  return null
}

/**
 * Reforço do aviso de passagem ao usuário (`reforcarAvisoDePassagem`). Uma falha aqui não refaz o
 * processamento da mensagem, que já está gravada: o reforço é reservado pela chave do e-mail e a
 * nova tentativa não mandaria o WhatsApp de novo. Os lembretes de 2 h e do dia seguinte seguem.
 */
async function reforcarSemFalhar(
  conexao: Conexao,
  conversaId: string,
  mensagemId: string,
  contexto: ContextoDoMotor,
  deps: DependenciasDosAvisos,
): Promise<void> {
  try {
    const resultado = await reforcarAvisoDePassagem(
      {
        d1: contexto.ambiente.DB,
        provedor: deps.provedor(contexto.ambiente),
        criarModelo: () => deps.modelo(contexto.ambiente),
        gerarAviso: gerarAvisoDePassagem,
        siteUrl: contexto.ambiente.SITE_URL,
        agora: contexto.agora,
      },
      { contaId: conexao.contaId, conversaId, mensagemId },
    )
    if (resultado === 'enviado')
      console.info('passagem: aviso reforçado por mensagem nova do lead', {
        evento: 'passagem_reforcada',
        contaId: conexao.contaId,
        conversaId,
      })
  } catch (erro) {
    console.error('passagem: reforço do aviso falhou', {
      evento: 'passagem_reforco_falhou',
      contaId: conexao.contaId,
      conversaId,
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    })
  }
}

/**
 * A empresa de um vendedor escreveu no número de OUTRO vendedor da conta (seção 16, decisão de
 * 07/12/2026): a mensagem entra na conversa que já existe, a do vendedor dono (nunca abre outra: a
 * conversa é única por conta e telefone), com a marca do vendedor por onde chegou. O PJ Closer não
 * responde; a conversa vai para a pessoa como passagem, com a explicação, e a resposta dela sai pelo
 * número do dono (o da conversa). `false`: não é o caso (o contato não é de outro vendedor).
 *
 * Aguenta repetição: a mensagem é única pelo identificador do provedor, a passagem não muda uma
 * conversa que já está com a pessoa e o evento repetido acha a mesma passagem.
 */
async function receberNoNumeroDeOutroVendedor(
  aviso: AvisoDeMensagem,
  dados: NovaMensagemRecebida,
  conexao: Conexao,
  contexto: ContextoDoMotor,
): Promise<boolean> {
  const { DB, FILA_AVISOS } = contexto.ambiente
  const { agora } = contexto
  const pelo = vendedorDaConexao(conexao)
  const conversa = await repositorioDeConversas(DB, conexao.contaId).obterPorContato(aviso.contato)
  if (!conversa || !estaNoFunil(conversa)) return false
  const dono = vendedorDaConversa(conversa)
  if (dono === pelo) return false

  const repo = repositorioDeConversas(DB, conexao.contaId, dono)
  await repo.registrarRecebida(conversa.id, { ...dados, recebidaPeloVendedorId: pelo }, agora)
  await repo.passarAoUsuario(conversa.id, 'numero_de_outro_vendedor', agora)

  const vendedores = repositorioDeVendedores(DB, conexao.contaId)
  const [doDono, doNumero] = await Promise.all([vendedores.obter(dono), vendedores.obter(pelo)])
  const evento: EventoDoMotor = {
    tipo: 'passagem.pedida',
    contaId: conexao.contaId,
    conversaId: conversa.id,
    motivo: 'numero_de_outro_vendedor',
    resumo:
      `A empresa é do vendedor ${doDono?.nome ?? 'dono da conversa'} e escreveu no número do ` +
      `vendedor ${doNumero?.nome ?? 'de outro vendedor'}. O PJ Closer não respondeu. Responda por ` +
      `aqui: a resposta sai pelo número de ${doDono?.nome ?? 'o vendedor dono'}.`,
  }
  await FILA_AVISOS.send(evento)
  return true
}

async function registrarSaidaDoAparelho(
  aviso: AvisoDeMensagem,
  dados: NovaMensagemRecebida,
  conexao: Conexao,
  contexto: ContextoDoMotor,
): Promise<Desfecho> {
  const { agora } = contexto
  const repo = repositorioDeConversas(
    contexto.ambiente.DB,
    conexao.contaId,
    vendedorDaConexao(conexao),
  )

  /**
   * Eco de mensagem que o bot iniciou (abordagem ou retomada): se o envio tinha ficado incerto (o
   * provedor não respondeu), o eco é a confirmação e conclui o registro na fila de envio. Repetir é
   * inofensivo: só a primeira chamada conclui.
   */
  const concluirEnvioIncerto = async (mensagem: Mensagem): Promise<void> => {
    if (mensagem.autor !== 'bot' || !mensagem.iniciadaPeloBot) return
    await confirmarEnvioAguardando(
      contexto.ambiente.DB,
      conexao.contaId,
      mensagem.conversaId,
      mensagem.idProvedor,
      agora,
    )
  }

  const conhecida = await repo.mensagemPeloIdProvedor(aviso.idMensagem)
  if (conhecida) {
    if (conhecida.autor === 'usuario_aparelho') return null
    await concluirEnvioIncerto(conhecida)
    return 'eco de envio da plataforma'
  }

  const existente = await repo.obterPorContato(aviso.contato)
  if (existente) {
    const eco = await repo.casarEcoPendente(existente.id, dados.texto, aviso.idMensagem, agora)
    if (eco) {
      await concluirEnvioIncerto(eco)
      return 'eco de envio da plataforma'
    }
  }

  // Conversa do usuário com quem nenhuma campanha abordou: é dele, não do PJ Closer.
  if (!existente || !estaNoFunil(existente)) return IGNORADO_FORA_DAS_CAMPANHAS
  await repo.atualizarContato(existente, aviso.contato, agora)
  await repo.registrarHumanaDoAparelho(existente.id, dados, agora)
  return null
}
