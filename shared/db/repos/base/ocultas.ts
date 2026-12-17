// CNPJs das empresas ocultas da conta (excluídas à mão ou clientes atuais importados, RF13), para
// tirar da contagem do ICP (`AmostraDoIcp.total`). Lê `empresas_ocultas` só por `daConta`.
//
// Vale o CNPJ gravado e o do `lugar_id` da Receita (`receita:<cnpj>`). A empresa oculta só pelo
// telefone (achada no Google) não sai da contagem: casar telefone na base da Receita pede ler a
// base inteira (não há índice por telefone). Ela continua fora da busca e da fila pelo telefone
// (`repositorioDeOcultos.filtrarCandidatos`).
import type { D1Database } from '@cloudflare/workers-types'
import { inArray, isNotNull, like, or } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { lugarIdDaReceita, PREFIXO_DO_LUGAR_DA_RECEITA } from '../../../contratos/receita'
import { daConta } from '../../dono'
import { empresasOcultas } from '../../esquema'

export async function cnpjsOcultosDaConta(d1: D1Database, contaId: IdConta): Promise<string[]> {
  const linhas = await daConta(d1, contaId).selecionarCampos(
    { cnpj: empresasOcultas.cnpj, lugarId: empresasOcultas.lugarId },
    empresasOcultas,
    or(
      isNotNull(empresasOcultas.cnpj),
      like(empresasOcultas.lugarId, `${PREFIXO_DO_LUGAR_DA_RECEITA}%`),
    )!,
  )
  const cnpjs = new Set<string>()
  for (const { cnpj, lugarId } of linhas) {
    if (cnpj) cnpjs.add(cnpj)
    if (lugarId?.startsWith(PREFIXO_DO_LUGAR_DA_RECEITA)) {
      cnpjs.add(lugarId.slice(PREFIXO_DO_LUGAR_DA_RECEITA.length))
    }
  }
  return [...cnpjs]
}

/** Duas chaves por CNPJ (a coluna e o lugar da Receita) cabem nos 100 parâmetros do D1. */
const PARTE = 45

/**
 * Quais destes CNPJs estão ocultos na conta, pela coluna `cnpj` ou pelo `lugar_id` da Receita.
 * Consulta só os CNPJs pedidos, em partes.
 */
export async function cnpjsOcultosEntre(
  d1: D1Database,
  contaId: IdConta,
  cnpjs: string[],
): Promise<Set<string>> {
  const unicos = [...new Set(cnpjs)]
  const ocultos = new Set<string>()
  for (let i = 0; i < unicos.length; i += PARTE) {
    const parte = unicos.slice(i, i + PARTE)
    const linhas = await daConta(d1, contaId).selecionarCampos(
      { cnpj: empresasOcultas.cnpj, lugarId: empresasOcultas.lugarId },
      empresasOcultas,
      or(
        inArray(empresasOcultas.cnpj, parte),
        inArray(empresasOcultas.lugarId, parte.map(lugarIdDaReceita)),
      )!,
    )
    for (const { cnpj, lugarId } of linhas) {
      if (cnpj) ocultos.add(cnpj)
      if (lugarId?.startsWith(PREFIXO_DO_LUGAR_DA_RECEITA)) {
        ocultos.add(lugarId.slice(PREFIXO_DO_LUGAR_DA_RECEITA.length))
      }
    }
  }
  return ocultos
}
