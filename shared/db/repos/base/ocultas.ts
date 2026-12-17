// CNPJs das empresas ocultas da conta (excluídas à mão ou clientes atuais importados, RF13), para
// tirar da contagem do ICP (`AmostraDoIcp.total`). Lê `empresas_ocultas` só por `daConta`.
//
// Vale o CNPJ gravado e o do `lugar_id` da Receita (`receita:<cnpj>`). A empresa oculta só pelo
// telefone (achada no Google) não sai da contagem: casar telefone na base da Receita pede ler a
// base inteira (não há índice por telefone). Ela continua fora da busca e da fila pelo telefone
// (`repositorioDeOcultos.filtrarCandidatos`).
import type { D1Database } from '@cloudflare/workers-types'
import { isNotNull, like, or } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { PREFIXO_DO_LUGAR_DA_RECEITA } from '../../../contratos/receita'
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
