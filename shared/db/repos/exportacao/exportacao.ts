// Exportação "Funil e conversas" (tema 7, item 9, de `docs/prd.md`). Fala
// com o banco só por `daConta` (e pelos repositórios de conversas e de leads).
//
// Entram as empresas que o usuário abordou: as conversas do funil (o bot abordou, ou o usuário pôs
// no fluxo), com os mesmos filtros da caixa de entrada (`listar` de conversas): estágio, "precisa
// de você", vendedor, sem o próprio número e sem as empresas excluídas (`CONVERSA_OCULTA`). Fila
// da campanha, resultado das buscas e texto das mensagens ficam de fora.
//
// Leitura em partes: as conversas em páginas pela ordem da caixa (cursor composto), os leads e as
// campanhas em listas de até 90 ids (o D1 aceita 100 parâmetros por consulta). Nenhuma mensagem é
// lida. Acima de `MAXIMO_DE_LINHAS_DA_EXPORTACAO`, saem as mais recentes e o resultado avisa.
import type { D1Database } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { NOME_DO_ESTAGIO, type EstagioDoFunil } from '../../../contratos/funil'
import type { IdVendedor } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { campanhas } from '../../esquema'
import { cursorDaCaixa, repositorioDeConversas, type Conversa } from '../conversas/conversas'
import { repositorioDeLeads, type Lead } from '../leads/leads'
import { nomeDaEmpresa } from '../passagens/passagens'
import {
  dataDaExportacao,
  fatosDaExportacao,
  reaisDaExportacao,
  telefoneDaExportacao,
  type LinhaDaExportacao,
} from './csv'

/** Teto de linhas por arquivo: acima dele saem as mais recentes, com aviso. */
export const MAXIMO_DE_LINHAS_DA_EXPORTACAO = 5_000

/** Conversas por consulta (o `listar` de conversas não passa de 200). */
const CONVERSAS_POR_PARTE = 200

/** Ids por consulta: o D1 aceita no máximo 100 parâmetros. */
const IDS_POR_PARTE = 90

export interface FiltroDaExportacao {
  estagio?: EstagioDoFunil
  /** Só as que esperam o usuário ("precisa de você agora"). */
  precisaDoUsuario?: boolean
  /** Só as deste vendedor, já conferido contra a conta por quem chama. Sem ele: todos. */
  vendedorId?: IdVendedor
}

export interface ResultadoDaExportacao {
  linhas: LinhaDaExportacao[]
  /** Havia mais empresas que o teto: o arquivo traz só as mais recentes. */
  cortada: boolean
}

function emPartes<T>(lista: T[], tamanho: number): T[][] {
  const partes: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) partes.push(lista.slice(i, i + tamanho))
  return partes
}

export function repositorioDeExportacao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const conversasDaConta = repositorioDeConversas(d1, contaId)

  /** As conversas do funil com o filtro, da mais recente para a mais antiga, até `teto + 1`. */
  async function lerConversas(filtro: FiltroDaExportacao, teto: number): Promise<Conversa[]> {
    const lidas: Conversa[] = []
    let depoisDe: ReturnType<typeof cursorDaCaixa> = null
    while (lidas.length <= teto) {
      const parte = await conversasDaConta.listar({
        noFunil: true,
        estagio: filtro.estagio,
        precisaDoUsuario: filtro.precisaDoUsuario,
        vendedorId: filtro.vendedorId,
        ...(depoisDe ? { depoisDe } : {}),
        limite: Math.min(CONVERSAS_POR_PARTE, teto + 1 - lidas.length),
      })
      lidas.push(...parte)
      const ultima = parte.at(-1)
      depoisDe = ultima ? cursorDaCaixa(ultima) : null
      if (parte.length === 0 || !depoisDe) break
    }
    return lidas
  }

  async function nomesDasCampanhas(ids: string[]): Promise<Map<string, string>> {
    const lidas = await Promise.all(
      emPartes([...new Set(ids)], IDS_POR_PARTE).map((parte) =>
        escopo.selecionarCampos(
          { id: campanhas.id, nome: campanhas.nome },
          campanhas,
          inArray(campanhas.id, parte),
        ),
      ),
    )
    return new Map(lidas.flat().map(({ id, nome }) => [id, nome]))
  }

  return {
    /** As linhas do arquivo, com o filtro da tela. `teto` só muda nos testes. */
    async linhas(
      filtro: FiltroDaExportacao = {},
      teto = MAXIMO_DE_LINHAS_DA_EXPORTACAO,
    ): Promise<ResultadoDaExportacao> {
      const lidas = await lerConversas(filtro, teto)
      const cortada = lidas.length > teto
      const lista = lidas.slice(0, teto)

      const idsDosLeads = lista.flatMap((c) => (c.leadId ? [c.leadId] : []))
      const idsDasCampanhas = lista.flatMap((c) => (c.campanhaId ? [c.campanhaId] : []))
      const [leads, nomes] = await Promise.all([
        idsDosLeads.length ? repositorioDeLeads(d1, contaId).obterVarios(idsDosLeads) : [],
        idsDasCampanhas.length ? nomesDasCampanhas(idsDasCampanhas) : new Map<string, string>(),
      ])
      const porLead = new Map<string, Lead>(leads.map((lead) => [lead.id, lead]))

      const linhas = lista.map((conversa): LinhaDaExportacao => {
        const lead = conversa.leadId ? (porLead.get(conversa.leadId) ?? null) : null
        return {
          nome: nomeDaEmpresa(conversa, lead),
          telefone: telefoneDaExportacao(lead?.telefone ?? conversa.telefone ?? ''),
          cidade: lead?.cidade ?? '',
          // O tipo de empresa: a categoria do Google ou, sem ela (planilha, Receita), o que o usuário
          // buscou ou escreveu na coluna da planilha.
          ramo: lead?.categoria ?? lead?.nichoDaBusca ?? '',
          campanha: conversa.campanhaId ? (nomes.get(conversa.campanhaId) ?? '') : '',
          estagio: conversa.estagio ? NOME_DO_ESTAGIO[conversa.estagio] : '',
          abordado_em: dataDaExportacao(conversa.abordadoEm ?? lead?.abordadoEm ?? null),
          ultima_mensagem_em: dataDaExportacao(conversa.ultimaMensagemEm),
          valor_fechado:
            conversa.estagio === 'fechado' ? reaisDaExportacao(conversa.valorDaVendaCentavos) : '',
          fatos_do_lead: fatosDaExportacao(conversa.fatosDoLead),
        }
      })
      return { linhas, cortada }
    },
  }
}
