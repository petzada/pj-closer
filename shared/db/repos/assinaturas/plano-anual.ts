// Chave de lançamento do plano anual (`configuracoes.plano_anual`, decisões, seção 17,
// "Lançamento"): `desligado` (o padrão) ou `ligado`. Desligada, nada mostra nem vende o anual: sem
// pílula na página pública, sem a escolha no `/assinar`, e a rota recusa `ciclo: anual`. O painel
// muda a chave sem deploy, com auditoria.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import {
  CHAVE_DO_PLANO_ANUAL,
  VALORES_DA_CHAVE_DO_PLANO_ANUAL,
  type ValorDaChaveDoPlanoAnual,
} from '../../../contratos/assinatura'
import type { TipoDeAcaoAdministrativa } from '../../../contratos/admin'
import type { Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { acoesAdministrativas, configuracoes } from '../../esquema'

/** O valor da chave. Sem a linha, ou com um valor desconhecido, `desligado`. */
export async function chaveDoPlanoAnual(d1: D1Database): Promise<ValorDaChaveDoPlanoAnual> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DO_PLANO_ANUAL),
  )
  const valor = linha?.valor
  return VALORES_DA_CHAVE_DO_PLANO_ANUAL.find((v) => v === valor) ?? 'desligado'
}

/** O anual está à venda? */
export async function planoAnualLigado(d1: D1Database): Promise<boolean> {
  return (await chaveDoPlanoAnual(d1)) === 'ligado'
}

/**
 * Liga ou desliga a chave pelo painel, com auditoria (`acoes_administrativas`), numa ida só.
 * `autor` é a conta do fundador, sempre tirada da sessão.
 */
export async function mudarChaveDoPlanoAnual(
  d1: D1Database,
  valor: ValorDaChaveDoPlanoAnual,
  autor: string,
  agora: Instante,
  justificativa?: string,
): Promise<void> {
  await gravarChaveComAuditoria(d1, {
    chave: CHAVE_DO_PLANO_ANUAL,
    valor,
    tipo: valor === 'ligado' ? 'ligar_plano_anual' : 'desligar_plano_anual',
    autor,
    agora,
    justificativa,
  })
}

/**
 * Grava uma chave de lançamento em `configuracoes` e a auditoria em `acoes_administrativas`, num
 * lote só (as duas escritas ou nenhuma). Comum às chaves do plano anual e dos planos.
 */
export async function gravarChaveComAuditoria(
  d1: D1Database,
  dados: {
    chave: string
    valor: string
    tipo: TipoDeAcaoAdministrativa
    autor: string
    agora: Instante
    justificativa?: string
  },
): Promise<void> {
  const { chave, valor, tipo, autor, agora, justificativa } = dados
  const plataforma = global(d1)
  await plataforma.lote([
    plataforma
      .inserir(configuracoes, { chave, valor, atualizadoEm: agora })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } }),
    plataforma.inserir(acoesAdministrativas, {
      id: crypto.randomUUID(),
      tipo,
      contaAlvo: null,
      telefone: null,
      detalhe: justificativa ? { justificativa } : null,
      autor,
      criadoEm: agora,
    }),
  ])
}
