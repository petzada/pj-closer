// Passagem da conversa para o usuário: registra, avisa o lead de que a pessoa responsável foi
// chamada, avisa o usuário e manda os lembretes. Cada aviso ao usuário (o primeiro e os lembretes)
// sai por todos os canais (número único, 17/11/2026): plataforma (a própria passagem), e-mail do
// login, conversa "Você" do número conectado (desligável em `configuracoes`) e o WhatsApp pessoal,
// se cadastrado e diferente do número conectado. Com vendedores adicionais (seção 16), tudo sai
// pelo número do vendedor da conversa, e o aviso ao usuário leva o nome dele.
//
// Tudo aguenta repetição: a fila entrega "pelo menos uma vez". Cada envio é reservado no banco antes
// de sair (`*_em` preenchido só por quem chegou primeiro) e liberado de novo se o provedor falhar,
// para a nova tentativa mandar só o que faltou.
//
// Melhorias do feedback (tema 4):
// - a fala ao lead é a que a decisão escreveu (gravada como pendente pela resposta do bot, com o id
//   `fala-de-passagem:<mensagem do lead>`); sem ela, a IA escreve o aviso de reserva com a conversa
//   inteira. O lead recebe uma fala só por passagem;
// - mensagem nova do lead numa conversa passada e ainda sem resposta do usuário reforça o aviso ao
//   usuário na hora (e-mail e WhatsApp), no máximo um reforço a cada 15 minutos por conversa. O bot
//   continua calado; os lembretes de 2 h e do dia seguinte continuam.
//
// Melhorias do feedback (tema 8): na passagem por interesse ou por pergunta, a IA escreve uma vez o
// resumo do lead (`passagens.resumo_do_lead`), em paralelo com o aviso ao lead e com prazo
// (`TEMPO_MAXIMO_DO_RESUMO_MS`): falha ou demora não seguram o aviso ao usuário, que sai sem ele.
// Todo aviso ao usuário (WhatsApp e e-mail, o primeiro, os lembretes e os reforços) leva a ficha
// da empresa e o resumo, quando houver.
import type { D1Database } from '@cloudflare/workers-types'
import type { GerarAvisoDePassagem, PerfilParaOAgente } from '../../../shared/contratos/agente'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoTipo } from '../../../shared/contratos/eventos'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import type { Instante } from '../../../shared/contratos/tempo'
import {
  destinoDoContato,
  ErroDoProvedor,
  type DestinoDoEnvio,
  type ProvedorWhatsApp,
} from '../../../shared/contratos/whatsapp'
import {
  avisoDePassagemPadrao,
  type PedidoDeAvisoComTom,
} from '../../../shared/agente/aviso-de-passagem'
import {
  MOTIVOS_COM_RESUMO,
  TEMPO_MAXIMO_DO_RESUMO_MS,
  type GerarResumoDaPassagem,
} from '../../../shared/agente/resumo-da-passagem'
import {
  fichaDoLead,
  type ExtraDoEmailDePassagem,
} from '../../../shared/aviso-de-interessado/aviso-de-interessado'
import type { DadosDoEmail } from '../../../shared/contratos/email'
import { mascararDadosSensiveis } from '../../../shared/agente/mascarar'
import { ehOMesmoCelular } from '../../../shared/numero-pessoal'
import { repositorioDeConexoes, type Conexao } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { enfileirarSemFalhar } from '../../../shared/db/repos/emails/emails'
import {
  repositorioDeConversas,
  vendedorDaConversa,
  type Mensagem,
} from '../../../shared/db/repos/conversas/conversas'
import { modeloMedido } from '../../../shared/db/repos/uso/uso'
import {
  avisoNoChatVoceLigado,
  nomeDaEmpresa,
  passagensComLembretePendente,
  repositorioDePassagens,
  type Lembrete,
  type Passagem,
} from '../../../shared/db/repos/passagens/passagens'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import { lembreteDaVez } from './horarios'
import { textoDoAvisoAoUsuario, type TipoDoAvisoAoUsuario } from './textos'
import { vendedorPrincipalDa, type IdVendedor } from '../../../shared/contratos/vendedor'
import { comNomeDoVendedor, nomeDoVendedorNoAviso } from '../../../shared/vendedores/nome'

export interface DependenciasDaPassagem {
  d1: D1Database
  provedor: Pick<ProvedorWhatsApp, 'enviarTexto'>
  /** Cria o modelo de IA. Pode lançar (chave ausente): o aviso ao lead usa o texto de reserva. */
  criarModelo: () => ModeloDeIA
  /** Escreve o aviso ao lead, no tom da campanha da conversa (tema 3, item 2). */
  gerarAviso: (modelo: ModeloDeIA, pedido: PedidoDeAvisoComTom) => ReturnType<GerarAvisoDePassagem>
  /**
   * Resumo do lead na passagem (tema 8). `null` ou erro: o aviso sai sem o resumo. Ausente (o
   * reforço chamado pelo módulo de avisos, que não escreve resumo): sem resumo.
   */
  gerarResumo?: GerarResumoDaPassagem
  /** Prazo da geração do resumo. Padrão: `TEMPO_MAXIMO_DO_RESUMO_MS`. */
  prazoDoResumoMs?: number
  /** Endereço da plataforma (`SITE_URL`), para o usuário saber onde responder. */
  siteUrl: string
  agora: Instante
}

/** Resultado de cada envio, para log e testes. */
export type ResultadoDoEnvio =
  | 'enviado'
  | 'ja_enviado'
  | 'conexao_caida'
  | 'sem_destino'
  | 'sem_perfil'
  | 'passagem_fechada'
  | 'recusado_pelo_provedor'
  /** Passagem que não avisa o lead (a resposta do bot se perdeu): só o usuário é avisado. */
  | 'sem_aviso_ao_lead'

export interface ResultadoDaPassagem {
  passagemId: string | null
  nova: boolean
  lead: ResultadoDoEnvio | null
  usuario: ResultadoDoEnvio | null
}

const PREFIXO_DA_FALA_DE_PASSAGEM = 'fala-de-passagem:'

/**
 * Identificador da fala de passagem escrita pela decisão para a mensagem do lead que a motivou. A
 * resposta do bot (`motor/src/avisos/responder.ts`) grava a fala como pendente com este id antes de
 * pedir a passagem; o aviso ao lead (`avisarLead`) envia esta fala no lugar do aviso de reserva.
 */
export const idDaFalaDePassagem = (mensagemDoLead: string) =>
  `${PREFIXO_DA_FALA_DE_PASSAGEM}${mensagemDoLead}`

/** Intervalo mínimo entre dois avisos ao usuário disparados por mensagem nova do lead. */
export const INTERVALO_DO_REFORCO_MS = 15 * 60_000

/** A fala de passagem ainda não enviada mais recente da conversa, ou `null`. */
async function falaPendente(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
): Promise<Mensagem | null> {
  const mensagens = await repositorioDeConversas(d1, contaId).mensagensDaConversa(conversaId)
  return (
    mensagens
      .filter((m) => m.id.startsWith(PREFIXO_DA_FALA_DE_PASSAGEM) && m.estado !== 'enviada')
      .at(-1) ?? null
  )
}

/** A passagem não vai avisar o lead: a fala pendente da decisão não sai mais. */
async function descartarFala(d1: D1Database, contaId: IdConta, conversaId: string): Promise<void> {
  const fala = await falaPendente(d1, contaId, conversaId)
  if (fala) await repositorioDeConversas(d1, contaId).descartarPendente(fala.id)
}

/** Falha que vale repetir mais tarde: provedor fora do ar, limite de taxa, erro de rede ou banco. */
function vaiRepetir(erro: unknown): boolean {
  return !(erro instanceof ErroDoProvedor) || erro.tentarDeNovo
}

function mensagemDoErro(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/**
 * O vendedor da passagem é o da conversa (decisões, seção 16): os avisos saem pelo número dele e
 * levam o nome dele. Conversa que sumiu: o principal.
 */
async function vendedorDaPassagem(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
): Promise<IdVendedor> {
  const conversa = await repositorioDeConversas(d1, contaId).obter(conversaId)
  return conversa ? vendedorDaConversa(conversa) : vendedorPrincipalDa(contaId)
}

async function conexaoConectada(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
): Promise<Conexao | null> {
  const conexao = await repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva()
  return conexao?.estado === 'conectada' ? conexao : null
}

/** Envia e trata a recusa definitiva do provedor (número inválido, conexão fechada) sem repetir. */
async function enviar(
  deps: DependenciasDaPassagem,
  instancia: string,
  para: DestinoDoEnvio,
  texto: string,
): Promise<{ idProvedor: string | null } | 'recusado_pelo_provedor'> {
  try {
    return await deps.provedor.enviarTexto(instancia, { para, texto })
  } catch (erro) {
    if (vaiRepetir(erro)) throw erro
    console.error('passagem: provedor recusou o envio', { erro: mensagemDoErro(erro) })
    return 'recusado_pelo_provedor'
  }
}

async function textoParaOLead(
  deps: DependenciasDaPassagem,
  contaId: IdConta,
  perfil: PerfilParaOAgente,
  pedido: Omit<PedidoDeAvisoComTom, 'perfil'>,
): Promise<string> {
  try {
    const gerado = await deps.gerarAviso(modeloMedido(deps.criarModelo(), deps.d1, contaId), {
      ...pedido,
      perfil,
    })
    return gerado.texto
  } catch (erro) {
    // A IA fora do ar não pode segurar o aviso: vai o texto de reserva, que já passa nas regras.
    console.error('passagem: aviso ao lead sem IA', { erro: mensagemDoErro(erro) })
    return avisoDePassagemPadrao()
  }
}

/** O estilo da campanha da conversa e se ela tem mensagem própria. Sem campanha: sem tom. */
async function tomDaCampanha(
  d1: D1Database,
  contaId: IdConta,
  campanhaId: string | null,
): Promise<Pick<PedidoDeAvisoComTom, 'estilo' | 'mensagemPropria'>> {
  if (!campanhaId) return {}
  const campanha = await repositorioDeCampanhas(d1, contaId).obter(campanhaId)
  if (!campanha) return {}
  return { estilo: campanha.estilo, mensagemPropria: Boolean(campanha.abordagemPropria) }
}

/** Aviso curto ao lead de que a pessoa responsável foi chamada. No máximo um por passagem. */
async function avisarLead(
  deps: DependenciasDaPassagem,
  contaId: IdConta,
  passagem: Passagem,
): Promise<ResultadoDoEnvio> {
  // A resposta do bot se perdeu: o lead não recebe o aviso automático. Ele viraria a última
  // mensagem da conversa (e a devolução ao bot deixaria de responder a mensagem do lead), e com a
  // IA fora do ar sairia o mesmo texto de reserva para vários leads de uma vez.
  if (passagem.motivo === 'sem_resposta_do_assistente') return 'sem_aviso_ao_lead'
  // Pode ser mensagem automática da empresa: o aviso cairia num robô (que responde com o menu de
  // novo) e falaria de uma dúvida que ninguém fez. Só a pessoa responsável é avisada.
  if (passagem.motivo === 'possivel_mensagem_automatica') return 'sem_aviso_ao_lead'
  // A mensagem automática indicou outro canal: o aviso também cairia no robô.
  if (passagem.motivo === 'outro_canal') return 'sem_aviso_ao_lead'
  // A empresa escreveu no número de outro vendedor: o PJ Closer não responde por nenhum dos dois; a
  // pessoa responde pelo número do vendedor dono (seção 16).
  if (passagem.motivo === 'numero_de_outro_vendedor') return 'sem_aviso_ao_lead'
  if (passagem.leadAvisadoEm !== null) return 'ja_enviado'
  // Quem não avisa o lead também não manda a fala que a decisão escreveu.
  const semAviso = async (resultado: ResultadoDoEnvio): Promise<ResultadoDoEnvio> => {
    await descartarFala(deps.d1, contaId, passagem.conversaId)
    return resultado
  }
  if (passagem.estado !== 'aberta') return semAviso('passagem_fechada')
  const repo = repositorioDePassagens(deps.d1, contaId)

  const vendedorId = await vendedorDaPassagem(deps.d1, contaId, passagem.conversaId)
  const conexao = await conexaoConectada(deps.d1, contaId, vendedorId)
  if (!conexao) return semAviso('conexao_caida')
  const dados = await repo.conversaELead(passagem.conversaId)
  if (!dados) return semAviso('sem_destino')
  const { conversa, lead } = dados
  if (!conversa.telefone && !conversa.jid) return semAviso('sem_destino')
  const para = destinoDoContato({ telefone: conversa.telefone, jid: conversa.jid ?? '' })
  const perfil = await repositorioDePerfil(deps.d1, contaId, vendedorId).paraOAgente()
  if (!perfil) return semAviso('sem_perfil')
  const repoDeConversas = repositorioDeConversas(deps.d1, contaId, vendedorId)

  // A fala que a decisão escreveu (tema 4) sai no lugar do aviso de reserva. Sem ela, a IA escreve
  // o aviso com a conversa inteira.
  const fala = await falaPendente(deps.d1, contaId, passagem.conversaId)
  const texto = fala?.texto?.trim()
    ? fala.texto
    : await textoParaOLead(deps, contaId, perfil, {
        lead: {
          nome: nomeDaEmpresa(conversa, lead),
          categoria: lead?.categoria ?? null,
          cidade: lead?.cidade ?? null,
          temSite: lead?.temSite ?? false,
          ...(lead ? { classificacaoDeSite: lead.classificacaoDeSite } : {}),
          // Nome como se fala, gênero e nicho da busca (tema 9 e tema 2, item 6).
          ...(lead
            ? {
                nomeNaConversa: lead.nomeNaConversa,
                generoDoNome: lead.generoDoNome,
                nichoDaBusca: lead.nichoDaBusca,
              }
            : {}),
          // Lead da Receita (RF6): nome sem "(MEI)" e sem falar de site.
          ...(lead?.origem === 'receita'
            ? {
                origem: lead.origem,
                abertaEm: lead.abertaEm,
                porte: lead.porte,
                primeiroNomeTitular: lead.primeiroNomeTitular,
              }
            : {}),
          // Lead de planilha (tema 7): sem falar de site nem do Google.
          ...(lead?.origem === 'planilha' ? { origem: lead.origem } : {}),
        },
        motivo: passagem.motivo,
        // A conversa inteira (antes, as 20 últimas mensagens): o aviso precisa encaixar nela.
        historico: await repoDeConversas.historico(passagem.conversaId),
        // Tom da campanha também no aviso (tema 3, item 2): o estilo dela, ou o da mensagem própria.
        ...(await tomDaCampanha(deps.d1, contaId, conversa.campanhaId)),
      })

  if (!(await repo.reservarAvisoAoLead(passagem.id, deps.agora))) return 'ja_enviado'
  // O envio passa pelo repositório de conversas: gravado antes e confirmado com o id do provedor,
  // para o eco do WhatsApp não ser lido como mensagem humana. O id fixo faz a nova tentativa achar a
  // mesma mensagem (e o mesmo texto) em vez de criar outra. A fala da decisão já está gravada: o
  // id dela devolve a mesma mensagem.
  const { mensagem } = await repoDeConversas.prepararEnvio(
    passagem.conversaId,
    fala
      ? { id: fala.id, autor: 'bot', texto: fala.texto ?? texto }
      : { id: `aviso-de-passagem:${passagem.id}`, autor: 'sistema', texto, iniciadaPeloBot: false },
    deps.agora,
  )
  const textoGravado = mensagem.texto ?? texto
  let enviado: Awaited<ReturnType<typeof enviar>>
  try {
    enviado = await enviar(deps, conexao.instancia, para, textoGravado)
  } catch (erro) {
    await repoDeConversas.registrarFalhaDoEnvio(mensagem.id, mensagemDoErro(erro))
    await repo.liberarAvisoAoLead(passagem.id, deps.agora)
    throw erro
  }
  if (enviado === 'recusado_pelo_provedor') {
    await repoDeConversas.registrarFalhaDoEnvio(mensagem.id, 'recusado pelo provedor')
    await repo.liberarAvisoAoLead(passagem.id, deps.agora)
    return enviado
  }
  await repoDeConversas.confirmarEnvio(mensagem.id, enviado.idProvedor, deps.agora)
  return 'enviado'
}

/**
 * Aviso ao usuário pelo WhatsApp, do número conectado para cada destino (a conversa "Você" e o
 * pessoal). A reserva (aviso ou lembrete) é de quem chama. Basta um destino receber para contar
 * como enviado: a nova tentativa repetiria o aviso em quem já recebeu. Nenhum recebeu: falha que
 * vale repetir lança (a reserva é liberada por quem chama); recusa definitiva devolve a recusa.
 */
async function enviarAoUsuario(
  deps: DependenciasDaPassagem,
  contaId: IdConta,
  passagem: Passagem,
  tipo: TipoDoAvisoAoUsuario,
  canal: CanalNoWhatsapp,
): Promise<'enviado' | 'recusado_pelo_provedor'> {
  const repo = repositorioDePassagens(deps.d1, contaId)
  const dados = await repo.conversaELead(passagem.conversaId)
  const textoDoAviso = textoDoAvisoAoUsuario({
    tipo,
    empresa: nomeDaEmpresa(dados?.conversa ?? null, dados?.lead ?? null),
    cidade: dados?.lead?.cidade ?? null,
    ultimaMensagem: await repo.ultimaMensagemDoLead(passagem.conversaId),
    motivo: passagem.motivo,
    resumo: passagem.resumo,
    resumoDoLead: passagem.resumoDoLead,
    fatosDoLead: dados?.conversa?.fatosDoLead ?? null,
    ficha: fichaDoLead(dados?.lead),
    conversaId: passagem.conversaId,
    siteUrl: deps.siteUrl,
    esperandoHaMs: deps.agora - passagem.criadoEm,
  })
  const texto = comNomeDoVendedor(
    textoDoAviso,
    await nomeDoVendedorNoAviso(deps.d1, contaId, canal.vendedorId),
  )
  let enviou = false
  let falha: unknown = null
  for (const telefone of canal.telefones) {
    try {
      const resultado = await enviar(deps, canal.conexao.instancia, { telefone }, texto)
      if (resultado !== 'recusado_pelo_provedor') enviou = true
    } catch (erro) {
      falha ??= erro
    }
  }
  if (enviou) return 'enviado'
  if (falha) throw falha
  return 'recusado_pelo_provedor'
}

interface CanalNoWhatsapp {
  /** O vendedor da conversa: o aviso sai pelo número dele ("Você" é o chat dele consigo). */
  vendedorId: IdVendedor
  conexao: Conexao
  /** Destinos do aviso, já no formato de envio. */
  telefones: string[]
}

/**
 * Para onde o aviso vai pelo WhatsApp: a conversa "Você" do número conectado (se ligada e com o
 * número conhecido) e o WhatsApp pessoal (se cadastrado e diferente do conectado).
 */
async function canalNoWhatsapp(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
): Promise<
  ({ pronto: true } & CanalNoWhatsapp) | { pronto: false; motivo: 'conexao_caida' | 'sem_destino' }
> {
  const vendedorId = await vendedorDaPassagem(d1, contaId, conversaId)
  const conexao = await conexaoConectada(d1, contaId, vendedorId)
  if (!conexao) return { pronto: false, motivo: 'conexao_caida' }
  const telefones: string[] = []
  if (conexao.numero && (await avisoNoChatVoceLigado(d1))) {
    telefones.push(paraEnvio(conexao.numero))
  }
  const conta = await repositorioDeContas(d1, contaId).obter()
  const pessoal = conta?.whatsappPessoal?.trim()
  if (pessoal && !ehOMesmoCelular(pessoal, conexao.numero)) telefones.push(paraEnvio(pessoal))
  if (!telefones.length) return { pronto: false, motivo: 'sem_destino' }
  return { pronto: true, vendedorId, conexao, telefones }
}

/**
 * Aviso por e-mail, em todo aviso de passagem (o primeiro, cada lembrete e cada reforço). Uma vez
 * por aviso: a chave é a passagem (mais o lembrete ou o reforço), mesmo com o evento repetido.
 * Nunca lança. Devolve se o e-mail entrou agora na fila (`false`: já estava, ou a fila falhou).
 */
async function avisarPorEmail(
  deps: DependenciasDaPassagem,
  contaId: IdConta,
  passagem: Passagem,
  lembrete?: Lembrete,
  reforco?: string,
): Promise<boolean> {
  let empresa: string | undefined
  let cidade: string | null = null
  let ultimaMensagem: string | null = null
  let ficha: ExtraDoEmailDePassagem['ficha'] = null
  let fatosDoLead: string[] | null = null
  try {
    const repo = repositorioDePassagens(deps.d1, contaId)
    const dados = await repo.conversaELead(passagem.conversaId)
    empresa = nomeDaEmpresa(dados?.conversa ?? null, dados?.lead ?? null)
    cidade = dados?.lead?.cidade ?? null
    ficha = fichaDoLead(dados?.lead)
    fatosDoLead = dados?.conversa?.fatosDoLead ?? null
    ultimaMensagem = await repo.ultimaMensagemDoLead(passagem.conversaId)
  } catch {
    // sem o nome, o e-mail sai com "Uma empresa"
  }
  // Ficha e resumo (tema 8) vão junto dos dados do e-mail; o modelo do e-mail os lê
  // (`ExtraDoEmailDePassagem`).
  const dados: DadosDoEmail & ExtraDoEmailDePassagem = {
    passagemId: passagem.id,
    empresa,
    motivo: passagem.motivo,
    cidade,
    ultimaMensagem: ultimaMensagem ? mascararDadosSensiveis(ultimaMensagem).slice(0, 400) : null,
    resumo: passagem.resumo,
    conversaId: passagem.conversaId,
    passagemEm: passagem.criadoEm,
    ...(lembrete ? { lembrete } : {}),
    ficha,
    resumoDoLead: passagem.resumoDoLead,
    fatosDoLead,
  }
  return enfileirarSemFalhar(
    deps.d1,
    contaId,
    {
      tipo: 'passagem',
      chave: lembrete
        ? `passagem:${passagem.id}:${lembrete}`
        : reforco
          ? `passagem:${passagem.id}:reforco:${reforco}`
          : `passagem:${passagem.id}`,
      dados,
    },
    deps.agora,
  )
}

/** Resolve com `null` se a tarefa passar do prazo (e cancela o sinal dela). */
async function comPrazo<T>(
  ms: number,
  tarefa: (sinal: AbortSignal) => Promise<T>,
): Promise<T | null> {
  const controle = new AbortController()
  let relogio: ReturnType<typeof setTimeout> | undefined
  const prazo = new Promise<null>((resolve) => {
    relogio = setTimeout(() => {
      controle.abort()
      resolve(null)
    }, ms)
  })
  try {
    return await Promise.race([tarefa(controle.signal), prazo])
  } finally {
    clearTimeout(relogio)
  }
}

export type ResultadoDoResumo = 'gravado' | 'ja_tinha' | 'fora_do_motivo' | 'sem_resumo'

/**
 * Resumo do lead (tema 8, item 3), uma vez por passagem: só por interesse ou por pergunta, só na
 * passagem nova e ainda aberta. Nunca lança: falha, recusa ou demora da IA deixam a passagem sem
 * resumo, e o aviso sai sem ele.
 */
export async function prepararResumoDoLead(
  deps: DependenciasDaPassagem,
  contaId: IdConta,
  passagem: Passagem,
): Promise<ResultadoDoResumo> {
  if (passagem.resumoDoLead) return 'ja_tinha'
  if (!MOTIVOS_COM_RESUMO.includes(passagem.motivo)) return 'fora_do_motivo'
  const { gerarResumo } = deps
  if (!gerarResumo) return 'sem_resumo'
  try {
    const repo = repositorioDePassagens(deps.d1, contaId)
    const dados = await repo.conversaELead(passagem.conversaId)
    if (!dados) return 'sem_resumo'
    const { conversa, lead } = dados
    const vendedorId = vendedorDaConversa(conversa)
    const perfil = await repositorioDePerfil(deps.d1, contaId, vendedorId).paraOAgente()
    if (!perfil) return 'sem_resumo'
    const historico = await repositorioDeConversas(deps.d1, contaId, vendedorId).historico(
      passagem.conversaId,
    )
    const modelo = modeloMedido(deps.criarModelo(), deps.d1, contaId)
    const resumo = await comPrazo(deps.prazoDoResumoMs ?? TEMPO_MAXIMO_DO_RESUMO_MS, (sinal) =>
      gerarResumo(modelo, {
        empresa: nomeDaEmpresa(conversa, lead),
        cidade: lead?.cidade ?? null,
        ficha: fichaDoLead(lead),
        fatos: conversa.fatosDoLead ?? null,
        motivo: passagem.motivo,
        perfil,
        historico,
        sinal,
      }),
    )
    if (!resumo?.trim()) return 'sem_resumo'
    return (await repo.gravarResumoDoLead(passagem.id, resumo, deps.agora)) ? 'gravado' : 'ja_tinha'
  } catch (erro) {
    console.error('passagem: resumo do lead sem IA', { erro: mensagemDoErro(erro) })
    return 'sem_resumo'
  }
}

/**
 * Primeiro aviso ao usuário: e-mail sempre, e WhatsApp quando houver destino. Sem destino (ou com
 * o envio recusado), a passagem fica na plataforma (`avisadoEm` vazio) e no e-mail.
 */
async function avisarUsuario(
  deps: DependenciasDaPassagem,
  contaId: IdConta,
  passagem: Passagem,
): Promise<ResultadoDoEnvio> {
  if (passagem.avisadoEm !== null) return 'ja_enviado'
  if (passagem.estado !== 'aberta') return 'passagem_fechada'
  await avisarPorEmail(deps, contaId, passagem)
  const canal = await canalNoWhatsapp(deps.d1, contaId, passagem.conversaId)
  if (!canal.pronto) return canal.motivo

  const repo = repositorioDePassagens(deps.d1, contaId)
  if (!(await repo.reservarAvisoAoUsuario(passagem.id, deps.agora))) return 'ja_enviado'
  let enviado: Awaited<ReturnType<typeof enviarAoUsuario>>
  try {
    enviado = await enviarAoUsuario(deps, contaId, passagem, 'passagem', canal)
  } catch (erro) {
    await repo.liberarAvisoAoUsuario(passagem.id, deps.agora)
    throw erro
  }
  if (enviado === 'recusado_pelo_provedor') {
    await repo.liberarAvisoAoUsuario(passagem.id, deps.agora)
    return enviado
  }
  return 'enviado'
}

/**
 * Evento `passagem.pedida`: registra a passagem e manda os dois avisos (ao lead e ao usuário). Se o
 * provedor falhar de um jeito que vale repetir, lança no fim (a fila entrega de novo) e a nova
 * tentativa manda só o aviso que faltou.
 */
export async function tratarPassagemPedida(
  evento: EventoDoTipo<'passagem.pedida'>,
  deps: DependenciasDaPassagem,
): Promise<ResultadoDaPassagem> {
  const repo = repositorioDePassagens(deps.d1, evento.contaId)
  const registrada = await repo.registrar(
    { conversaId: evento.conversaId, motivo: evento.motivo, resumo: evento.resumo },
    deps.agora,
  )
  if (!registrada) {
    console.error('passagem: conversa não encontrada na conta', { conversaId: evento.conversaId })
    return { passagemId: null, nova: false, lead: null, usuario: null }
  }
  const { nova } = registrada
  // Na nova entrega o usuário pode já ter respondido ou devolvido a conversa: aí não sai aviso.
  const passagem =
    (await repo.sincronizarComAConversa(registrada.passagem.id, deps.agora)) ?? registrada.passagem

  let falha: unknown = null
  const tentar = async (
    envio: () => Promise<ResultadoDoEnvio>,
  ): Promise<ResultadoDoEnvio | null> => {
    try {
      return await envio()
    } catch (erro) {
      falha ??= erro
      return null
    }
  }
  // O resumo (tema 8) é escrito enquanto o lead é avisado; o aviso ao usuário espera só por ele,
  // com prazo. Só a passagem nova e aberta ganha resumo (uma vez, mesmo com o evento repetido).
  const [lead] = await Promise.all([
    tentar(() => avisarLead(deps, evento.contaId, passagem)),
    nova && passagem.estado === 'aberta' && passagem.avisadoEm === null
      ? prepararResumoDoLead(deps, evento.contaId, passagem)
      : null,
  ])
  const comResumo = (await repo.obter(passagem.id)) ?? passagem
  const usuario = await tentar(() => avisarUsuario(deps, evento.contaId, comResumo))
  if (falha) throw falha
  return { passagemId: passagem.id, nova, lead, usuario }
}

/**
 * Mensagens do lead que disparam reforço do aviso: as que chegaram depois da passagem, com ao menos
 * 15 minutos desde o último aviso (o da passagem conta como o primeiro). Conta só pelo histórico,
 * sem coluna nova: o mesmo histórico dá sempre a mesma resposta, e a repetição do evento acha a
 * mesma mensagem.
 */
export function mensagensComReforco(
  mensagensDoLead: readonly { id: string; criadoEm: number }[],
  passagemEm: number,
): Set<string> {
  const comReforco = new Set<string>()
  let ultimoAviso = passagemEm
  for (const mensagem of [...mensagensDoLead].sort((a, b) => a.criadoEm - b.criadoEm)) {
    if (mensagem.criadoEm <= passagemEm) continue
    if (mensagem.criadoEm - ultimoAviso < INTERVALO_DO_REFORCO_MS) continue
    comReforco.add(mensagem.id)
    ultimoAviso = mensagem.criadoEm
  }
  return comReforco
}

export type ResultadoDoReforco =
  | 'enviado'
  | 'ja_enviado'
  | 'sem_passagem_aberta'
  | 'dentro_do_intervalo'
  | 'conexao_caida'
  | 'sem_destino'
  | 'recusado_pelo_provedor'

/**
 * Mensagem nova do lead (`mensagemId`) numa conversa passada e ainda sem resposta do usuário
 * (passagem aberta): reforça o aviso ao usuário na hora, pelos mesmos canais do aviso de interessado
 * (e-mail e WhatsApp), com no máximo um reforço a cada 15 minutos por conversa. O bot continua
 * calado. Aguenta repetição: a chave do e-mail (`passagem:<id>:reforco:<mensagem>`) é a reserva do
 * reforço, e só quem a criou manda o WhatsApp. Falha do provedor que vale repetir lança.
 */
export async function reforcarAvisoDePassagem(
  deps: DependenciasDaPassagem,
  pedido: { contaId: IdConta; conversaId: string; mensagemId: string },
): Promise<ResultadoDoReforco> {
  const { contaId, conversaId, mensagemId } = pedido
  const repo = repositorioDePassagens(deps.d1, contaId)
  const registrada = await repo.daConversa(conversaId)
  if (!registrada) return 'sem_passagem_aberta'
  // O usuário respondeu (mensagem humana) ou devolveu: não há o que reforçar.
  const passagem = await repo.sincronizarComAConversa(registrada.id, deps.agora)
  if (passagem?.estado !== 'aberta') return 'sem_passagem_aberta'
  const historico = await repositorioDeConversas(deps.d1, contaId).historico(conversaId)
  const doLead = historico.filter((m) => m.autor === 'lead')
  if (!mensagensComReforco(doLead, passagem.criadoEm).has(mensagemId)) return 'dentro_do_intervalo'
  if (!(await avisarPorEmail(deps, contaId, passagem, undefined, mensagemId))) return 'ja_enviado'
  const canal = await canalNoWhatsapp(deps.d1, contaId, conversaId)
  if (!canal.pronto) return canal.motivo
  return enviarAoUsuario(deps, contaId, passagem, 'reforco', canal)
}

/** Evento `passagem.devolvida`: o usuário devolveu a conversa ao bot. */
export async function tratarPassagemDevolvida(
  evento: EventoDoTipo<'passagem.devolvida'>,
  deps: Pick<DependenciasDaPassagem, 'd1' | 'agora'>,
): Promise<Passagem | null> {
  return repositorioDePassagens(deps.d1, evento.contaId).devolver(evento.conversaId, deps.agora)
}

export interface LembreteTratado {
  passagemId: string
  lembrete: Lembrete
  resultado: ResultadoDoEnvio | 'falhou'
}

/**
 * Rotina: novo aviso ao usuário para cada passagem ainda aberta (e cuja conversa ainda espera o
 * usuário), 2 horas depois e no dia seguinte, entre 8h e 20h de Brasília, por e-mail e pelo
 * WhatsApp. Depois do lembrete do dia seguinte, mais nenhum. Sem destino no WhatsApp ou com a
 * conexão caída, o lembrete conta como dado (vai só por e-mail e fica na plataforma). Falha do
 * provedor que vale repetir libera o lembrete para a próxima rodada. Uma passagem com problema não
 * impede as outras.
 */
export async function enviarLembretes(deps: DependenciasDaPassagem): Promise<LembreteTratado[]> {
  const tratados: LembreteTratado[] = []
  const abertas = await passagensComLembretePendente(deps.d1)
  for (const passagem of abertas) {
    const lembrete = lembreteDaVez(passagem, deps.agora)
    if (!lembrete) continue
    const repo = repositorioDePassagens(deps.d1, passagem.contaId)
    let resultado: LembreteTratado['resultado']
    try {
      // Mensagem humana na conversa (`precisaDoUsuario` zerado) conta como assumida: sem lembrete.
      const atual = await repo.sincronizarComAConversa(passagem.id, deps.agora)
      if (atual?.estado !== 'aberta') continue
      if (!(await repo.reservarLembrete(passagem.id, lembrete, deps.agora))) continue
      await avisarPorEmail(deps, passagem.contaId, passagem, lembrete)
      const canal = await canalNoWhatsapp(deps.d1, passagem.contaId, passagem.conversaId)
      if (!canal.pronto) {
        resultado = canal.motivo
      } else {
        try {
          resultado = await enviarAoUsuario(deps, passagem.contaId, passagem, lembrete, canal)
        } catch (erro) {
          await repo.liberarLembrete(passagem.id, lembrete, deps.agora)
          throw erro
        }
      }
    } catch (erro) {
      console.error('passagem: lembrete falhou', {
        passagemId: passagem.id,
        lembrete,
        erro: mensagemDoErro(erro),
      })
      resultado = 'falhou'
    }
    tratados.push({ passagemId: passagem.id, lembrete, resultado })
  }
  return tratados
}
