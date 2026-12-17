// "Excluir empresa" (tema 1, itens 1 e 2, de `docs/prd.md`): uma operação
// só, chamada da lista da busca, da fila da campanha, da conversa e do cartão do funil. Ela:
//
// 1. oculta a empresa na conta (telefone e `lugar_id`; `./ocultos.ts`), e também os outros números
//    da mesma empresa (leads da conta com o mesmo `lugar_id`);
// 2. tira da fila de envio os itens pendentes dela, em qualquer campanha da conta;
// 3. encerra as conversas dela com o motivo `excluida`: as retomadas e o acompanhamento pendentes
//    saem (passo 2), o bot não responde mais e a reserva da conta sai. O histórico fica.
//
// Nunca toca em `bloqueios`: ocultar vale só para esta conta. Repetir não muda nada além da data
// da exclusão (a conversa em que o lead voltou a escrever some de novo das listas).
import type { D1Database } from '@cloudflare/workers-types'
import { eq, inArray, or, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { leads } from '../../esquema'
import { tirarDaFilaOsLeads } from '../campanhas/exclusao'
import { repositorioDeConversas } from '../conversas/conversas'
import { telefoneDeComparacao } from '../protecao/protecao'
import { repositorioDeOcultos, type EmpresaOculta } from './ocultos'

/** De onde a exclusão parte: um lead (busca, fila, cartão "Na fila") ou uma conversa. */
export type AlvoDaExclusao = { leadId: string } | { conversaId: string }

export interface ResultadoDaExclusao {
  /** A linha de `empresas_ocultas` da empresa. */
  oculta: EmpresaOculta
  /** Itens pendentes que saíram da fila (abordagens apagadas, retomadas e acompanhamento cancelados). */
  itensTirados: number
  /** Conversas encerradas agora com o motivo `excluida`. */
  conversasEncerradas: number
}

/** Leads da conta da mesma empresa: o mesmo telefone ou o mesmo `lugar_id`. */
async function leadsDaEmpresa(
  d1: D1Database,
  contaId: IdConta,
  telefone: string | null,
  lugarId: string | null,
) {
  const chaves: SQL[] = []
  if (telefone) {
    const formas = [...new Set([telefone, telefoneDeComparacao(telefone)])]
    chaves.push(inArray(leads.telefone, formas))
  }
  if (lugarId) chaves.push(eq(leads.lugarId, lugarId))
  if (!chaves.length) return []
  return daConta(d1, contaId)
    .selecionarCampos(
      { id: leads.id, telefone: leads.telefone, lugarId: leads.lugarId, nome: leads.nome },
      leads,
      or(...chaves) as SQL,
    )
    .limit(50)
}

/**
 * Exclui a empresa na conta. Devolve `null` se o lead ou a conversa não existem nesta conta (ou a
 * conversa não tem telefone nem lead, como o contato que só chegou como código opaco: não há chave
 * para ocultar).
 */
export async function excluirEmpresa(
  d1: D1Database,
  contaId: IdConta,
  alvo: AlvoDaExclusao,
  agora: number,
): Promise<ResultadoDaExclusao | null> {
  const escopo = daConta(d1, contaId)
  const conversasDaConta = repositorioDeConversas(d1, contaId)

  let empresa: { telefone: string | null; lugarId: string | null; nome: string } | null = null
  if ('leadId' in alvo) {
    const lead = await escopo.primeiro(leads, eq(leads.id, alvo.leadId))
    if (lead) empresa = { telefone: lead.telefone, lugarId: lead.lugarId, nome: lead.nome }
  } else {
    const conversa = await conversasDaConta.obter(alvo.conversaId)
    if (conversa) {
      const lead = conversa.leadId
        ? await escopo.primeiro(leads, eq(leads.id, conversa.leadId))
        : null
      const telefone = conversa.telefone ?? lead?.telefone ?? null
      if (telefone || lead)
        empresa = {
          telefone,
          lugarId: lead?.lugarId ?? null,
          nome: lead?.nome ?? conversa.nomeDoContato ?? telefone ?? 'Empresa',
        }
    }
  }
  if (!empresa) return null

  const oculta = await repositorioDeOcultos(d1, contaId).ocultar(empresa, agora)
  const daEmpresa = await leadsDaEmpresa(d1, contaId, empresa.telefone, empresa.lugarId)
  // Outro número da mesma empresa (mesmo lugar): fica oculto também, para ela não voltar por ele.
  const telefoneOculto = empresa.telefone ? telefoneDeComparacao(empresa.telefone) : null
  const outrosNumeros = [
    ...new Set(
      daEmpresa
        .map((lead) => telefoneDeComparacao(lead.telefone))
        .filter((telefone) => telefone && telefone !== telefoneOculto),
    ),
  ]
  for (const telefone of outrosNumeros) {
    await repositorioDeOcultos(d1, contaId).ocultar(
      { telefone, lugarId: null, nome: empresa.nome },
      agora,
    )
  }

  const leadIds = daEmpresa.map((lead) => lead.id)
  const tirada = await tirarDaFilaOsLeads(d1, contaId, leadIds)

  let conversasEncerradas = 0
  for (const telefone of [empresa.telefone, ...outrosNumeros]) {
    const encerradas = await conversasDaConta.encerrarPorExclusao(
      { telefone, leadIds: telefone === empresa.telefone ? leadIds : [] },
      agora,
    )
    conversasEncerradas += encerradas.length
  }
  return { oculta, itensTirados: tirada.abordagens + tirada.retomadas, conversasEncerradas }
}
