// Chave de lançamento das empresas novas (`configuracoes.receita_ligada`, R7.9 e R8.4). Ligada, a
// tela, a opção no onboarding e o anúncio aparecem; desligada (o padrão), somem. A carga mensal,
// a busca do Google e `/api/cidades` não olham a chave.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { CHAVE_RECEITA_LIGADA } from '../../../contratos/receita'
import type { Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { acoesAdministrativas, configuracoes } from '../../esquema'

/** A chave está ligada? Sem a linha, ou com qualquer valor diferente de `ligada`, não. */
export async function receitaLigada(d1: D1Database): Promise<boolean> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_RECEITA_LIGADA),
  )
  return linha?.valor === 'ligada'
}

/**
 * Liga ou desliga a chave pelo painel, com auditoria (`acoes_administrativas`), numa ida só.
 * `autor` é a conta do fundador, sempre tirada da sessão.
 */
export async function mudarChaveDaReceita(
  d1: D1Database,
  ligada: boolean,
  autor: string,
  agora: Instante,
  justificativa?: string,
): Promise<void> {
  const valor = ligada ? 'ligada' : 'desligada'
  const plataforma = global(d1)
  await plataforma.lote([
    plataforma
      .inserir(configuracoes, { chave: CHAVE_RECEITA_LIGADA, valor, atualizadoEm: agora })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } }),
    plataforma.inserir(acoesAdministrativas, {
      id: crypto.randomUUID(),
      tipo: ligada ? 'ligar_receita' : 'desligar_receita',
      contaAlvo: null,
      telefone: null,
      detalhe: justificativa ? { justificativa } : null,
      autor,
      criadoEm: agora,
    }),
  ])
}
