// Repositório da importação de planilha (melhorias do feedback, tema 7, itens 1 a 8). Fala com o
// banco só por `daConta` e pelos repositórios das outras travas.
//
// Cada planilha vira uma campanha própria (`campanhas.origem = 'planilha'`), que disputa as vagas
// de foco e o teto do dia como qualquer campanha. As travas são as das outras origens: telefone
// normalizado, repetido dentro da planilha, já existente na conta (lead ou conversa), bloqueio
// global, reserva de outra conta, empresa oculta da conta e número de vendedor da própria conta. O
// WhatsApp não é conferido aqui (nunca em lote na importação): o lead nasce `nao_confirmado`, e o
// motor confere o número imediatamente antes de abordar.
//
// O lead importado nasce com `origem = 'planilha'`, `lugar_id` `planilha:<telefone>`,
// `origem_do_telefone = 'usuario'`, o ramo como `nicho_da_busca` e a observação em
// `observacao_da_planilha` (a conversa copia para a anotação quando nasce). A triagem de nicho não
// se aplica (o lead não tem categoria do Google): nasce `do_ramo`. O nome para conversa fica nulo,
// para a rotina da fila (`motor/src/triagem`) dar. Nunca abordado, segue o expurgo de 30 dias dos
// demais leads (`abordado_em` nulo).
//
// Reenvio e falha no meio (revisão da onda 3):
// - se a criação da campanha falha depois de os leads serem gravados, os leads recém-gravados (e
//   ainda sem item na fila) são apagados, e o erro segue;
// - lead de planilha da conta nunca abordado e sem item em fila nenhuma (sobra de uma importação que
//   falhou antes) é reaproveitado: não conta como "já na conta";
// - nada entrou porque as empresas já estão numa campanha de planilha criada há poucos minutos
//   (`JANELA_DO_REENVIO_MS`, o reenvio depois de um erro de rede): o resumo devolve essa campanha
//   em `campanhaJaImportada`, para a tela levar até ela.
//
// Teto de importadas esperando com importações simultâneas: a campanha nasce pausada, a fila de
// importadas é recontada já com ela e, se passou do teto (outra importação entrou junto), tudo o que
// esta importação gravou é desfeito e a recusa sai. Só depois a campanha começa (se o pedido era
// "agora"). Duas importações juntas no limite podem ser recusadas as duas; nunca passam as duas.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gte, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm'
import type { AbordagemPropria } from '../../../contratos/abordagem'
import type { InicioDaCampanha } from '../../../contratos/campanha'
import type { IdConta } from '../../../contratos/conta'
import {
  lugarIdDaPlanilha,
  MAXIMO_DE_EMPRESAS_POR_PLANILHA,
  MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA,
  type LinhaDaPlanilha,
  type RecusaDaImportacao,
  type ResumoDaImportacao,
} from '../../../contratos/planilha'
import type { IdVendedor } from '../../../contratos/vendedor'
import {
  cabemNaFilaDeImportadas,
  resumir,
  separarLinhas,
  type EmpresaDaPlanilha,
  type LinhaDeFora,
} from '../../../planilha/importacao'
import { daConta } from '../../dono'
import { campanhas, conversas, filaDeEnvio, leads } from '../../esquema'
import { repositorioDeAceites } from '../aceites/aceites'
import { repositorioDeCampanhas } from '../campanhas/campanhas'
import { numerosDosVendedoresDaConta } from '../conexoes/conexoes'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import {
  repositorioDeBloqueios,
  repositorioDeReservas,
  telefoneDeComparacao,
} from '../protecao/protecao'

/** Motivo gravado na triagem do lead importado (fora da triagem de nicho pela IA). */
export const MOTIVO_DA_TRIAGEM_DA_PLANILHA = 'Importada de planilha pelo usuário.'

/** Pedido já validado pela rota: vendedor conferido contra a conta, estilo e mensagem limpos. */
export interface ImportacaoPedida {
  vendedorId: IdVendedor
  nomeDaCampanha: string
  estilo: string
  /** Mensagem escrita pelo usuário; `null`: a IA escreve no estilo. */
  abordagemPropria: AbordagemPropria | null
  inicio: InicioDaCampanha
  linhas: readonly LinhaDaPlanilha[]
  /** O usuário marcou o aceite nesta importação. */
  aceite: boolean
  /** Versão em vigor do texto do aceite (`src/content/legal/versoes.ts`). */
  versaoDoAceite: string
}

export type ResultadoDaImportacao =
  | { recusa?: undefined; resumo: ResumoDaImportacao }
  | {
      recusa: RecusaDaImportacao
      /** Em `fila_de_importadas_cheia`: quantas empresas ainda cabem na fila de importadas. */
      cabem?: number
    }

/** Até quanto tempo depois de criada uma campanha de planilha o reenvio da mesma lista aponta para ela. */
export const JANELA_DO_REENVIO_MS = 10 * 60_000

/** D1 aceita no máximo 100 parâmetros por consulta: listas maiores vão em partes. */
const PARTE = 90
/** Leads gravados por lote (uma consulta por lead, cerca de 15 parâmetros cada). */
const LEADS_POR_LOTE = 50

function emPartes<T>(lista: readonly T[], tamanho: number): T[][] {
  const partes: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) partes.push(lista.slice(i, i + tamanho))
  return partes
}

/** Abordagem pendente de campanha de planilha: o que conta no teto de importadas esperando. */
const PENDENTE_DE_PLANILHA = and(
  eq(filaDeEnvio.tipo, 'abordagem'),
  eq(filaDeEnvio.estado, 'pendente'),
  // Nomes à mão: sem a tabela, `conta_id` dentro da subconsulta seria o da própria campanha.
  sql.raw(
    "exists (select 1 from campanhas c where c.id = fila_de_envio.campanha_id and c.conta_id = fila_de_envio.conta_id and c.origem = 'planilha')",
  ),
) as SQL

/**
 * O lead não tem item em fila nenhuma. Nomes escritos à mão: o Drizzle escreve as colunas sem a
 * tabela numa consulta de uma tabela só, e dentro da subconsulta `id` seria o da fila.
 */
const SEM_FILA = sql.raw(
  'not exists (select 1 from fila_de_envio f where f.conta_id = leads.conta_id and f.lead_id = leads.id)',
)

export function repositorioDeImportacao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const aceites = repositorioDeAceites(d1, contaId)

  /**
   * Telefones (como pedidos) com lead na conta ou conversa já começada com ela, e, à parte, os leads
   * de planilha que podem ser reaproveitados: nunca abordados, sem vendedor dono, sem item em fila
   * nenhuma e sem conversa (sobra de uma importação que falhou no meio).
   */
  async function jaNaConta(
    telefones: string[],
  ): Promise<{ naConta: Set<string>; reaproveitaveis: Map<string, string> }> {
    const naConta = new Set<string>()
    const reaproveitaveis = new Map<string, string>()
    for (const parte of emPartes(telefones, PARTE)) {
      const deLeads = await escopo.selecionarCampos(
        {
          id: leads.id,
          telefone: leads.telefone,
          sobra: sql<number>`(${leads.origem} = 'planilha' and ${leads.abordadoEm} is null and ${leads.vendedorId} is null and ${SEM_FILA})`,
        },
        leads,
        inArray(leads.telefone, parte),
      )
      const comparacao = new Map(parte.map((t) => [telefoneDeComparacao(t), t]))
      const deConversas = await escopo.selecionarCampos(
        { telefone: conversas.telefone },
        conversas,
        and(
          inArray(conversas.telefone, [...comparacao.keys()]),
          or(
            isNotNull(conversas.abordadoEm),
            isNotNull(conversas.ultimaMensagemEm),
            isNotNull(conversas.encerradaEm),
          ),
        ) as SQL,
      )
      const comConversa = new Set<string>()
      for (const linha of deConversas) {
        const pedido = linha.telefone ? comparacao.get(linha.telefone) : undefined
        if (pedido) comConversa.add(pedido)
      }
      for (const linha of deLeads) {
        if (Number(linha.sobra) === 1 && !comConversa.has(linha.telefone)) {
          reaproveitaveis.set(linha.telefone, linha.id)
        } else naConta.add(linha.telefone)
      }
      for (const telefone of comConversa) {
        naConta.add(telefone)
        reaproveitaveis.delete(telefone)
      }
    }
    return { naConta, reaproveitaveis }
  }

  /**
   * Campanha de planilha criada há menos de `JANELA_DO_REENVIO_MS` que já tem todos estes telefones
   * na fila: o reenvio da mesma lista depois de um erro de rede. `null` se não há.
   */
  async function campanhaRecenteCom(telefones: string[], agora: number): Promise<string | null> {
    if (telefones.length === 0) return null
    const porCampanha = new Map<string, number>()
    for (const parte of emPartes(telefones, PARTE)) {
      const linhas = await escopo
        .selecionarCampos(
          { campanhaId: filaDeEnvio.campanhaId, total: sql<number>`count(*)` },
          filaDeEnvio,
          and(eq(filaDeEnvio.tipo, 'abordagem'), inArray(leads.telefone, parte)) as SQL,
        )
        .innerJoin(
          leads,
          and(eq(leads.id, filaDeEnvio.leadId), eq(leads.contaId, filaDeEnvio.contaId)),
        )
        .innerJoin(
          campanhas,
          and(
            eq(campanhas.id, filaDeEnvio.campanhaId),
            eq(campanhas.contaId, filaDeEnvio.contaId),
            eq(campanhas.origem, 'planilha'),
            ne(campanhas.estado, 'arquivada'),
            gte(campanhas.criadoEm, agora - JANELA_DO_REENVIO_MS),
          ),
        )
        .groupBy(filaDeEnvio.campanhaId)
      for (const linha of linhas) {
        porCampanha.set(
          linha.campanhaId,
          (porCampanha.get(linha.campanhaId) ?? 0) + Number(linha.total),
        )
      }
    }
    for (const [campanhaId, total] of porCampanha) if (total === telefones.length) return campanhaId
    return null
  }

  /**
   * Telefones que a conta não pode abordar, sem dizer por quê (o resumo não expõe a trava de outra
   * conta): bloqueio global, reserva de outra conta (ou fechada), empresa oculta da conta e número
   * de um vendedor da própria conta.
   */
  async function indisponiveis(empresas: EmpresaDaPlanilha[], agora: number): Promise<Set<string>> {
    const telefones = empresas.map((e) => e.telefone)
    const [bloqueados, reservados, visiveis, dosVendedores] = await Promise.all([
      repositorioDeBloqueios(d1).bloqueados(telefones),
      repositorioDeReservas(d1).foraDaBuscaDa(contaId, telefones, agora),
      repositorioDeOcultos(d1, contaId).filtrarCandidatos(
        empresas.map((e) => ({ telefone: e.telefone, lugarId: lugarIdDaPlanilha(e.telefone) })),
      ),
      numerosDosVendedoresDaConta(d1, contaId),
    ])
    const numerosDosVendedores = new Set(dosVendedores.map((n) => telefoneDeComparacao(n.numero)))
    const livres = new Set(visiveis.map((v) => v.telefone))
    return new Set(
      telefones.filter(
        (t) =>
          bloqueados.has(t) ||
          reservados.has(t) ||
          !livres.has(t) ||
          numerosDosVendedores.has(telefoneDeComparacao(t)),
      ),
    )
  }

  /**
   * Grava os leads novos e põe em dia os reaproveitados (`reaproveitar`: telefone -> id), com a
   * prioridade da ordem da planilha. Devolve o id de cada telefone que entrou e, à parte, os ids
   * gravados agora (os que se apagam se a campanha não sair). O repetido no banco não entra.
   */
  async function gravarLeads(
    empresas: EmpresaDaPlanilha[],
    reaproveitar: Map<string, string>,
    agora: number,
  ): Promise<{ porTelefone: Map<string, string>; novos: string[] }> {
    // A ordem da planilha é a ordem da fila: a primeira linha tem a maior prioridade.
    const prioridade = (indice: number) => empresas.length - indice
    const idDoTelefone = new Map<string, string>()
    const consultas = empresas.map((empresa, indice) => {
      const dados = {
        nome: empresa.nome,
        cidade: empresa.cidade,
        prioridade: prioridade(indice),
        nichoDaBusca: empresa.ramo,
        observacaoDaPlanilha: empresa.observacao,
      }
      const existente = reaproveitar.get(empresa.telefone)
      if (existente) return escopo.atualizar(leads, dados, eq(leads.id, existente))
      const id = crypto.randomUUID()
      idDoTelefone.set(empresa.telefone, id)
      return escopo
        .inserir(leads, {
          ...dados,
          id,
          lugarId: lugarIdDaPlanilha(empresa.telefone),
          telefone: empresa.telefone,
          whatsapp: 'nao_confirmado',
          origemDoTelefone: 'usuario',
          origem: 'planilha',
          triagem: 'do_ramo',
          motivoDaTriagem: MOTIVO_DA_TRIAGEM_DA_PLANILHA,
          criadoEm: agora,
        })
        .onConflictDoNothing()
    })
    for (const parte of emPartes(consultas, LEADS_POR_LOTE)) {
      const [primeira, ...demais] = parte
      if (primeira) await escopo.lote([primeira, ...demais])
    }
    const porTelefone = new Map(reaproveitar)
    const novos: string[] = []
    for (const parte of emPartes([...idDoTelefone.values()], PARTE)) {
      const linhas = await escopo.selecionarCampos(
        { id: leads.id, telefone: leads.telefone },
        leads,
        inArray(leads.id, parte),
      )
      for (const linha of linhas) {
        porTelefone.set(linha.telefone, linha.id)
        novos.push(linha.id)
      }
    }
    return { porTelefone, novos }
  }

  /** Apaga os leads gravados por esta importação que não ficaram em fila nenhuma. */
  async function apagarLeadsSemFila(ids: string[]): Promise<void> {
    for (const parte of emPartes(ids, PARTE)) {
      await escopo.apagar(leads, and(inArray(leads.id, parte), SEM_FILA) as SQL)
    }
  }

  /** Desfaz a importação: a campanha (ainda pausada, nada saiu), os itens dela e os leads novos. */
  async function desfazer(campanhaId: string, leadsNovos: string[]): Promise<void> {
    await escopo.apagar(filaDeEnvio, eq(filaDeEnvio.campanhaId, campanhaId))
    await escopo.apagar(campanhas, eq(campanhas.id, campanhaId))
    await apagarLeadsSemFila(leadsNovos)
  }

  /** A conta já aceitou o texto da importação nesta versão? */
  async function aceitou(versao: string): Promise<boolean> {
    return (await aceites.obter('importacao_de_planilha', versao)) !== null
  }

  /** Empresas importadas esperando a primeira mensagem (teto `MAXIMO_DE_IMPORTADAS_...`). */
  function importadasEsperando(): Promise<number> {
    return escopo.contar(filaDeEnvio, PENDENTE_DE_PLANILHA)
  }

  return {
    aceitou,
    importadasEsperando,

    /**
     * Importa a planilha: confere tudo de novo, grava os leads que passam nas travas e cria a
     * campanha própria com eles. Recusa a importação inteira (nada é gravado) com mais de
     * `MAXIMO_DE_EMPRESAS_POR_PLANILHA` linhas, sem linhas, sem o aceite na primeira vez ou quando
     * a fila de importadas passaria do teto. Nenhuma empresa apta: devolve o resumo sem campanha.
     * O aceite marcado é gravado (uma vez por versão) assim que a planilha passa nas recusas.
     */
    async importar(pedido: ImportacaoPedida, agora: number): Promise<ResultadoDaImportacao> {
      if (pedido.linhas.length > MAXIMO_DE_EMPRESAS_POR_PLANILHA) {
        return { recusa: 'planilha_grande_demais' }
      }
      if (pedido.linhas.length === 0) return { recusa: 'planilha_vazia' }
      const jaAceitou = await aceitou(pedido.versaoDoAceite)
      if (!jaAceitou && !pedido.aceite) return { recusa: 'falta_o_aceite' }

      const { empresas, deFora } = separarLinhas(pedido.linhas)
      const fora: LinhaDeFora[] = [...deFora]
      const { naConta, reaproveitaveis } = empresas.length
        ? await jaNaConta(empresas.map((e) => e.telefone))
        : { naConta: new Set<string>(), reaproveitaveis: new Map<string, string>() }
      const novas = empresas.filter((e) => {
        if (naConta.has(e.telefone)) fora.push({ linha: e.linha, grupo: 'repetida' })
        return !naConta.has(e.telefone)
      })
      const travadas = novas.length ? await indisponiveis(novas, agora) : new Set<string>()
      const aptas = novas.filter((e) => {
        if (travadas.has(e.telefone)) fora.push({ linha: e.linha, grupo: 'indisponivel' })
        return !travadas.has(e.telefone)
      })

      if (aptas.length > 0) {
        const cabem = cabemNaFilaDeImportadas(await importadasEsperando())
        if (aptas.length > cabem) return { recusa: 'fila_de_importadas_cheia', cabem }
      }
      if (!jaAceitou) {
        await aceites.registrar('importacao_de_planilha', pedido.versaoDoAceite, agora)
      }
      /** Nada entrou: se for o reenvio de uma lista que acabou de entrar, aponta para ela. */
      const semCampanha = async () => {
        const repetidas = empresas.filter((e) => naConta.has(e.telefone)).map((e) => e.telefone)
        const resumo = resumir(null, 0, fora)
        const recente = await campanhaRecenteCom(repetidas, agora)
        return { resumo: recente ? { ...resumo, campanhaJaImportada: recente } : resumo }
      }
      if (aptas.length === 0) return semCampanha()

      const aReaproveitar = new Map(
        aptas
          .filter((e) => reaproveitaveis.has(e.telefone))
          .map((e) => [e.telefone, reaproveitaveis.get(e.telefone) as string]),
      )
      const { porTelefone: gravados, novos } = await gravarLeads(aptas, aReaproveitar, agora)
      const naoGravadas = aptas.filter((e) => !gravados.has(e.telefone))
      // Gravada por outro pedido entre a conferência e a gravação: já está na conta.
      for (const e of naoGravadas) fora.push({ linha: e.linha, grupo: 'repetida' })
      if (gravados.size === 0) return semCampanha()

      // Nasce pausada: só começa depois de a fila de importadas ser recontada com ela.
      const repoDeCampanhas = repositorioDeCampanhas(d1, contaId)
      let campanha: { id: string }
      try {
        ;({ campanha } = await repoDeCampanhas.criar(
          {
            vendedorId: pedido.vendedorId,
            nome: pedido.nomeDaCampanha,
            estilo: pedido.estilo,
            abordagemPropria: pedido.abordagemPropria,
            leadIds: [...gravados.values()],
            inicio: 'pausada',
            origem: 'planilha',
          },
          agora,
        ))
      } catch (falha) {
        await apagarLeadsSemFila(novos)
        throw falha
      }
      // O que a campanha não aceitou (raro: conversa aberta entre a conferência e a criação) fica
      // de fora como indisponível.
      const naFila = new Set<string>()
      for (const parte of emPartes([...gravados.values()], PARTE)) {
        const linhas = await escopo.selecionarCampos(
          { leadId: filaDeEnvio.leadId },
          filaDeEnvio,
          and(eq(filaDeEnvio.campanhaId, campanha.id), inArray(filaDeEnvio.leadId, parte)) as SQL,
        )
        for (const linha of linhas) naFila.add(linha.leadId)
      }

      // Outra importação da conta pode ter entrado junto: reconta já com esta.
      const esperando = await importadasEsperando()
      if (esperando > MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA) {
        await desfazer(campanha.id, novos)
        return {
          recusa: 'fila_de_importadas_cheia',
          cabem: cabemNaFilaDeImportadas(esperando - naFila.size),
        }
      }
      await apagarLeadsSemFila(novos)
      if (pedido.inicio === 'agora') await repoDeCampanhas.retomar(campanha.id, agora)

      let entraram = 0
      for (const e of aptas) {
        const id = gravados.get(e.telefone)
        if (!id) continue
        if (naFila.has(id)) entraram += 1
        else fora.push({ linha: e.linha, grupo: 'indisponivel' })
      }
      return { resumo: resumir(campanha.id, entraram, fora) }
    },
  }
}

export type RepositorioDeImportacao = ReturnType<typeof repositorioDeImportacao>
