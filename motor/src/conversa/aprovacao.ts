// Aprovação das 20 primeiras conversas de cada agente (RF29), lado do motor.
//
// - `segurarParaAprovacao`: com a aprovação ligada, a resposta do agente (ou a despedida da recusa)
//   entra na fila em vez de sair, e o evento `aprovacao.pendente` avisa o gestor. Quem chama é
//   `motor/src/avisos/responder.ts`.
// - `avisarGestor`: o aviso no WhatsApp do gestor, do número do agente, com o código curto da
//   resposta. A reserva (`reservarAviso`) faz cada aviso sair uma vez só, mesmo com o evento
//   repetido ou a rotina rodando junto.
// - `avisarPendentes` (rotina, a cada minuto): um aviso novo a cada 15 minutos de pendência, entre
//   8h e 20h de Brasília; e o primeiro aviso que se perdeu.
// - `tratarComandoDoGestor`: o gestor responde no WhatsApp ("ok K7Q2", "editar K7Q2: texto",
//   "não K7Q2", "liberar"). A decisão é gravada e o evento `aprovacao.respondida` envia ao lead
//   (`motor/src/conversa/index.ts`).
//
// Para onde vai o aviso: o WhatsApp de cada gestor ativo da conta (`usuarios_da_conta`), o WhatsApp
// pessoal da conta e, quando um desses é o próprio número do agente, a conversa "Você" dele (se o
// fundador não a desligou). Sem nenhum destino, a resposta espera no painel.
import type { D1Database } from '@cloudflare/workers-types'
import {
  chaveDaAprovacao,
  codigoDaAprovacao,
  lerComandoDoGestor,
  origemDaAprovacao,
  problemaDaEdicao,
  textoDaConfirmacaoAoGestor,
  textoDoAvisoDeAprovacao,
  textoDaRespostaQueNaoSaiu,
  type ComandoDoGestor,
  type TipoDaAprovacao,
} from '../../../shared/agente/aprovacao'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import type { IdUsuarioDaConta } from '../../../shared/contratos/usuarios-da-conta'
import type { IdVendedor } from '../../../shared/contratos/vendedor'
import { ErroDoProvedor, type ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import {
  pendentesParaAvisar,
  repositorioDeAprovacao,
  type DecisaoDaAprovacao,
  type PedidoDePassagemEmAprovacao,
  type RespostaEmAprovacao,
} from '../../../shared/db/repos/aprovacao/aprovacao'
import { repositorioDeUsuariosDaConta } from '../../../shared/db/repos/conta/usuarios'
import { repositorioDeConexoes, type Conexao } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import {
  botPodeResponder,
  repositorioDeConversas,
} from '../../../shared/db/repos/conversas/conversas'
import {
  avisoNoChatVoceLigado,
  nomeDaEmpresa,
  repositorioDePassagens,
} from '../../../shared/db/repos/passagens/passagens'
import { ehOMesmoCelular } from '../../../shared/numero-pessoal'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import type { ContextoDoMotor } from '../modulo'
import { dentroDoHorarioDeLembrete } from '../passagem/horarios'

/** O que o motor usa de fora aqui: só o provedor de WhatsApp (os testes simulam). */
export interface DependenciasDaAprovacao {
  provedor(ambiente: ContextoDoMotor['ambiente']): Pick<ProvedorWhatsApp, 'enviarTexto'>
}

/** Pendentes avisadas por rodada da rotina, no máximo. */
export const AVISOS_POR_RODADA = 50

/** Caminho da aba de aprovação no painel. */
export const CAMINHO_DA_APROVACAO = '/agente/aprovacao'

/**
 * Segura a resposta do agente para o gestor, se a aprovação inicial do agente está ligada.
 * `true`: entrou na fila (nada sai agora). Repetição: a chave fixa por mensagem do lead devolve a
 * mesma proposta, e o evento repetido não avisa duas vezes (a reserva do aviso).
 */
export async function segurarParaAprovacao(
  contexto: ContextoDoMotor,
  pedido: {
    contaId: IdConta
    vendedorId: IdVendedor
    conversaId: string
    mensagemDoLead: string
    tipo: TipoDaAprovacao
    texto: string
    /** Só na fala de passagem: o pedido que segue à pessoa responsável depois da decisão. */
    passagem?: PedidoDePassagemEmAprovacao
  },
): Promise<boolean> {
  const repo = repositorioDeAprovacao(contexto.ambiente.DB, pedido.contaId)
  if (!(await repo.situacao(pedido.vendedorId)).ligada) return false
  const chave = chaveDaAprovacao(pedido.tipo, pedido.mensagemDoLead)
  // O pedido antes da proposta: quando o gestor decidir, ele já está lá.
  if (pedido.passagem)
    await repo.guardarPedidoDePassagem(
      pedido.vendedorId,
      pedido.conversaId,
      chave,
      pedido.passagem,
      contexto.agora,
    )
  const proposta = await repo.propor(
    pedido.vendedorId,
    pedido.conversaId,
    pedido.texto,
    contexto.agora,
    chave,
  )
  if (proposta.estado === 'pendente') {
    const evento: EventoDoMotor = {
      tipo: 'aprovacao.pendente',
      contaId: pedido.contaId,
      aprovacaoId: proposta.id,
    }
    await contexto.ambiente.FILA_AVISOS.send(evento)
  }
  console.info('resposta do agente esperando o gestor (aprovação inicial)', {
    evento: 'resposta_em_aprovacao',
    contaId: pedido.contaId,
    conversaId: pedido.conversaId,
    tipo: pedido.tipo,
  })
  return true
}

/** A proposta de uma mensagem do lead já está (ou esteve) na fila? A repetição não decide de novo. */
export async function jaFoiProposta(
  d1: D1Database,
  contaId: IdConta,
  mensagemDoLead: string,
): Promise<boolean> {
  return repositorioDeAprovacao(d1, contaId).algumaExiste([
    chaveDaAprovacao('resposta', mensagemDoLead),
    chaveDaAprovacao('passagem', mensagemDoLead),
  ])
}

interface DestinoDoGestor {
  /** Já no formato de envio. */
  telefone: string
  /** O usuário da conta dono deste WhatsApp, se houver. */
  usuarioId: IdUsuarioDaConta | null
}

/** Para onde vão os avisos de aprovação de uma conexão (ver o cabeçalho). */
async function destinosDoGestor(
  d1: D1Database,
  contaId: IdConta,
  conexao: Conexao,
): Promise<DestinoDoGestor[]> {
  const candidatos: DestinoDoGestor[] = []
  const usuarios = await repositorioDeUsuariosDaConta(d1, contaId).listar()
  for (const u of usuarios) {
    if (u.papel === 'gestor' && u.estado === 'ativo' && u.whatsapp?.trim())
      candidatos.push({ telefone: u.whatsapp.trim(), usuarioId: u.id })
  }
  const pessoal = (await repositorioDeContas(d1, contaId).obter())?.whatsappPessoal?.trim()
  if (pessoal) candidatos.push({ telefone: pessoal, usuarioId: null })

  const destinos: DestinoDoGestor[] = []
  let chatVoce = false
  for (const c of candidatos) {
    if (conexao.numero && ehOMesmoCelular(c.telefone, conexao.numero)) {
      chatVoce = true
      continue
    }
    if (destinos.some((d) => ehOMesmoCelular(d.telefone, c.telefone))) continue
    destinos.push({ telefone: paraEnvio(c.telefone), usuarioId: c.usuarioId })
  }
  // A conversa "Você" do número do agente: quando o gestor usa o próprio número no agente, ou não
  // cadastrou WhatsApp nenhum.
  if (conexao.numero && (chatVoce || !destinos.length) && (await avisoNoChatVoceLigado(d1)))
    destinos.push({ telefone: paraEnvio(conexao.numero), usuarioId: null })
  return destinos
}

async function conexaoConectada(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
): Promise<Conexao | null> {
  const conexao = await repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva()
  return conexao?.estado === 'conectada' ? conexao : null
}

const vaiRepetir = (erro: unknown) => !(erro instanceof ErroDoProvedor) || erro.tentarDeNovo

export type ResultadoDoAviso = 'enviado' | 'ja_avisado' | 'conexao_caida' | 'sem_destino'

/**
 * Avisa o gestor de uma pendente (o primeiro aviso ou um lembrete). Basta um destino receber. Se
 * nenhum recebeu por falha que vale repetir, a reserva é desfeita e o erro sobe (a fila ou a
 * próxima rodada tenta de novo).
 */
export async function avisarGestor(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAprovacao,
  aprovacao: RespostaEmAprovacao,
): Promise<ResultadoDoAviso> {
  const d1 = contexto.ambiente.DB
  const { contaId } = aprovacao
  const conexao = await conexaoConectada(d1, contaId, aprovacao.vendedorId)
  if (!conexao) return 'conexao_caida'
  const destinos = await destinosDoGestor(d1, contaId, conexao)
  if (!destinos.length) return 'sem_destino'

  const repo = repositorioDeAprovacao(d1, contaId)
  if (!(await repo.reservarAviso(aprovacao.id, aprovacao.avisos, contexto.agora)))
    return 'ja_avisado'

  try {
    const passagens = repositorioDePassagens(d1, contaId)
    const dados = await passagens.conversaELead(aprovacao.conversaId)
    const texto = textoDoAvisoDeAprovacao({
      empresa: nomeDaEmpresa(dados?.conversa ?? null, dados?.lead ?? null),
      mensagemDoLead: await passagens.ultimaMensagemDoLead(aprovacao.conversaId),
      proposta: aprovacao.textoProposto,
      codigo: codigoDaAprovacao(aprovacao.id),
      numero: aprovacao.avisos + 1,
      aprovadas: await repo.conversasAprovadas(aprovacao.vendedorId),
      link: `${contexto.ambiente.SITE_URL}${CAMINHO_DA_APROVACAO}`,
      tipo: origemDaAprovacao(aprovacao.id)?.tipo ?? 'resposta',
    })
    const provedor = deps.provedor(contexto.ambiente)
    let enviou = false
    let falha: unknown = null
    for (const destino of destinos) {
      try {
        await provedor.enviarTexto(conexao.instancia, {
          para: { telefone: destino.telefone },
          texto,
        })
        enviou = true
      } catch (erro) {
        if (vaiRepetir(erro)) falha ??= erro
      }
    }
    if (!enviou && falha) throw falha
    return 'enviado'
  } catch (erro) {
    await repo.liberarAviso(aprovacao.id, aprovacao.avisos, aprovacao.ultimoAvisoEm)
    throw erro
  }
}

/** `aprovacao.pendente`: o primeiro aviso. Repetição: só avisa se ainda não houve aviso. */
export async function tratarAprovacaoPendente(
  evento: Extract<EventoDoMotor, { tipo: 'aprovacao.pendente' }>,
  contexto: ContextoDoMotor,
  deps: DependenciasDaAprovacao,
): Promise<void> {
  const aprovacao = await repositorioDeAprovacao(contexto.ambiente.DB, evento.contaId).obter(
    evento.aprovacaoId,
  )
  if (!aprovacao || aprovacao.estado !== 'pendente' || aprovacao.avisos > 0) return
  const resultado = await avisarGestor(contexto, deps, aprovacao)
  if (resultado !== 'enviado' && resultado !== 'ja_avisado')
    console.info('aprovação inicial: aviso ao gestor não saiu', {
      evento: 'aviso_de_aprovacao_sem_envio',
      contaId: evento.contaId,
      motivo: resultado,
    })
}

/**
 * A pendente ainda vale? A resposta só vale com a conversa com o agente; a despedida, com a
 * conversa encerrada por recusa (ela sai depois do encerramento).
 */
async function aindaVale(d1: D1Database, aprovacao: RespostaEmAprovacao): Promise<boolean> {
  const conversa = await repositorioDeConversas(d1, aprovacao.contaId).obter(aprovacao.conversaId)
  if (!conversa) return false
  if (origemDaAprovacao(aprovacao.id)?.tipo === 'despedida') return true
  return botPodeResponder(conversa)
}

/**
 * Rotina: os lembretes de 15 em 15 minutos (só entre 8h e 20h de Brasília, para não acordar o
 * gestor) e o primeiro aviso que se perdeu (a qualquer hora, como o evento). A pendente que deixou
 * de valer (conversa passada, assumida ou encerrada) expira sem aviso. A falha de uma não segura
 * as outras.
 */
export async function avisarPendentes(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAprovacao,
): Promise<void> {
  const d1 = contexto.ambiente.DB
  const noHorario = dentroDoHorarioDeLembrete(contexto.agora)
  const pendentes = await pendentesParaAvisar(d1, contexto.agora, AVISOS_POR_RODADA)
  for (const aprovacao of pendentes) {
    if (aprovacao.avisos > 0 && !noHorario) continue
    try {
      if (!(await aindaVale(d1, aprovacao))) {
        await repositorioDeAprovacao(d1, aprovacao.contaId).expirar(aprovacao.id, contexto.agora)
        continue
      }
      await avisarGestor(contexto, deps, aprovacao)
    } catch (erro) {
      console.error('aprovação inicial: falha no lembrete ao gestor', {
        evento: 'lembrete_de_aprovacao_falhou',
        contaId: aprovacao.contaId,
        erro: erro instanceof Error ? erro.message : String(erro),
      })
    }
  }
}

/**
 * Grava a decisão do gestor e publica `aprovacao.respondida` (quem envia ao lead é o módulo
 * `conversa`). `false`: a proposta não estava mais pendente. Caminho único do WhatsApp e do
 * painel (a rota do painel publica o mesmo evento).
 */
export async function decidirAprovacao(
  contexto: ContextoDoMotor,
  contaId: IdConta,
  aprovacaoId: string,
  decisao: DecisaoDaAprovacao,
  por: IdUsuarioDaConta | null,
): Promise<boolean> {
  const repo = repositorioDeAprovacao(contexto.ambiente.DB, contaId)
  if (!(await repo.decidir(aprovacaoId, decisao, por, contexto.agora))) return false
  const evento: EventoDoMotor = {
    tipo: 'aprovacao.respondida',
    contaId,
    aprovacaoId,
    decisao: decisao.estado,
  }
  await contexto.ambiente.FILA_AVISOS.send(evento)
  return true
}

/**
 * Mensagem que chegou ao número do agente: se vem de um destino dos avisos (o WhatsApp de um
 * gestor, o pessoal da conta ou a conversa "Você") e é um comando, trata e responde ao gestor.
 * `true`: era comando (o processamento da mensagem para aqui). Repetição do aviso: a decisão já
 * gravada não se repete (`decidir` só pega pendente) e a confirmação diz que não há pendente.
 */
export async function tratarComandoDoGestor(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAprovacao,
  conexao: Conexao,
  remetente: string,
  texto: string | null,
): Promise<boolean> {
  if (!texto) return false
  const comando = lerComandoDoGestor(texto)
  if (!comando) return false
  const d1 = contexto.ambiente.DB
  const { contaId } = conexao
  const destinos = await destinosDoGestor(d1, contaId, conexao)
  const doGestor =
    destinos.find((d) => ehOMesmoCelular(d.telefone, remetente)) ??
    (conexao.numero && ehOMesmoCelular(remetente, conexao.numero)
      ? { telefone: paraEnvio(conexao.numero), usuarioId: null }
      : null)
  if (!doGestor) return false

  // Só é comando enquanto há o que decidir: a aprovação do agente ligada ou alguma resposta
  // esperando. Com a aprovação desligada, "ok" ou "liberar" do gestor segue o caminho de sempre
  // (e "liberar" não grava a liberação antes da hora).
  const vendedorId = conexao.vendedorId as IdVendedor
  const repo = repositorioDeAprovacao(d1, contaId)
  const ligada = (await repo.situacao(vendedorId)).ligada
  if (comando.tipo === 'liberar' ? !ligada : !ligada && !(await repo.pendentes(vendedorId)).length)
    return false

  const resposta = await executarComando(contexto, contaId, vendedorId, comando, doGestor.usuarioId)
  try {
    await deps.provedor(contexto.ambiente).enviarTexto(conexao.instancia, {
      para: { telefone: doGestor.telefone },
      texto: resposta,
    })
  } catch (erro) {
    // A decisão já está gravada: a confirmação que não saiu não volta a fila.
    console.error('aprovação inicial: confirmação ao gestor não saiu', {
      contaId,
      erro: erro instanceof Error ? erro.message : String(erro),
    })
  }
  return true
}

/**
 * O lead escreveu depois da mensagem que a proposta responde (a decisão sobre a nova ainda não
 * saiu): o "ok" sem código pode não ser sobre o que está lá.
 */
async function leadEscreveuDepois(
  d1: D1Database,
  contaId: IdConta,
  aprovacao: RespostaEmAprovacao,
): Promise<boolean> {
  const origem = origemDaAprovacao(aprovacao.id)
  if (!origem) return true
  const historico = await repositorioDeConversas(d1, contaId).historico(aprovacao.conversaId)
  const ultimaDoLead = historico.filter((m) => m.autor === 'lead').at(-1)
  return ultimaDoLead !== undefined && ultimaDoLead.id !== origem.mensagemDoLead
}

async function executarComando(
  contexto: ContextoDoMotor,
  contaId: IdConta,
  vendedorId: IdVendedor,
  comando: ComandoDoGestor,
  por: IdUsuarioDaConta | null,
): Promise<string> {
  const d1 = contexto.ambiente.DB
  const repo = repositorioDeAprovacao(d1, contaId)
  if (comando.tipo === 'liberar') {
    await repo.liberar(vendedorId, contexto.agora)
    return textoDaConfirmacaoAoGestor({ tipo: 'liberado' })
  }
  const pendentes = await repo.pendentes(vendedorId)
  if (!pendentes.length) return textoDaConfirmacaoAoGestor({ tipo: 'sem_pendente' })
  let alvo: RespostaEmAprovacao | undefined
  if (comando.codigo) {
    alvo = pendentes.find((p) => codigoDaAprovacao(p.id) === comando.codigo)
    if (!alvo)
      return textoDaConfirmacaoAoGestor({ tipo: 'codigo_desconhecido', codigo: comando.codigo })
  } else if (pendentes.length === 1) {
    // Sem código, só a resposta que o gestor já viu no aviso: a única pendente, já avisada (a
    // que chegou depois do último aviso tem `avisos = 0`; a velha da mesma conversa expirou).
    const unica = pendentes[0]
    if (unica.avisos === 0 || (await leadEscreveuDepois(d1, contaId, unica)))
      return textoDaConfirmacaoAoGestor({
        tipo: 'confirme_o_codigo',
        codigo: codigoDaAprovacao(unica.id),
      })
    alvo = unica
  } else {
    return textoDaConfirmacaoAoGestor({
      tipo: 'varias',
      codigos: pendentes.map((p) => codigoDaAprovacao(p.id)),
    })
  }

  let decisao: DecisaoDaAprovacao
  if (comando.tipo === 'aprovar') decisao = { estado: 'aprovada' }
  else if (comando.tipo === 'descartar') decisao = { estado: 'recusada' }
  else {
    const problema = problemaDaEdicao(comando.texto)
    if (problema) return problema
    decisao = { estado: 'editada', textoFinal: comando.texto.trim() }
  }
  const dados = await repositorioDePassagens(d1, contaId).conversaELead(alvo.conversaId)
  const empresa = nomeDaEmpresa(dados?.conversa ?? null, dados?.lead ?? null)
  if (!(await decidirAprovacao(contexto, contaId, alvo.id, decisao, por)))
    return textoDaConfirmacaoAoGestor({ tipo: 'sem_pendente' })
  const tipo =
    decisao.estado === 'aprovada'
      ? 'aprovada'
      : decisao.estado === 'editada'
        ? 'editada'
        : 'descartada'
  return textoDaConfirmacaoAoGestor({ tipo, empresa })
}

/**
 * A resposta aprovada não saiu (a conversa mudou antes do envio, `enviarRespostaAprovada`): a
 * aprovação deixa de contar e o gestor fica sabendo, pelo mesmo caminho dos avisos. Repetição do
 * evento: só quem marcou "não saiu" avisa. Aviso que falhou fica no log (a resposta já não sai).
 */
export async function avisarQueNaoSaiu(
  contexto: ContextoDoMotor,
  deps: DependenciasDaAprovacao,
  aprovacao: RespostaEmAprovacao,
): Promise<void> {
  const d1 = contexto.ambiente.DB
  const { contaId } = aprovacao
  if (!(await repositorioDeAprovacao(d1, contaId).naoSaiu(aprovacao.id, contexto.agora))) return
  const conexao = await conexaoConectada(d1, contaId, aprovacao.vendedorId)
  if (!conexao) return
  const dados = await repositorioDePassagens(d1, contaId).conversaELead(aprovacao.conversaId)
  const texto = textoDaRespostaQueNaoSaiu(
    nomeDaEmpresa(dados?.conversa ?? null, dados?.lead ?? null),
  )
  const provedor = deps.provedor(contexto.ambiente)
  for (const destino of await destinosDoGestor(d1, contaId, conexao)) {
    try {
      await provedor.enviarTexto(conexao.instancia, { para: { telefone: destino.telefone }, texto })
    } catch (erro) {
      console.error('aprovação inicial: aviso de resposta que não saiu falhou', {
        contaId,
        erro: erro instanceof Error ? erro.message : String(erro),
      })
    }
  }
}
