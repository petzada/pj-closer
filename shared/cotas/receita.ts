// Cota mensal das buscas da Receita (R4.2, R6.2): 100 buscas por mês de Brasília, mais 100 por
// vendedor adicional em vigor em algum momento do mês (seção 16), separadas da cota do Google (`busca.ts`, que conta chamadas ao Maps e não muda com estas). A busca que não
// acha nenhuma empresa não conta. A conta do fundador não tem trava (o limite continua informado).
//
// A trava de estoque é a mesma da busca do Google (`estoque.ts` e `estoqueDaConta` em `uso.ts`):
// o estoque já soma os leads livres das buscas recentes das duas fontes.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import { COTA_MENSAL_DA_RECEITA, type CotaDaReceita } from '../contratos/receita'
import type { Instante } from '../contratos/tempo'
import { daConta } from '../db/dono'
import { contas } from '../db/esquema'
import { repositorioDeAdicionais } from '../db/repos/adicionais/adicionais'
import { repositorioDeBuscasDaReceita } from '../db/repos/receita/buscas'
import { planoDaConta } from '../db/repos/assinaturas/planos'
import { cotaDoPlano, dataDaRenovacao, mesDaCota } from './busca'

/** Buscas da Receita que cada vendedor adicional em vigor no mês soma à cota da conta. */
export const BUSCAS_DA_RECEITA_POR_ADICIONAL = 100

/** A cota da Receita no mês que contém `agora`. Conta sem linha em `contas` é cliente. */
export async function cotaDaReceita(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante = Date.now(),
): Promise<CotaDaReceita> {
  const [conta, usadas, plano, adicionais] = await Promise.all([
    daConta(d1, contaId).primeiro(contas),
    repositorioDeBuscasDaReceita(d1, contaId).usadasNoMes(agora),
    planoDaConta(d1, contaId, agora),
    repositorioDeAdicionais(d1, contaId).emVigorNoMes(agora),
  ])
  return {
    usadas,
    // No Completo (seção 20), a parte da assinatura triplica; a dos adicionais não.
    limite:
      cotaDoPlano(COTA_MENSAL_DA_RECEITA, plano) + adicionais * BUSCAS_DA_RECEITA_POR_ADICIONAL,
    ilimitada: conta?.papel === 'fundador',
  }
}

/** A conta ainda pode fazer uma busca da Receita neste mês. */
export function podeBuscarNaReceita(cota: CotaDaReceita): boolean {
  return cota.ilimitada || cota.usadas < cota.limite
}

/** Limite para a reserva da busca (`reservar`): `null` na conta sem trava. */
export function limiteDaReserva(cota: CotaDaReceita): number | null {
  return cota.ilimitada ? null : cota.limite
}

/** Mensagem da busca recusada por cota esgotada, com o limite da conta (`cotaDaReceita`). */
export function mensagemDeCotaDaReceitaEsgotada(
  cota: Pick<CotaDaReceita, 'limite'>,
  agora: Instante,
): string {
  return (
    `Você usou as ${cota.limite} buscas de empresas novas deste mês. A cota renova em ` +
    `${dataDaRenovacao(mesDaCota(agora).fim)}. As buscas que você já fez continuam abertas, com as ` +
    'empresas que ainda não entraram em campanha.'
  )
}
