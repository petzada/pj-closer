// Repositório de campanhas: o que as telas chamam para criar campanhas, acompanhar o andamento,
// ordenar, pausar e tirar leads da fila. Fala com o banco só por `daConta`.
//
// Uma campanha agrupa leads, tem um estilo de abordagem e pertence a um vendedor (seção 16). As
// campanhas ativas de cada vendedor alimentam a fila dele (`fila_de_envio`, com o vendedor da
// campanha); as abordagens novas saem só das até 2 em foco do vendedor, alternadas, e as outras
// esperam na ordem de `prioridade` do vendedor (menor primeiro). Campanha pausada não fornece itens.
// Antes da primeira abordagem a empresa pode trocar de campanha e de vendedor (`mover`); depois,
// fica com o vendedor dono para sempre (`repositorioDeLeads.donosEntre`). O envio em si é do motor (`motor/src/campanha`), que lê a
// fila por `./envio.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { ehIdDeEstilo } from '../../../agente/estilos'
import {
  limparAbordagemPropria,
  problemasDaAbordagemPropria,
} from '../../../agente/modelo-de-mensagem'
import type { AbordagemPropria } from '../../../contratos/abordagem'
import { ajustarFoco as ajusteDoFoco, VAGAS_DE_FOCO, type AjusteDoFoco } from '../../../regras/foco'
import {
  INICIO_PADRAO_DA_CAMPANHA,
  ORIGEM_PADRAO_DA_CAMPANHA,
  type EstadoDoEnvio,
  type OrigemDaCampanha,
  type InicioDaCampanha,
  type MotivoDeCancelamentoDoEnvio,
} from '../../../contratos/campanha'
import type { IdConta } from '../../../contratos/conta'
import type { EstagioDoFunil } from '../../../contratos/funil'
import { daConta, type Linha } from '../../dono'
import { campanhas, conversas, filaDeEnvio, leads } from '../../esquema'
import { soltaPeloArquivamento } from '../leads/leads'
import { telefoneDeComparacao } from '../protecao/protecao'
import { acordarEnvio } from './envio'
import { vendedorPrincipalDa, type IdVendedor } from '../../../contratos/vendedor'
import { vendedoresDaConta } from '../adicionais/vigor'
import { repositorioDeLeads } from '../leads/leads'
import { LEAD_OCULTO } from '../ocultos/ocultos'
import { semSuprimidas } from '../base/supressao'

/** Fora os leads de empresa excluída (oculta na conta, tema 1): não entram nem aparecem na fila. */
const SEM_OCULTOS = sql`not ${LEAD_OCULTO}`

/**
 * A campanha não é de empresas novas (Receita): só essas podem ter a busca automática (#675). A
 * coluna nula (planilha ou campanha de antes da fonte) vale como Google.
 */
export const ACEITA_BUSCA_AUTOMATICA = sql`coalesce(${campanhas.fonte}, 'google') <> 'receita'`

/**
 * Campanha de busca sem fonte gravada: de antes da coluna ou criada pelo app anterior entre a
 * migration e a publicação (ou numa reversão). Vale a regra da migration 0076: a primeira empresa
 * que entrou diz a fonte. Só para ligar a busca automática (a campanha sem fonte nasce desligada).
 */
const NAO_NASCEU_DA_RECEITA = sql`(${campanhas.fonte} is not null or coalesce((select l.origem from fila_de_envio f join leads l on l.id = f.lead_id where f.campanha_id = ${campanhas.id} order by f.criado_em, f.id limit 1), 'google') <> 'receita')`

export type Campanha = Linha<typeof campanhas>

export interface NovaCampanha {
  /** Vendedor da campanha, já conferido contra a conta da sessão. Padrão: o principal. */
  vendedorId?: IdVendedor
  nome: string
  /** Identificador do estilo de abordagem (`IdDoEstilo`, em `shared/agente/estilos.ts`). */
  estilo: string
  /** Mensagem escrita pelo usuário; ausente ou `null`: a IA escreve no estilo. */
  abordagemPropria?: AbordagemPropria | null
  nicho?: string | null
  cidade?: string | null
  /**
   * Leads da conta que entram na fila. Os já abordados, já em outra campanha, que já têm conversa
   * com a conta (em qualquer estágio) ou de empresa excluída (oculta) são ignorados.
   */
  leadIds: string[]
  /** Traz para esta campanha as empresas ainda esperando a vez em outra (ver `adicionarLeads`). */
  mover?: boolean
  /**
   * `agora` (padrão): nasce ativa e acorda o envio. `pausada`: nasce pausada pelo usuário, fora do
   * foco e sem acordar o envio; começa pelo "Retomar" (tema 6, item 2).
   */
  inicio?: InicioDaCampanha
  /**
   * De onde vieram as empresas (melhorias do feedback, tema 7, item 2): `busca` (padrão) ou
   * `planilha` (a importação cria uma campanha própria). As duas disputam as mesmas vagas de foco.
   */
  origem?: OrigemDaCampanha
  /**
   * Reabastecimento automático da fila (#675). Padrão: ligado na campanha de busca com nicho e
   * cidade; desligado na de planilha (sem nicho nem cidade para repetir).
   */
  reabastecer?: boolean
}

export interface AndamentoDaCampanha {
  /** Leads esperando a abordagem. */
  naFila: number
  /** Leads que já receberam a primeira mensagem. */
  abordados: number
  /** Leads abordados que responderam. */
  responderam: number
  /** Conversas da campanha que estão agora em cada estágio do fim do funil. */
  interessadas: number
  fechadas: number
  perdidas: number
}

export interface CampanhaComAndamento extends Campanha {
  andamento: AndamentoDaCampanha
}

export interface LeadsNaFila {
  /** Leads que entraram na fila agora. */
  adicionados: number
  /** Leads pedidos que ficaram de fora (de outra conta, já abordados ou já em alguma campanha). */
  ignorados: number
}

/** Opções de `adicionarLeads`. */
export interface OpcoesDeAdicionar {
  /**
   * Empresa que ainda espera a primeira mensagem em outra campanha (de qualquer vendedor da conta)
   * passa para esta. Sem isso, ela é ignorada. A que já foi abordada nunca muda.
   */
  mover?: boolean
}

export interface LeadDaCampanha {
  leadId: string
  nome: string
  /** Nome gravado para a conversa (editado pelo usuário ou dado pela IA). `null` = sem nenhum. */
  nomeNaConversa: string | null
  telefone: string
  cidade: string | null
  categoria: string | null
  /** Estado da abordagem deste lead na fila. */
  estado: EstadoDoEnvio
  motivoDoCancelamento: MotivoDeCancelamentoDoEnvio | null
  enviadoEm: number | null
  conversaId: string | null
  estagio: EstagioDoFunil | null
  /** O usuário salvou um texto para esta empresa na fila (`fila_de_envio.texto_do_usuario`). */
  mensagemEditada: boolean
}

/** Empresa que espera a primeira mensagem, com a campanha em que está (coluna "Na fila"). */
export interface ItemNaFila {
  leadId: string
  empresa: string
  cidade: string | null
  categoria: string | null
  campanhaId: string
  campanha: string
  /** Vendedor da campanha. */
  vendedorId: IdVendedor
  /** A campanha está pausada: o bot só aborda quando ela for retomada. */
  campanhaPausada: boolean
}

/** Erro de uso do repositório, com mensagem pronta para a tela. */
export class ErroDeCampanha extends Error {
  constructor(mensagem: string) {
    super(mensagem)
    this.name = 'ErroDeCampanha'
  }
}

/** D1 aceita no máximo 100 parâmetros por consulta: listas maiores vão em partes. */
const PARTE = 90
/** Consultas por lote ao gravar os itens da fila. */
const ITENS_POR_LOTE = 50

function emPartes<T>(lista: T[], tamanho: number): T[][] {
  const partes: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) partes.push(lista.slice(i, i + tamanho))
  return partes
}

/** Confere e limpa a mensagem própria; `null` fica `null`. Falha com `ErroDeCampanha`. */
function abordagemValida(abordagem: AbordagemPropria | null | undefined): AbordagemPropria | null {
  if (!abordagem) return null
  const limpa = limparAbordagemPropria(abordagem)
  const problemas = problemasDaAbordagemPropria(limpa)
  if (problemas.length) throw new ErroDeCampanha(problemas.join(' '))
  return limpa
}

const ANDAMENTO_VAZIO: AndamentoDaCampanha = {
  naFila: 0,
  abordados: 0,
  responderam: 0,
  interessadas: 0,
  fechadas: 0,
  perdidas: 0,
}

export function repositorioDeCampanhas(d1: D1Database, contaId: IdConta) {
  const principal = vendedorPrincipalDa(contaId)
  const escopo = daConta(d1, contaId)
  const vendedorDa = (campanha: Pick<Campanha, 'vendedorId'>): IdVendedor => campanha.vendedorId
  const doVendedor = (vendedorId: IdVendedor) => eq(campanhas.vendedorId, vendedorId)

  /**
   * Confere que o vendedor é da conta e pode receber empresas: ativo e, se adicional, com a vaga em
   * vigor. Desconectado ou pausado pode (a campanha espera ele voltar). O principal sem linha em
   * `vendedores` (conta antiga de teste) vale.
   */
  async function vendedorQueRecebe(vendedorId: IdVendedor | undefined): Promise<IdVendedor> {
    const id = vendedorId ?? principal
    const vendedor = (await vendedoresDaConta(d1, contaId)).find((v) => v.id === id)
    if (vendedor ? vendedor.emVigor : id === principal) return id
    throw new ErroDeCampanha('Este vendedor não pode receber empresas agora.')
  }

  /**
   * Telefones (formato de comparação) com que a conta já tem conversa: abordada, com alguma
   * mensagem ou encerrada, em qualquer estágio. Uma conversa por empresa por conta.
   */
  async function telefonesComConversa(telefones: string[]): Promise<Set<string>> {
    const unicos = [...new Set(telefones.map(telefoneDeComparacao).filter(Boolean))]
    const achados = new Set<string>()
    for (const parte of emPartes(unicos, PARTE)) {
      const linhas = await escopo.selecionarCampos(
        { telefone: conversas.telefone },
        conversas,
        and(
          inArray(conversas.telefone, parte),
          or(
            isNotNull(conversas.abordadoEm),
            isNotNull(conversas.ultimaMensagemEm),
            isNotNull(conversas.encerradaEm),
          ),
        ),
      )
      for (const linha of linhas) if (linha.telefone) achados.add(linha.telefone)
    }
    return achados
  }

  /**
   * Entre os leads pedidos, os da conta que nunca foram abordados, têm WhatsApp (confirmado ou ainda
   * por conferir: os marcados sem WhatsApp ficam de fora), não estão em nenhuma fila e não têm
   * conversa com a conta (a segunda campanha não aborda de novo quem já conversa). A abordagem
   * cancelada pelo arquivamento da campanha não conta como fila: o lead pode entrar em outra.
   * Também ficam de fora o contador (RF11), a validação reprovada (RF12: só `pendente` e `valida`
   * entram, como no envio) e a empresa suprimida (RF13, `semSuprimidas`).
   */
  async function leadsAptos(
    leadIds: string[],
    vendedorId: IdVendedor,
    destino: { campanhaId: string | null; mover: boolean },
  ): Promise<{ novos: string[]; mudar: string[]; comEmpresasNovas: boolean }> {
    const unicos = [...new Set(leadIds.filter(Boolean))]
    const novos: string[] = []
    const mudar: string[] = []
    // Alguma empresa que entra veio da Receita (empresas novas): a campanha nova é dessa fonte.
    let comEmpresasNovas = false
    for (const parte of emPartes(unicos, PARTE)) {
      const semAbordagem = await escopo.selecionarCampos(
        {
          id: leads.id,
          telefone: leads.telefone,
          origem: leads.origem,
          cnpj: leads.cnpj,
          lugarId: leads.lugarId,
          email: leads.email,
        },
        leads,
        and(
          inArray(leads.id, parte),
          isNull(leads.abordadoEm),
          isNull(leads.vendedorId),
          ne(leads.whatsapp, 'sem_whatsapp'),
          isNull(leads.contadorMarcadoEm),
          inArray(leads.validacao, ['pendente', 'valida']),
          SEM_OCULTOS,
        ),
      )
      const livres = await semSuprimidas(d1, contaId, semAbordagem)
      const naFila = await escopo.selecionarCampos(
        {
          leadId: filaDeEnvio.leadId,
          campanhaId: filaDeEnvio.campanhaId,
          estado: filaDeEnvio.estado,
        },
        filaDeEnvio,
        and(
          inArray(filaDeEnvio.leadId, parte),
          eq(filaDeEnvio.tipo, 'abordagem'),
          sql`not ${soltaPeloArquivamento}`,
        ),
      )
      const itemDe = new Map(naFila.map((item) => [item.leadId, item]))
      const comConversa = await telefonesComConversa(livres.map((lead) => lead.telefone))
      // A mesma empresa (CNPJ) já abordada por outro vendedor é dele (seção 16).
      const donos = await repositorioDeLeads(d1, contaId).donosEntre(livres.map((l) => l.id))
      for (const lead of livres) {
        if (comConversa.has(telefoneDeComparacao(lead.telefone))) continue
        const dono = donos.get(lead.id)
        if (dono && dono !== vendedorId) continue
        const item = itemDe.get(lead.id)
        const entra =
          !item ||
          (destino.mover && item.estado === 'pendente' && item.campanhaId !== destino.campanhaId)
        if (!entra) continue
        if (item) mudar.push(lead.id)
        else novos.push(lead.id)
        if (lead.origem === 'receita') comEmpresasNovas = true
      }
    }
    return { novos, mudar, comEmpresasNovas }
  }

  /**
   * Passa para a campanha as empresas que ainda esperam a primeira mensagem em outra campanha da
   * conta (de qualquer vendedor): o item da fila muda de campanha e de vendedor. Só item pendente
   * muda (o que o envio já pegou não). O texto que o usuário salvou para a campanha antiga não
   * segue o item (ver e editar mensagem, tema 9, item 4): a mensagem volta ao automático da nova.
   * Devolve quantas mudaram.
   */
  async function moverParaCampanha(
    campanhaId: string,
    vendedorId: IdVendedor,
    leadIds: string[],
  ): Promise<number> {
    let movidos = 0
    for (const parte of emPartes(leadIds, PARTE)) {
      const linhas = await escopo
        .atualizar(
          filaDeEnvio,
          { campanhaId, vendedorId, textoDoUsuario: null, textoDoUsuarioSalvoEm: null },
          and(
            inArray(filaDeEnvio.leadId, parte),
            eq(filaDeEnvio.tipo, 'abordagem'),
            eq(filaDeEnvio.estado, 'pendente'),
            ne(filaDeEnvio.campanhaId, campanhaId),
          ),
        )
        .returning({ id: filaDeEnvio.id })
      movidos += linhas.length
    }
    return movidos
  }

  /**
   * Item novo de abordagem. A fila aceita um item de abordagem por lead (índice único): quem já
   * tem um fica como está, salvo o lead solto pelo arquivamento da campanha anterior
   * (`soltaPeloArquivamento`), cuja linha cancelada passa para esta campanha e volta a esperar a
   * vez, zerada (sem o texto que o usuário salvou na campanha anterior). Sem isso o lead
   * apareceria como livre e nunca entraria em campanha nenhuma.
   */
  function itemDeAbordagem(
    campanhaId: string,
    vendedorId: IdVendedor,
    leadId: string,
    agora: number,
  ) {
    return escopo
      .inserir(filaDeEnvio, {
        id: crypto.randomUUID(),
        vendedorId,
        campanhaId,
        leadId,
        tipo: 'abordagem',
        estado: 'pendente',
        criadoEm: agora,
      })
      .onConflictDoUpdate({
        target: [filaDeEnvio.contaId, filaDeEnvio.leadId, filaDeEnvio.tipo],
        set: {
          campanhaId,
          vendedorId,
          estado: 'pendente',
          motivoDoCancelamento: null,
          conversaId: null,
          naoAntesDe: null,
          tentativas: 0,
          texto: null,
          textoDoUsuario: null,
          textoDoUsuarioSalvoEm: null,
          idProvedor: null,
          erro: null,
          pegoEm: null,
          enviadoEm: null,
          criadoEm: agora,
        },
        setWhere: and(eq(filaDeEnvio.contaId, contaId), soltaPeloArquivamento),
      })
  }

  /**
   * Grava os itens e devolve quantos entraram de fato (a unicidade por lead decide no banco).
   * `antes` vai no mesmo lote dos primeiros itens: ou tudo vale, ou nada.
   */
  async function enfileirar(
    campanhaId: string,
    vendedorId: IdVendedor,
    leadIds: string[],
    agora: number,
    antes?: BatchItem<'sqlite'>,
  ): Promise<number> {
    const jaHavia = antes
      ? 0
      : await escopo.contar(filaDeEnvio, eq(filaDeEnvio.campanhaId, campanhaId))
    if (leadIds.length === 0 && antes) await escopo.lote([antes])
    for (const [indice, parte] of emPartes(leadIds, ITENS_POR_LOTE).entries()) {
      const itens = parte.map((leadId) => itemDeAbordagem(campanhaId, vendedorId, leadId, agora))
      const [primeira, ...demais] = indice === 0 && antes ? [antes, ...itens] : itens
      await escopo.lote([primeira, ...demais])
    }
    return (await escopo.contar(filaDeEnvio, eq(filaDeEnvio.campanhaId, campanhaId))) - jaHavia
  }

  async function andamentos(): Promise<Map<string, AndamentoDaCampanha>> {
    const mapa = new Map<string, AndamentoDaCampanha>()
    const de = (campanhaId: string) => {
      let andamento = mapa.get(campanhaId)
      if (!andamento) mapa.set(campanhaId, (andamento = { ...ANDAMENTO_VAZIO }))
      return andamento
    }
    const porEstado = await escopo
      .selecionarCampos(
        { campanhaId: filaDeEnvio.campanhaId, estado: filaDeEnvio.estado, total: count() },
        filaDeEnvio,
        eq(filaDeEnvio.tipo, 'abordagem'),
      )
      .groupBy(filaDeEnvio.campanhaId, filaDeEnvio.estado)
    for (const linha of porEstado) {
      if (linha.estado === 'pendente' || linha.estado === 'enviando')
        de(linha.campanhaId).naFila += linha.total
      if (linha.estado === 'enviado') de(linha.campanhaId).abordados += linha.total
    }
    const respostas = await escopo
      .selecionarCampos(
        {
          campanhaId: conversas.campanhaId,
          estagio: conversas.estagio,
          conversas: count(),
          responderam: count(conversas.respondeuEm),
        },
        conversas,
        isNotNull(conversas.campanhaId),
      )
      .groupBy(conversas.campanhaId, conversas.estagio)
    for (const linha of respostas) {
      if (!linha.campanhaId) continue
      const andamento = de(linha.campanhaId)
      andamento.responderam += linha.responderam
      if (linha.estagio === 'interessado') andamento.interessadas += linha.conversas
      if (linha.estagio === 'fechado') andamento.fechadas += linha.conversas
      if (linha.estagio === 'perdido') andamento.perdidas += linha.conversas
    }
    return mapa
  }

  /**
   * Põe as vagas de foco em dia (`shared/regras/foco.ts`): sai quem não está ativa ou ficou sem
   * fila, entra a primeira da fila. A que entra sozinha ganha o aviso na tela (`focoAutomaticoEm`),
   * menos `semAviso`, a campanha em que o próprio usuário mexeu.
   */
  async function ajustarFoco(agora: number, semAviso?: string): Promise<AjusteDoFoco> {
    const linhas = await escopo.selecionarCampos(
      {
        id: campanhas.id,
        vendedorId: campanhas.vendedorId,
        estado: campanhas.estado,
        emFoco: campanhas.emFoco,
        prioridade: campanhas.prioridade,
        criadoEm: campanhas.criadoEm,
      },
      campanhas,
      or(ne(campanhas.estado, 'arquivada'), eq(campanhas.emFoco, true)),
    )
    if (linhas.length === 0) return { sair: [], entrar: [] }
    const comFila = await escopo
      .selecionarCampos(
        { campanhaId: filaDeEnvio.campanhaId },
        filaDeEnvio,
        and(eq(filaDeEnvio.tipo, 'abordagem'), eq(filaDeEnvio.estado, 'pendente')),
      )
      .groupBy(filaDeEnvio.campanhaId)
    const temFila = new Set(comFila.map((linha) => linha.campanhaId))
    const ajuste = ajusteDoFoco(
      linhas.map((c) => ({ ...c, vendedorId: vendedorDa(c), temFila: temFila.has(c.id) })),
    )
    const mudancas = [
      ...ajuste.sair.map((id) =>
        escopo.atualizar(
          campanhas,
          { emFoco: false, focoAutomaticoEm: null, atualizadoEm: agora },
          eq(campanhas.id, id),
        ),
      ),
      ...ajuste.entrar.map((id) =>
        escopo.atualizar(
          campanhas,
          { emFoco: true, focoAutomaticoEm: id === semAviso ? null : agora, atualizadoEm: agora },
          eq(campanhas.id, id),
        ),
      ),
    ]
    const [primeira, ...demais] = mudancas
    if (primeira) await escopo.lote([primeira, ...demais])
    return ajuste
  }

  /**
   * Depois de uma campanha sair do envio (pausa, arquivamento): reajusta o foco e, se outra campanha
   * entrou na vaga, acorda o envio do vendedor dela.
   */
  async function reajustarEAcordar(agora: number): Promise<void> {
    const { entrar } = await ajustarFoco(agora)
    if (entrar.length === 0) return
    const entraram = await escopo.selecionarCampos(
      { vendedorId: campanhas.vendedorId },
      campanhas,
      inArray(campanhas.id, entrar),
    )
    const vendedores = new Set(entraram.map(vendedorDa))
    for (const vendedorId of vendedores) await acordarEnvio(d1, contaId, vendedorId, agora)
  }

  /** Muda o estado de uma campanha, só a partir dos estados aceitos. */
  async function mudarEstado(
    id: string,
    de: Campanha['estado'][],
    valores: Partial<Pick<Campanha, 'estado' | 'pausadaEm'>>,
    agora: number,
  ): Promise<boolean> {
    const alteradas = await escopo
      .atualizar(
        campanhas,
        { ...valores, atualizadoEm: agora },
        and(eq(campanhas.id, id), inArray(campanhas.estado, de)),
      )
      .returning()
    return alteradas.length > 0
  }

  return {
    /**
     * Cria a campanha do vendedor (padrão: o principal) com o estilo e põe os leads na fila. A
     * campanha nova entra por último na prioridade do vendedor; criada `pausada`, não entra em foco
     * nem acorda o envio até o "Retomar". Falha com `ErroDeCampanha` se o nome
     * está vazio, o estilo não existe, o vendedor não pode receber empresas ou nenhum lead pedido
     * pode entrar (de outra conta, já abordado, de outro vendedor ou já em outra campanha).
     */
    async criar(dados: NovaCampanha, agora: number): Promise<{ campanha: Campanha } & LeadsNaFila> {
      const nome = dados.nome.trim()
      if (!nome) throw new ErroDeCampanha('Dê um nome à campanha.')
      if (!ehIdDeEstilo(dados.estilo)) throw new ErroDeCampanha('Estilo de abordagem desconhecido.')
      const abordagemPropria = abordagemValida(dados.abordagemPropria)
      const vendedorId = await vendedorQueRecebe(dados.vendedorId)
      const aptos = await leadsAptos(dados.leadIds, vendedorId, {
        campanhaId: null,
        mover: dados.mover ?? false,
      })
      if (aptos.novos.length + aptos.mudar.length === 0) {
        throw new ErroDeCampanha(
          'Escolha pelo menos uma empresa que ainda não foi abordada nem está em outra campanha. ' +
            'Empresas de contador, suprimidas ou reprovadas na validação do WhatsApp não entram.',
        )
      }

      const [ultima] = await escopo.selecionarCampos(
        { prioridade: max(campanhas.prioridade) },
        campanhas,
        and(ne(campanhas.estado, 'arquivada'), doVendedor(vendedorId)),
      )
      const id = crypto.randomUUID()
      const pausada = (dados.inicio ?? INICIO_PADRAO_DA_CAMPANHA) === 'pausada'
      const origem = dados.origem ?? ORIGEM_PADRAO_DA_CAMPANHA
      const nicho = dados.nicho?.trim() || null
      const cidade = dados.cidade?.trim() || null
      // De qual busca a campanha nasceu: a de empresas novas (Receita) fica fora da busca automática.
      const fonte = origem === 'busca' ? (aptos.comEmpresasNovas ? 'receita' : 'google') : null
      const podeReabastecer = fonte === 'google' && nicho !== null && cidade !== null
      const novaCampanha = escopo.inserir(campanhas, {
        id,
        vendedorId,
        nome,
        nicho,
        cidade,
        fonte,
        reabastecer: podeReabastecer && (dados.reabastecer ?? true),
        estilo: dados.estilo,
        abordagemPropria,
        origem,
        prioridade: typeof ultima?.prioridade === 'number' ? ultima.prioridade + 1 : 0,
        estado: pausada ? 'pausada' : 'ativa',
        pausadaEm: pausada ? agora : null,
        criadoEm: agora,
        atualizadoEm: agora,
      })
      const adicionados =
        (await enfileirar(id, vendedorId, aptos.novos, agora, novaCampanha)) +
        (await moverParaCampanha(id, vendedorId, aptos.mudar))
      if (pausada) {
        // Empresas trazidas de outra campanha podem ter esvaziado uma em foco: a vaga anda.
        if (aptos.mudar.length > 0) await reajustarEAcordar(agora)
      } else {
        // Campanha nova entra em foco se houver vaga; senão, vai para o fim da fila do vendedor.
        await ajustarFoco(agora, id)
        await acordarEnvio(d1, contaId, vendedorId, agora)
      }

      const campanha = await escopo.primeiro(campanhas, eq(campanhas.id, id))
      if (!campanha) throw new Error('Não foi possível criar a campanha.')
      return {
        campanha,
        adicionados,
        ignorados: new Set(dados.leadIds.filter(Boolean)).size - adicionados,
      }
    },

    /**
     * Põe mais leads na fila de uma campanha existente (não arquivada), com o vendedor dela. Com
     * `mover`, a empresa que ainda espera a vez em outra campanha passa para esta (e para o vendedor
     * desta). Empresa de outro vendedor (já abordada por ele, ou o mesmo CNPJ) fica de fora.
     */
    async adicionarLeads(
      campanhaId: string,
      leadIds: string[],
      agora: number,
      opcoes: OpcoesDeAdicionar = {},
    ): Promise<LeadsNaFila> {
      const pedidos = new Set(leadIds.filter(Boolean)).size
      const campanha = await escopo.primeiro(
        campanhas,
        and(eq(campanhas.id, campanhaId), ne(campanhas.estado, 'arquivada')),
      )
      if (!campanha) return { adicionados: 0, ignorados: pedidos }
      const vendedorId = vendedorDa(campanha)
      const aptos = await leadsAptos(leadIds, vendedorId, {
        campanhaId,
        mover: opcoes.mover ?? false,
      })
      const adicionados =
        (aptos.novos.length ? await enfileirar(campanhaId, vendedorId, aptos.novos, agora) : 0) +
        (aptos.mudar.length ? await moverParaCampanha(campanhaId, vendedorId, aptos.mudar) : 0)
      if (adicionados > 0) {
        if (campanha.estado === 'concluida') {
          await mudarEstado(campanhaId, ['concluida'], { estado: 'ativa' }, agora)
        }
        await ajustarFoco(agora, campanhaId)
        await acordarEnvio(d1, contaId, vendedorId, agora)
      }
      return { adicionados, ignorados: pedidos - adicionados }
    },

    obter(id: string): Promise<Campanha | null> {
      return escopo.primeiro(campanhas, eq(campanhas.id, id))
    },

    /**
     * Campanhas da conta na ordem da fila (prioridade do usuário), com o andamento de cada uma: na
     * fila, abordados, responderam, interessadas, fechadas e perdidas. As arquivadas só entram com
     * `incluirArquivadas`; `vendedorId` mostra só as daquele vendedor.
     */
    async listar(
      opcoes: { incluirArquivadas?: boolean; vendedorId?: IdVendedor } = {},
    ): Promise<CampanhaComAndamento[]> {
      const filtro = and(
        opcoes.incluirArquivadas ? undefined : ne(campanhas.estado, 'arquivada'),
        opcoes.vendedorId ? doVendedor(opcoes.vendedorId) : undefined,
      )
      const linhas = await escopo
        .selecionar(campanhas, filtro)
        .orderBy(asc(campanhas.prioridade), asc(campanhas.criadoEm), asc(campanhas.id))
      const mapa = await andamentos()
      return linhas.map((campanha) => ({
        ...campanha,
        andamento: mapa.get(campanha.id) ?? { ...ANDAMENTO_VAZIO },
      }))
    },

    /**
     * Define a ordem das campanhas na fila do vendedor: a primeira da lista sai primeiro. A ordem é
     * por vendedor: vale o vendedor da primeira campanha reconhecida, e as de outros vendedores na
     * lista são ignoradas. Campanhas do vendedor que ficaram fora da lista vão para o fim, na ordem
     * em que estavam. Devolve quantas campanhas da lista entraram na ordem.
     */
    async definirPrioridade(idsEmOrdem: string[], agora: number): Promise<number> {
      const todas = await escopo
        .selecionar(campanhas, ne(campanhas.estado, 'arquivada'))
        .orderBy(asc(campanhas.prioridade), asc(campanhas.criadoEm), asc(campanhas.id))
      const porId = new Map(todas.map((campanha) => [campanha.id, campanha]))
      const primeiraPedida = idsEmOrdem.map((id) => porId.get(id)).find(Boolean)
      if (!primeiraPedida) return 0
      const vendedorId = vendedorDa(primeiraPedida)
      const atuais = todas.filter((campanha) => vendedorDa(campanha) === vendedorId)
      const existentes = new Set(atuais.map((campanha) => campanha.id))
      const pedidas = [...new Set(idsEmOrdem)].filter((id) => existentes.has(id))
      if (pedidas.length === 0) return 0
      const naLista = new Set(pedidas)
      const ordem = [...pedidas, ...atuais.map((c) => c.id).filter((id) => !naLista.has(id))]
      const [primeira, ...demais] = ordem.map((id, prioridade) =>
        escopo.atualizar(campanhas, { prioridade, atualizadoEm: agora }, eq(campanhas.id, id)),
      )
      await escopo.lote([primeira, ...demais])
      return pedidas.length
    },

    /**
     * Troca como a campanha aborda: o estilo e, opcionalmente, a mensagem escrita pelo usuário
     * (`null` volta para a IA). Vale para as próximas abordagens; as já enviadas não mudam. Falha
     * com `ErroDeCampanha` se o estilo não existe ou a mensagem fere as regras. `false`: campanha
     * não encontrada ou arquivada.
     */
    async definirAbordagem(
      id: string,
      dados: { estilo: string; abordagemPropria: AbordagemPropria | null },
      agora: number,
    ): Promise<boolean> {
      if (!ehIdDeEstilo(dados.estilo)) throw new ErroDeCampanha('Estilo de abordagem desconhecido.')
      const abordagemPropria = abordagemValida(dados.abordagemPropria)
      const alteradas = await escopo
        .atualizar(
          campanhas,
          { estilo: dados.estilo, abordagemPropria, atualizadoEm: agora },
          and(eq(campanhas.id, id), ne(campanhas.estado, 'arquivada')),
        )
        .returning()
      return alteradas.length > 0
    },

    /**
     * Pausa a campanha: ela para de fornecer itens à fila (abordagens e retomadas). Se estava em
     * foco, a vaga vai para a primeira da fila.
     */
    /**
     * Liga ou desliga o reabastecimento automático da fila (#675). Só a campanha de busca com nicho e
     * cidade, não arquivada, pode ligar. Devolve se mudou.
     */
    async definirReabastecimento(id: string, ligado: boolean, agora: number): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          campanhas,
          { reabastecer: ligado, atualizadoEm: agora },
          and(
            eq(campanhas.id, id),
            ne(campanhas.estado, 'arquivada'),
            ligado
              ? and(
                  eq(campanhas.origem, 'busca'),
                  isNotNull(campanhas.nicho),
                  isNotNull(campanhas.cidade),
                  ACEITA_BUSCA_AUTOMATICA,
                  NAO_NASCEU_DA_RECEITA,
                )
              : undefined,
          ),
        )
        .returning({ id: campanhas.id })
      return linhas.length > 0
    },

    async pausar(id: string, agora: number): Promise<boolean> {
      const mudou = await mudarEstado(id, ['ativa'], { estado: 'pausada', pausadaEm: agora }, agora)
      if (mudou) await reajustarEAcordar(agora)
      return mudou
    },

    /**
     * Retoma a campanha pausada (em foco, se houver vaga) e avisa o agendador de que há itens para
     * enviar.
     */
    async retomar(id: string, agora: number): Promise<boolean> {
      const mudou = await mudarEstado(id, ['pausada'], { estado: 'ativa', pausadaEm: null }, agora)
      if (mudou) {
        await ajustarFoco(agora, id)
        const campanha = await escopo.primeiro(campanhas, eq(campanhas.id, id))
        if (campanha) await acordarEnvio(d1, contaId, vendedorDa(campanha), agora)
      }
      return mudou
    },

    ajustarFoco,

    /**
     * Põe a campanha em foco. As vagas são do vendedor da campanha: com as 2 dele ocupadas, `tirar`
     * diz qual das em foco do mesmo vendedor sai (ela volta à fila). Só campanha ativa com empresa
     * na fila entra.
     */
    async focar(
      id: string,
      tirar: string | null,
      agora: number,
    ): Promise<'ok' | 'ja_em_foco' | 'sem_fila' | 'escolha_quem_sai'> {
      await ajustarFoco(agora)
      const campanha = await escopo.primeiro(campanhas, eq(campanhas.id, id))
      if (!campanha || campanha.estado !== 'ativa') return 'sem_fila'
      if (campanha.emFoco) return 'ja_em_foco'
      const pendentes = await escopo.contar(
        filaDeEnvio,
        and(
          eq(filaDeEnvio.campanhaId, id),
          eq(filaDeEnvio.tipo, 'abordagem'),
          eq(filaDeEnvio.estado, 'pendente'),
        ),
      )
      if (pendentes === 0) return 'sem_fila'
      const vendedorId = vendedorDa(campanha)
      const emFoco = await escopo.selecionarCampos(
        { id: campanhas.id },
        campanhas,
        and(eq(campanhas.emFoco, true), doVendedor(vendedorId)),
      )
      const consultas = []
      if (emFoco.length >= VAGAS_DE_FOCO) {
        if (!tirar || !emFoco.some((c) => c.id === tirar)) return 'escolha_quem_sai'
        consultas.push(
          escopo.atualizar(
            campanhas,
            { emFoco: false, focoAutomaticoEm: null, atualizadoEm: agora },
            eq(campanhas.id, tirar),
          ),
        )
      }
      consultas.push(
        escopo.atualizar(
          campanhas,
          { emFoco: true, focoAutomaticoEm: null, atualizadoEm: agora },
          eq(campanhas.id, id),
        ),
      )
      const [primeira, ...demais] = consultas
      await escopo.lote([primeira!, ...demais])
      await acordarEnvio(d1, contaId, vendedorId, agora)
      return 'ok'
    },

    /**
     * Arquiva a campanha: some da lista e cancela o que ainda estava pendente na fila (abordagens e
     * retomadas). O que já foi enviado e as conversas ficam. A empresa que não chegou a ser abordada
     * volta a ser livre (`soltaPeloArquivamento`) e pode entrar em outra campanha, mas sai do estoque
     * da trava de busca: arquivar libera a busca.
     */
    async arquivar(id: string, agora: number): Promise<boolean> {
      const mudou = await mudarEstado(
        id,
        ['ativa', 'pausada', 'concluida'],
        { estado: 'arquivada' },
        agora,
      )
      if (mudou) {
        await escopo.atualizar(
          filaDeEnvio,
          { estado: 'cancelado', motivoDoCancelamento: 'campanha_arquivada' },
          and(eq(filaDeEnvio.campanhaId, id), eq(filaDeEnvio.estado, 'pendente')),
        )
        await reajustarEAcordar(agora)
      }
      return mudou
    },

    /**
     * Tira da fila um lead que ainda não foi abordado. O lead continua na conta e pode entrar em
     * outra campanha. Devolve `false` se ele não estava pendente nessa campanha.
     */
    async removerLeadDaFila(campanhaId: string, leadId: string): Promise<boolean> {
      const removidos = await escopo
        .apagar(
          filaDeEnvio,
          and(
            eq(filaDeEnvio.campanhaId, campanhaId),
            eq(filaDeEnvio.leadId, leadId),
            eq(filaDeEnvio.tipo, 'abordagem'),
            eq(filaDeEnvio.estado, 'pendente'),
          ),
        )
        .returning()
      return removidos.length > 0
    },

    /** Leads da campanha com o estado da abordagem de cada um, na ordem em que saem da fila. */
    async listarLeads(
      campanhaId: string,
      opcoes: { limite?: number; pular?: number } = {},
    ): Promise<LeadDaCampanha[]> {
      const linhas = await escopo
        .selecionarCampos(
          {
            leadId: leads.id,
            nome: leads.nome,
            nomeNaConversa: leads.nomeNaConversa,
            telefone: leads.telefone,
            cidade: leads.cidade,
            categoria: leads.categoria,
            estado: filaDeEnvio.estado,
            motivoDoCancelamento: filaDeEnvio.motivoDoCancelamento,
            enviadoEm: filaDeEnvio.enviadoEm,
            conversaId: conversas.id,
            estagio: conversas.estagio,
            textoDoUsuario: filaDeEnvio.textoDoUsuario,
          },
          filaDeEnvio,
          and(
            eq(filaDeEnvio.campanhaId, campanhaId),
            eq(filaDeEnvio.tipo, 'abordagem'),
            SEM_OCULTOS,
          ),
        )
        .innerJoin(
          leads,
          and(eq(filaDeEnvio.leadId, leads.id), eq(filaDeEnvio.contaId, leads.contaId)),
        )
        .leftJoin(
          conversas,
          and(
            eq(conversas.contaId, filaDeEnvio.contaId),
            eq(conversas.campanhaId, filaDeEnvio.campanhaId),
            eq(conversas.leadId, leads.id),
            eq(conversas.telefone, leads.telefone),
          ),
        )
        .orderBy(desc(leads.prioridade), asc(filaDeEnvio.criadoEm), asc(filaDeEnvio.id))
        .limit(opcoes.limite ?? 200)
        .offset(opcoes.pular ?? 0)
      return linhas.map(({ textoDoUsuario, ...lead }) => ({
        ...lead,
        mensagemEditada: textoDoUsuario !== null,
      }))
    },

    /**
     * Itens pendentes de abordagem de todas as campanhas da conta (menos as arquivadas), numa
     * consulta só, na ordem em que saem: campanhas ativas antes das pausadas, depois a prioridade da
     * campanha e a do lead. Cada item traz a empresa, a cidade, a categoria e a campanha.
     */
    async listarNaFila(limite: number): Promise<ItemNaFila[]> {
      if (limite <= 0) return []
      const linhas = await escopo
        .selecionarCampos(
          {
            leadId: leads.id,
            empresa: leads.nome,
            cidade: leads.cidade,
            categoria: leads.categoria,
            campanhaId: campanhas.id,
            campanha: campanhas.nome,
            vendedorDaCampanha: campanhas.vendedorId,
            estadoDaCampanha: campanhas.estado,
          },
          filaDeEnvio,
          and(filaPendente, SEM_OCULTOS) as SQL,
        )
        .innerJoin(
          leads,
          and(eq(filaDeEnvio.leadId, leads.id), eq(leads.contaId, filaDeEnvio.contaId)),
        )
        .innerJoin(
          campanhas,
          and(
            eq(filaDeEnvio.campanhaId, campanhas.id),
            eq(campanhas.contaId, filaDeEnvio.contaId),
            ne(campanhas.estado, 'arquivada'),
          ),
        )
        .orderBy(
          sql`case when ${campanhas.estado} = 'pausada' then 1 else 0 end`,
          asc(campanhas.prioridade),
          asc(campanhas.criadoEm),
          desc(leads.prioridade),
          asc(filaDeEnvio.criadoEm),
          asc(filaDeEnvio.id),
        )
        .limit(limite)
      return linhas.map(({ estadoDaCampanha, vendedorDaCampanha, ...item }) => ({
        ...item,
        vendedorId: vendedorDaCampanha,
        campanhaPausada: estadoDaCampanha === 'pausada',
      }))
    },

    /** Quantos itens esperam a abordagem em todas as campanhas da conta (menos as arquivadas). */
    async contarNaFila(): Promise<number> {
      const [linha] = await escopo
        .selecionarCampos({ total: count() }, filaDeEnvio, filaPendente)
        .innerJoin(
          campanhas,
          and(
            eq(filaDeEnvio.campanhaId, campanhas.id),
            eq(campanhas.contaId, filaDeEnvio.contaId),
            ne(campanhas.estado, 'arquivada'),
          ),
        )
      return linha?.total ?? 0
    },

    /** O mesmo que `contarNaFila`, separado pelo vendedor da campanha. */
    async contarNaFilaPorVendedor(): Promise<Map<IdVendedor, number>> {
      const linhas = await escopo
        .selecionarCampos(
          { vendedorId: campanhas.vendedorId, total: count() },
          filaDeEnvio,
          filaPendente,
        )
        .innerJoin(
          campanhas,
          and(
            eq(filaDeEnvio.campanhaId, campanhas.id),
            eq(campanhas.contaId, filaDeEnvio.contaId),
            ne(campanhas.estado, 'arquivada'),
          ),
        )
        .groupBy(campanhas.vendedorId)
      const mapa = new Map<IdVendedor, number>()
      for (const linha of linhas) {
        mapa.set(linha.vendedorId, (mapa.get(linha.vendedorId) ?? 0) + linha.total)
      }
      return mapa
    },
  }
}

/** Item de abordagem que ainda não saiu (pendente, ou tomado pelo envio e ainda não concluído). */
const filaPendente = and(
  eq(filaDeEnvio.tipo, 'abordagem'),
  inArray(filaDeEnvio.estado, ['pendente', 'enviando']),
) as SQL
