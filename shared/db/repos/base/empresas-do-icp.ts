// Empresas da base da Receita que atendem aos filtros do ICP (RF9), só pela porta `daReceita`. A
// tradução do ICP em critérios fica em `shared/base/filtros.ts`; aqui só a consulta.
//
// A região vira um `municipio in (select codigo from municipios where ...)`: UFs e municípios
// numa consulta só, e o índice `empresas_busca_idx` (município, CNAE, ...) continua servindo.
// Os CNPJs suprimidos (de todas as contas) e os ocultos da conta saem da contagem lidos à parte (o
// banco da Receita não os conhece) e conferidos em memória com a mesma regra.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm'
import { atendeAosCriterios, type CriteriosDaBase } from '../../../base/filtros'
import type { IdConta } from '../../../contratos/conta'
import { daReceita } from '../../dono'
import { empresas, municipios } from '../../receita/esquema'
import { todosOsCnpjsSuprimidos } from '../protecao/cnpjs-suprimidos'
import { municipiosPorCodigos, type EmpresaDaBase } from '../receita/base'
import { cnpjsOcultosDaConta } from './ocultas'

/** CNPJs suprimidos lidos por consulta (o D1 aceita até 100 parâmetros). */
const PARTE_DE_CNPJS = 90

function condicaoDaRegiao(criterios: CriteriosDaBase): SQL | undefined {
  const { ufs, municipios: codigos } = criterios
  if (ufs.length === 0 && codigos.length === 0) return undefined
  const dentro = or(
    ufs.length > 0 ? inArray(municipios.uf, ufs) : undefined,
    codigos.length > 0 ? inArray(municipios.codigo, codigos) : undefined,
  )
  return sql`${empresas.municipio} in (select ${municipios.codigo} from ${municipios} where ${dentro})`
}

/** A condição da consulta. `null`: nenhuma empresa da base atende (só filiais). */
function condicao(criterios: CriteriosDaBase): SQL | null {
  if (criterios.soFiliais || criterios.cnaes.length === 0 || criterios.portes.length === 0) {
    return null
  }
  return and(
    inArray(empresas.cnae, criterios.cnaes),
    inArray(empresas.porte, criterios.portes),
    criterios.abertaDesde === null ? undefined : gte(empresas.abertaEm, criterios.abertaDesde),
    criterios.abertaAte === null ? undefined : lte(empresas.abertaEm, criterios.abertaAte),
    condicaoDaRegiao(criterios),
  )!
}

/**
 * Quantas empresas da base atendem aos critérios, sem as dos CNPJs pedidos em `suprimidos`. Só
 * leitura: não gasta cota nem verifica WhatsApp. Para o total do ICP de uma conta, use
 * `contarEmpresasDoIcpDaConta`.
 */
export async function contarEmpresasDoIcp(
  receita: D1Database,
  criterios: CriteriosDaBase,
  suprimidos: string[],
): Promise<number> {
  const onde = condicao(criterios)
  if (!onde) return 0
  const [linha] = await daReceita(receita).selecionarCampos(
    { total: sql<number>`count(*)` },
    empresas,
    onde,
  )
  const total = Number(linha?.total ?? 0)
  if (total === 0 || suprimidos.length === 0) return total

  const unicos = [...new Set(suprimidos)]
  const achadas: Pick<EmpresaDaBase, 'cnae' | 'porte' | 'municipio' | 'abertaEm'>[] = []
  for (let i = 0; i < unicos.length; i += PARTE_DE_CNPJS) {
    achadas.push(
      ...(await daReceita(receita).selecionarCampos(
        {
          cnae: empresas.cnae,
          porte: empresas.porte,
          municipio: empresas.municipio,
          abertaEm: empresas.abertaEm,
        },
        empresas,
        inArray(empresas.cnpj, unicos.slice(i, i + PARTE_DE_CNPJS)),
      )),
    )
  }
  if (achadas.length === 0) return total
  const cidades =
    criterios.ufs.length > 0
      ? await municipiosPorCodigos(
          receita,
          achadas.map((empresa) => empresa.municipio),
        )
      : new Map<string, { uf: string }>()
  const tirar = achadas.filter((empresa) =>
    atendeAosCriterios(criterios, { ...empresa, uf: cidades.get(empresa.municipio)?.uf ?? null }),
  ).length
  return Math.max(0, total - tirar)
}

/**
 * Um bloco de empresas que atendem aos critérios, na ordem da busca herdada (R2.10): com celular
 * primeiro e, dentro disso, da mais recente para a mais antiga; o CNPJ desempata, para a ordem
 * ser estável entre os blocos. Quem chama tira as suprimidas, as vistas e as ocultas da conta.
 */
export async function blocoDeEmpresasDoIcp(
  receita: D1Database,
  criterios: CriteriosDaBase,
  pular: number,
  tamanho: number,
): Promise<EmpresaDaBase[]> {
  const onde = condicao(criterios)
  if (!onde) return []
  return daReceita(receita)
    .selecionar(empresas, onde)
    .orderBy(desc(empresas.temCelular), desc(empresas.abertaEm), asc(empresas.cnpj))
    .limit(tamanho)
    .offset(pular)
}

/**
 * O total do ICP de uma conta (`AmostraDoIcp.total`, RF5): as empresas da base que atendem aos
 * critérios, sem as suprimidas de todas as contas (RF13) e sem as ocultas da conta
 * (`./ocultas`).
 */
export async function contarEmpresasDoIcpDaConta(
  dependencias: { d1: D1Database; receita: D1Database; contaId: IdConta },
  criterios: CriteriosDaBase,
): Promise<number> {
  const { d1, receita, contaId } = dependencias
  const [suprimidos, ocultos] = await Promise.all([
    todosOsCnpjsSuprimidos(d1),
    cnpjsOcultosDaConta(d1, contaId),
  ])
  return contarEmpresasDoIcp(receita, criterios, [...suprimidos, ...ocultos])
}
