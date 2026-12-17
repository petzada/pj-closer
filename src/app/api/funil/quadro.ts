// Quadro do funil (`GET /api/funil`): as seis colunas com os cartões mais recentes e o total de
// cada uma. Entram as conversas do bot e as que o usuário pôs no fluxo; "Na fila" traz as empresas
// das campanhas que ainda esperam a primeira mensagem, lidas como itens numa consulta só
// (`listarNaFila`), na ordem em que saem.
import { ESTAGIOS_DO_FUNIL } from '@shared/contratos/funil'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { repositorioDeConversas, type Conversa } from '@shared/db/repos/conversas/conversas'
import { repositorioDeLeads } from '@shared/db/repos/leads/leads'
import {
  nomeDaEmpresa,
  repositorioDePassagens,
  type FichaDaEmpresa,
} from '@shared/db/repos/passagens/passagens'
import type { EmpresaNaFila, ItemDeConversa, RespostaDoQuadro } from '@/app/(app)/conversas/tipos'
import { montarColunas } from '@/app/(app)/funil/colunas'
import { CARTOES_POR_COLUNA, type Dependencias, type Resultado } from '../conversas/servico'

/** Estágios cujos cartões são conversas ("Na fila" mostra a fila das campanhas). */
const ESTAGIOS_COM_CONVERSA = ESTAGIOS_DO_FUNIL.filter((estagio) => estagio !== 'na_fila')

/** O D1 aceita 100 parâmetros por consulta: as fichas do quadro são pedidas em partes. */
const FICHAS_POR_PARTE = 80

/**
 * As fichas das empresas de todos os cartões (tema 8), numa leitura para o quadro inteiro: nunca
 * uma consulta por cartão. O quadro passa de 100 conversas, então a leitura sai em poucas partes,
 * em paralelo.
 */
async function lerFichas(
  deps: Dependencias,
  conversaIds: string[],
): Promise<Map<string, FichaDaEmpresa>> {
  const passagens = repositorioDePassagens(deps.d1, deps.contaId)
  const partes: string[][] = []
  for (let i = 0; i < conversaIds.length; i += FICHAS_POR_PARTE)
    partes.push(conversaIds.slice(i, i + FICHAS_POR_PARTE))
  const lidas = await Promise.all(partes.map((parte) => passagens.fichasEResumos(parte)))
  const fichas = new Map<string, FichaDaEmpresa>()
  for (const { conversaId, ficha } of lidas.flat()) if (ficha) fichas.set(conversaId, ficha)
  return fichas
}

/** Cartão do quadro, no mesmo formato da caixa de entrada (`/api/conversas`), mais a ficha. */
async function paraItens(deps: Dependencias, lista: Conversa[]): Promise<ItemDeConversa[]> {
  const ids = lista.map((c) => c.leadId).filter((id): id is string => id !== null)
  const [leads, fichas] = await Promise.all([
    ids.length ? repositorioDeLeads(deps.d1, deps.contaId).obterVarios(ids) : [],
    lerFichas(
      deps,
      lista.map((c) => c.id),
    ),
  ])
  const porId = new Map(leads.map((lead) => [lead.id, lead]))
  return lista.map((conversa) => {
    const lead = conversa.leadId ? (porId.get(conversa.leadId) ?? null) : null
    return {
      id: conversa.id,
      empresa: nomeDaEmpresa(conversa, lead),
      telefone: conversa.telefone,
      cidade: lead?.cidade ?? null,
      origem: conversa.origem,
      estagio: conversa.estagio,
      falando: conversa.falando,
      pausadoAte: conversa.falando === 'usuario' ? conversa.pausadoAte : null,
      precisaDoUsuario: conversa.precisaDoUsuario && conversa.encerradaEm === null,
      naoLidas: conversa.naoLidas,
      ultimaMensagemEm: conversa.ultimaMensagemEm,
      previa: conversa.ultimaMensagemPrevia,
      encerrada: conversa.encerradaEm !== null,
      valorDaVendaCentavos: conversa.valorDaVendaCentavos,
      ficha: fichas.get(conversa.id) ?? null,
    }
  })
}

/** Coluna "Na fila": os primeiros itens pendentes e o total da fila. */
async function lerFila(deps: Dependencias): Promise<{ total: number; empresas: EmpresaNaFila[] }> {
  const campanhas = repositorioDeCampanhas(deps.d1, deps.contaId)
  const [itens, total] = await Promise.all([
    campanhas.listarNaFila(CARTOES_POR_COLUNA),
    campanhas.contarNaFila(),
  ])
  return {
    total,
    empresas: itens.map((item) => ({
      leadId: item.leadId,
      empresa: item.empresa,
      cidade: item.cidade,
      categoria: item.categoria,
      campanha: item.campanha,
      campanhaPausada: item.campanhaPausada,
    })),
  }
}

export async function montarQuadroDoFunil(
  deps: Dependencias,
): Promise<Resultado<RespostaDoQuadro>> {
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  const [contagem, fila, ...porEstagio] = await Promise.all([
    repo.contarPorEstagio(),
    lerFila(deps),
    ...ESTAGIOS_COM_CONVERSA.map((estagio) =>
      repo.listar({ estagio, noFunil: true, limite: CARTOES_POR_COLUNA }),
    ),
  ])
  const colunas = montarColunas(await paraItens(deps, porEstagio.flat()), contagem, fila)
  return { status: 200, corpo: { colunas } }
}
