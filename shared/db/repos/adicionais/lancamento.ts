// Chave de lançamento dos vendedores adicionais (`configuracoes.vendedores_adicionais`, seção 16,
// "Lançamento") e as vagas sem cobrança que o fundador dá e tira pelo painel. Toda escrita aqui é
// auditada em `acoes_administrativas`. A tela é da V8; aqui só o que ela chama.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, sql, type SQL } from 'drizzle-orm'
import {
  CHAVE_DOS_VENDEDORES_ADICIONAIS,
  lerModoDosVendedoresAdicionais,
  type ModoDosVendedoresAdicionais,
} from '../../../assinatura/adicional'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { MAXIMO_DE_ADICIONAIS, idVendedor, vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta, global } from '../../dono'
import { acoesAdministrativas, adicionais, configuracoes, vendedores } from '../../esquema'
import { repositorioDeVendedores } from '../vendedores/vendedores'
import { NOME_DO_VENDEDOR_NOVO, repositorioDeCobrancaDosAdicionais } from './cobranca'
import type { Adicional } from './adicionais'

/** O modo gravado. Sem a linha, ou com valor desconhecido: `desligado`. */
export async function modoDosVendedoresAdicionais(
  d1: D1Database,
): Promise<ModoDosVendedoresAdicionais> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DOS_VENDEDORES_ADICIONAIS),
  )
  return lerModoDosVendedoresAdicionais(linha?.valor)
}

/**
 * Muda o modo pelo painel, com auditoria, numa ida só. `autor` é a conta do fundador, tirada da
 * sessão. Desligar não mexe em quem já comprou: só as compras novas param.
 */
export async function mudarModoDosVendedoresAdicionais(
  d1: D1Database,
  modo: ModoDosVendedoresAdicionais,
  autor: string,
  agora: Instante,
  justificativa?: string,
): Promise<void> {
  const plataforma = global(d1)
  await plataforma.lote([
    plataforma
      .inserir(configuracoes, {
        chave: CHAVE_DOS_VENDEDORES_ADICIONAIS,
        valor: modo,
        atualizadoEm: agora,
      })
      .onConflictDoUpdate({
        target: configuracoes.chave,
        set: { valor: modo, atualizadoEm: agora },
      }),
    plataforma.inserir(acoesAdministrativas, {
      id: crypto.randomUUID(),
      tipo: 'mudar_vendedores_adicionais',
      contaAlvo: null,
      telefone: null,
      detalhe: { modo, ...(justificativa ? { justificativa } : {}) },
      autor,
      criadoEm: agora,
    }),
  ])
}

async function auditar(
  d1: D1Database,
  tipo: 'liberar_vendedor' | 'remover_vendedor',
  contaAlvo: IdConta,
  detalhe: Record<string, unknown>,
  autor: string,
  agora: Instante,
) {
  await global(d1).inserir(acoesAdministrativas, {
    id: crypto.randomUUID(),
    tipo,
    contaAlvo,
    telefone: null,
    detalhe,
    autor,
    criadoEm: agora,
  })
}

export type ResultadoDaVagaLiberada =
  { resultado: 'liberada'; adicional: Adicional } | { resultado: 'teto' }

/**
 * Vaga sem cobrança dada pelo fundador (`origem = 'liberada'`): fica fora do MRR, não tem período
 * nem cobrança e ocupa o teto (`MAXIMO_DE_ADICIONAIS`) como qualquer outra (conferido no próprio lote). O vendedor já
 * nasce em `criando`.
 */
export async function liberarVendedor(
  d1: D1Database,
  contaId: IdConta,
  autor: string,
  agora: Instante,
  justificativa?: string,
): Promise<ResultadoDaVagaLiberada> {
  const escopo = daConta(d1, contaId)
  const vendedoresDaConta = repositorioDeVendedores(d1, contaId)
  const janela = await vendedoresDaConta.janela(vendedorPrincipalDa(contaId))
  const vendedorId = idVendedor(crypto.randomUUID())
  const adicionalId = crypto.randomUUID()
  const passouDoTeto = sql`(select count(*) from adicionais x
    where x.conta_id = ${contaId}
      and x.estado in ('pendente', 'ativo', 'em_tentativa', 'vencido')) > ${MAXIMO_DE_ADICIONAIS}`
  const resultado = await escopo.lote([
    vendedoresDaConta.novoAdicional({ id: vendedorId, nome: NOME_DO_VENDEDOR_NOVO, janela, agora }),
    escopo.inserir(adicionais, {
      id: adicionalId,
      vendedorId,
      origem: 'liberada',
      estado: 'ativo',
      precoCentavos: 0,
      criadoEm: agora,
      atualizadoEm: agora,
    }),
    escopo.apagar(adicionais, and(eq(adicionais.id, adicionalId), passouDoTeto) as SQL),
    escopo.apagar(
      vendedores,
      and(
        eq(vendedores.id, vendedorId),
        sql`not exists (select 1 from adicionais x where x.vendedor_id = ${vendedorId})`,
      ) as SQL,
    ),
    escopo.selecionarCampos({ id: adicionais.id }, adicionais, eq(adicionais.id, adicionalId)),
  ])
  if ((resultado[4] as unknown[]).length === 0) return { resultado: 'teto' }
  await vendedoresDaConta.ativarAdicional(vendedorId, agora)
  await auditar(
    d1,
    'liberar_vendedor',
    contaId,
    { adicionalId, ...(justificativa ? { justificativa } : {}) },
    autor,
    agora,
  )
  return {
    resultado: 'liberada',
    adicional: (await escopo.primeiro(adicionais, eq(adicionais.id, adicionalId)))!,
  }
}

/** Tira a vaga liberada: encerra na hora (a V2 remove a instância). Só vaga `liberada`. */
export async function removerVendedor(
  d1: D1Database,
  contaId: IdConta,
  adicionalId: string,
  autor: string,
  agora: Instante,
  justificativa?: string,
): Promise<'removido' | 'nao_encontrado'> {
  const cobranca = repositorioDeCobrancaDosAdicionais(d1, contaId)
  const adicional = await cobranca.obter(adicionalId)
  if (!adicional || adicional.origem !== 'liberada') return 'nao_encontrado'
  await cobranca.encerrar(adicionalId, agora)
  await auditar(
    d1,
    'remover_vendedor',
    contaId,
    { adicionalId, ...(justificativa ? { justificativa } : {}) },
    autor,
    agora,
  )
  return 'removido'
}
