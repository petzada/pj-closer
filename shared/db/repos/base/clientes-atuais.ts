// Clientes atuais da conta (RF13) em `empresas_ocultas`, motivo `cliente_da_conta`, só por
// `daConta`. As regras da planilha ficam em `shared/base/clientes-atuais.ts`.
//
// O cliente com CNPJ ganha também o `lugar_id` da Receita (`receita:<cnpj>`): é por ele que a busca
// da Receita reconhece a empresa oculta (`repositorioDeOcultos.filtrarCandidatos`).
import type { D1Database } from '@cloudflare/workers-types'
import { asc, eq } from 'drizzle-orm'
import type { ClienteAtual } from '../../../base/clientes-atuais'
import type { IdConta } from '../../../contratos/conta'
import { lugarIdDaReceita } from '../../../contratos/receita'
import type { Instante } from '../../../contratos/tempo'
import { daConta, type Linha } from '../../dono'
import { empresasOcultas } from '../../esquema'
import { telefoneDeComparacao } from '../protecao/protecao'

/** Linhas por lote do D1. */
const LOTE = 50

/**
 * Grava os clientes como empresas ocultas da conta, em lotes do D1. Repetir é seguro: o cliente
 * cujo CNPJ, telefone ou `lugar_id` já está oculto na conta (por esta importação ou por uma
 * exclusão à mão) fica como estava. Devolve quantos entraram agora.
 */
export async function importarClientesAtuais(
  d1: D1Database,
  contaId: IdConta,
  clientes: ClienteAtual[],
  agora: Instante,
): Promise<number> {
  const escopo = daConta(d1, contaId)
  let entraram = 0
  for (let i = 0; i < clientes.length; i += LOTE) {
    const [primeira, ...demais] = clientes.slice(i, i + LOTE).map((cliente) =>
      escopo
        .inserir(empresasOcultas, {
          id: crypto.randomUUID(),
          nome: cliente.nome,
          cnpj: cliente.cnpj,
          // Mesmo formato das ocultas à mão (`repositorioDeOcultos`), para a busca comparar.
          telefone: cliente.telefone ? telefoneDeComparacao(cliente.telefone) : null,
          lugarId: cliente.cnpj ? lugarIdDaReceita(cliente.cnpj) : null,
          motivo: 'cliente_da_conta',
          criadoEm: agora,
        })
        .onConflictDoNothing()
        .returning(),
    )
    const resultados = await escopo.lote([primeira!, ...demais])
    entraram += resultados.reduce((total, linhas) => total + (linhas as unknown[]).length, 0)
  }
  return entraram
}

/** Os clientes atuais importados pela conta, do mais antigo para o mais novo. */
export async function clientesAtuaisDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<Linha<typeof empresasOcultas>[]> {
  return daConta(d1, contaId)
    .selecionar(empresasOcultas, eq(empresasOcultas.motivo, 'cliente_da_conta'))
    .orderBy(asc(empresasOcultas.criadoEm), asc(empresasOcultas.id))
}
