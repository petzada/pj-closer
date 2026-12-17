// Buscas da Receita de uma conta (`buscas.fonte = 'receita'`) e a gravação dos leads delas, no
// banco principal. A leitura da base fica em `./base.ts` (outro D1).
//
// Cota (R4.2, R6.2): conta as buscas da Receita do mês de Brasília que acharam ao menos uma
// empresa (`resultados_aproveitaveis > 0`). A busca vazia fica gravada com zero e não conta. A
// cota do Google soma `chamadas_ao_maps`, e a busca da Receita grava zero ali: uma não mexe na
// outra.
import type { D1Database } from '@cloudflare/workers-types'
import type { BatchItem } from 'drizzle-orm/batch'
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { EstadoDoWhatsapp, SituacaoDaVerificacao } from '../../../contratos/busca'
import type { IdConta } from '../../../contratos/conta'
import type { FiltrosDaBusca, FiltrosDaReceita, PorteDaReceita } from '../../../contratos/receita'
import type { Instante } from '../../../contratos/tempo'
import { mesDaCota } from '../../../cotas/busca'
import { daConta, type Linha } from '../../dono'
import { buscas, leads } from '../../esquema'

export type BuscaDaReceita = Linha<typeof buscas> & { filtros: FiltrosDaReceita }
export type LeadGravado = Linha<typeof leads>

/** O D1 aceita no máximo 100 parâmetros por consulta. */
const PARTE = 90

const daReceitaNaConta = eq(buscas.fonte, 'receita')

/** A busca é da Receita e tem filtros que bastam para refazê-la. */
function ehDaReceita(busca: Linha<typeof buscas> | null): busca is BuscaDaReceita {
  return busca?.fonte === 'receita' && busca.filtros?.fonte === 'receita'
}

export interface EmpresaParaGravar {
  cnpj: string
  lugarId: string
  nome: string
  telefone: string
  categoria: string
  cidade: string
  abertaEm: Instante
  porte: PorteDaReceita
  primeiroNomeTitular: string | null
  whatsapp: Extract<EstadoDoWhatsapp, 'confirmado' | 'nao_confirmado'>
  /** Maior vem primeiro: guarda a ordem da busca (celular, depois a mais recente). */
  prioridade: number
}

export interface ContagemDaBuscaDaReceita {
  /** Empresas lidas da base (até 60). */
  resultadosBrutos: number
  /** Empresas com WhatsApp (ou não confirmado) que viraram lead. Zero: a busca não conta. */
  resultadosAproveitaveis: number
  numerosVerificados: number
  verificacao: SituacaoDaVerificacao
}

export interface LeadDaBusca {
  lead: LeadGravado
  /** O telefone já era lead da conta antes desta busca (R3.8). */
  jaEraLead: boolean
}

export function repositorioDeBuscasDaReceita(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function porTelefones(telefones: string[]): Promise<LeadGravado[]> {
    const unicos = [...new Set(telefones)]
    const achados: LeadGravado[] = []
    for (let i = 0; i < unicos.length; i += PARTE) {
      achados.push(
        ...(await escopo.selecionar(leads, inArray(leads.telefone, unicos.slice(i, i + PARTE)))),
      )
    }
    return achados
  }

  /** Buscas da Receita que contam na cota no mês de Brasília que contém `agora`. */
  function usadasNoMes(agora: Instante): Promise<number> {
    const { inicio, fim } = mesDaCota(agora)
    return escopo.contar(
      buscas,
      and(
        daReceitaNaConta,
        gte(buscas.criadoEm, inicio),
        lt(buscas.criadoEm, fim),
        gt(buscas.resultadosAproveitaveis, 0),
      ),
    )
  }

  return {
    usadasNoMes,

    /**
     * Reserva a busca na cota ANTES de ler a base e verificar o WhatsApp, para pedidos simultâneos
     * não passarem do teto: grava a busca já contando (um aproveitável provisório) e, na mesma
     * transação, desfaz a gravação se o mês sem ela já chegou a `limite`. Devolve o id, ou `null`
     * com a cota esgotada. `limite` nulo (conta do fundador) só grava. `concluir` grava o número
     * real (zero, se a busca vier vazia, e aí ela sai da cota); `cancelar` devolve a reserva.
     */
    async reservar(
      pedido: { nicho: string; cidade: string; filtros: FiltrosDaReceita },
      agora: Instante,
      limite: number | null,
    ): Promise<string | null> {
      const id = crypto.randomUUID()
      const insercao = escopo.inserir(buscas, {
        id,
        nicho: pedido.nicho,
        cidade: pedido.cidade,
        semSite: false,
        chamadasAoMaps: 0,
        resultadosAproveitaveis: 1,
        fonte: 'receita',
        filtros: pedido.filtros,
        criadoEm: agora,
      })
      if (limite === null) {
        await insercao
        return id
      }
      const { inicio, fim } = mesDaCota(agora)
      const usadasSemEla = sql`(select count(*) from buscas b
        where b.conta_id = ${contaId} and b.fonte = 'receita' and b.criado_em >= ${inicio}
          and b.criado_em < ${fim} and b.resultados_aproveitaveis > 0 and b.id <> ${id})`
      const [, desfeitas] = await escopo.lote([
        insercao,
        escopo
          .apagar(buscas, and(eq(buscas.id, id), sql`${usadasSemEla} >= ${limite}`))
          .returning({ id: buscas.id }),
      ])
      return (desfeitas as unknown[]).length > 0 ? null : id
    },

    /** Devolve à cota uma reserva cuja busca não chegou ao fim. */
    async cancelar(buscaId: string): Promise<void> {
      await escopo.apagar(buscas, and(eq(buscas.id, buscaId), daReceitaNaConta))
    },

    /**
     * Grava as contagens da busca e os leads, de forma atômica. O telefone que já é lead da conta
     * (de qualquer fonte) não vira lead novo (`leads_conta_telefone_uq`): o lead existente ganha o
     * CNPJ, a data de abertura e o porte, se ainda não tinha CNPJ (R3.8), e o estado do WhatsApp só
     * melhora, como na busca do Google. Devolve um item por empresa, na ordem pedida.
     */
    async concluir(
      buscaId: string,
      contagem: ContagemDaBuscaDaReceita,
      empresas: EmpresaParaGravar[],
      agora: Instante,
    ): Promise<LeadDaBusca[]> {
      if (!ehDaReceita(await escopo.primeiro(buscas, eq(buscas.id, buscaId)))) {
        throw new Error('Busca da Receita não encontrada nesta conta.')
      }
      const existentes = new Map(
        (await porTelefones(empresas.map((e) => e.telefone))).map((lead) => [lead.telefone, lead]),
      )
      const consultas = empresas.flatMap((empresa): BatchItem<'sqlite'>[] => {
        const existente = existentes.get(empresa.telefone)
        if (!existente) {
          // Uma inserção por lead: o D1 aceita no máximo 100 parâmetros por consulta. Outro pedido
          // pode ter gravado o mesmo telefone no meio do caminho: aí fica o que já estava.
          return [
            escopo
              .inserir(leads, {
                id: crypto.randomUUID(),
                buscaId,
                lugarId: empresa.lugarId,
                nome: empresa.nome,
                telefone: empresa.telefone,
                categoria: empresa.categoria,
                cidade: empresa.cidade,
                temSite: false,
                avaliacoes: 0,
                prioridade: empresa.prioridade,
                whatsapp: empresa.whatsapp,
                origem: 'receita',
                cnpj: empresa.cnpj,
                abertaEm: empresa.abertaEm,
                porte: empresa.porte,
                primeiroNomeTitular: empresa.primeiroNomeTitular,
                criadoEm: agora,
              })
              .onConflictDoNothing(),
          ]
        }
        const alteracoes: BatchItem<'sqlite'>[] = []
        if (existente.cnpj === null) {
          alteracoes.push(
            escopo.atualizar(
              leads,
              { cnpj: empresa.cnpj, abertaEm: empresa.abertaEm, porte: empresa.porte },
              and(eq(leads.id, existente.id), isNull(leads.cnpj)),
            ),
          )
        }
        // Verificação que falhou não muda o que já se sabia; a confirmada sempre vale.
        if (empresa.whatsapp === 'confirmado') {
          alteracoes.push(
            escopo.atualizar(
              leads,
              { whatsapp: 'confirmado' },
              and(eq(leads.id, existente.id), ne(leads.whatsapp, 'confirmado')),
            ),
          )
        }
        return alteracoes
      })
      await escopo.lote([
        escopo.atualizar(buscas, contagem, and(eq(buscas.id, buscaId), daReceitaNaConta)),
        ...consultas,
      ])
      const gravados = new Map(
        (await porTelefones(empresas.map((e) => e.telefone))).map((lead) => [lead.telefone, lead]),
      )
      return empresas.flatMap((empresa) => {
        const lead = gravados.get(empresa.telefone)
        return lead ? [{ lead, jaEraLead: existentes.has(empresa.telefone) }] : []
      })
    },

    /** A busca da Receita da conta, ou `null` (de outra conta, do Google ou sem filtros). */
    async obter(buscaId: string): Promise<BuscaDaReceita | null> {
      const busca = await escopo.primeiro(buscas, and(eq(buscas.id, buscaId), daReceitaNaConta))
      return ehDaReceita(busca) ? busca : null
    },

    /** As últimas buscas da Receita da conta, a mais recente primeiro. */
    async listar(limite = 20): Promise<BuscaDaReceita[]> {
      const linhas = await escopo
        .selecionar(buscas, daReceitaNaConta)
        .orderBy(desc(buscas.criadoEm), desc(buscas.id))
        .limit(Math.max(1, Math.floor(limite)))
      return linhas.filter(ehDaReceita)
    },
  }
}

/**
 * Código do município da busca mais recente da conta que guardou um, de qualquer fonte (R6.3d).
 * Buscas antigas do Google, sem `filtros`, não contam.
 */
export async function municipioDaUltimaBusca(
  d1: D1Database,
  contaId: IdConta,
): Promise<string | null> {
  const comMunicipio = sql`json_extract(${buscas.filtros}, '$.municipio') is not null` as SQL
  const [busca] = await daConta(d1, contaId)
    .selecionarCampos(
      { filtros: buscas.filtros },
      buscas,
      and(isNotNull(buscas.filtros), comMunicipio),
    )
    .orderBy(desc(buscas.criadoEm), desc(buscas.id))
    .limit(1)
  const filtros = busca?.filtros as FiltrosDaBusca | null | undefined
  return filtros?.municipio ?? null
}
