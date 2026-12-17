// Repositório de conversas e mensagens (T21). Fala com o banco só por `daConta`.
//
// Quem usa:
// - Motor, módulo `avisos` (T21): mensagens recebidas, eco do que a plataforma enviou, mensagem
//   humana digitada no aparelho, respostas do bot e ações do agente.
// - Motor de campanhas (T20): `abrirConversaDoBot` antes da abordagem, `prepararEnvio` antes de
//   chamar o provedor e `confirmarEnvio` / `registrarFalhaDoEnvio` depois (ou `registrarEnvioDoBot`
//   quando o envio já aconteceu). Ver o README desta pasta.
// - Passagem (T22): `prepararEnvio` com autor `sistema` para o aviso ao lead de que a pessoa
//   responsável foi chamada (assim o eco desse envio não é tomado por mensagem humana).
// - Telas (T25/T26): `listar`, `mensagensDaConversa`, `contarPrecisaDeVoce`, `contarPorEstagio`,
//   `marcarLida`, `devolverAoBot`, `marcarFechado`, `marcarPerdido` e `enviarMensagemDoUsuario`
//   (em `envio.ts`).
//
// Conversa de quem o bot não abordou (`origem = 'externa'`): nasce sem estágio e sem automação, e
// fica na tela "Outras conversas". Com `colocarNoFluxo` ela ganha estágio (`respondeu`) e passa a
// valer como as demais na caixa de entrada, no quadro e nos números. A origem continua `externa`
// (é a marca de "contato que chamou você" e o que a tira dos "abordados"); o bot só a atende
// depois de `devolverAoBot`.
//
// Ordem das mensagens: pelo horário do WhatsApp (`horario_provedor`), e pelo horário de gravação
// quando o provedor não informa. Avisos fora de ordem não mexem na "última mensagem" da conversa
// se forem mais antigos que ela.
//
// Telefones: gravados no formato de comparação (`telefoneDeComparacao`), o mesmo do bloqueio e da
// reserva. Contato que só chega como código opaco (`@lid`) fica com `telefone` nulo e é achado
// pelo `jid`.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm'
import type { MensagemDoHistorico } from '../../../contratos/agente'
import type { RespostaDeQualificacao } from '../../../contratos/agentes'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa, type IdVendedor } from '../../../contratos/vendedor'
import type {
  AutorDaMensagem,
  EstagioDoFunil,
  MotivoDaPassagem,
  OrigemDaConversa,
  TipoDeMensagem,
} from '../../../contratos/funil'
import type { ConteudoDaMensagem } from '../../../contratos/whatsapp'
import { PAUSA_APOS_MENSAGEM_HUMANA_MS } from '../../../regras/conversa'
import { daConta, type Linha } from '../../dono'
import { conexoes, conversas, eventosDeSaude, leads, mensagens } from '../../esquema'
import { repositorioDeLeads } from '../leads/leads'
import {
  repositorioDeBloqueios,
  repositorioDeReservas,
  telefoneDeComparacao,
} from '../protecao/protecao'
import { suprimirCnpj } from '../protecao/cnpjs-suprimidos'
import { CONVERSA_OCULTA } from '../ocultos/ocultos'

export type Conversa = Linha<typeof conversas>
export type Mensagem = Linha<typeof mensagens>

/** Tamanho da prévia da última mensagem na caixa de entrada. */
export const TAMANHO_DA_PREVIA = 140

/**
 * Mensagem `pendente` mais antiga que isto é considerada abandonada (o envio caiu no meio): uma
 * nova tentativa pode reivindicá-la e enviar de novo.
 */
export const PENDENTE_ABANDONADA_APOS_MS = 2 * 60_000

/** Janela para casar o eco de um envio com a mensagem pendente de mesmo texto. */
export const JANELA_DO_ECO_MS = 10 * 60_000

/**
 * A mesma janela para a mensagem que o bot iniciou (abordagem ou retomada). Quando o provedor
 * estoura o tempo, a mensagem pode sair bem depois (ele volta e entrega o que ficou parado), e o eco
 * chega com esse atraso. O texto é escrito pela IA para aquele lead: o eco com texto idêntico é o
 * nosso envio, não algo que a pessoa digitou. Sem casar, ele calaria o bot por 24 horas.
 */
export const JANELA_DO_ECO_DE_ENVIO_INICIADO_MS = 24 * 60 * 60_000

/** Marcos do funil das conversas do bot (`contarMarcos`). */
export interface MarcosDoFunil {
  abordados: number
  responderam: number
  interessados: number
  fechados: number
}

/** Tamanho máximo das anotações da pessoa responsável sobre o lead. */
export const TAMANHO_MAXIMO_DAS_ANOTACOES = 4_000

/** Erro de uso das anotações, com mensagem pronta para a tela. */
export class ErroDasAnotacoes extends Error {
  constructor(mensagem: string) {
    super(mensagem)
    this.name = 'ErroDasAnotacoes'
  }
}

/** Contato como chega no aviso ou como a campanha conhece. */
export interface ContatoDaConversa {
  telefone: string | null
  jid: string | null
  nome?: string | null
}

export interface DadosDaAbordagem {
  leadId: string
  campanhaId: string | null
  telefone: string
  nomeDoContato?: string | null
  jid?: string | null
}

export interface NovaMensagemRecebida {
  idProvedor: string
  tipo: TipoDeMensagem
  texto: string | null
  midia: Record<string, unknown> | null
  horarioProvedor: number | null
  /**
   * A empresa de um vendedor escreveu no número de outro vendedor da conta (seção 16): a mensagem
   * entra na conversa do dono e guarda por qual vendedor chegou.
   */
  recebidaPeloVendedorId?: IdVendedor | null
}

export interface EnvioPreparado {
  /** Identificador fixo, para a nova tentativa achar a mesma mensagem e não enviar em dobro. */
  id?: string
  autor: Extract<AutorDaMensagem, 'bot' | 'usuario_plataforma' | 'sistema'>
  texto: string
  /** Abordagem ou retomada: conta no limite diário. */
  iniciadaPeloBot?: boolean
}

export interface FiltroDaCaixa {
  estagio?: EstagioDoFunil
  origem?: OrigemDaConversa
  /** Só as que estão em "precisa de você agora". */
  precisaDoUsuario?: boolean
  /**
   * `true`: só as que participam do funil (as que o bot abordou e as postas no fluxo). `false`: só
   * as de quem o bot não abordou e que ainda não foram postas no fluxo ("Outras conversas").
   */
  noFunil?: boolean
  /** Só as conversas deste vendedor da conta (o filtro da tela, seção 16). Sem ele: todas. */
  vendedorId?: IdVendedor
  /** Paginação: só conversas com última mensagem antes deste horário. */
  antesDe?: number
  /**
   * Paginação sem pular conversa com o mesmo horário: só as que vêm depois desta na ordem da caixa
   * (horário da última mensagem e, no empate, o identificador). Use `cursorDaCaixa` na última
   * conversa da página anterior. Quando vier junto de `antesDe`, valem os dois.
   */
  depoisDe?: CursorDaCaixa
  limite?: number
}

/** Posição de uma conversa na ordem da caixa de entrada. */
export interface CursorDaCaixa {
  horario: number
  id: string
}

/** Cursor para pedir a página seguinte a esta conversa. `null`: ela não está na caixa. */
export function cursorDaCaixa(
  conversa: Pick<Conversa, 'id' | 'ultimaMensagemEm'>,
): CursorDaCaixa | null {
  return conversa.ultimaMensagemEm === null
    ? null
    : { horario: conversa.ultimaMensagemEm, id: conversa.id }
}

/**
 * Conversa de quem o bot não abordou que o usuário pôs no fluxo ("Colocar no fluxo"): tem estágio,
 * aparece na caixa de entrada e no quadro e conta em interessados e fechados, nunca em abordados.
 */
export function postaNoFluxo(conversa: Pick<Conversa, 'origem' | 'estagio'>): boolean {
  return conversa.origem === 'externa' && conversa.estagio !== null
}

/** A conversa participa do funil: o bot abordou, ou o usuário a pôs no fluxo. */
export function estaNoFunil(conversa: Pick<Conversa, 'origem' | 'estagio'>): boolean {
  return conversa.origem === 'bot' || conversa.estagio !== null
}

/** O mesmo que `estaNoFunil`, como condição de consulta. */
const NO_FUNIL = or(eq(conversas.origem, 'bot'), isNotNull(conversas.estagio)) as SQL
const FORA_DO_FUNIL = and(eq(conversas.origem, 'externa'), isNull(conversas.estagio)) as SQL
/**
 * Fora as conversas de empresa excluída (oculta na conta) em que nada chegou depois da exclusão
 * (`CONVERSA_OCULTA`): somem da caixa, do quadro e das contagens do funil. Se o lead voltar a
 * escrever, a conversa aparece de novo, sem automação (tema 1, item 2).
 */
const SEM_OCULTAS = sql`not ${CONVERSA_OCULTA}`

/** Texto e tipo de uma mensagem a partir do conteúdo normalizado do aviso. */
export function conteudoParaMensagem(conteudo: ConteudoDaMensagem): {
  tipo: TipoDeMensagem
  texto: string | null
  midia: Record<string, unknown> | null
} {
  switch (conteudo.tipo) {
    case 'texto':
      return { tipo: 'texto', texto: conteudo.texto, midia: null }
    case 'audio':
      return {
        tipo: 'audio',
        texto: null,
        midia: { ...conteudo.midia, segundos: conteudo.segundos },
      }
    case 'imagem':
      return { tipo: 'imagem', texto: conteudo.legenda, midia: { ...conteudo.midia } }
    case 'outro':
      return { tipo: 'outro', texto: `[${conteudo.descricao}]`, midia: null }
  }
}

export function previaDaMensagem(tipo: TipoDeMensagem, texto: string | null): string {
  const limpo = (texto ?? '').replace(/\s+/g, ' ').trim()
  const rotulo = tipo === 'audio' ? '[áudio]' : tipo === 'imagem' ? '[imagem]' : ''
  const previa = [rotulo, limpo].filter(Boolean).join(' ') || '[mensagem]'
  return previa.length > TAMANHO_DA_PREVIA ? `${previa.slice(0, TAMANHO_DA_PREVIA - 1)}…` : previa
}

/** Ordem cronológica das mensagens: horário do WhatsApp, ou de gravação. */
const horarioDaMensagem = sql`coalesce(${mensagens.horarioProvedor}, ${mensagens.criadoEm})`

function horarioDe(mensagem: Pick<Mensagem, 'horarioProvedor' | 'criadoEm'>): number {
  return mensagem.horarioProvedor ?? mensagem.criadoEm
}

/** Horário truncado ao segundo, a precisão com que o WhatsApp informa as mensagens. */
function noSegundo(instante: number): number {
  return Math.floor(instante / 1000) * 1000
}

function cronologica(a: Mensagem, b: Mensagem): number {
  return horarioDe(a) - horarioDe(b) || a.criadoEm - b.criadoEm || a.id.localeCompare(b.id)
}

/** Valor SQL para o `set` de uma alteração (o tipo do escopo só conhece valores simples). */
function expressao<T>(valor: SQL): T {
  return valor as unknown as T
}

/**
 * O bot pode responder nesta conversa agora? Em conversa que ele abordou, sim enquanto ela for
 * dele. Em conversa de quem ele não abordou, só depois de posta no fluxo E devolvida ao bot
 * (`falando = 'bot'`): ela entra no fluxo com o usuário falando.
 */
export function botPodeResponder(
  conversa: Pick<
    Conversa,
    'origem' | 'falando' | 'precisaDoUsuario' | 'encerradaEm' | 'abordadoEm' | 'estagio'
  >,
): boolean {
  const atendida = conversa.origem === 'bot' ? conversa.abordadoEm !== null : postaNoFluxo(conversa)
  return (
    atendida &&
    conversa.falando === 'bot' &&
    !conversa.precisaDoUsuario &&
    conversa.encerradaEm === null &&
    conversa.estagio !== 'fechado' &&
    conversa.estagio !== 'perdido'
  )
}

/**
 * Conversa do funil encerrada por recusa: se o lead escrever de novo, o agente avalia se há
 * interesse claro na oferta antes de qualquer resposta (`reabrirAposRecusa`). Vale também para a
 * conversa posta no fluxo (o parâmetro aceita a conversa sem `estagio`, como antes).
 */
export function encerradaPorRecusa(
  conversa: Pick<Conversa, 'origem' | 'encerradaEm' | 'motivoDoEncerramento' | 'abordadoEm'> &
    Partial<Pick<Conversa, 'estagio'>>,
): boolean {
  const atendida =
    conversa.origem === 'bot'
      ? conversa.abordadoEm !== null
      : conversa.estagio !== null && conversa.estagio !== undefined
  return atendida && conversa.encerradaEm !== null && conversa.motivoDoEncerramento === 'recusa'
}

/**
 * O vendedor da conversa (decisões, seção 16): é dele a conexão que fala com o contato, o perfil
 * que o agente usa, a fila das retomadas e a saúde do número.
 */
export function vendedorDaConversa(conversa: Pick<Conversa, 'vendedorId'>): IdVendedor {
  return conversa.vendedorId
}

/**
 * Repositório das conversas da conta. Com `vendedorId` (o motor, que sabe por qual conexão a
 * mensagem chegou ou sai), a busca de conversa pelo contato e de mensagem pelo identificador do
 * provedor só enxerga as conversas DAQUELE vendedor, e a conversa nova nasce dele: o lead de um
 * vendedor que escreve no número de outro é, nesse número, um contato não abordado. Sem ele (as
 * telas), vale a conta inteira e a conversa nova nasce do principal.
 */
export function repositorioDeConversas(d1: D1Database, contaId: IdConta, vendedorId?: IdVendedor) {
  const vendedorDasConversas = vendedorId ?? vendedorPrincipalDa(contaId)
  /** Só as conversas do vendedor do repositório (sem vendedor no repositório: todas). */
  const doVendedor: SQL | undefined = vendedorId ? eq(conversas.vendedorId, vendedorId) : undefined
  /** Só as conversas de um vendedor da conta, para os filtros das telas. */
  const doVendedorPedido = (pedido: IdVendedor): SQL => eq(conversas.vendedorId, pedido)
  const escopo = daConta(d1, contaId)
  const reservas = repositorioDeReservas(d1)

  const obter = (id: string) => escopo.primeiro(conversas, eq(conversas.id, id))
  const obterMensagem = (id: string) => escopo.primeiro(mensagens, eq(mensagens.id, id))
  /** CNPJ do lead da conversa (só na Receita ou no lead do Google enriquecido por ela). */
  async function cnpjDoLead(leadId: string | null): Promise<string | null> {
    if (!leadId) return null
    const [lead] = await escopo.selecionarCampos({ cnpj: leads.cnpj }, leads, eq(leads.id, leadId))
    return lead?.cnpj || null
  }

  /** Observação da planilha importada do lead (tema 7, item 4), sem espaços nas pontas, ou `null`. */
  async function observacaoDaPlanilha(leadId: string): Promise<string | null> {
    const [lead] = await escopo.selecionarCampos(
      { observacao: leads.observacaoDaPlanilha },
      leads,
      eq(leads.id, leadId),
    )
    return lead?.observacao?.trim().slice(0, TAMANHO_MAXIMO_DAS_ANOTACOES) || null
  }

  async function obterPorTelefone(telefone: string): Promise<Conversa | null> {
    return escopo.primeiro(conversas, eq(conversas.telefone, telefoneDeComparacao(telefone)))
  }

  /**
   * Conversa reaberta: a reserva volta a segurar o lead enquanto ela estiver ativa. Se outra conta
   * reservou o número nesse meio-tempo, a reserva dela fica (o lead escreveu para esta conta, e a
   * conversa segue mesmo assim).
   */
  async function segurarReserva(conversa: Conversa, agora: number): Promise<void> {
    if (!conversa.telefone) return
    if (await reservas.reservar(conversa.telefone, contaId, agora)) {
      await reservas.marcarEmConversa(conversa.telefone, contaId)
    }
  }

  /** Atualiza a última mensagem só se esta for mais nova que a gravada (avisos fora de ordem). */
  async function atualizarUltima(
    conversaId: string,
    horario: number,
    previa: string,
    agora: number,
  ): Promise<void> {
    await escopo.atualizar(
      conversas,
      { ultimaMensagemEm: horario, ultimaMensagemPrevia: previa, atualizadoEm: agora },
      and(
        eq(conversas.id, conversaId),
        or(isNull(conversas.ultimaMensagemEm), lte(conversas.ultimaMensagemEm, horario)),
      ) as SQL,
    )
  }

  async function inserirMensagem(
    valores: Omit<Mensagem, 'contaId' | 'erro' | 'transcricao' | 'recebidaPeloVendedorId'> &
      Partial<Pick<Mensagem, 'erro' | 'transcricao' | 'recebidaPeloVendedorId'>>,
  ): Promise<{ mensagem: Mensagem; nova: boolean }> {
    // A chave estrangeira não olha a conta: confere que a conversa é desta conta.
    if (!(await obter(valores.conversaId))) throw new Error('Conversa não encontrada nesta conta.')
    const [criada] = await escopo.inserir(mensagens, valores).onConflictDoNothing().returning()
    if (criada) return { mensagem: criada, nova: true }
    const existente =
      (await obterMensagem(valores.id)) ??
      (valores.idProvedor
        ? await escopo.primeiro(mensagens, eq(mensagens.idProvedor, valores.idProvedor))
        : null)
    if (!existente) throw new Error('Mensagem não gravada e não encontrada.')
    return { mensagem: existente, nova: false }
  }

  /**
   * Registra a mensagem ANTES de chamar o provedor (estado `pendente`). Com `id` fixo, uma nova
   * tentativa acha a mesma mensagem (`nova: false`) em vez de criar outra.
   */
  async function prepararEnvio(
    conversaId: string,
    envio: EnvioPreparado,
    agora: number,
  ): Promise<{ mensagem: Mensagem; nova: boolean }> {
    const texto = envio.texto.trim()
    if (!texto) throw new Error('Texto vazio.')
    return inserirMensagem({
      id: envio.id ?? crypto.randomUUID(),
      conversaId,
      autor: envio.autor,
      tipo: 'texto',
      estado: 'pendente',
      texto,
      midia: null,
      idProvedor: null,
      iniciadaPeloBot: envio.iniciadaPeloBot ?? false,
      horarioProvedor: null,
      criadoEm: agora,
    })
  }

  /**
   * O provedor aceitou o envio. Grava o identificador (é ele que reconhece o eco), conta a
   * mensagem do bot e, se for abordagem, passa a conversa a `abordado`. Idempotente.
   */
  async function confirmarEnvio(
    mensagemId: string,
    idProvedor: string | null,
    agora: number,
  ): Promise<Mensagem | null> {
    const atual = await obterMensagem(mensagemId)
    if (!atual) return null
    if (atual.estado === 'enviada') return atual

    if (idProvedor) {
      // O eco pode ter chegado antes e sido tomado por mensagem humana: desfaz o engano.
      const engano = await escopo.primeiro(
        mensagens,
        and(eq(mensagens.idProvedor, idProvedor), ne(mensagens.id, mensagemId)) as SQL,
      )
      if (engano?.autor === 'usuario_aparelho') {
        await escopo.apagar(mensagens, eq(mensagens.id, engano.id))
        const outrasHumanas = await escopo.contar(
          mensagens,
          and(
            eq(mensagens.conversaId, atual.conversaId),
            inArray(mensagens.autor, ['usuario_aparelho', 'usuario_plataforma']),
          ) as SQL,
        )
        const conversa = await obter(atual.conversaId)
        if (
          conversa &&
          outrasHumanas === 0 &&
          !conversa.precisaDoUsuario &&
          estaNoFunil(conversa)
        ) {
          await escopo.atualizar(
            conversas,
            { falando: 'bot', atualizadoEm: agora },
            eq(conversas.id, conversa.id),
          )
        }
      } else if (engano) {
        // Mesmo identificador já confirmado em outra mensagem: não duplica.
        idProvedor = null
      }
    }

    // O WhatsApp informa o horário das mensagens em segundos inteiros: a nossa vai na mesma precisão,
    // senão o lead que responde no mesmo segundo (resposta automática) fica antes do envio. No
    // empate, decide quem foi gravado primeiro (`cronologica`).
    const enviadaEm = noSegundo(agora)
    const alteradas = (await escopo
      .atualizar(
        mensagens,
        { estado: 'enviada', idProvedor, horarioProvedor: enviadaEm, erro: null },
        and(eq(mensagens.id, mensagemId), ne(mensagens.estado, 'enviada')) as SQL,
      )
      .returning()) as Mensagem[]
    const confirmada = alteradas[0]
    if (!confirmada) return obterMensagem(mensagemId)

    const conversa = await obter(confirmada.conversaId)
    if (conversa) {
      const abordagem = confirmada.iniciadaPeloBot && confirmada.autor === 'bot'
      await escopo.atualizar(
        conversas,
        {
          ...(confirmada.autor === 'bot'
            ? { mensagensDoBot: expressao<number>(sql`${conversas.mensagensDoBot} + 1`) }
            : {}),
          ...(abordagem && conversa.estagio === 'na_fila' ? { estagio: 'abordado' as const } : {}),
          ...(abordagem && conversa.abordadoEm === null ? { abordadoEm: agora } : {}),
          atualizadoEm: agora,
        },
        eq(conversas.id, conversa.id),
      )
      await atualizarUltima(
        conversa.id,
        enviadaEm,
        previaDaMensagem('texto', confirmada.texto),
        agora,
      )
      if (abordagem && conversa.leadId) {
        await repositorioDeLeads(d1, contaId).marcarAbordado(
          conversa.leadId,
          agora,
          vendedorDaConversa(conversa),
        )
      }
    }
    return confirmada
  }

  /**
   * Mensagens da conversa em ordem cronológica (tela da conversa). Com o limite, as mais recentes;
   * o histórico do agente usa `historico`, que nunca corta.
   */
  async function mensagensDaConversa(conversaId: string, limite = 500): Promise<Mensagem[]> {
    const linhas = await escopo
      .selecionar(mensagens, eq(mensagens.conversaId, conversaId))
      .orderBy(desc(horarioDaMensagem), desc(mensagens.criadoEm))
      .limit(limite)
    return [...linhas].sort(cronologica)
  }

  /**
   * Tira das listas a conversa com o próprio número conectado (mensagens internas que o aparelho
   * manda para si mesmo ao conectar; o motor já não as grava, isto protege as gravadas antes). O
   * número vai nos dois formatos: como a conexão gravou e como a conversa grava.
   */
  async function semOProprioNumero(): Promise<SQL | undefined> {
    const linhas = await escopo.selecionarCampos(
      { numero: conexoes.numero },
      conexoes,
      and(isNull(conexoes.removidaEm), isNotNull(conexoes.numero)) as SQL,
    )
    const numeros = [
      ...new Set(
        linhas.flatMap(({ numero }) => (numero ? [numero, telefoneDeComparacao(numero)] : [])),
      ),
    ]
    if (!numeros.length) return undefined
    return or(isNull(conversas.telefone), notInArray(conversas.telefone, numeros)) as SQL
  }

  /** Caixa de entrada: conversas com a última mensagem, da mais recente para a mais antiga. */
  async function listar(filtro: FiltroDaCaixa = {}): Promise<Conversa[]> {
    const condicoes: SQL[] = []
    const proprio = await semOProprioNumero()
    if (proprio) condicoes.push(proprio)
    if (filtro.estagio) condicoes.push(eq(conversas.estagio, filtro.estagio))
    if (filtro.origem) condicoes.push(eq(conversas.origem, filtro.origem))
    if (filtro.noFunil !== undefined) condicoes.push(filtro.noFunil ? NO_FUNIL : FORA_DO_FUNIL)
    if (filtro.vendedorId) condicoes.push(doVendedorPedido(filtro.vendedorId))
    if (filtro.precisaDoUsuario !== undefined)
      condicoes.push(eq(conversas.precisaDoUsuario, filtro.precisaDoUsuario))
    if (filtro.antesDe !== undefined) condicoes.push(lt(conversas.ultimaMensagemEm, filtro.antesDe))
    if (filtro.depoisDe) {
      // A mesma ordem do `orderBy`: horário decrescente e, no empate, identificador crescente.
      const { horario, id } = filtro.depoisDe
      condicoes.push(
        or(
          lt(conversas.ultimaMensagemEm, horario),
          and(eq(conversas.ultimaMensagemEm, horario), gt(conversas.id, id)),
        ) as SQL,
      )
    }
    // Conversa aberta para a abordagem que ainda não saiu não aparece na caixa.
    condicoes.push(isNotNull(conversas.ultimaMensagemEm))
    condicoes.push(SEM_OCULTAS)
    return await escopo
      .selecionar(conversas, and(...condicoes))
      .orderBy(desc(conversas.ultimaMensagemEm), asc(conversas.id))
      .limit(Math.min(filtro.limite ?? 50, 200))
  }

  return {
    obter,
    obterMensagem,

    /**
     * Conversa do link curto dos avisos (`/c/<código>`): o código são os primeiros caracteres do id,
     * sem hífen. Só procura na conta; código curto demais ou fora do formato não acha nada.
     */
    async porCodigoCurto(codigo: string): Promise<string | null> {
      const limpo = codigo.trim().toLowerCase()
      if (!/^[0-9a-f]{8,32}$/.test(limpo)) return null
      const [linha] = await escopo
        .selecionarCampos(
          { id: conversas.id },
          conversas,
          sql`lower(replace(${conversas.id}, '-', '')) like ${`${limpo}%`}`,
        )
        .limit(1)
      return linha?.id ?? null
    },

    /** Conversa do contato: pelo telefone e, sem telefone (ou sem achar), pelo `jid`. */
    async obterPorContato(contato: ContatoDaConversa): Promise<Conversa | null> {
      if (contato.telefone) {
        const pelo = await obterPorTelefone(contato.telefone)
        // Conversa do contato com OUTRO vendedor da conta: neste número ele não foi abordado.
        if (pelo) return !vendedorId || vendedorDaConversa(pelo) === vendedorId ? pelo : null
      }
      if (contato.jid) {
        const [pelojid] = await escopo
          .selecionar(conversas, and(eq(conversas.jid, contato.jid), doVendedor))
          .orderBy(desc(conversas.criadoEm))
          .limit(1)
        if (pelojid) return pelojid
      }
      return null
    },

    obterPorLead(leadId: string): Promise<Conversa | null> {
      return escopo.primeiro(conversas, eq(conversas.leadId, leadId))
    },

    /**
     * Abre (ou devolve) a conversa do lead que o bot vai abordar. Chamar ANTES de enviar a
     * abordagem. Idempotente: a mesma chamada devolve a mesma conversa. Se o contato já tinha
     * escrito antes (conversa externa), ela vira conversa do bot.
     * Estágio inicial `na_fila`; `confirmarEnvio` de mensagem iniciada pelo bot passa a `abordado`.
     * A observação da planilha importada (`leads.observacao_da_planilha`, melhorias do feedback,
     * tema 7, item 4) vira a anotação da conversa que nasce, ou da externa ainda sem anotação.
     */
    async abrirConversaDoBot(dados: DadosDaAbordagem, agora: number): Promise<Conversa> {
      const telefone = telefoneDeComparacao(dados.telefone)
      const existente = await obterPorTelefone(telefone)
      if (existente?.origem === 'bot' && existente.leadId) return existente
      const observacao = await observacaoDaPlanilha(dados.leadId)
      if (existente) {
        await escopo.atualizar(
          conversas,
          {
            // A conversa que o contato abriu por conta própria passa ao vendedor que vai abordá-lo.
            vendedorId: vendedorDasConversas,
            leadId: dados.leadId,
            campanhaId: dados.campanhaId,
            origem: 'bot',
            estagio: existente.estagio ?? 'na_fila',
            falando: existente.origem === 'externa' ? 'bot' : existente.falando,
            nomeDoContato: existente.nomeDoContato ?? dados.nomeDoContato ?? null,
            jid: existente.jid ?? dados.jid ?? null,
            ...(observacao && !existente.anotacoes.trim() ? { anotacoes: observacao } : {}),
            atualizadoEm: agora,
          },
          eq(conversas.id, existente.id),
        )
        return (await obter(existente.id)) as Conversa
      }
      await escopo
        .inserir(conversas, {
          vendedorId: vendedorDasConversas,
          id: crypto.randomUUID(),
          leadId: dados.leadId,
          campanhaId: dados.campanhaId,
          telefone,
          jid: dados.jid ?? null,
          nomeDoContato: dados.nomeDoContato ?? null,
          origem: 'bot',
          estagio: 'na_fila',
          falando: 'bot',
          ...(observacao ? { anotacoes: observacao } : {}),
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      const criada = await obterPorTelefone(telefone)
      if (!criada) throw new Error('Não foi possível abrir a conversa.')
      return criada
    },

    /**
     * Conversa de quem o bot não abordou (escreveu para o número, ou o usuário escreveu pelo
     * aparelho para alguém fora das campanhas). Aparece na caixa de entrada; o bot nunca responde.
     */
    async abrirConversaExterna(contato: ContatoDaConversa, agora: number): Promise<Conversa> {
      const telefone = contato.telefone ? telefoneDeComparacao(contato.telefone) : null
      const id = crypto.randomUUID()
      await escopo
        .inserir(conversas, {
          vendedorId: vendedorDasConversas,
          id,
          telefone,
          jid: contato.jid,
          nomeDoContato: contato.nome ?? null,
          origem: 'externa',
          estagio: null,
          falando: 'usuario',
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      const criada = telefone ? await obterPorTelefone(telefone) : await obter(id)
      if (!criada) throw new Error('Não foi possível abrir a conversa externa.')
      return criada
    },

    /** Guarda o `jid` (o `@lid` serve para achar a conversa quando o telefone não vier) e o nome. */
    async atualizarContato(
      conversa: Conversa,
      contato: ContatoDaConversa,
      agora: number,
    ): Promise<void> {
      const jid =
        contato.jid && (conversa.jid === null || contato.jid.endsWith('@lid'))
          ? contato.jid
          : conversa.jid
      const nome = conversa.nomeDoContato ?? contato.nome ?? null
      if (jid === conversa.jid && nome === conversa.nomeDoContato) return
      await escopo.atualizar(
        conversas,
        { jid, nomeDoContato: nome, atualizadoEm: agora },
        eq(conversas.id, conversa.id),
      )
    },

    /**
     * Grava a mensagem do lead. Idempotente pelo identificador do provedor: `nova: false` quando ela
     * já estava gravada (aviso repetido).
     */
    async registrarRecebida(
      conversaId: string,
      dados: NovaMensagemRecebida,
      agora: number,
    ): Promise<{ mensagem: Mensagem; nova: boolean }> {
      const resultado = await inserirMensagem({
        id: crypto.randomUUID(),
        conversaId,
        autor: 'lead',
        tipo: dados.tipo,
        estado: 'recebida',
        texto: dados.texto,
        midia: dados.midia,
        idProvedor: dados.idProvedor,
        iniciadaPeloBot: false,
        horarioProvedor: dados.horarioProvedor,
        recebidaPeloVendedorId: dados.recebidaPeloVendedorId ?? null,
        criadoEm: agora,
      })
      if (resultado.nova) {
        const horario = horarioDe(resultado.mensagem)
        await atualizarUltima(conversaId, horario, previaDaMensagem(dados.tipo, dados.texto), agora)
        await escopo.atualizar(
          conversas,
          { naoLidas: expressao<number>(sql`${conversas.naoLidas} + 1`) },
          eq(conversas.id, conversaId),
        )
      }
      return resultado
    },

    /**
     * Mensagem da conta com este identificador do provedor (eco de um envio já registrado). Com o
     * vendedor no repositório, só nas conversas dele.
     */
    async mensagemPeloIdProvedor(idProvedor: string): Promise<Mensagem | null> {
      const mensagem = await escopo.primeiro(mensagens, eq(mensagens.idProvedor, idProvedor))
      if (!mensagem || !vendedorId) return mensagem
      const conversa = await obter(mensagem.conversaId)
      return conversa && vendedorDaConversa(conversa) === vendedorId ? mensagem : null
    },

    /**
     * Eco de um envio cuja confirmação ainda não foi gravada (o aviso chegou antes da resposta do
     * provedor): casa com a mensagem pendente, sem identificador, de mesmo texto e recente.
     * Devolve a mensagem confirmada, ou `null` se não há pendente que case.
     */
    async casarEcoPendente(
      conversaId: string,
      texto: string | null,
      idProvedor: string,
      agora: number,
    ): Promise<Mensagem | null> {
      if (!texto) return null
      // Envio iniciado pelo bot que a resposta do lead já confirmou (`confirmarPendenteIniciada`):
      // está `enviada`, mas ainda sem identificador. O eco que chega depois só grava o
      // identificador; não conta a mensagem de novo nem vira mensagem digitada no aparelho.
      const jaConfirmadaSemId = and(
        eq(mensagens.estado, 'enviada'),
        eq(mensagens.autor, 'bot'),
        eq(mensagens.iniciadaPeloBot, true),
      )
      const candidatas = await escopo
        .selecionar(
          mensagens,
          and(
            eq(mensagens.conversaId, conversaId),
            isNull(mensagens.idProvedor),
            or(inArray(mensagens.estado, ['pendente', 'falhou']), jaConfirmadaSemId),
            inArray(mensagens.autor, ['bot', 'usuario_plataforma', 'sistema']),
          ) as SQL,
        )
        .orderBy(desc(mensagens.criadoEm))
        .limit(10)
      const alvo = candidatas.find(
        (m) =>
          m.texto?.trim() === texto.trim() &&
          agora - m.criadoEm <=
            (m.iniciadaPeloBot && m.autor === 'bot'
              ? JANELA_DO_ECO_DE_ENVIO_INICIADO_MS
              : JANELA_DO_ECO_MS),
      )
      if (!alvo) return null
      if (alvo.estado === 'enviada') {
        await escopo.atualizar(
          mensagens,
          { idProvedor },
          and(eq(mensagens.id, alvo.id), isNull(mensagens.idProvedor)) as SQL,
        )
        return obterMensagem(alvo.id)
      }
      return confirmarEnvio(alvo.id, idProvedor, agora)
    },

    /**
     * Confirma, sem identificador do provedor, a mensagem iniciada pelo bot que está pendente com
     * este texto: o lead respondeu, logo ela chegou. `enviadaEm` é o instante em que o provedor foi
     * chamado, para a mensagem ficar ANTES da resposta do lead no histórico. Devolve a mensagem
     * confirmada, ou `null` se não havia pendente.
     */
    async confirmarPendenteIniciada(
      conversaId: string,
      texto: string,
      enviadaEm: number,
    ): Promise<Mensagem | null> {
      const [pendente] = await escopo
        .selecionar(
          mensagens,
          and(
            eq(mensagens.conversaId, conversaId),
            eq(mensagens.estado, 'pendente'),
            eq(mensagens.autor, 'bot'),
            eq(mensagens.iniciadaPeloBot, true),
            isNull(mensagens.idProvedor),
            eq(mensagens.texto, texto.trim()),
          ) as SQL,
        )
        .orderBy(desc(mensagens.criadoEm))
        .limit(1)
      if (!pendente) return null
      return confirmarEnvio(pendente.id, null, enviadaEm)
    },

    /**
     * Mensagem que o usuário digitou no próprio WhatsApp: o bot pausa nesta conversa por 24 horas
     * (`pausadoAte`), reiniciadas a cada nova mensagem humana; passado o prazo, volta quando o lead
     * escrever (`retomarAposPausa`), ou antes, pelo botão. Idempotente pelo identificador do
     * provedor: a repetição do mesmo aviso não estica a pausa.
     *
     * A pausa com prazo só nasce na conversa que estava com o bot, e só se renova na que já estava
     * numa pausa com prazo (mesmo vencida e ainda não retomada). Conversa que estava com o usuário
     * sem prazo (passagem, assumida na plataforma, posta no fluxo) continua sem prazo: responder
     * pelo celular não pode devolvê-la ao bot 24 horas depois, ela só volta pelo botão. A decisão
     * é tomada no banco, na mesma alteração, sobre o estado que a conversa tem naquele instante.
     */
    async registrarHumanaDoAparelho(
      conversaId: string,
      dados: NovaMensagemRecebida,
      agora: number,
    ): Promise<{ mensagem: Mensagem; nova: boolean }> {
      const resultado = await inserirMensagem({
        id: crypto.randomUUID(),
        conversaId,
        autor: 'usuario_aparelho',
        tipo: dados.tipo,
        estado: 'enviada',
        texto: dados.texto,
        midia: dados.midia,
        idProvedor: dados.idProvedor,
        iniciadaPeloBot: false,
        horarioProvedor: dados.horarioProvedor,
        criadoEm: agora,
      })
      if (resultado.nova) {
        await escopo.atualizar(
          conversas,
          {
            falando: 'usuario',
            precisaDoUsuario: false,
            pausadoAte:
              sql`case when ${conversas.falando} = 'bot' or ${conversas.pausadoAte} is not null
              then ${agora + PAUSA_APOS_MENSAGEM_HUMANA_MS} else null end` as unknown as number,
            atualizadoEm: agora,
          },
          eq(conversas.id, conversaId),
        )
        await atualizarUltima(
          conversaId,
          horarioDe(resultado.mensagem),
          previaDaMensagem(dados.tipo, dados.texto),
          agora,
        )
      }
      return resultado
    },

    /**
     * Registra a mensagem ANTES de chamar o provedor (estado `pendente`). Com `id` fixo, uma nova
     * tentativa acha a mesma mensagem (`nova: false`) em vez de criar outra.
     */
    prepararEnvio,

    /**
     * Reivindica uma mensagem que falhou (ou ficou pendente abandonada) para enviar de novo. Só uma
     * tentativa ganha: devolve `true` para ela.
     */
    async reivindicarReenvio(mensagemId: string, agora: number): Promise<boolean> {
      const alteradas = (await escopo
        .atualizar(
          mensagens,
          { estado: 'pendente', criadoEm: agora, erro: null },
          and(
            eq(mensagens.id, mensagemId),
            or(
              eq(mensagens.estado, 'falhou'),
              and(
                eq(mensagens.estado, 'pendente'),
                lt(mensagens.criadoEm, agora - PENDENTE_ABANDONADA_APOS_MS),
              ),
            ),
          ) as SQL,
        )
        .returning()) as Mensagem[]
      return alteradas.length > 0
    },

    confirmarEnvio,

    /** O provedor recusou o envio. A mensagem fica `falhou` e pode ser reivindicada de novo. */
    async registrarFalhaDoEnvio(mensagemId: string, erro: string): Promise<void> {
      await escopo.atualizar(
        mensagens,
        { estado: 'falhou', erro: erro.slice(0, 500) },
        and(eq(mensagens.id, mensagemId), ne(mensagens.estado, 'enviada')) as SQL,
      )
    },

    /** Atalho para quem já enviou: grava e confirma de uma vez. */
    async registrarEnvioDoBot(
      conversaId: string,
      envio: { texto: string; idProvedor: string | null; iniciadaPeloBot: boolean },
      agora: number,
    ): Promise<Mensagem | null> {
      const { mensagem } = await prepararEnvio(
        conversaId,
        { autor: 'bot', texto: envio.texto, iniciadaPeloBot: envio.iniciadaPeloBot },
        agora,
      )
      return confirmarEnvio(mensagem.id, envio.idProvedor, agora)
    },

    /**
     * Envio iniciado pelo bot que ficou sem confirmação até o prazo: a mensagem pendente daquele
     * texto vira `falhou`. O eco atrasado ainda casa com ela (`casarEcoPendente`).
     */
    async falharSemConfirmacao(conversaId: string, texto: string, erro: string): Promise<void> {
      await escopo.atualizar(
        mensagens,
        { estado: 'falhou', erro: erro.slice(0, 500) },
        and(
          eq(mensagens.conversaId, conversaId),
          eq(mensagens.estado, 'pendente'),
          eq(mensagens.autor, 'bot'),
          eq(mensagens.iniciadaPeloBot, true),
          isNull(mensagens.idProvedor),
          eq(mensagens.texto, texto.trim()),
        ) as SQL,
      )
    },

    /** Apaga a mensagem que não chegou a sair (envio cancelado antes de chamar o provedor). */
    async descartarPendente(mensagemId: string): Promise<void> {
      await escopo.apagar(
        mensagens,
        and(eq(mensagens.id, mensagemId), inArray(mensagens.estado, ['pendente', 'falhou'])) as SQL,
      )
    },

    async salvarTranscricao(mensagemId: string, transcricao: string): Promise<void> {
      await escopo.atualizar(mensagens, { transcricao }, eq(mensagens.id, mensagemId))
    },

    mensagensDaConversa,

    /**
     * Histórico como o agente lê: a conversa inteira, sem limite de tamanho (decisão do fundador),
     * só com o que de fato foi enviado ou recebido.
     */
    async historico(conversaId: string): Promise<MensagemDoHistorico[]> {
      const linhas = await escopo.selecionar(
        mensagens,
        and(
          eq(mensagens.conversaId, conversaId),
          inArray(mensagens.estado, ['enviada', 'recebida']),
        ) as SQL,
      )
      return [...linhas].sort(cronologica).map((m) => ({
        id: m.id,
        autor: m.autor,
        tipo: m.tipo,
        texto: m.tipo === 'audio' ? (m.transcricao ?? null) : m.texto,
        criadoEm: horarioDe(m),
      }))
    },

    /**
     * O lead respondeu: `abordado` passa a `respondeu`, a reserva segue enquanto a conversa estiver
     * ativa e o monitor de saúde ganha o fato `resposta` (um por conversa). Idempotente.
     */
    async registrarRespostaDoLead(
      conversa: Conversa,
      horario: number,
      conexaoId: string | null,
      agora: number,
    ): Promise<void> {
      if (conversa.origem !== 'bot' || conversa.abordadoEm === null) return
      await escopo.atualizar(
        conversas,
        { respondeuEm: horario, atualizadoEm: agora },
        and(
          eq(conversas.id, conversa.id),
          or(isNull(conversas.respondeuEm), gt(conversas.respondeuEm, horario)),
        ) as SQL,
      )
      if (conversa.estagio === 'abordado') {
        await escopo.atualizar(
          conversas,
          { estagio: 'respondeu', atualizadoEm: agora },
          and(eq(conversas.id, conversa.id), eq(conversas.estagio, 'abordado')) as SQL,
        )
      }
      await escopo
        .inserir(eventosDeSaude, {
          vendedorId: vendedorDaConversa(conversa),
          id: `resposta:${conversa.id}`,
          conexaoId,
          conversaId: conversa.id,
          tipo: 'resposta',
          detalhe: null,
          criadoEm: agora,
        })
        .onConflictDoNothing()
      if (conversa.encerradaEm === null && conversa.telefone) {
        await reservas.marcarEmConversa(conversa.telefone, contaId)
      }
    },

    /**
     * O agente passou a conversa ao usuário: entra em "precisa de você agora" e o bot se cala.
     * Interesse real move o estágio para `interessado`. Devolve se algo mudou. Uma pausa com prazo
     * que estivesse em curso perde o prazo: conversa passada só volta ao bot pelo botão.
     */
    async passarAoUsuario(
      conversaId: string,
      motivo: MotivoDaPassagem,
      agora: number,
    ): Promise<boolean> {
      const interesse = motivo === 'interesse'
      const alteradas = (await escopo
        .atualizar(
          conversas,
          {
            precisaDoUsuario: true,
            falando: 'usuario',
            pausadoAte: null,
            atualizadoEm: agora,
            ...(interesse ? { estagio: 'interessado' as const } : {}),
          },
          and(
            eq(conversas.id, conversaId),
            or(eq(conversas.precisaDoUsuario, false), eq(conversas.falando, 'bot')),
          ) as SQL,
        )
        .returning()) as Conversa[]
      if (interesse) {
        await escopo.atualizar(
          conversas,
          { interessadoEm: agora },
          and(eq(conversas.id, conversaId), isNull(conversas.interessadoEm)) as SQL,
        )
      }
      return alteradas.length > 0
    },

    /**
     * Recusa: encerra em definitivo, solta a reserva e registra o fato `recusa` para o monitor de
     * saúde (um por conversa). Com `bloquearParaTodos` (o próprio lead recusou de forma explícita,
     * `leadRecusouExplicitamente`), põe também o telefone na lista de bloqueio global (formato de
     * comparação), que tira o número do alcance de todas as contas. Sem ele, a recusa vale só
     * nesta conta: a conversa com o telefone já impede que ela aborde o número de novo.
     * Idempotente.
     */
    async encerrarPorRecusa(
      conversaId: string,
      conexaoId: string | null,
      agora: number,
      {
        bloquearParaTodos,
        explicita = bloquearParaTodos,
      }: {
        bloquearParaTodos: boolean
        /**
         * O próprio lead recusou ou pediu para parar, por escrito (regra fixa). Vai no fato
         * `recusa` da saúde: só a recusa explícita conta para a pausa de proteção do número.
         * Padrão: o mesmo que `bloquearParaTodos`.
         */
        explicita?: boolean
      },
    ): Promise<Conversa | null> {
      const conversa = await obter(conversaId)
      if (!conversa) return null
      if (conversa.telefone && bloquearParaTodos) {
        // Lead com CNPJ (da Receita, ou do Google enriquecido por ela): o CNPJ é suprimido no mesmo
        // lote do bloqueio do telefone (R5.4).
        const cnpj = await cnpjDoLead(conversa.leadId)
        await repositorioDeBloqueios(d1).bloquear(
          conversa.telefone,
          'recusa',
          contaId,
          agora,
          cnpj ? { cnpj, motivo: 'pedido_de_parar' } : undefined,
        )
      } else if (explicita) {
        // Pedido de parar sem bloqueio global (irritação, sem recusa escrita): o telefone fica só nesta
        // conta, como sempre, mas o CNPJ é suprimido para todas (R5.4).
        const cnpj = await cnpjDoLead(conversa.leadId)
        if (cnpj) await suprimirCnpj(d1, cnpj, 'pedido_de_parar', agora)
      }
      await escopo.lote([
        escopo.atualizar(
          conversas,
          {
            encerradaEm: agora,
            motivoDoEncerramento: 'recusa',
            precisaDoUsuario: false,
            atualizadoEm: agora,
          },
          and(eq(conversas.id, conversaId), isNull(conversas.encerradaEm)) as SQL,
        ),
        escopo
          .inserir(eventosDeSaude, {
            vendedorId: vendedorDaConversa(conversa),
            id: `recusa:${conversaId}`,
            conexaoId,
            conversaId,
            tipo: 'recusa',
            detalhe: { explicita },
            criadoEm: agora,
          })
          .onConflictDoUpdate({
            // Recusa explícita depois de uma não explícita (conversa reaberta): promove o fato,
            // para ela contar na pausa. Nunca rebaixa.
            target: eventosDeSaude.id,
            set: { detalhe: { explicita: true } },
            setWhere: sql`${explicita ? 1 : 0} = 1`,
          }),
      ])
      if (conversa.telefone) await reservas.liberar(conversa.telefone, contaId)
      return obter(conversaId)
    },

    // ---------------------------------------------------------------------------------------
    // Motor de campanhas (T20): retomada e encerramento por silêncio
    // ---------------------------------------------------------------------------------------

    /** Uma retomada saiu: soma uma em `retomadas`. Chamar depois de `confirmarEnvio`. */
    async registrarRetomada(conversaId: string, agora: number): Promise<void> {
      await escopo.atualizar(
        conversas,
        {
          retomadas: expressao<number>(sql`${conversas.retomadas} + 1`),
          atualizadoEm: agora,
        },
        eq(conversas.id, conversaId),
      )
    },

    /**
     * A "resposta" do lead era de um atendente virtual ou mensagem automática (ação `aguardar` do
     * agente): volta a conversa para quem não respondeu (`respondeuEm` nulo, estágio `abordado`),
     * para as retomadas e o encerramento por silêncio seguirem. Só mexe em conversa aberta do bot
     * que ainda está em `respondeu` (nada de interesse nem passagem). O fato `resposta` da saúde
     * fica: prova de entrega. Idempotente.
     */
    async desfazerRespostaAutomatica(conversaId: string, agora: number): Promise<boolean> {
      const alteradas = (await escopo
        .atualizar(
          conversas,
          { respondeuEm: null, estagio: 'abordado', atualizadoEm: agora },
          and(
            eq(conversas.id, conversaId),
            eq(conversas.origem, 'bot'),
            eq(conversas.estagio, 'respondeu'),
            isNull(conversas.encerradaEm),
            isNull(conversas.interessadoEm),
          ) as SQL,
        )
        .returning()) as Conversa[]
      return alteradas.length > 0
    },

    /**
     * Encerra por falta de resposta depois da retomada. Não faz nada (devolve `false`) se a
     * conversa já foi encerrada ou se o lead respondeu nesse meio-tempo.
     */
    async encerrarSemResposta(conversaId: string, agora: number): Promise<boolean> {
      const encerradas = (await escopo
        .atualizar(
          conversas,
          { encerradaEm: agora, motivoDoEncerramento: 'sem_resposta', atualizadoEm: agora },
          and(
            eq(conversas.id, conversaId),
            isNull(conversas.encerradaEm),
            isNull(conversas.respondeuEm),
          ) as SQL,
        )
        .returning()) as Conversa[]
      return encerradas.length > 0
    },

    // ---------------------------------------------------------------------------------------
    // Qualificação (RF27, RF42)
    // ---------------------------------------------------------------------------------------

    /**
     * Grava as respostas da qualificação (na ordem das perguntas do perfil) e, com `qualificado`, a
     * data em que o lead passou: só a primeira vez (repetir o mesmo aviso não muda a data). Nunca
     * anda para trás: um aviso antigo reentregue, com menos perguntas respondidas (veredito diferente
     * de `pendente`) que o gravado, não sobrescreve o mais novo. Devolve `false` se a conversa não é
     * da conta ou se a gravação foi recusada por isso.
     */
    async registrarQualificacao(
      conversaId: string,
      respostas: RespostaDeQualificacao[],
      qualificado: boolean,
      agora: number,
    ): Promise<boolean> {
      const respondidas = respostas.filter((r) => r.veredito !== 'pendente').length
      const naoAndaParaTras = sql`(select count(*) from json_each(coalesce(${conversas.qualificacao}, '[]'))
        where json_extract(value, '$.veredito') <> 'pendente') <= ${respondidas}`
      const alteradas = (await escopo
        .atualizar(
          conversas,
          {
            qualificacao: respostas,
            ...(qualificado
              ? {
                  // Só a primeira vez: repetir o aviso não move a data.
                  qualificadoEm:
                    sql`coalesce(${conversas.qualificadoEm}, ${agora})` as unknown as number,
                }
              : {}),
            atualizadoEm: agora,
          },
          and(eq(conversas.id, conversaId), naoAndaParaTras) as SQL,
        )
        .returning({ id: conversas.id })) as { id: string }[]
      return alteradas.length > 0
    },

    /**
     * O lead ficou fora do critério de corte da qualificação (RF27): encerra a conversa aberta com o
     * motivo `fora_do_criterio`, sem passagem pendente. Não é recusa: não bloqueia o telefone, não
     * suprime o CNPJ e não grava o fato `recusa` da saúde. A conta abre mão do lead (`liberar`: a
     * reserva vale até o fim dos 7 dias da abordagem). Devolve `false` se a conversa já estava encerrada (repetição).
     */
    async encerrarForaDoCriterio(conversaId: string, agora: number): Promise<boolean> {
      const encerradas = (await escopo
        .atualizar(
          conversas,
          {
            encerradaEm: agora,
            motivoDoEncerramento: 'fora_do_criterio',
            precisaDoUsuario: false,
            atualizadoEm: agora,
          },
          and(eq(conversas.id, conversaId), isNull(conversas.encerradaEm)) as SQL,
        )
        .returning()) as Conversa[]
      const encerrada = encerradas[0]
      if (encerrada?.telefone) await reservas.liberar(encerrada.telefone, contaId)
      return encerradas.length > 0
    },

    /**
     * Encerra por falta de resposta depois do acompanhamento enviado em `enviadoEm`: só a conversa
     * aberta, com o bot, sem passagem e sem nenhuma mensagem depois do acompanhamento (o eco dele
     * chega em segundos; a folga de 5 minutos cobre isso). Devolve `false` se não encerrou.
     */
    async encerrarAposAcompanhamento(
      conversaId: string,
      enviadoEm: number,
      agora: number,
    ): Promise<boolean> {
      const encerradas = (await escopo
        .atualizar(
          conversas,
          { encerradaEm: agora, motivoDoEncerramento: 'sem_resposta', atualizadoEm: agora },
          and(
            eq(conversas.id, conversaId),
            isNull(conversas.encerradaEm),
            eq(conversas.falando, 'bot'),
            eq(conversas.precisaDoUsuario, false),
            lte(conversas.ultimaMensagemEm, enviadoEm + 5 * 60_000),
          ) as SQL,
        )
        .returning()) as Conversa[]
      return encerradas.length > 0
    },

    /**
     * Empresa excluída pelo usuário (tema 1, item 2): encerra as conversas dela (pelo telefone e
     * pelos leads) com o motivo `excluida`. O usuário fica falando, sem passagem pendente e sem
     * pausa com prazo, então nada devolve a conversa ao bot: o silêncio e a recusa não reabrem
     * (`reabrirAposSilencio` e `encerradaPorRecusa` olham o motivo) e `botPodeResponder` exige a
     * conversa aberta. A conversa já encerrada por silêncio, recusa ou fora do critério também passa a
     * `excluida`
     * (guarda o horário do encerramento); a fechada ou perdida fica como está (o bot já não
     * responde e os números do funil não mudam). O histórico fica, e a reserva da conta sai
     * (`liberar`, que nunca toca em `bloqueios`). Devolve as conversas encerradas agora.
     * Idempotente.
     */
    async encerrarPorExclusao(
      empresa: { telefone: string | null; leadIds: string[] },
      agora: number,
    ): Promise<Conversa[]> {
      const daEmpresa: SQL[] = []
      if (empresa.telefone)
        daEmpresa.push(eq(conversas.telefone, telefoneDeComparacao(empresa.telefone)))
      const leadIds = [...new Set(empresa.leadIds.filter(Boolean))].slice(0, 90)
      if (leadIds.length) daEmpresa.push(inArray(conversas.leadId, leadIds))
      if (!daEmpresa.length) return []
      const encerradas = (await escopo
        .atualizar(
          conversas,
          {
            encerradaEm: expressao<number>(sql`coalesce(${conversas.encerradaEm}, ${agora})`),
            motivoDoEncerramento: 'excluida',
            falando: 'usuario',
            precisaDoUsuario: false,
            pausadoAte: null,
            atualizadoEm: agora,
          },
          and(
            or(...daEmpresa),
            or(
              isNull(conversas.encerradaEm),
              inArray(conversas.motivoDoEncerramento, [
                'sem_resposta',
                'recusa',
                'fora_do_criterio',
              ]),
            ),
          ) as SQL,
        )
        .returning()) as Conversa[]
      for (const conversa of encerradas) {
        if (conversa.telefone) await reservas.liberar(conversa.telefone, contaId)
      }
      return encerradas
    },

    /**
     * A conta já tem conversa com este telefone (abordada, com alguma mensagem ou encerrada, em
     * qualquer estágio)? Uma conversa por empresa por conta: quem já tem não é abordado de novo.
     * Conversa aberta para uma abordagem que nunca saiu não conta.
     */
    async jaTemConversa(telefone: string): Promise<boolean> {
      const conversa = await obterPorTelefone(telefone)
      return Boolean(
        conversa &&
        (conversa.abordadoEm !== null ||
          conversa.ultimaMensagemEm !== null ||
          conversa.encerradaEm !== null),
      )
    },

    // ---------------------------------------------------------------------------------------
    // Lead que volta depois do encerramento (decisões do fundador, seção 3)
    // ---------------------------------------------------------------------------------------

    /**
     * O lead escreveu depois de a conversa ter sido encerrada por silêncio (após a retomada):
     * a conversa reabre e a reserva volta a segurar o lead enquanto ela estiver ativa. Devolve a
     * conversa reaberta, ou `null` se ela não estava encerrada por silêncio. Idempotente.
     */
    async reabrirAposSilencio(conversaId: string, agora: number): Promise<Conversa | null> {
      const [reaberta] = (await escopo
        .atualizar(
          conversas,
          { encerradaEm: null, motivoDoEncerramento: null, atualizadoEm: agora },
          and(
            eq(conversas.id, conversaId),
            eq(conversas.origem, 'bot'),
            eq(conversas.motivoDoEncerramento, 'sem_resposta'),
          ) as SQL,
        )
        .returning()) as Conversa[]
      if (!reaberta) return null
      await segurarReserva(reaberta, agora)
      return reaberta
    },

    /**
     * O lead que recusou voltou com interesse claro na oferta (avaliado pelo agente): tira o número
     * da lista de bloqueio global e reabre a conversa, com a reserva de volta. Só desfaz o bloqueio
     * que esta conta gerou: se outra conta bloqueou o número, nada muda e devolve `null` (na dúvida,
     * não reabrir). Idempotente.
     */
    async reabrirAposRecusa(conversaId: string, agora: number): Promise<Conversa | null> {
      const conversa = await obter(conversaId)
      if (
        !conversa ||
        !estaNoFunil(conversa) ||
        conversa.motivoDoEncerramento !== 'recusa' ||
        !conversa.telefone
      )
        return null
      const bloqueios = repositorioDeBloqueios(d1)
      await bloqueios.desbloquear(conversa.telefone, contaId)
      if (await bloqueios.estaBloqueado(conversa.telefone)) return null
      const [reaberta] = (await escopo
        .atualizar(
          conversas,
          {
            encerradaEm: null,
            motivoDoEncerramento: null,
            precisaDoUsuario: false,
            atualizadoEm: agora,
          },
          and(eq(conversas.id, conversaId), eq(conversas.motivoDoEncerramento, 'recusa')) as SQL,
        )
        .returning()) as Conversa[]
      if (!reaberta) return null
      await segurarReserva(reaberta, agora)
      return reaberta
    },

    // ---------------------------------------------------------------------------------------
    // Anotações da pessoa responsável sobre o lead (tela: outra task)
    // ---------------------------------------------------------------------------------------

    /** Anotações da conversa (texto livre; vazio quando não há). `null`: conversa não encontrada. */
    async lerAnotacoes(conversaId: string): Promise<string | null> {
      const [linha] = await escopo
        .selecionarCampos(
          { anotacoes: conversas.anotacoes },
          conversas,
          eq(conversas.id, conversaId),
        )
        .limit(1)
      return linha ? linha.anotacoes : null
    },

    /**
     * Salva as anotações (substitui as anteriores). Até `TAMANHO_MAXIMO_DAS_ANOTACOES` caracteres;
     * acima disso, `ErroDasAnotacoes` com mensagem pronta para a tela. Texto vazio apaga. Devolve
     * `false` se a conversa não é desta conta.
     */
    async salvarAnotacoes(conversaId: string, texto: string, agora: number): Promise<boolean> {
      const limpo = texto.replace(/\r\n?/g, '\n').trim()
      if (limpo.length > TAMANHO_MAXIMO_DAS_ANOTACOES) {
        throw new ErroDasAnotacoes(
          `As anotações podem ter até ${TAMANHO_MAXIMO_DAS_ANOTACOES.toLocaleString('pt-BR')} caracteres.`,
        )
      }
      const alteradas = (await escopo
        .atualizar(
          conversas,
          { anotacoes: limpo, atualizadoEm: agora },
          eq(conversas.id, conversaId),
        )
        .returning()) as Conversa[]
      return alteradas.length > 0
    },

    // ---------------------------------------------------------------------------------------
    // Telas
    // ---------------------------------------------------------------------------------------

    listar,

    /** Conversas de quem o bot não abordou e que o usuário ainda não pôs no fluxo. */
    naoAbordados(limite = 50): Promise<Conversa[]> {
      return listar({ noFunil: false, limite })
    },

    /**
     * Botão "Colocar no fluxo" da tela "Outras conversas": a conversa de quem o bot não abordou
     * entra no estágio `respondeu`, com o usuário falando (o bot continua calado até
     * `devolverAoBot`), e passa a aparecer na caixa de entrada e no quadro. A empresa fica reservada
     * para a conta como as demais (se outra conta já a segura, a reserva dela fica e a conversa
     * segue). Não conta como abordada. Só vale para conversa externa, aberta e ainda fora do fluxo:
     * nos outros casos devolve `null`.
     */
    async colocarNoFluxo(conversaId: string, agora: number): Promise<Conversa | null> {
      const [posta] = (await escopo
        .atualizar(
          conversas,
          {
            estagio: 'respondeu',
            falando: 'usuario',
            precisaDoUsuario: false,
            // Sem prazo: posta no fluxo, só vai para o bot pelo botão (uma pausa antiga não vale).
            pausadoAte: null,
            atualizadoEm: agora,
          },
          and(eq(conversas.id, conversaId), FORA_DO_FUNIL, isNull(conversas.encerradaEm)) as SQL,
        )
        .returning()) as Conversa[]
      if (!posta) return null
      await segurarReserva(posta, agora)
      return posta
    },

    /** Contagem de "precisa de você agora". Com `doVendedorId`, só as conversas daquele vendedor. */
    async contarPrecisaDeVoce(doVendedorId?: IdVendedor): Promise<number> {
      return escopo.contar(
        conversas,
        and(
          eq(conversas.precisaDoUsuario, true),
          isNull(conversas.encerradaEm),
          await semOProprioNumero(),
          doVendedorId ? doVendedorPedido(doVendedorId) : undefined,
        ) as SQL,
      )
    },

    /** Quantas conversas há em cada estágio do funil (quadro e painel). */
    async contarPorEstagio(): Promise<Partial<Record<EstagioDoFunil, number>>> {
      const linhas = await escopo
        .selecionarCampos(
          { estagio: conversas.estagio, total: sql<number>`count(*)` },
          conversas,
          and(isNotNull(conversas.estagio), SEM_OCULTAS) as SQL,
        )
        .groupBy(conversas.estagio)
      const contagem: Partial<Record<EstagioDoFunil, number>> = {}
      for (const linha of linhas) if (linha.estagio) contagem[linha.estagio] = Number(linha.total)
      return contagem
    },

    /**
     * Marcos do funil (tela inicial), numa consulta só, pelos horários: abordados (`abordado_em`),
     * responderam (`respondeu_em`), interessados (`interessado_em`) e fechados
     * (`estagio = 'fechado'`, pela `encerrada_em`). `desde`: só os marcos a partir desse instante;
     * `null` = tudo. Entram as conversas do bot e as postas no fluxo; estas não têm `abordado_em`
     * nem `respondeu_em`, então só contam em interessados e fechados. Venda fechada sem passagem
     * por interesse também conta como interessado (pelo horário do fechamento). Com `doVendedorId`,
     * só as conversas daquele vendedor (o Início por vendedor).
     */
    async contarMarcos(desde: number | null, doVendedorId?: IdVendedor): Promise<MarcosDoFunil> {
      const conta = (coluna: SQLWrapper, extra?: SQL) =>
        desde === null
          ? sql<number>`coalesce(sum(case when ${coluna} is not null ${extra ? sql`and ${extra}` : sql``} then 1 else 0 end), 0)`
          : sql<number>`coalesce(sum(case when ${coluna} >= ${desde} ${extra ? sql`and ${extra}` : sql``} then 1 else 0 end), 0)`
      const [linha] = await escopo.selecionarCampos(
        {
          abordados: conta(conversas.abordadoEm),
          responderam: conta(conversas.respondeuEm),
          interessados: sql<number>`${conta(conversas.interessadoEm)} + ${conta(
            conversas.encerradaEm,
            sql`${conversas.estagio} = 'fechado' and ${conversas.interessadoEm} is null`,
          )}`,
          fechados: conta(conversas.encerradaEm, sql`${conversas.estagio} = 'fechado'`),
        },
        conversas,
        doVendedorId ? (and(NO_FUNIL, doVendedorPedido(doVendedorId)) as SQL) : NO_FUNIL,
      )
      return {
        abordados: Number(linha?.abordados ?? 0),
        responderam: Number(linha?.responderam ?? 0),
        interessados: Number(linha?.interessados ?? 0),
        fechados: Number(linha?.fechados ?? 0),
      }
    },

    async marcarLida(conversaId: string): Promise<void> {
      await escopo.atualizar(conversas, { naoLidas: 0 }, eq(conversas.id, conversaId))
    },

    /**
     * O usuário assumiu a conversa (por exemplo, ao enviar pela caixa de entrada): o bot se cala e
     * ela sai de "precisa de você agora".
     */
    async assumir(conversaId: string, agora: number): Promise<void> {
      await escopo.atualizar(
        conversas,
        { falando: 'usuario', precisaDoUsuario: false, pausadoAte: null, atualizadoEm: agora },
        eq(conversas.id, conversaId),
      )
    },

    /**
     * Botão "devolver ao bot". Só em conversa do funil (do bot, ou posta no fluxo) ainda aberta.
     * Quem chama publica o evento `passagem.devolvida` (módulo de passagem). Devolve a conversa
     * como ficou, ou `null`.
     */
    async devolverAoBot(conversaId: string, agora: number): Promise<Conversa | null> {
      const alteradas = (await escopo
        .atualizar(
          conversas,
          { falando: 'bot', precisaDoUsuario: false, pausadoAte: null, atualizadoEm: agora },
          and(eq(conversas.id, conversaId), NO_FUNIL, isNull(conversas.encerradaEm)) as SQL,
        )
        .returning()) as Conversa[]
      return alteradas[0] ?? null
    },

    /**
     * O lead escreveu depois do fim da pausa de 24 horas (`pausaDoBotAcabou`): a conversa volta
     * para o bot. Só muda se o prazo ainda estiver vencido no banco (uma nova mensagem humana no
     * meio do caminho reinicia a pausa e vence esta). Devolve a conversa como ficou, ou `null` se
     * nada mudou.
     */
    async retomarAposPausa(conversaId: string, agora: number): Promise<Conversa | null> {
      const alteradas = (await escopo
        .atualizar(
          conversas,
          { falando: 'bot', pausadoAte: null, atualizadoEm: agora },
          and(
            eq(conversas.id, conversaId),
            eq(conversas.falando, 'usuario'),
            lte(conversas.pausadoAte, agora),
          ) as SQL,
        )
        .returning()) as Conversa[]
      return alteradas[0] ?? null
    },

    /** Venda fechada (valor opcional, em centavos). O lead sai da busca de todos por 30 dias. */
    async marcarFechado(
      conversaId: string,
      valorDaVendaCentavos: number | null,
      agora: number,
    ): Promise<Conversa | null> {
      if (
        valorDaVendaCentavos !== null &&
        !(Number.isInteger(valorDaVendaCentavos) && valorDaVendaCentavos >= 0)
      )
        throw new Error('Valor da venda inválido.')
      const [alterada] = (await escopo
        .atualizar(
          conversas,
          {
            estagio: 'fechado',
            valorDaVendaCentavos,
            encerradaEm: agora,
            motivoDoEncerramento: 'fechado',
            precisaDoUsuario: false,
            atualizadoEm: agora,
          },
          eq(conversas.id, conversaId),
        )
        .returning()) as Conversa[]
      if (!alterada) return null
      if (alterada.telefone) await reservas.fechar(alterada.telefone, contaId, agora)
      return alterada
    },

    /** Lead perdido: encerra a conversa e solta a reserva. */
    async marcarPerdido(conversaId: string, agora: number): Promise<Conversa | null> {
      const [alterada] = (await escopo
        .atualizar(
          conversas,
          {
            estagio: 'perdido',
            encerradaEm: agora,
            motivoDoEncerramento: 'perdido',
            precisaDoUsuario: false,
            atualizadoEm: agora,
          },
          eq(conversas.id, conversaId),
        )
        .returning()) as Conversa[]
      if (!alterada) return null
      if (alterada.telefone) await reservas.liberar(alterada.telefone, contaId)
      return alterada
    },
  }
}

export type RepositorioDeConversas = ReturnType<typeof repositorioDeConversas>
