// Repositório de leads e do uso de busca de uma conta. Guarda só o mínimo do Google Maps que a
// conversa precisa (identificador do lugar, nome, telefone, categoria, cidade), o volume de
// avaliações (a ordem das listas) e a classificação do site (contexto para a IA). Não há rotina de
// renovação: o lead fica como foi encontrado.
//
// Cada lead guarda o que se sabe do WhatsApp do número (`whatsapp`): `confirmado` e `nao_confirmado`
// podem entrar em campanha; `sem_whatsapp` nunca entra (a busca não grava mais empresa sem WhatsApp;
// o estado fica para o lead que o motor descobre sem WhatsApp na conferência antes de abordar, e
// para os antigos da lista "Para contato manual", que saiu na issue #279). O lead com
// `origem_do_telefone = 'usuario'` é de antes disso: o número foi informado pelo usuário.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm'
import {
  PAGINAS_POR_BUSCA,
  type ClassificacaoDeSite,
  type EstadoDoWhatsapp,
  type GeneroDoNome,
  type OrigemDoTelefone,
  type SituacaoDaVerificacao,
  type VereditoDaTriagem,
} from '../../../contratos/busca'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa, type IdVendedor } from '../../../contratos/vendedor'
import type { FiltrosDoGoogle, FonteDaBusca } from '../../../contratos/receita'
import { HORA_MS } from '../../../contratos/tempo'
import { mesDaCota } from '../../../cotas/busca'
import { calcularPrioridade, posicaoPorPorteNoSql } from '../../../places/prioridade'
import { daConta, entreContas, type Linha } from '../../dono'
import { buscas, conversas, filaDeEnvio, leads } from '../../esquema'
import { LEAD_OCULTO } from '../ocultos/ocultos'

export type Lead = Linha<typeof leads>
export type Busca = Linha<typeof buscas>

export interface PedidoRegistrado {
  nicho: string
  cidade: string
  semSite: boolean
  /** Chamadas ao Text Search (1 a 3 páginas). Padrão: 1. */
  chamadasAoMaps?: number
  /** Lugares abertos sem site, entre os brutos. */
  resultadosSemSite?: number
  /** Lugares abertos com site só de rede social ou link de bio, entre os brutos. */
  resultadosSoRedeSocial?: number
  /** O município escolhido no autocompletar (RF10), para a "última cidade". */
  filtros?: FiltrosDoGoogle
}

export interface NovoLead {
  lugarId: string
  nome: string
  /** Celular ou fixo, só com dígitos e DDI. */
  telefone: string
  categoria: string | null
  cidade: string | null
  temSite: boolean
  /** Sem site, só rede social ou com site. A abertura do bot e as telas usam este campo. */
  classificacaoDeSite: ClassificacaoDeSite
  avaliacoes: number
  prioridade: number
  /** O que a busca soube do WhatsApp do número. Padrão: `confirmado`. */
  whatsapp?: EstadoDoWhatsapp
  /** Padrão: `google`. */
  origemDoTelefone?: OrigemDoTelefone
  /** Telefone como o Google Maps informou (pode trazer dois números). */
  telefoneDoGoogle?: string | null
  /** Nota média no Google (1 a 5), para o contexto do criador de sites. */
  nota?: number | null
  /** Nicho digitado na busca (`leads.nicho_da_busca`). */
  nichoDaBusca?: string | null
  /** Nome como se fala na conversa (`leads.nome_na_conversa`). */
  nomeNaConversa?: string | null
  /** Gênero do nome na conversa (`leads.genero_do_nome`); `null` = desconhecido. */
  generoDoNome?: GeneroDoNome | null
  /** Endereço do site como o Google informa (`leads.site_url`). */
  siteUrl?: string | null
  /** Link do lugar no Google Maps (`leads.maps_url`). */
  mapsUrl?: string | null
}

/**
 * O que a busca soube de um lead depois da triagem da IA (temas 2, 8 e 9). Grava por cima do que o
 * lead tinha, porque vale o nicho desta busca; o nome só quando a IA deu um e o usuário nunca
 * editou (`nome_editado_em` nulo); o site e o link do Maps só quando vieram.
 */
export interface TriagemDoLead {
  id: string
  triagem: VereditoDaTriagem
  motivoDaTriagem: string | null
  nomeNaConversa: string | null
  generoDoNome: GeneroDoNome | null
  siteUrl?: string | null
  mapsUrl?: string | null
}

/** Nome e gênero dados pela IA a um lead que ainda não tinha nome para conversa. */
export interface NomeDaIa {
  id: string
  nomeNaConversa: string
  generoDoNome: GeneroDoNome | null
}

/** Lead da fila sem nome para conversa, como a rotina da triagem lê. */
export interface LeadSemNome {
  id: string
  contaId: IdConta
  nome: string
  categoria: string | null
}

export interface ContagemDaBusca {
  resultadosBrutos: number
  resultadosAproveitaveis: number
  numerosVerificados: number
  /** Como foi a verificação de WhatsApp. Padrão: `ok`. */
  verificacao?: SituacaoDaVerificacao
}

/**
 * Posição do lead pela ordem por porte (`shared/places/prioridade.ts`), calculada das avaliações:
 * vale igual para lead novo e antigo, sem depender do que está gravado em `leads.prioridade`.
 */
const POSICAO_POR_PORTE = sql.raw(posicaoPorPorteNoSql('"leads"."avaliacoes"'))

/**
 * Ordem das listas da busca e dos leads da conta: por porte (faixa de 5 a 300 avaliações primeiro,
 * depois menos de 5, depois mais de 300; tema 2, item 2). A prioridade gravada desempata: nos leads
 * da Receita (sem avaliações) é a ordem da busca.
 */
const ORDEM_DA_BUSCA = [desc(POSICAO_POR_PORTE), desc(leads.prioridade), asc(leads.nome)] as const

/** Uma busca já feita e quantos leads dela continuam livres. */
export interface BuscaComLeadsLivres {
  buscaId: string
  nicho: string
  cidade: string
  feitaEm: number
  livres: number
}

/** Brasília não tem horário de verão desde 2019: UTC-3 o ano todo. */
const FUSO_DE_BRASILIA_MS = -3 * HORA_MS
const PARTE = 90

/** Início e fim (exclusivo) do mês corrente no horário de Brasília, em milissegundos UTC. */
export function mesEmBrasilia(agora: number): { inicio: number; fim: number } {
  const local = new Date(agora + FUSO_DE_BRASILIA_MS)
  const ano = local.getUTCFullYear()
  const mes = local.getUTCMonth()
  return {
    inicio: Date.UTC(ano, mes, 1) - FUSO_DE_BRASILIA_MS,
    fim: Date.UTC(ano, mes + 1, 1) - FUSO_DE_BRASILIA_MS,
  }
}

/**
 * Item da fila que não prende mais o lead: abordagem que não saiu porque a campanha foi arquivada.
 * As colunas vão com o nome da tabela, para valer dentro de subconsulta, e o `coalesce` faz o
 * teste dar sempre verdadeiro ou falso (nunca nulo), para poder ser negado com `not`.
 */
export const soltaPeloArquivamento = sql`(${filaDeEnvio.tipo} = 'abordagem' and ${filaDeEnvio.estado} = 'cancelado' and coalesce(${filaDeEnvio.motivoDoCancelamento}, '') = 'campanha_arquivada')`

export function repositorioDeLeads(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function porTelefones(telefones: string[]): Promise<Lead[]> {
    const unicos = [...new Set(telefones)]
    const achados: Lead[] = []
    for (let i = 0; i < unicos.length; i += PARTE) {
      achados.push(
        ...(await escopo.selecionar(leads, inArray(leads.telefone, unicos.slice(i, i + PARTE)))),
      )
    }
    return achados.sort(
      (a, b) =>
        calcularPrioridade(b) - calcularPrioridade(a) ||
        b.prioridade - a.prioridade ||
        a.nome.localeCompare(b.nome),
    )
  }

  /**
   * Lead livre: nunca abordado, sem item na fila de envio e sem conversa da conta, nem pelo lead
   * nem pelo telefone (quem escreveu antes por conta própria). Empresa sem WhatsApp
   * (`sem_whatsapp`) não é livre: não entra em campanha. As subconsultas levam a conta junto: nada
   * de outra conta entra na decisão.
   *
   * Uma exceção na fila (decisão do fundador, 18/11/2026): a abordagem cancelada porque a campanha
   * foi arquivada não prende o lead. Ele volta a ser livre e pode entrar em outra campanha
   * (`repositorioDeCampanhas` reaproveita a linha), mas não conta no estoque da trava de busca
   * (`contarLivresDeBuscasDesde`; decisão de 19/11/2026). Cancelamento por qualquer outro motivo
   * (bloqueio, reserva, sem WhatsApp...) continua tirando o lead daqui.
   *
   * Empresa excluída (oculta na conta, tema 1) nunca é livre: não volta ao reabrir uma busca
   * anterior nem conta no estoque.
   */
  const livre = and(
    isNull(leads.abordadoEm),
    ne(leads.whatsapp, 'sem_whatsapp'),
    sql`not exists (select 1 from ${filaDeEnvio} where ${filaDeEnvio.contaId} = ${contaId} and ${filaDeEnvio.leadId} = ${leads.id} and not ${soltaPeloArquivamento})`,
    sql`not exists (select 1 from ${conversas} where ${conversas.contaId} = ${contaId} and ${conversas.leadId} = ${leads.id})`,
    sql`not exists (select 1 from ${conversas} where ${conversas.contaId} = ${contaId} and ${conversas.telefone} = ${leads.telefone})`,
    sql`not ${LEAD_OCULTO}`,
  ) as SQL

  /** Buscas feitas no intervalo `[desde, ate)`. */
  function contarBuscas(desde: number, ate: number): Promise<number> {
    return escopo.contar(buscas, and(gte(buscas.criadoEm, desde), lt(buscas.criadoEm, ate)))
  }

  return {
    /**
     * Registra uma busca feita (é o uso que a cota conta) e devolve o identificador. Chame logo que
     * o Google Maps responder: a busca custou, mesmo que nada seja aproveitado depois.
     */
    async registrarBusca(pedido: PedidoRegistrado, agora: number): Promise<string> {
      const id = crypto.randomUUID()
      await escopo.inserir(buscas, { id, ...pedido, criadoEm: agora })
      return id
    },

    /**
     * Reserva na cota do mês as chamadas de uma busca ANTES de chamar o Google, para pedidos
     * simultâneos não passarem do teto: grava a busca já contando `PAGINAS_POR_BUSCA` chamadas e,
     * na mesma transação, desfaz a gravação se o uso do mês sem ela já chegou a `limite`. Devolve
     * o identificador da busca reservada, ou `null` com a cota esgotada. `limite` nulo (conta sem
     * cota) só grava. Depois do Google, `acertarReserva` grava o número real de chamadas; se o
     * Google falhar, `cancelarReserva` devolve a reserva.
     */
    async reservarBusca(
      pedido: Pick<PedidoRegistrado, 'nicho' | 'cidade' | 'semSite' | 'filtros'>,
      agora: number,
      limite: number | null,
    ): Promise<string | null> {
      const id = crypto.randomUUID()
      const insercao = escopo.inserir(buscas, {
        id,
        ...pedido,
        chamadasAoMaps: PAGINAS_POR_BUSCA,
        criadoEm: agora,
      })
      if (limite === null) {
        await insercao
        return id
      }
      const { inicio, fim } = mesDaCota(agora)
      const usoSemEla = sql`(select coalesce(sum(b.chamadas_ao_maps), 0) from buscas b
        where b.conta_id = ${contaId} and b.criado_em >= ${inicio} and b.criado_em < ${fim}
          and b.id <> ${id})`
      const [, desfeitas] = await escopo.lote([
        insercao,
        escopo
          .apagar(buscas, and(eq(buscas.id, id), sql`${usoSemEla} >= ${limite}`))
          .returning({ id: buscas.id }),
      ])
      return (desfeitas as unknown[]).length > 0 ? null : id
    },

    /** Grava, na busca reservada, as chamadas que o Google de fato cobrou e as contagens. */
    async acertarReserva(buscaId: string, pedido: PedidoRegistrado): Promise<string> {
      await escopo.atualizar(buscas, pedido, eq(buscas.id, buscaId))
      return buscaId
    },

    /** Devolve à cota uma reserva cuja chamada ao Google não aconteceu ou falhou. */
    async cancelarReserva(buscaId: string): Promise<void> {
      await escopo.apagar(buscas, eq(buscas.id, buscaId))
    },

    /**
     * Grava as contagens da busca e os leads aproveitados, de forma atômica. Lead que a conta já
     * tinha (mesmo telefone) é mantido como estava, salvo o estado do WhatsApp, que só melhora: a
     * busca nova que confirma o número passa o lead a `confirmado`, e a que descobre que ele não
     * tem WhatsApp tira o lead de `nao_confirmado`. Devolve os leads da busca (os novos e os que a
     * conta já tinha), na ordem por porte.
     */
    async concluirBusca(
      buscaId: string,
      contagem: ContagemDaBusca,
      novos: NovoLead[],
      agora: number,
    ): Promise<Lead[]> {
      if (!(await escopo.primeiro(buscas, eq(buscas.id, buscaId)))) {
        throw new Error('Busca não encontrada nesta conta.')
      }
      // Uma inserção por lead: o D1 aceita no máximo 100 parâmetros por consulta.
      const insercoes = novos.map((lead) => {
        const insercao = escopo.inserir(leads, {
          id: crypto.randomUUID(),
          buscaId,
          ...lead,
          criadoEm: agora,
        })
        const whatsapp = lead.whatsapp ?? 'confirmado'
        // Verificação que falhou não muda o que já se sabia.
        if (whatsapp === 'nao_confirmado') return insercao.onConflictDoNothing()
        return insercao.onConflictDoUpdate({
          target: [leads.contaId, leads.telefone],
          set: { whatsapp },
          setWhere:
            whatsapp === 'confirmado'
              ? ne(leads.whatsapp, 'confirmado')
              : eq(leads.whatsapp, 'nao_confirmado'),
        })
      })
      await escopo.lote([escopo.atualizar(buscas, contagem, eq(buscas.id, buscaId)), ...insercoes])
      return porTelefones(novos.map((lead) => lead.telefone))
    },

    /**
     * Grava as empresas da prévia do onboarding (busca grátis, sem linha em `buscas`: não gasta a
     * cota). Lead que a conta já tinha (mesmo telefone) fica como estava. Devolve os leads pedidos.
     */
    async gravarDaPrevia(novos: NovoLead[], agora: number): Promise<Lead[]> {
      if (novos.length === 0) return []
      const insercoes = novos.map((lead) =>
        escopo
          .inserir(leads, {
            id: crypto.randomUUID(),
            buscaId: null,
            ...lead,
            criadoEm: agora,
          })
          .onConflictDoNothing(),
      )
      const [primeira, ...demais] = insercoes
      await escopo.lote([primeira!, ...demais])
      return porTelefones(novos.map((lead) => lead.telefone))
    },

    obterBusca(buscaId: string): Promise<Busca | null> {
      return escopo.primeiro(buscas, eq(buscas.id, buscaId))
    },

    /**
     * A escolha da opção "Só empresas sem site" na busca do Google mais recente que a guardou
     * (`buscas.filtros`, issue #398), para a busca nova abrir com ela. Sem nenhuma: `false`.
     */
    async semSiteNaUltimaBusca(): Promise<boolean> {
      const [busca] = await escopo
        .selecionarCampos(
          { filtros: buscas.filtros },
          buscas,
          and(
            eq(buscas.fonte, 'google'),
            sql`json_extract(${buscas.filtros}, '$.semSite') is not null`,
          ),
        )
        .orderBy(desc(buscas.criadoEm), desc(buscas.id))
        .limit(1)
      const filtros = busca?.filtros as FiltrosDoGoogle | null | undefined
      return filtros?.semSite === true
    },

    /**
     * A escolha do "Só empresas sem site" na busca do Google mais recente que a guardou, ou `null`
     * quando a conta nunca escolheu (a busca nova abre pelo que o cliente vende; tema 2, item 3).
     */
    async escolhaDeSemSiteNaUltimaBusca(): Promise<boolean | null> {
      const [busca] = await escopo
        .selecionarCampos(
          { filtros: buscas.filtros },
          buscas,
          and(
            eq(buscas.fonte, 'google'),
            sql`json_extract(${buscas.filtros}, '$.semSite') is not null`,
          ),
        )
        .orderBy(desc(buscas.criadoEm), desc(buscas.id))
        .limit(1)
      if (!busca) return null
      return (busca.filtros as FiltrosDoGoogle | null)?.semSite === true
    },

    /**
     * Grava a triagem da busca (temas 2, 8 e 9) nos leads pedidos, um comando por lead num lote só.
     * O nome dado pela IA nunca passa por cima do nome editado pelo usuário.
     */
    async gravarTriagem(itens: TriagemDoLead[]): Promise<void> {
      const consultas = itens.map((item) =>
        escopo.atualizar(
          leads,
          {
            triagem: item.triagem,
            motivoDaTriagem: item.motivoDaTriagem,
            ...(item.nomeNaConversa
              ? {
                  nomeNaConversa:
                    sql`case when ${leads.nomeEditadoEm} is null then ${item.nomeNaConversa} else ${leads.nomeNaConversa} end` as never,
                  generoDoNome:
                    sql`case when ${leads.nomeEditadoEm} is null then ${item.generoDoNome} else ${leads.generoDoNome} end` as never,
                }
              : {}),
            ...(item.siteUrl ? { siteUrl: item.siteUrl } : {}),
            ...(item.mapsUrl ? { mapsUrl: item.mapsUrl } : {}),
          },
          eq(leads.id, item.id),
        ),
      )
      for (let i = 0; i < consultas.length; i += PARTE) {
        const [primeira, ...demais] = consultas.slice(i, i + PARTE)
        if (primeira) await escopo.lote([primeira, ...demais])
      }
    },

    /**
     * Nome e gênero dados pela IA aos leads que ainda não tinham nome para conversa (rotina da fila,
     * tema 9, item 5). Não mexe em lead já tratado nem no editado pelo usuário: repetir é inofensivo.
     */
    async gravarNomesDaIa(itens: NomeDaIa[]): Promise<void> {
      const consultas = itens.map((item) =>
        escopo.atualizar(
          leads,
          { nomeNaConversa: item.nomeNaConversa, generoDoNome: item.generoDoNome },
          and(eq(leads.id, item.id), isNull(leads.nomeNaConversa), isNull(leads.nomeEditadoEm)),
        ),
      )
      for (let i = 0; i < consultas.length; i += PARTE) {
        const [primeira, ...demais] = consultas.slice(i, i + PARTE)
        if (primeira) await escopo.lote([primeira, ...demais])
      }
    },

    /**
     * A IA respondeu e não resolveu o nome destes leads (#564): soma uma tentativa e grava quando.
     * Só para lead ainda sem nome e nunca editado. Repetir a mesma rodada soma de novo, o que só
     * adianta o fim das tentativas (nunca chama a IA a mais).
     */
    async marcarTriagemTentada(ids: string[], agora: number): Promise<void> {
      const unicos = [...new Set(ids)]
      for (let i = 0; i < unicos.length; i += PARTE) {
        await escopo.atualizar(
          leads,
          {
            triagemTentadaEm: agora,
            triagemTentativas: sql`${leads.triagemTentativas} + 1` as never,
          },
          and(
            inArray(leads.id, unicos.slice(i, i + PARTE)),
            isNull(leads.nomeNaConversa),
            isNull(leads.nomeEditadoEm),
          ),
        )
      }
    },

    /**
     * O usuário editou o nome da empresa (tema 9, item 2): grava o nome para conversa e a marca
     * `nome_editado_em`, que impede a IA de sobrescrever. O gênero volta a desconhecido (o texto usa
     * "empresa" como apoio, que nunca erra). Devolve o lead, ou `null` se não é da conta.
     */
    async editarNomeNaConversa(id: string, nome: string, agora: number): Promise<Lead | null> {
      const [lead] = await escopo
        .atualizar(
          leads,
          { nomeNaConversa: nome, generoDoNome: null, nomeEditadoEm: agora },
          eq(leads.id, id),
        )
        .returning()
      return (lead as Lead | undefined) ?? null
    },

    contarBuscas,

    /** Buscas feitas no mês corrente (horário de Brasília). A cota em si é da T43. */
    contarBuscasNoMes(agora: number): Promise<number> {
      const { inicio, fim } = mesEmBrasilia(agora)
      return contarBuscas(inicio, fim)
    },

    obter(id: string): Promise<Lead | null> {
      return escopo.primeiro(leads, eq(leads.id, id))
    },

    async obterVarios(ids: string[]): Promise<Lead[]> {
      const unicos = [...new Set(ids)]
      const achados: Lead[] = []
      for (let i = 0; i < unicos.length; i += PARTE) {
        achados.push(
          ...(await escopo.selecionar(leads, inArray(leads.id, unicos.slice(i, i + PARTE)))),
        )
      }
      return achados
    },

    obterPorTelefone(telefone: string): Promise<Lead | null> {
      return escopo.primeiro(leads, eq(leads.telefone, telefone))
    },

    /** Leads de uma busca na ordem por porte (`ORDEM_DA_BUSCA`). */
    async listarDaBusca(buscaId: string): Promise<Lead[]> {
      return await escopo.selecionar(leads, eq(leads.buscaId, buscaId)).orderBy(...ORDEM_DA_BUSCA)
    },

    /**
     * Leads livres de uma busca (ver `livre` acima), na ordem por porte
     * (`ORDEM_DA_BUSCA`). Busca de outra conta devolve lista vazia.
     */
    async listarLivresDaBusca(buscaId: string): Promise<Lead[]> {
      return await escopo
        .selecionar(leads, and(eq(leads.buscaId, buscaId), livre))
        .orderBy(...ORDEM_DA_BUSCA)
    },

    /**
     * Últimas buscas do Google da conta que ainda têm lead livre, a mais recente primeiro, com a
     * contagem dos livres. Uma consulta só, agrupada pela busca de origem. As buscas da Receita têm
     * a lista delas, na tela das empresas novas.
     */
    async listarBuscasComLeadsLivres(limite: number): Promise<BuscaComLeadsLivres[]> {
      return await escopo
        .selecionarCampos(
          {
            buscaId: buscas.id,
            nicho: buscas.nicho,
            cidade: buscas.cidade,
            feitaEm: buscas.criadoEm,
            livres: count(leads.id),
          },
          leads,
          livre,
        )
        .innerJoin(
          buscas,
          and(
            eq(leads.buscaId, buscas.id),
            eq(buscas.contaId, contaId),
            eq(buscas.fonte, 'google'),
          ),
        )
        .groupBy(buscas.id)
        .orderBy(desc(buscas.criadoEm), desc(buscas.id))
        .limit(Math.max(1, Math.floor(limite)))
    },

    /**
     * Leads livres (ver `livre` acima) que vieram de buscas feitas a partir de `desde` e nunca
     * entraram em campanha. Entra no estoque de leads da trava de busca (`shared/cotas/estoque.ts`).
     * O lead solto por campanha arquivada continua livre para outra campanha, mas não conta aqui:
     * arquivar libera a busca (decisão do fundador, 19/11/2026). `fonte`: só as buscas dessa fonte
     * (o aviso de fila acabando, #675, aponta a tela onde as empresas estão).
     */
    async contarLivresDeBuscasDesde(desde: number, fonte?: FonteDaBusca): Promise<number> {
      const [linha] = await escopo
        .selecionarCampos(
          { total: count(leads.id) },
          leads,
          and(
            livre,
            sql`not exists (select 1 from ${filaDeEnvio} where ${filaDeEnvio.contaId} = ${contaId} and ${filaDeEnvio.leadId} = ${leads.id})`,
          ),
        )
        .innerJoin(
          buscas,
          and(
            eq(leads.buscaId, buscas.id),
            eq(buscas.contaId, contaId),
            gte(buscas.criadoEm, desde),
            fonte ? eq(buscas.fonte, fonte) : undefined,
          ),
        )
      return linha?.total ?? 0
    },

    /** Leads da conta na ordem por porte (`ORDEM_DA_BUSCA`). `soNaoAbordados` esconde os já abordados. */
    async listar(
      opcoes: { soNaoAbordados?: boolean; limite?: number; pular?: number } = {},
    ): Promise<Lead[]> {
      const filtro: SQL | undefined = opcoes.soNaoAbordados ? isNull(leads.abordadoEm) : undefined
      return await escopo
        .selecionar(leads, filtro)
        .orderBy(...ORDEM_DA_BUSCA)
        .limit(opcoes.limite ?? 200)
        .offset(opcoes.pular ?? 0)
    },

    /** Entre os leads pedidos, os que estão livres (ver `livre` acima). Uma consulta por parte. */
    async livresEntre(ids: string[]): Promise<Set<string>> {
      const unicos = [...new Set(ids)]
      const achados = new Set<string>()
      for (let i = 0; i < unicos.length; i += PARTE) {
        const linhas = await escopo.selecionarCampos(
          { id: leads.id },
          leads,
          and(inArray(leads.id, unicos.slice(i, i + PARTE)), livre),
        )
        for (const linha of linhas) achados.add(linha.id)
      }
      return achados
    },

    /**
     * O vendedor dono de cada lead pedido que já tem dono (seção 16, "uma empresa, um vendedor"): o
     * gravado na primeira abordagem ou, sem ele, o de outro lead da conta com o mesmo CNPJ (a mesma
     * empresa com outro telefone também é do vendedor dono). Lead sem dono fica fora do mapa.
     */
    async donosEntre(ids: string[]): Promise<Map<string, IdVendedor>> {
      const unicos = [...new Set(ids.filter(Boolean))]
      const donos = new Map<string, IdVendedor>()
      const semDonoPorCnpj = new Map<string, string[]>()
      for (let i = 0; i < unicos.length; i += PARTE) {
        const linhas = await escopo.selecionarCampos(
          { id: leads.id, vendedorId: leads.vendedorId, cnpj: leads.cnpj },
          leads,
          inArray(leads.id, unicos.slice(i, i + PARTE)),
        )
        for (const linha of linhas) {
          if (linha.vendedorId) donos.set(linha.id, linha.vendedorId)
          else if (linha.cnpj) {
            semDonoPorCnpj.set(linha.cnpj, [...(semDonoPorCnpj.get(linha.cnpj) ?? []), linha.id])
          }
        }
      }
      const cnpjs = [...semDonoPorCnpj.keys()]
      for (let i = 0; i < cnpjs.length; i += PARTE) {
        const comDono = await escopo.selecionarCampos(
          { cnpj: leads.cnpj, vendedorId: leads.vendedorId },
          leads,
          and(inArray(leads.cnpj, cnpjs.slice(i, i + PARTE)), isNotNull(leads.vendedorId)),
        )
        for (const { cnpj, vendedorId } of comDono) {
          if (!cnpj || !vendedorId) continue
          for (const id of semDonoPorCnpj.get(cnpj) ?? [])
            if (!donos.has(id)) donos.set(id, vendedorId)
        }
      }
      return donos
    },

    /** Leads da conta para os lugares pedidos (identificador do Google Maps). */
    async porLugares(lugarIds: string[]): Promise<Lead[]> {
      const unicos = [...new Set(lugarIds)]
      const achados: Lead[] = []
      for (let i = 0; i < unicos.length; i += PARTE) {
        achados.push(
          ...(await escopo.selecionar(leads, inArray(leads.lugarId, unicos.slice(i, i + PARTE)))),
        )
      }
      return achados
    },

    /**
     * Resultado da conferência feita pelo motor antes de abordar um lead `nao_confirmado`. Não
     * mexe em lead que já saiu desse estado. Devolve se mudou.
     */
    async registrarConferencia(
      id: string,
      whatsapp: Exclude<EstadoDoWhatsapp, 'nao_confirmado'>,
    ): Promise<boolean> {
      const alterados = await escopo
        .atualizar(leads, { whatsapp }, and(eq(leads.id, id), eq(leads.whatsapp, 'nao_confirmado')))
        .returning()
      return alterados.length > 0
    },

    /**
     * Uma empresa, um vendedor (decisões, seção 16): o vendedor que vai abordar a empresa fica com
     * ela, de forma atômica (compara e troca), ANTES de a abordagem sair. `outro`: a empresa já é de
     * outro vendedor da conta, pelo dono gravado no lead ou por outra empresa da conta com o mesmo
     * CNPJ e outro dono; o item da fila desse vendedor é cancelado. `novo`: ficou com ele agora
     * (quem chama solta com `soltarDono` se a abordagem não sair). `mesmo`: já era dele.
     */
    async reivindicarDono(id: string, vendedorId: IdVendedor): Promise<'novo' | 'mesmo' | 'outro'> {
      const lead = await escopo.primeiro(leads, eq(leads.id, id))
      if (!lead) return 'outro'
      if (lead.vendedorId === vendedorId) return 'mesmo'
      if (lead.vendedorId !== null) return 'outro'
      // Conferência e gravação num comando só: duas empresas com o mesmo CNPJ reivindicadas ao
      // mesmo tempo por vendedores diferentes não ficam cada uma com um (o SQLite serializa).
      const gravados = await escopo
        .atualizar(
          leads,
          { vendedorId },
          and(
            eq(leads.id, id),
            isNull(leads.vendedorId),
            sql`(${leads.cnpj} is null or not exists (
              select 1 from leads x
              where x.conta_id = ${leads.contaId}
                and x.cnpj = ${leads.cnpj}
                and x.id <> ${leads.id}
                and x.vendedor_id is not null
                and x.vendedor_id <> ${vendedorId}))`,
          ) as SQL,
        )
        .returning({ id: leads.id })
      if (gravados.length > 0) return 'novo'
      // Outro ciclo gravou no meio, ou o CNPJ é de outro vendedor: vale o que ficou.
      const depois = await escopo.primeiro(leads, eq(leads.id, id))
      return depois?.vendedorId === vendedorId ? 'mesmo' : 'outro'
    },

    /**
     * A abordagem não saiu: o vendedor solta a empresa que reivindicou neste ciclo. Só enquanto ela
     * não foi abordada (depois, fica com ele para sempre).
     */
    async soltarDono(id: string, vendedorId: IdVendedor): Promise<void> {
      await escopo.atualizar(
        leads,
        { vendedorId: null },
        and(eq(leads.id, id), eq(leads.vendedorId, vendedorId), isNull(leads.abordadoEm)) as SQL,
      )
    },

    /**
     * Marca a primeira abordagem (tira o lead do expurgo de 30 dias). Não sobrescreve. Grava também
     * o vendedor dono, se ainda não tem (seção 16, "uma empresa, um vendedor"): o que abordou.
     */
    async marcarAbordado(
      id: string,
      agora: number,
      vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
    ): Promise<boolean> {
      const alterados = await escopo
        .atualizar(
          leads,
          {
            abordadoEm: agora,
            vendedorId: sql`coalesce(${leads.vendedorId}, ${vendedorId})` as never,
          },
          and(eq(leads.id, id), isNull(leads.abordadoEm)),
        )
        .returning()
      return alterados.length > 0
    },
  }
}

/** Respostas da IA sem nome para um lead até a rotina da triagem desistir dele (#564). */
export const TENTATIVAS_DA_TRIAGEM = 2

/** Espera entre a primeira resposta que não resolveu e a única nova tentativa (#564). */
export const ESPERA_DA_NOVA_TRIAGEM_MS = 24 * HORA_MS

/**
 * Leads com item de abordagem pendente na fila e ainda sem nome para conversa (nem editado pelo
 * usuário), de todas as contas, para a rotina da triagem (tema 9, item 5). Rotina da plataforma:
 * atravessa contas. Em ordem aleatória, para um lead que a IA não resolve não travar os outros.
 *
 * Sem repetir IA (#564): fica de fora o lead que a IA já não resolveu, até
 * `ESPERA_DA_NOVA_TRIAGEM_MS` depois da última tentativa, e de vez depois de
 * `TENTATIVAS_DA_TRIAGEM` respostas sem nome. Esse segue pela limpeza por regra no envio.
 */
export async function leadsSemNomeNaFila(
  d1: D1Database,
  limite: number,
  agora: number,
): Promise<LeadSemNome[]> {
  const escopo = entreContas(d1, 'triagem: nome para conversa das empresas já na fila')
  const linhas = await escopo
    .selecionarCampos(
      { id: leads.id, contaId: leads.contaId, nome: leads.nome, categoria: leads.categoria },
      leads,
      and(
        isNull(leads.nomeNaConversa),
        isNull(leads.nomeEditadoEm),
        lt(leads.triagemTentativas, TENTATIVAS_DA_TRIAGEM),
        sql`(${leads.triagemTentadaEm} is null or ${leads.triagemTentadaEm} <= ${agora - ESPERA_DA_NOVA_TRIAGEM_MS})`,
        sql`exists (select 1 from ${filaDeEnvio} where ${filaDeEnvio.contaId} = ${leads.contaId} and ${filaDeEnvio.leadId} = ${leads.id} and ${filaDeEnvio.tipo} = 'abordagem' and ${filaDeEnvio.estado} = 'pendente')`,
      ) as SQL,
    )
    .orderBy(sql`random()`)
    .limit(Math.max(1, Math.floor(limite)))
  return linhas.map((linha) => ({ ...linha, contaId: linha.contaId as IdConta }))
}
