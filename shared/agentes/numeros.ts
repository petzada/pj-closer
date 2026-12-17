// Vários números por conta (RF68): cada agente tem o seu número, e a queda de um não para os
// outros. A pausa por conexão caída é do agente (o estado de envio é por vendedor, em
// `motor/src/campanha/conta.ts`); aqui fica a leitura que o painel (E8, quadro "Números" de
// `painel.html`) e a tela do agente usam para mostrar quem caiu e quem segue.
//
// Fala com o banco só pelos repositórios herdados (`daConta` por baixo).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdVendedor } from '../contratos/vendedor'
import type { EstadoDaConexao } from '../contratos/whatsapp'
import { repositorioDeConexoes, type Conexao } from '../db/repos/conexoes/conexoes'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'
import { conexaoEmCarencia } from '../regras/proximo-envio'

export type SituacaoDoNumero =
  /** O agente ainda não conectou um número. */
  | { situacao: 'sem_numero' }
  /** Conectado: o agente envia (se as outras regras deixarem). */
  | { situacao: 'conectado'; numero: string | null }
  /** Caiu há pouco, dentro da carência: o motor espera a volta sem pausar. */
  | { situacao: 'reconectando'; numero: string | null; desde: Instante | null }
  /** Fora do ar: só os envios deste agente param; os outros seguem. A pessoa reconecta. */
  | { situacao: 'caiu'; numero: string | null; desde: Instante | null }
  /** O WhatsApp baniu o número: o agente precisa de outro número. */
  | { situacao: 'banido'; numero: string | null; desde: Instante | null }

/** A situação do número de um agente a partir da conexão viva dele (regra pura). */
export function situacaoDoNumero(
  conexao: Pick<
    Conexao,
    'estado' | 'numero' | 'conectadaEm' | 'desconectadaEm' | 'removidaEm'
  > | null,
  agora: Instante,
): SituacaoDoNumero {
  if (!conexao || conexao.removidaEm !== null || conexao.conectadaEm === null)
    return { situacao: 'sem_numero' }
  const numero = conexao.numero
  const estado: EstadoDaConexao = conexao.estado
  if (estado === 'conectada') return { situacao: 'conectado', numero }
  if (estado === 'banida') return { situacao: 'banido', numero, desde: conexao.desconectadaEm }
  if (conexaoEmCarencia(conexao, agora))
    return { situacao: 'reconectando', numero, desde: conexao.desconectadaEm }
  return { situacao: 'caiu', numero, desde: conexao.desconectadaEm }
}

export interface NumeroDoAgente {
  vendedorId: IdVendedor
  nome: string
  principal: boolean
  numero: SituacaoDoNumero
}

/**
 * Os números dos agentes da conta, o principal primeiro: um por agente vivo (não encerrado nem
 * apagado; inclui o adicional comprado no Garimpo), com a situação de cada um. Quem consome mostra
 * o aviso só do que caiu ("os outros seguem").
 */
export async function numerosDosAgentes(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<NumeroDoAgente[]> {
  const agentes = (await repositorioDeVendedores(d1, contaId).listar()).filter(
    (a) => a.estado !== 'encerrado' && a.apagadoEm === null,
  )
  if (agentes.length === 0) return []
  const vivas = await repositorioDeConexoes(d1, contaId, agentes[0].id).vivasDaConta()
  const conexaoDe = new Map(vivas.map((c) => [c.vendedorId, c]))
  return agentes.map((agente) => ({
    vendedorId: agente.id,
    nome: agente.nome,
    principal: agente.papel === 'principal',
    numero: situacaoDoNumero(conexaoDe.get(agente.id) ?? null, agora),
  }))
}

/** Os agentes cujo número está fora do ar agora (caiu ou banido): só eles param. */
export function numerosForaDoAr(numeros: readonly NumeroDoAgente[]): NumeroDoAgente[] {
  return numeros.filter((n) => n.numero.situacao === 'caiu' || n.numero.situacao === 'banido')
}
